/*
 * fb2.js — чистое ядро конвертера FB2 / FB2.ZIP → EPUB 3 (+ NCX) для
 * CrossPoint-плагина. Без UI и без внешних зависимостей, кроме JSZip
 * (подаётся отдельно, см. plugin.js: подгрузка /js/jszip.min.js).
 *
 * Экспонируется как window.FB2.
 *
 * Вход: ArrayBuffer с содержимым FB2-файла (уже извлечённого из архива).
 * Выход: результат вида
 *   { blob, filename, title, author }
 * где blob — готовый EPUB (нужен JSZip для сборки).
 */
(function (root) {
  'use strict';

  var NS_XLINK = 'http://www.w3.org/1999/xlink';

  // ---------------------------------------------------------------------
  // Декодирование текста FB2 из байтов (sniff кодировки по XML-прологу)
  // ---------------------------------------------------------------------
  function normalizeEncoding(name) {
    var x = String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (x === 'windows1251' || x === 'cp1251' || x === 'win1251' || x === 'ms1251') return 'windows-1251';
    return x;
  }

  function sniffEncoding(bytes) {
    var n = Math.min(bytes.byteLength, 1024);
    var buf = new Uint8Array(bytes, 0, n);
    var s = '';
    for (var i = 0; i < n; i++) s += String.fromCharCode(buf[i]);
    var m = s.match(/encoding\s*=\s*["']([^"']+)["']/i);
    var enc = m ? normalizeEncoding(m[1]) : 'utf-8';
    if (typeof TextDecoder !== 'undefined') {
      try { new TextDecoder(enc); return enc; } catch (e) { /* unsupported */ }
    }
    return 'utf-8';
  }

  function decodeFB2(buffer) {
    var bytes = new Uint8Array(buffer);
    var enc = sniffEncoding(bytes);
    var isUtf8 = !enc || enc === 'utf-8' || enc === 'utf8';
    // 1) объявленная в прологе кодировка (если не utf-8)
    if (!isUtf8 && typeof TextDecoder !== 'undefined') {
      try { return new TextDecoder(enc).decode(bytes); } catch (e) { /* fallback */ }
    }
    // 2) строгий UTF-8
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch (e) { /* fallback */ }
    // 3) типовые кодировки русских FB2
    var fallbacks = ['windows-1251', 'ibm866', 'koi8-r'];
    for (var i = 0; i < fallbacks.length; i++) {
      try { return new TextDecoder(fallbacks[i]).decode(bytes); } catch (e) { /* next */ }
    }
    return new TextDecoder('utf-8').decode(bytes);
  }

  // Именованные сущности, которых нет в XML (встречаются в реальных FB2).
  function fixCommonXmlEntities(text) {
    return String(text)
      .replace(/&nbsp;/g, '&#160;')
      .replace(/&mdash;/g, '&#8212;')
      .replace(/&hellip;/g, '&#8230;')
      .replace(/&laquo;/g, '&#171;')
      .replace(/&raquo;/g, '&#187;')
      .replace(/&ndash;/g, '&#8211;')
      .replace(/&copy;/g, '&#169;')
      .replace(/&reg;/g, '&#174;')
      .replace(/&trade;/g, '&#8482;');
  }

  // Экранирует «одинокие» амперсанды, ломающие XML-парсер.
  function escapeInvalidXmlAmpersands(text) {
    return String(text).replace(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g, '&amp;');
  }

  // ---------- id: санитизация и уникальный ремап (п.1) ----------
  function sanitizeIdCandidate(value) {
    var id = String(value || '').trim().replace(/[^\w.-]/g, '_');
    if (!id) return '';
    if (!/^[A-Za-z_]/.test(id)) id = 'id_' + id;
    return id;
  }

  function buildIdMap(doc) {
    var byNode = new Map();       // элемент -> новый id (различает дубликаты)
    var byOriginal = new Map();   // исходный id -> первый новый id (для ссылок)
    var used = new Set();
    var all = doc.getElementsByTagName('*');
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (!el || !el.getAttribute) continue;
      var original = el.getAttribute('id');
      if (!original) continue;
      var base = sanitizeIdCandidate(original);
      if (!base) continue;
      var candidate = base, index = 1;
      while (used.has(candidate)) { candidate = base + '_' + index; index++; }
      used.add(candidate);
      byNode.set(el, candidate);
      if (!byOriginal.has(original)) byOriginal.set(original, candidate);
    }
    return {
      byNode: byNode,
      byOriginal: byOriginal,
      get: function (original) { return byOriginal.get(original); },
      nodeId: function (el, original) {
        return byNode.get(el) || byOriginal.get(original) || original;
      }
    };
  }

  // id всех элементов внутри тел <body name="notes"> (цели сносок).
  function collectNoteIds(doc) {
    var noteIds = new Set();
    byTag(doc, 'body').forEach(function (body) {
      if (String(attr(body, 'name') || '').toLowerCase() !== 'notes') return;
      var all = body.getElementsByTagName('*');
      for (var i = 0; i < all.length; i++) {
        var el = all[i];
        if (el && el.getAttribute) {
          var id = el.getAttribute('id');
          if (id) noteIds.add(id);
        }
      }
    });
    return noteIds;
  }

  // ---------------------------------------------------------------------
  // Помощники работы с XML (namespace-safe: FB2 использует default ns)
  // ---------------------------------------------------------------------
  function byTag(root, local) {
    if (!root) return [];
    return Array.prototype.slice.call(root.getElementsByTagNameNS('*', local));
  }
  function childElements(root) {
    var out = [];
    if (!root) return out;
    for (var c = root.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 1) out.push(c);
    }
    return out;
  }
  function directChildren(root, local) {
    var out = [];
    if (!root) return out;
    for (var c = root.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 1 && c.localName === local) out.push(c);
    }
    return out;
  }
  function directChild(root, local) {
    return directChildren(root, local)[0] || null;
  }
  function attr(el, name) {
    if (!el) return '';
    var i = name.indexOf(':');
    if (i > 0) return el.getAttributeNS(NS_XLINK, name.slice(i + 1)) || '';
    return el.getAttribute(name) || '';
  }
  function deepText(node) {
    if (!node) return '';
    if (node.nodeType === 3) return node.nodeValue || '';
    var s = '';
    for (var c = node.firstChild; c; c = c.nextSibling) s += deepText(c);
    return s;
  }
  function firstText(elements) {
    for (var i = 0; i < elements.length; i++) {
      var t = deepText(elements[i]).trim();
      if (t) return t;
    }
    return '';
  }

  function escapeXml(s) {
    return String(s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function mimeToExt(mime) {
    mime = String(mime || '').toLowerCase();
    if (mime.indexOf('png') >= 0) return 'png';
    if (mime.indexOf('gif') >= 0) return 'gif';
    if (mime.indexOf('svg') >= 0) return 'svg';
    if (mime.indexOf('webp') >= 0) return 'webp';
    if (mime.indexOf('jpeg') >= 0 || mime.indexOf('jpg') >= 0) return 'jpg';
    return 'bin';
  }

  function imageFileName(id, ext) {
    var safe = String(id).replace(/[^\w.-]+/g, '_');
    if (!new RegExp('\\.' + ext + '$', 'i').test(safe)) safe += '.' + ext;
    return safe;
  }

  function base64ToUint8(b64) {
    var bin = atob(String(b64 || '').replace(/\s+/g, ''));
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function slugify(s) {
    // NFC сохраняет кириллицу целиком (ё, й и т.д.); диакритику не снимаем.
    var out = String(s || 'book').normalize('NFC');
    try {
      out = out.replace(/[^\p{L}\p{M}\p{N}\s._-]+/gu, '');
    } catch (e) {
      out = out.replace(/[^\w\s.-]+/g, '');
    }
    out = out.trim().replace(/\s+/g, ' ').substring(0, 80).trim().replace(/[._-\s]+$/, '');
    return out || 'book';
  }

  function uuidv4() {
    var rnd = new Uint8Array(16);
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      crypto.getRandomValues(rnd);
    } else {
      for (var i = 0; i < 16; i++) rnd[i] = Math.floor(Math.random() * 256);
    }
    rnd[6] = (rnd[6] & 0x0f) | 0x40;
    rnd[8] = (rnd[8] & 0x3f) | 0x80;
    var h = Array.prototype.map.call(rnd, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  }

  // ---------------------------------------------------------------------
  // Сериализация тела FB2 в XHTML
  // ---------------------------------------------------------------------
  function Serializer(binaries, idMap, noteIds) {
    this.binaries = binaries;
    this.idMap = idMap || new Map();
    this.noteIds = noteIds || new Set();
    this.inNotes = false;
    this.noteRefs = new Map();   // mapped id примечания -> id ссылки-источника
    this.refIdsUsed = new Set();
  }

  // Уникальный id для ссылки-источника примечания (для обратного перехода).
  Serializer.prototype.makeRefId = function (targetId) {
    var base = 'ref_' + targetId;
    var cand = base, n = 1;
    while (this.refIdsUsed.has(cand) ||
           (this.idMap && this.idMap.byOriginal && this.idMap.byOriginal.has(cand))) {
      cand = base + '_' + (n++);
    }
    this.refIdsUsed.add(cand);
    return cand;
  };

  Serializer.prototype.mapId = function (id) {
    if (!id) return id;
    var mapped = this.idMap && this.idMap.get ? this.idMap.get(id) : null;
    return mapped || id;
  };

  Serializer.prototype.nodeId = function (node, id) {
    if (!id) return id;
    if (this.idMap && this.idMap.nodeId) return this.idMap.nodeId(node, id);
    return this.mapId(id);
  };

  Serializer.prototype.inline = function (node) {
    if (node.nodeType === 3) return escapeXml(node.nodeValue || '');
    if (node.nodeType !== 1) return '';
    var tag = node.localName;
    var children = '';
    for (var c = node.firstChild; c; c = c.nextSibling) children += this.inline(c);

    switch (tag) {
      case 'emphasis': return '<em>' + children + '</em>';
      case 'strong': return '<strong>' + children + '</strong>';
      case 'code': return '<code>' + children + '</code>';
      case 'sub': return '<sub>' + children + '</sub>';
      case 'sup': return '<sup>' + children + '</sup>';
      case 'strikethrough': return '<s>' + children + '</s>';
      case 'a': {
        var rawHref = attr(node, 'xlink:href');
        if (!rawHref) rawHref = attr(node, 'href');
        var href = rawHref;
        var cls = '';
        var epubType = '';
        var noteTarget = null;
        if (rawHref) {
          if (rawHref.charAt(0) === '#') {
            var targetId = rawHref.slice(1);
            try { targetId = decodeURIComponent(targetId); } catch (e) { /* keep */ }
            var mappedTarget = this.mapId(targetId);
            href = '#' + mappedTarget;
            cls = 'internal-link';
            var isNote = this.noteIds.has(targetId) ||
              String(attr(node, 'type') || '').toLowerCase().indexOf('note') >= 0;
            if (isNote) { cls += ' note-link'; epubType = ' epub:type="noteref"'; noteTarget = mappedTarget; }
          } else if (rawHref.indexOf(':') < 0) {
            href = '#' + this.mapId(rawHref);
            cls = 'internal-link';
          }
        }
        var id = attr(node, 'id');
        var iattr = id ? ' id="' + escapeXml(this.nodeId(node, id)) + '"' : '';
        if (!id && noteTarget && !this.inNotes) {
          var refId = this.makeRefId(noteTarget);
          iattr = ' id="' + escapeXml(refId) + '"';
          if (!this.noteRefs.has(noteTarget)) this.noteRefs.set(noteTarget, refId);
        }
        return '<a' + iattr + (href ? ' href="' + escapeXml(href) + '"' : '') +
          (cls ? ' class="' + cls + '"' : '') + epubType + '>' +
          (children || escapeXml(deepText(node))) + '</a>';
      }
      case 'image': {
        var idref = attr(node, 'xlink:href').replace(/^#/, '');
        var img = this.binaries[idref];
        if (!img) return '';
        var alt = escapeXml(attr(node, 'alt') || '');
        return '<img alt="' + alt + '" src="images/' + escapeXml(img.file) + '"/>';
      }
      case 'style': {
        var cls = attr(node, 'name') || attr(node, 'value') || '';
        return '<span' + (cls ? ' class="' + escapeXml(cls) + '"' : '') + '>' + children + '</span>';
      }
      default:
        if ('' === children.trim() && node.getAttribute) {
          var txt = deepText(node).trim();
          return escapeXml(txt);
        }
        return children;
    }
  };

  Serializer.prototype.table = function (node) {
    var rows = directChildren(node, 'tr').map(function (tr) {
      var cells = [];
      var kids = tr.childNodes;
      for (var c = kids[0]; c; c = c.nextSibling) {
        if (c.nodeType !== 1) continue;
        var tg = c.localName;
        if (tg === 'td' || tg === 'th') {
          cells.push('<' + tg + '>' + this.inline(c) + '</' + tg + '>');
        }
      }
      return '<tr>' + cells.join('') + '</tr>';
    }, this);
    return '<table>' + rows.join('') + '</table>';
  };

  Serializer.prototype.poem = function (node) {
    var out = '<div class="poem">';
    var t = directChild(node, 'title');
    if (t) out += '<p class="poem-title">' + this.inline(t) + '</p>';
    directChildren(node, 'stanza').forEach(function (st) {
      out += '<div class="stanza">';
      directChildren(st, 'v').forEach(function (v) {
        out += '<p class="verse">' + this.inline(v) + '</p>';
      }, this);
      out += '</div>';
    }, this);
    var auth = directChild(node, 'text-author');
    if (auth) out += '<p class="text-author">' + this.inline(auth) + '</p>';
    out += '</div>';
    return out;
  };

  Serializer.prototype.block = function (node, level) {
    var tag = node.localName;
    var id = attr(node, 'id');
    if (id) id = this.nodeId(node, id);
    var iattr = id ? ' id="' + escapeXml(id) + '"' : '';
    var h = Math.min(level + 1, 6);

    switch (tag) {
      case 'title': return '<h' + h + iattr + '>' + this.inline(node) + '</h' + h + '>';
      case 'subtitle': return '<h' + (h + 1) + iattr + '>' + this.inline(node) + '</h' + (h + 1) + '>';
      case 'p': return '<p' + iattr + '>' + this.inline(node) + '</p>';
      case 'epigraph': {
        var inner = directChildren(node, 'p').map(function (p) { return '<p>' + this.inline(p) + '</p>'; }, this).join('');
        var ca = directChild(node, 'text-author');
        if (ca) inner += '<p class="text-author">' + this.inline(ca) + '</p>';
        return '<blockquote' + iattr + '>' + inner + '</blockquote>';
      }
      case 'cite': return '<blockquote' + iattr + '>' + this.inline(node) + '</blockquote>';
      case 'poem': return this.poem(node);
      case 'empty-line': return '<hr/>';
      case 'image': {
        var href = attr(node, 'xlink:href').replace(/^#/, '');
        var img = this.binaries[href];
        if (!img) return '';
        return '<p><img alt="" src="images/' + escapeXml(img.file) + '"/></p>';
      }
      case 'table': return this.table(node);
      case 'text-author': return '<p class="text-author"' + iattr + '>' + this.inline(node) + '</p>';
      case 'section': {
        var inner2 = '';
        for (var c = node.firstChild; c; c = c.nextSibling) {
          if (c.nodeType === 1) inner2 += this.block(c, level + 1);
        }
        var cls2 = this.inNotes ? 'fb2-section note-section' : 'fb2-section';
        if (id || this.inNotes) {
          return '<div class="' + cls2 + '"' + (id ? ' id="' + escapeXml(id) + '"' : '') + '>' +
            this.backlink(id) + inner2 + '</div>';
        }
        return inner2;
      }
      default: {
        var txt = deepText(node).trim();
        if (!txt) return '';
        return '<p' + iattr + '>' + escapeXml(txt) + '</p>';
      }
    }
  };

  // Обратная ссылка из примечания на место, откуда на него сослались
  // (как в calibre: <p class="note-backlink"><a href="#ref_...">↩</a></p>).
  // Плейсхолдер заменяется после сборки всех глав, когда известны id ссылок;
  // если на примечание никто не ссылался — плейсхолдер удаляется.
  Serializer.prototype.backlink = function (noteId) {
    if (!this.inNotes || !noteId) return '';
    return '\u0000NOTE_BACK:' + noteId + '\u0000';
  };

  Serializer.prototype.replaceBacklinks = function (html) {
    var refs = this.noteRefs;
    return String(html).replace(/\u0000NOTE_BACK:([^\u0000]+)\u0000/g, function (all, noteId) {
      var refId = refs.get(noteId);
      if (!refId) return '';
      return '<p class="note-backlink"><a href="#' + escapeXml(refId) + '">↩</a></p>';
    });
  };

  // Сериализация секции в главу (без заголовка верхнего уровня внутри —
  // заголовок вернём отдельно как название главы).
  Serializer.prototype.sectionBody = function (section) {
    var out = '';
    for (var c = section.firstChild; c; c = c.nextSibling) {
      if (c.nodeType !== 1) continue;
      if (c.localName === 'title') continue; // заголовок главы уже выведен в wrapChapter
      out += this.block(c, 1);
    }
    if (section.localName === 'section') {
      var sid = attr(section, 'id');
      if (sid) sid = this.nodeId(section, sid);
      var cls = this.inNotes ? 'fb2-section note-section' : 'fb2-section';
      if (sid || this.inNotes) {
        return '<div class="' + cls + '"' + (sid ? ' id="' + escapeXml(sid) + '"' : '') + '>' +
          this.backlink(sid) + out + '</div>';
      }
    }
    return out;
  };

  // ---------------------------------------------------------------------
  // Сборка EPUB
  // ---------------------------------------------------------------------
  function buildEpub(doc, binaries, meta) {
    var zip = new JSZip();

    // Корневой конфигурационный слой обязателен, mimetype без сжатия.
    zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
    zip.folder('META-INF').file('container.xml',
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">\n' +
      '  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>\n' +
      '</container>');

    var oebps = zip.folder('OEBPS');

    var css = [
      '@charset "UTF-8";',
      'body { font-family: sans-serif; line-height: 1.5; }',
      'h1 { font-size: 1.4em; } h2 { font-size: 1.2em; } h3 { font-size: 1.1em; }',
      'p { margin: .5em 0; text-indent: 1.2em; }',
      'blockquote { margin: .8em 1.2em; border-left: 2px solid #bbb; padding-left: .6em; font-style: italic; }',
      '.poem { margin: .8em 0; } .poem-title, .poem .text-author { text-align: center; font-style: italic; text-indent: 0; }',
      '.verse { text-indent: 0; }',
      '.text-author { text-align: right; text-indent: 0; font-style: italic; }',
      'table { border-collapse: collapse; } td, th { border: 1px solid #888; padding: 2px 6px; }',
      'img { max-width: 100%; }',
      '.cover { margin: 0; padding: 0; text-align: center; }',
      '.cover-wrap { height: 100%; text-align: center; }',
      '.cover-wrap img { max-width: 100%; max-height: 100%; }',
      '.cover-text { padding-top: 20%; text-align: center; }',
      '.cover-text h1 { font-size: 1.6em; margin: 0 0 .5em; }',
      '.cover-text p { text-indent: 0; }',
      '.annotation p { text-indent: 0; }',
      '.internal-link { text-decoration: none; }',
      '.note-link { vertical-align: super; font-size: .8em; }',
      '.note-section { font-size: .9em; margin-top: 1.2em; }',
      '.note-section p { text-indent: 0; }',
      '.note-backlink { margin: 0; text-align: right; text-indent: 0; }',
      '.note-backlink a { text-decoration: none; }',
      '.notes { page-break-before: always; }'
    ].join('\n');
    // <stylesheet type="text/css"> из description — именованные стили FB2
    byTag(doc, 'stylesheet').forEach(function (st) {
      var cssText = deepText(st).trim();
      if (cssText) css += '\n/* FB2 stylesheet */\n' + cssText + '\n';
    });
    oebps.file('styles.css', css);

    // --- Главы ---------------------------------------------------------
    var idMap = buildIdMap(doc);
    var noteIds = collectNoteIds(doc);
    var serializer = new Serializer(binaries, idMap, noteIds);
    var chapters = [];
    var bodies = byTag(doc, 'body');
    var mainBodies = bodies.filter(function (b) { return attr(b, 'name') !== 'notes'; });
    var notesBodies = bodies.filter(function (b) { return attr(b, 'name') === 'notes'; });
    if (!mainBodies.length) mainBodies = bodies;

    function headingOf(el) {
      var t = directChild(el, 'title');
      if (t) {
        var txt = deepText(t).replace(/\s+/g, ' ').trim();
        if (txt) return txt;
      }
      var any = byTag(el, 'title');
      for (var i = 0; i < any.length; i++) {
        var x = deepText(any[i]).replace(/\s+/g, ' ').trim();
        if (x) return x;
      }
      return '';
    }
    function pushBodySections(body, baseTitle, startIndex) {
      var n = 0;
      var sections = directChildren(body, 'section');
      if (!sections.length) {
        chapters.push({ title: baseTitle || '', html: serializer.sectionBody(body) });
        return 1;
      }
      sections.forEach(function (sec, i) {
        var title = headingOf(sec) || (baseTitle || ('Глава ' + (startIndex + i + 1)));
        chapters.push({ title: title, html: serializer.sectionBody(sec) });
        n++;
      });
      return n;
    }

    var idx = 0;
    mainBodies.forEach(function (body) { idx += pushBodySections(body, null, idx); });
    serializer.inNotes = true;
    notesBodies.forEach(function (body) {
      // примечания собираем в одну главу, все секции инлайн (с сохранением id-янкорей)
      chapters.push({ title: 'Примечания', html: serializer.sectionBody(body), notes: true });
      idx++;
    });
    serializer.inNotes = false;

    if (!chapters.length) {
      var whole = doc.documentElement;
      chapters.push({ title: (meta.title || 'Book').trim(), html: serializer.sectionBody(whole) });
    }

    // Аннотация (<annotation>) — отдельной главой в начале книги.
    var titleInfoEl = directChild(directChild(doc.documentElement, 'description'), 'title-info');
    var annotationEl = directChild(titleInfoEl, 'annotation');
    if (annotationEl) {
      var annHtml = '';
      for (var an = annotationEl.firstChild; an; an = an.nextSibling) {
        if (an.nodeType === 1) annHtml += serializer.block(an, 1);
      }
      if (annHtml) {
        var annTitle = /^ru/i.test(meta.lang) ? 'Аннотация' : 'Annotation';
        chapters.unshift({ title: annTitle, html: annHtml, annotation: true });
      }
    }

    // Обратные ссылки из примечаний — после того как собраны все главы и
    // зарегистрированы id ссылок-источников (включая аннотацию).
    chapters.forEach(function (ch) {
      if (ch.html && ch.html.indexOf('\u0000NOTE_BACK:') >= 0) ch.html = serializer.replaceBacklinks(ch.html);
    });

    // --- Кросс-главные якоря: href="#id" → "chapter-N.xhtml#id" ----------
    var idToFile = {};
    chapters.forEach(function (ch, i) {
      var re = /id="([^"]+)"/g, m;
      while ((m = re.exec(ch.html))) {
        if (!(m[1] in idToFile)) idToFile[m[1]] = 'chapter-' + (i + 1) + '.xhtml';
      }
    });
    chapters.forEach(function (ch, i) {
      var own = 'chapter-' + (i + 1) + '.xhtml';
      ch.html = ch.html.replace(/href="#([^"]+)"/g, function (all, id) {
        var f = idToFile[id];
        return f && f !== own ? 'href="' + f + '#' + id + '"' : all;
      });
    });

    // --- Запись глав ----------------------------------------------------
    var manifest = [{ id: 'css', href: 'styles.css', mediaType: 'text/css' }];
    var spine = [];
    var navPoints = [];

    chapters.forEach(function (ch, i) {
      var fid = 'ch' + (i + 1);
      var fname = 'chapter-' + (i + 1) + '.xhtml';
      oebps.file(fname, wrapChapter(ch.title, ch.html, meta.lang, { notes: !!ch.notes }));
      manifest.push({ id: fid, href: fname, mediaType: 'application/xhtml+xml' });
      spine.push(fid);
      navPoints.push({ id: fid, src: fname, title: ch.title });
    });

    // Картинки: пишем бинарники, которые встречаются в html глав, и обложку.
    var imageManifest = [];
    var coverId = null;
    Object.keys(binaries).forEach(function (bid) {
      var b = binaries[bid];
      var fname = 'images/' + b.file;
      var used = false;
      chapters.forEach(function (ch) { if (ch.html.indexOf('images/' + b.file) >= 0) used = true; });
      used = used || !!b.isCover;
      if (used) oebps.file(fname, b.data);
      if (b.isCover) coverId = imageManifest.length;
      imageManifest.push({ id: 'img_' + bid, href: fname, mediaType: b.mime, cover: !!b.isCover, write: used });
    });

    // Отдельная страница обложки (cover.xhtml) для ридеров, которым нужен лист.
    // Если картинки-обложки нет — текстовая обложка (название + авторы).
    var guide = [{ type: 'toc', href: 'nav.xhtml', title: 'Table of Contents' }];
    if (coverId !== null && imageManifest[coverId] && imageManifest[coverId].cover) {
      var cov = imageManifest[coverId];
      oebps.file('cover.xhtml', buildCoverXhtml(meta, cov.href));
    } else {
      oebps.file('cover.xhtml', buildTextCoverXhtml(meta));
    }
    manifest.push({ id: 'cover', href: 'cover.xhtml', mediaType: 'application/xhtml+xml' });
    spine.unshift('cover');
    guide.unshift({ type: 'cover', href: 'cover.xhtml', title: 'Cover' });

    // nav.xhtml (EPUB 3)
    oebps.file('nav.xhtml', buildNav(meta, chapters, navPoints, meta.lang));
    manifest.push({ id: 'nav', href: 'nav.xhtml', mediaType: 'application/xhtml+xml', props: 'nav' });

    // toc.ncx (EPUB 2)
    oebps.file('toc.ncx', buildNcx(meta, navPoints));
    manifest.push({ id: 'ncx', href: 'toc.ncx', mediaType: 'application/x-dtbncx+xml' });

    // content.opf
    oebps.file('content.opf', buildOpf(meta, manifest, spine, imageManifest, coverId, guide));

    return zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  }

  function buildCoverXhtml(meta, imgHref) {
    return '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<!DOCTYPE html>\n' +
      '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="' + escapeXml(meta.lang) + '" lang="' + escapeXml(meta.lang) + '">\n' +
      '<head><meta charset="UTF-8"/><title>Cover</title>' +
      '<link rel="stylesheet" type="text/css" href="styles.css"/></head>\n' +
      '<body class="cover"><section epub:type="cover" class="cover-wrap"><img style="height:100%" src="' + escapeXml(imgHref) + '" alt="' + escapeXml(meta.title) + '"/></section></body>\n' +
      '</html>';
  }

  function buildTextCoverXhtml(meta) {
    var authors = (meta.authors && meta.authors.length) ? meta.authors : (meta.author ? [meta.author] : []);
    return '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<!DOCTYPE html>\n' +
      '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="' + escapeXml(meta.lang) + '" lang="' + escapeXml(meta.lang) + '">\n' +
      '<head><meta charset="UTF-8"/><title>' + escapeXml(meta.title) + '</title>' +
      '<link rel="stylesheet" type="text/css" href="styles.css"/></head>\n' +
      '<body class="cover"><section epub:type="cover" class="cover-text"><h1>' + escapeXml(meta.title) + '</h1>' +
      (authors.length ? '<p>' + escapeXml(authors.join(', ')) + '</p>' : '') +
      '</section></body>\n</html>';
  }

  function wrapChapter(title, body, lang, opts) {
    var bodyTag = (opts && opts.notes) ? '<body id="notes" class="notes">' : '<body>';
    return '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<!DOCTYPE html>\n' +
      '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="' + escapeXml(lang) + '" lang="' + escapeXml(lang) + '">\n' +
      '<head><meta charset="UTF-8"/><title>' + escapeXml(title) + '</title>' +
      '<link rel="stylesheet" type="text/css" href="styles.css"/></head>\n' +
      bodyTag + '\n<h1>' + escapeXml(title) + '</h1>\n' + body + '\n</body>\n</html>';
  }

  function buildNav(meta, chapters, navPoints, lang) {
    var lis = navPoints.map(function (np) {
      return '<li><a href="' + escapeXml(np.src) + '">' + escapeXml(np.title) + '</a></li>';
    }).join('\n');
    return '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<!DOCTYPE html>\n' +
      '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="' + escapeXml(lang) + '" lang="' + escapeXml(lang) + '">\n' +
      '<head><meta charset="UTF-8"/><title>Table of Contents</title></head>\n' +
      '<body><nav epub:type="toc" id="toc"><h1>' + escapeXml(meta.title) + '</h1><ol>\n' + lis + '\n</ol></nav></body>\n</html>';
  }

  function buildNcx(meta, navPoints) {
    var points = navPoints.map(function (np, i) {
      return '<navPoint id="' + escapeXml(np.id) + '" playOrder="' + (i + 1) + '">' +
        '<navLabel><text>' + escapeXml(np.title) + '</text></navLabel>' +
        '<content src="' + escapeXml(np.src) + '"/>' +
        '</navPoint>';
    }).join('\n');
    return '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">\n' +
      '<head><meta name="dtb:uid" content="' + escapeXml(meta.uid) + '"/></head>\n' +
      '<docTitle><text>' + escapeXml(meta.title) + '</text></docTitle>\n' +
      '<navMap>\n' + points + '\n</navMap>\n</ncx>';
  }

  function buildOpf(meta, manifest, spine, imageManifest, coverId, guide) {
    var items = manifest.map(function (it) {
      var props = it.props ? ' properties="' + it.props + '"' : '';
      return '    <item id="' + escapeXml(it.id) + '" href="' + escapeXml(it.href) + '" media-type="' + escapeXml(it.mediaType) + '"' + props + '/>';
    });
    imageManifest.forEach(function (im, i) {
      if (!im.write && !im.cover) return;
      items.push('    <item id="' + escapeXml(im.id) + '" href="' + escapeXml(im.href) + '" media-type="' + escapeXml(im.mediaType) + '"' +
        (im.cover ? ' properties="cover-image"' : '') + '/>');
    });
    var idrefs = spine.map(function (id) { return '    <itemref idref="' + escapeXml(id) + '"/>'; });
    var modified = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
    var creators = (meta.authors && meta.authors.length) ? meta.authors : (meta.author ? [meta.author] : []);
    var creatorsXml = creators.map(function (a) {
      return '    <dc:creator>' + escapeXml(a) + '</dc:creator>';
    }).join('\n');
    var md = '    <dc:identifier id="pub-id">' + escapeXml(meta.uid) + '</dc:identifier>\n' +
      '    <dc:title>' + escapeXml(meta.title) + '</dc:title>\n' +
      (creatorsXml ? creatorsXml + '\n' : '') +
      '    <dc:language>' + escapeXml(meta.lang) + '</dc:language>\n' +
      (meta.date ? '    <dc:date>' + escapeXml(meta.date) + '</dc:date>\n' : '    <dc:date>' + modified.slice(0, 10) + '</dc:date>\n') +
      '    <meta property="dcterms:modified">' + modified + '</meta>';
    if (coverId !== null && imageManifest[coverId]) {
      md += '\n    <meta name="cover" content="' + escapeXml(imageManifest[coverId].id) + '"/>';
    }
    var guideXml = '';
    if (guide && guide.length) {
      guideXml = '  <guide>\n' + guide.map(function (g) {
        return '    <reference type="' + escapeXml(g.type) + '" title="' + escapeXml(g.title) + '" href="' + escapeXml(g.href) + '"/>';
      }).join('\n') + '\n  </guide>\n';
    }
    return '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="pub-id" version="3.0" xml:lang="' + escapeXml(meta.lang) + '">\n' +
      '  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">\n' + md + '\n  </metadata>\n' +
      '  <manifest>\n' + items.join('\n') + '\n  </manifest>\n' +
      '  <spine toc="ncx">\n' + idrefs.join('\n') + '\n  </spine>\n' + guideXml +
      '</package>';
  }

  function chooseCoverId(binaries, coverId) {
    var keys = Object.keys(binaries);
    if (!keys.length) return null;
    if (coverId) {
      var wanted = String(coverId).replace(/^#/, '');
      try { wanted = decodeURIComponent(wanted); } catch (e) { /* keep */ }
      if (binaries[wanted]) return wanted;
      var base = wanted.split('/').pop();
      var byBase = keys.filter(function (k) {
        return k === base || k.split('/').pop() === base;
      })[0];
      if (byBase) return byBase;
      var lower = wanted.toLowerCase();
      var byIncludes = keys.filter(function (k) {
        var kl = k.toLowerCase();
        return kl === lower || kl.indexOf(lower) >= 0;
      })[0];
      if (byIncludes) return byIncludes;
    }
    var named = keys.filter(function (k) {
      return /(cover|oblozh|облож|обгортка|джакет)/i.test(k);
    })[0];
    if (named) return named;
    // Если обложка не помечена, часто это первая картинка книги.
    return keys[0];
  }

  // ---------------------------------------------------------------------
  // Главная функция
  // ---------------------------------------------------------------------
  // input: ArrayBuffer с данными FB2-файла; options: { sourceName }
  function convertFB2(input) {
    if (typeof JSZip === 'undefined') {
      return Promise.reject(new Error('JSZip is required to build EPUB'));
    }
    var text = decodeFB2(input);
    text = fixCommonXmlEntities(text);
    text = escapeInvalidXmlAmpersands(text);
    var parser = new DOMParser();
    var doc = parser.parseFromString(text, 'text/xml');
    if (doc.getElementsByTagNameNS('*', 'parsererror').length) {
      return Promise.reject(new Error('Invalid FB2 XML'));
    }

    // Метаданные
    var titleInfo = directChild(directChild(doc.documentElement, 'description'), 'title-info');
    var title = firstText(byTag(titleInfo, 'book-title')) || 'Untitled';
    // Несколько авторов: первый/средний/последний + nickname, каждый <author> — отдельный dc:creator.
    var authors = directChildren(titleInfo, 'author').map(function (authorEl) {
      return [
        firstText(directChildren(authorEl, 'first-name')),
        firstText(directChildren(authorEl, 'middle-name')),
        firstText(directChildren(authorEl, 'last-name')),
        firstText(directChildren(authorEl, 'nickname'))
      ].filter(Boolean).join(' ').trim();
    }).filter(Boolean);
    var author = authors.join(', ');
    var lang = firstText(byTag(titleInfo, 'lang')) || 'ru';
    var date = '';
    var dateEl = directChild(titleInfo, 'date');
    if (dateEl) date = attr(dateEl, 'value') || deepText(dateEl).trim();

    // Обложка
    var coverId = null;
    var coverEl = directChild(titleInfo, 'coverpage');
    if (coverEl) {
      var imgEl = directChild(coverEl, 'image');
      if (imgEl) {
        coverId = attr(imgEl, 'xlink:href').replace(/^#/, '');
        try { coverId = decodeURIComponent(coverId); } catch (e) { /* keep */ }
      }
    }

    // Бинарники: <binary id="" content-type="">base64</binary>
    var binaries = {};
    byTag(doc, 'binary').forEach(function (b) {
      var id = attr(b, 'id');
      if (!id) return;
      var mime = attr(b, 'content-type') || 'image/jpeg';
      var data = base64ToUint8(deepText(b));
      var ext = mimeToExt(mime);
      binaries[id] = { id: id, mime: mime, ext: ext, file: imageFileName(id, ext), data: data, isCover: false };
    });

    // Эвристики обложки: точный id из <coverpage> → basename/вхождение →
    // имя вроде cover/обложка → первая картинка.
    var chosenCover = chooseCoverId(binaries, coverId);
    if (chosenCover) binaries[chosenCover].isCover = true;

    var meta = {
      uid: 'urn:uuid:' + uuidv4(),
      title: title,
      authors: authors,
      author: author,
      lang: (lang || 'ru').toLowerCase(),
      date: date
    };

    return buildEpub(doc, binaries, meta).then(function (blob) {
      return {
        blob: blob,
        filename: slugify(title) + '.epub',
        title: title,
        author: author,
        authors: authors
      };
    });
  }

  root.FB2 = { convert: convertFB2, sniff: sniffEncoding };
})(typeof self !== 'undefined' ? self : this);