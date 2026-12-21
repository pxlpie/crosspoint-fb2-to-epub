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
    var raw = String(name || '').trim().toLowerCase();
    var x = raw.replace(/[^a-z0-9]/g, '');
    if (x === 'utf8') return 'utf-8';
    if (x === 'koi8r') return 'koi8-r';
    if (x === 'koi8u') return 'koi8-u';
    if (x === 'ibm866' || x === 'cp866' || x === 'dos866' || x === '866') return 'ibm866';
    var w = /^(?:windows|win|cp|ms)(125[0-8])$/.exec(x);
    if (w) return 'windows-' + w[1];
    var i = /^iso8859(9|1[0-6]|[1-8])$/.exec(x);
    if (i) return 'iso-8859-' + i[1];
    if (x === 'utf16le') return 'utf-16le';
    if (x === 'utf16be') return 'utf-16be';
    if (x === 'xmaccyrillic') return 'x-mac-cyrillic';
    if (x === 'macintosh') return 'macintosh';
    return raw || 'utf-8';
  }

  function sniffEncoding(bytes) {
    if (bytes.byteLength >= 2) {
      if (bytes[0] === 0xFF && bytes[1] === 0xFE) return 'utf-16le';
      if (bytes[0] === 0xFE && bytes[1] === 0xFF) return 'utf-16be';
      if (bytes.byteLength >= 4 && bytes[0] === 0x3C && bytes[1] === 0) return 'utf-16le';
      if (bytes.byteLength >= 4 && bytes[0] === 0 && bytes[1] === 0x3C) return 'utf-16be';
    }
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

  // Именованные HTML-сущности, которых нет в XML (встречаются в реальных FB2).
  // Неизвестные именованные сущности экранируются как текст, чтобы XML-парсер
  // не падал на всей книге из-за одной опечатки.
  var XML_ENTITY_MAP = {
    nbsp: 160, iexcl: 161, cent: 162, pound: 163, curren: 164, yen: 165,
    brvbar: 166, sect: 167, uml: 168, copy: 169, ordf: 170, laquo: 171,
    not: 172, shy: 173, reg: 174, macr: 175, deg: 176, plusmn: 177,
    sup2: 178, sup3: 179, acute: 180, micro: 181, para: 182, middot: 183,
    cedil: 184, sup1: 185, ordm: 186, raquo: 187, frac14: 188,
    frac12: 189, frac34: 190, iquest: 191, Agrave: 192, Aacute: 193,
    Acirc: 194, Atilde: 195, Auml: 196, Aring: 197, AElig: 198, Ccedil: 199,
    Egrave: 200, Eacute: 201, Ecirc: 202, Euml: 203, Igrave: 204,
    Iacute: 205, Icirc: 206, Iuml: 207, ETH: 208, Ntilde: 209, Ograve: 210,
    Oacute: 211, Ocirc: 212, Otilde: 213, Ouml: 214, times: 215,
    Oslash: 216, Ugrave: 217, Uacute: 218, Ucirc: 219, Uuml: 220,
    Yacute: 221, THORN: 222, szlig: 223, agrave: 224, aacute: 225,
    acirc: 226, atilde: 227, auml: 228, aring: 229, aelig: 230,
    ccedil: 231, egrave: 232, eacute: 233, ecirc: 234, euml: 235,
    igrave: 236, iacute: 237, icirc: 238, iuml: 239, eth: 240,
    ntilde: 241, ograve: 242, oacute: 243, ocirc: 244, otilde: 245,
    ouml: 246, divide: 247, oslash: 248, ugrave: 249, uacute: 250,
    ucirc: 251, uuml: 252, yacute: 253, thorn: 254, yuml: 255,
    OElig: 338, oelig: 339, Scaron: 352, scaron: 353, Yuml: 376,
    fnof: 402, circ: 710, tilde: 732, Alpha: 913, Beta: 914, Gamma: 915,
    Delta: 916, Epsilon: 917, Zeta: 918, Eta: 919, Theta: 920, Iota: 921,
    Kappa: 922, Lambda: 923, Mu: 924, Nu: 925, Xi: 926, Omicron: 927,
    Pi: 928, Rho: 929, Sigma: 931, Tau: 932, Upsilon: 933, Phi: 934,
    Chi: 935, Psi: 936, Omega: 937, alpha: 945, beta: 946, gamma: 947,
    delta: 948, epsilon: 949, zeta: 950, eta: 951, theta: 952, iota: 953,
    kappa: 954, lambda: 955, mu: 956, nu: 957, xi: 958, omicron: 959,
    pi: 960, rho: 961, sigmaf: 962, sigma: 963, tau: 964, upsilon: 965,
    phi: 966, chi: 967, psi: 968, omega: 969, thetasym: 977, upsih: 978,
    piv: 982, ensp: 8194, emsp: 8195, thinsp: 8201, zwnj: 8204, zwj: 8205,
    lrm: 8206, rlm: 8207, ndash: 8211, mdash: 8212, lsquo: 8216,
    rsquo: 8217, sbquo: 8218, ldquo: 8220, rdquo: 8221, bdquo: 8222,
    dagger: 8224, Dagger: 8225, bull: 8226, hellip: 8230, permil: 8240,
    prime: 8242, Prime: 8243, lsaquo: 8249, rsaquo: 8250, oline: 8254,
    frasl: 8260, euro: 8364, image: 8465, weierp: 8472, real: 8476,
    trade: 8482, alefsym: 8501, larr: 8592, uarr: 8593, rarr: 8594,
    darr: 8595, harr: 8596, crarr: 8629, lArr: 8656, uArr: 8657,
    rArr: 8658, dArr: 8659, hArr: 8660, forall: 8704, part: 8706,
    exist: 8707, empty: 8709, nabla: 8711, isin: 8712, notin: 8713,
    ni: 8715, prod: 8719, sum: 8721, minus: 8722, lowast: 8727,
    radic: 8730, prop: 8733, infin: 8734, ang: 8736, and: 8743, or: 8744,
    cap: 8745, cup: 8746, int: 8747, there4: 8756, sim: 8764,
    cong: 8773, asymp: 8776, ne: 8800, equiv: 8801, le: 8804, ge: 8805,
    sub: 8834, sup: 8835, nsub: 8836, sube: 8838, supe: 8839,
    oplus: 8853, otimes: 8855, perp: 8869, sdot: 8901, lceil: 8968,
    rceil: 8969, lfloor: 8970, rfloor: 8971, lang: 9001, rang: 9002,
    loz: 9674, spades: 9824, clubs: 9827, hearts: 9829, diams: 9830
  };
  function fixCommonXmlEntities(text) {
    return String(text).replace(/&([A-Za-z][A-Za-z0-9]+);/g, function (all, name) {
      if (name === 'amp' || name === 'lt' || name === 'gt' || name === 'quot' || name === 'apos') return all;
      if (XML_ENTITY_MAP[name] !== undefined) return '&#' + XML_ENTITY_MAP[name] + ';';
      return '&amp;' + name + ';';
    });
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

  // Тела примечаний/комментариев FB2: notes, comments, footnotes.
  function isNoteBodyName(name) {
    var n = String(name || '').toLowerCase();
    return n === 'notes' || n === 'comments' || n === 'footnotes';
  }

  // id всех элементов внутри тел примечаний (цели сносок).
  function collectNoteIds(doc) {
    var noteIds = new Set();
    byTag(doc, 'body').forEach(function (body) {
      if (!isNoteBodyName(attr(body, 'name'))) return;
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

  function normalizeW3CDTF(value) {
    var s = String(value || '').trim();
    if (!s) return '';
    if (!/^\d{4}(?:-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?)?(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?$/.test(s)) return '';
    var m = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?/.exec(s);
    if (m && m[3]) {
      var mon = Number(m[2]), day = Number(m[3]);
      var max = new Date(Number(m[1]), mon, 0).getDate();
      if (day < 1 || day > max) return '';
    }
    if (s.indexOf('T') > 0 && isNaN(Date.parse(s))) return '';
    return s;
  }

  function hash32(str, seed) {
    var h = seed >>> 0;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = (h + ((h << 6) >>> 0) + (h << 16)) >>> 0;
      h = (h * 2654435761) >>> 0;
    }
    return h >>> 0;
  }
  function hex8(n) { return ('00000000' + (n >>> 0).toString(16)).slice(-8); }
  function stableUid(seed) {
    var s = hex8(hash32(seed, 0x811c9dc5)) +
      hex8(hash32(seed, 0x9e3779b9)) +
      hex8(hash32(seed, 0x85ebca6b)) +
      hex8(hash32(seed, 0xc2b2ae35));
    var variant = ((parseInt(s.charAt(16), 16) & 3) | 8).toString(16);
    return 'urn:uuid:' + s.slice(0, 8) + '-' + s.slice(8, 12) + '-5' + s.slice(13, 16) +
      '-' + variant + s.slice(17, 20) + '-' + s.slice(20, 32);
  }

  function escapeXml(s) {
    return String(s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function normalizeMime(mime) {
    var m = String(mime || '').trim().toLowerCase();
    if (!m) return 'image/jpeg';
    if (m === 'image/jpg') return 'image/jpeg';
    return m;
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
    // Вложенное оглавление (только при включённой опции разбиения глав).
    this.tocEnabled = false;
    this.tocEntries = [];
    this.sectionNesting = 0;
    this.autoIdCounter = 0;
    this.usedIds = new Set();
    if (this.idMap && this.idMap.byOriginal && this.idMap.byOriginal.forEach) {
      this.idMap.byOriginal.forEach(function (v) { this.usedIds.add(v); }, this);
    }
  }

  Serializer.prototype.nextAutoId = function () {
    var id;
    do {
      id = 'fb2-toc-sec-' + (++this.autoIdCounter);
    } while (this.usedIds.has(id));
    this.usedIds.add(id);
    return id;
  };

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
            // Относительная ссылка на другой файл (без #) — не якорь:
            // оставляем как есть, иначе она ломает переход.
            href = rawHref;
          }
        }
        var id = attr(node, 'id');
        var mappedOwnId = id ? this.nodeId(node, id) : '';
        var iattr = id ? ' id="' + escapeXml(mappedOwnId) + '"' : '';
        if (noteTarget && !this.inNotes) {
          var refId = id ? mappedOwnId : this.makeRefId(noteTarget);
          if (!id) iattr = ' id="' + escapeXml(refId) + '"';
          var refList = this.noteRefs.get(noteTarget);
          if (!refList) { refList = []; this.noteRefs.set(noteTarget, refList); }
          if (refList.indexOf(refId) < 0) refList.push(refId);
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

  // Рекурсивный рендер дочерних блоков контейнера (epigraph, cite и т.п.).
  Serializer.prototype.blocks = function (node, level) {
    var out = '';
    for (var c = node.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 1) out += this.block(c, level);
      else if (c.nodeType === 3) out += escapeXml(c.nodeValue || '');
    }
    return out;
  };

  Serializer.prototype.cellInner = function (cell, level) {
    var blockRe = /^(p|subtitle|poem|cite|epigraph|empty-line|table|text-author)$/;
    var hasBlock = false;
    for (var c = cell.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 1 && blockRe.test(c.localName)) { hasBlock = true; break; }
    }
    if (!hasBlock) return this.inline(cell);
    var out = '';
    for (var c2 = cell.firstChild; c2; c2 = c2.nextSibling) {
      if (c2.nodeType === 1) {
        out += blockRe.test(c2.localName) ? this.block(c2, level) : this.inline(c2);
      } else if (c2.nodeType === 3) {
        out += escapeXml(c2.nodeValue || '');
      }
    }
    return out;
  };

  Serializer.prototype.tableRow = function (tr, level) {
    var cells = '';
    childElements(tr).forEach(function (c) {
      var tg = c.localName;
      if (tg !== 'td' && tg !== 'th') return;
      var attrs = '';
      var cid = attr(c, 'id');
      if (cid) attrs += ' id="' + escapeXml(this.nodeId(c, cid)) + '"';
      ['colspan', 'rowspan', 'align', 'valign'].forEach(function (a) {
        var v = attr(c, a);
        if (v) attrs += ' ' + a + '="' + escapeXml(v) + '"';
      });
      cells += '<' + tg + attrs + '>' + this.cellInner(c, level + 1) + '</' + tg + '>';
    }, this);
    return '<tr>' + cells + '</tr>';
  };

  Serializer.prototype.table = function (node, level, iattr) {
    var self = this;
    function renderRows(container) {
      var out = '';
      childElements(container).forEach(function (c) {
        var ln = c.localName;
        if (ln === 'tr') out += self.tableRow(c, level);
        else if (ln === 'thead' || ln === 'tbody' || ln === 'tfoot') {
          out += '<' + ln + '>' + renderRows(c) + '</' + ln + '>';
        }
      });
      return out;
    }
    return '<table' + (iattr || '') + '>' + renderRows(node) + '</table>';
  };

  Serializer.prototype.poem = function (node, level, iattr) {
    var out = '<div class="poem"' + (iattr || '') + '>';
    childElements(node).forEach(function (c) {
      var ln = c.localName;
      if (ln === 'title') {
        out += '<p class="poem-title">' + this.inline(c) + '</p>';
      } else if (ln === 'stanza') {
        out += '<div class="stanza">';
        childElements(c).forEach(function (sc) {
          var sl = sc.localName;
          if (sl === 'v') out += '<p class="verse">' + this.inline(sc) + '</p>';
          else if (sl === 'title') out += '<p class="poem-title">' + this.inline(sc) + '</p>';
          else if (sl === 'subtitle') out += '<p class="subtitle">' + this.inline(sc) + '</p>';
          else if (sl === 'text-author') out += '<p class="text-author">' + this.inline(sc) + '</p>';
          else out += this.block(sc, level + 1);
        }, this);
        out += '</div>';
      } else if (ln === 'text-author') {
        out += '<p class="text-author">' + this.inline(c) + '</p>';
      } else {
        out += this.block(c, level + 1);
      }
    }, this);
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
      case 'subtitle': {
        var sh = level <= 1 ? 2 : Math.min(h + 1, 6);
        return '<h' + sh + iattr + '>' + this.inline(node) + '</h' + sh + '>';
      }
      case 'p': return '<p' + iattr + '>' + this.inline(node) + '</p>';
      case 'epigraph':
        return '<blockquote' + iattr + '>' + this.blocks(node, level + 1) + '</blockquote>';
      case 'cite':
        return '<blockquote' + iattr + '>' + this.blocks(node, level + 1) + '</blockquote>';
      case 'poem': return this.poem(node, level, iattr);
      case 'empty-line': return '<p class="empty-line"' + iattr + '>&#160;</p>';
      case 'date': {
        var dInner = this.inline(node);
        if (!dInner.trim()) return '';
        return '<p class="date"' + iattr + '><em>' + dInner + '</em></p>';
      }
      case 'image': {
        var href = attr(node, 'xlink:href').replace(/^#/, '');
        var img = this.binaries[href];
        if (!img) return '';
        var blockAlt = attr(node, 'alt') || attr(node, 'title') || '';
        return '<p' + iattr + '><img alt="' + escapeXml(blockAlt) + '" src="images/' + escapeXml(img.file) + '"/></p>';
      }
      case 'table': return this.table(node, level, iattr);
      case 'text-author': return '<p class="text-author"' + iattr + '>' + this.inline(node) + '</p>';
      case 'section': {
        var sid = id;
        if (!sid && this.tocEnabled && !this.inNotes) sid = this.nextAutoId();
        var prevNest = this.sectionNesting || 0;
        var depth = prevNest + 1;
        if (this.tocEnabled && !this.inNotes && this.tocEntries) {
          var tEl = directChild(node, 'title');
          var tText = tEl ? deepText(tEl).replace(/\s+/g, ' ').trim() : '';
          if (tText) this.tocEntries.push({ title: tText, id: sid, depth: depth });
        }
        this.sectionNesting = depth;
        var inner2 = '';
        for (var c = node.firstChild; c; c = c.nextSibling) {
          if (c.nodeType === 1) inner2 += this.block(c, level + 1);
        }
        this.sectionNesting = prevNest;
        var cls2 = this.inNotes ? 'fb2-section note-section' : 'fb2-section';
        if (sid || this.inNotes) {
          return '<div class="' + cls2 + '"' + (sid ? ' id="' + escapeXml(sid) + '"' : '') + '>' +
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
      var list = refs.get(noteId);
      var refId = Array.isArray(list) ? list[0] : list;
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
  // Разбиение XHTML-главы на части по границам блочных элементов
  // ---------------------------------------------------------------------
  function isVoidHtmlTag(tag) {
    return tag === 'img' || tag === 'br' || tag === 'hr' || tag === 'meta' ||
      tag === 'link' || tag === 'input' || tag === 'col' || tag === 'source';
  }

  // Разбирает HTML-фрагмент на последовательность узлов верхнего уровня.
  function parseHtmlNodes(html) {
    var nodes = [], i = 0, n = html.length;
    while (i < n) {
      if (html.charAt(i) !== '<') {
        var j = html.indexOf('<', i);
        if (j < 0) j = n;
        nodes.push(html.slice(i, j));
        i = j;
        continue;
      }
      if (html.substr(i, 4) === '<!--') {
        var ce = html.indexOf('-->', i + 4);
        var ceEnd = ce < 0 ? n : ce + 3;
        nodes.push(html.slice(i, ceEnd));
        i = ceEnd;
        continue;
      }
      var j2 = i + 1, quote = '';
      while (j2 < n) {
        var ch = html.charAt(j2);
        if (quote) {
          if (ch === quote) quote = '';
        } else if (ch === '"' || ch === "'") {
          quote = ch;
        } else if (ch === '>') {
          break;
        }
        j2++;
      }
      if (j2 >= n) { nodes.push(html.slice(i)); break; }
      var tagText = html.slice(i, j2 + 1);
      if (tagText.charAt(1) === '/') { nodes.push(tagText); i = j2 + 1; continue; }
      var om = /^<([A-Za-z][\w:-]*)/.exec(tagText);
      if (!om) { nodes.push(tagText); i = j2 + 1; continue; }
      var tag = om[1].toLowerCase();
      if (/\/\s*>$/.test(tagText) || isVoidHtmlTag(tag)) {
        nodes.push(tagText);
        i = j2 + 1;
        continue;
      }
      var depth = 1, k = j2 + 1;
      while (k < n && depth > 0) {
        var lt = html.indexOf('<', k);
        if (lt < 0) { k = n; break; }
        if (html.substr(lt, 4) === '<!--') {
          var cend = html.indexOf('-->', lt + 4);
          k = cend < 0 ? n : cend + 3;
          continue;
        }
        var gt = lt + 1, q2 = '';
        while (gt < n) {
          var c2 = html.charAt(gt);
          if (q2) { if (c2 === q2) q2 = ''; }
          else if (c2 === '"' || c2 === "'") q2 = c2;
          else if (c2 === '>') break;
          gt++;
        }
        if (gt >= n) { k = n; break; }
        var t2 = html.slice(lt, gt + 1);
        if (t2.charAt(1) === '/') {
          var cm = /^<\/([A-Za-z][\w:-]*)/.exec(t2);
          if (cm && cm[1].toLowerCase() === tag) {
            depth--;
            if (depth === 0) { k = gt + 1; break; }
          }
        } else if (t2.charAt(1) !== '!' && t2.charAt(1) !== '?') {
          var om2 = /^<([A-Za-z][\w:-]*)/.exec(t2);
          if (om2) {
            var tn = om2[1].toLowerCase();
            if (tn === tag && !/\/\s*>$/.test(t2) && !isVoidHtmlTag(tn)) depth++;
          }
        }
        k = gt + 1;
      }
      if (depth !== 0) { nodes.push(html.slice(i)); break; }
      nodes.push(html.slice(i, k));
      i = k;
    }
    return nodes;
  }

  function openCloseHtmlNode(node) {
    if (typeof node !== 'string' || node.charAt(0) !== '<') return null;
    var gt = node.indexOf('>');
    if (gt < 0) return null;
    var m = /^<([A-Za-z][\w:-]*)/.exec(node.slice(0, gt + 1));
    if (!m) return null;
    var tag = m[1];
    var closeRe = new RegExp('</' + tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*>$', 'i');
    var cm = closeRe.exec(node);
    if (!cm) return null;
    return {
      tag: tag,
      openTag: node.slice(0, gt + 1),
      closeTag: node.slice(node.length - cm[0].length),
      inner: node.slice(gt + 1, node.length - cm[0].length)
    };
  }

  function stripHtmlId(openTag) {
    return openTag.replace(/\s+id\s*=\s*(?:"[^"]*"|'[^']*')/i, '');
  }

  var _utf8Encoder = null;
  function utf8ByteLength(s) {
    s = String(s == null ? '' : s);
    if (typeof TextEncoder !== 'undefined') {
      if (!_utf8Encoder) _utf8Encoder = new TextEncoder();
      return _utf8Encoder.encode(s).length;
    }
    return unescape(encodeURIComponent(s)).length;
  }

  function isAtomicBlockHtml(parts) {
    var tag = parts.tag.toLowerCase();
    if (tag === 'p' || tag === 'table' || tag === 'h1' || tag === 'h2' ||
        tag === 'h3' || tag === 'h4' || tag === 'h5' || tag === 'h6' ||
        tag === 'blockquote' || tag === 'pre') return true;
    // Стихотворный блок (.poem) и его строфы не рвём между частями.
    if (tag === 'div' && /class\s*=\s*["'][^"']*\bpoem\b/.test(parts.openTag)) return true;
    if (tag === 'div' && /class\s*=\s*["'][^"']*\bstanza\b/.test(parts.openTag)) return true;
    return false;
  }

  function splitHtmlNode(node, maxBytes) {
    if (typeof node !== 'string' || utf8ByteLength(node) <= maxBytes) return [node];
    if (node.charAt(0) !== '<') return [node];
    var parts = openCloseHtmlNode(node);
    if (!parts || isVoidHtmlTag(parts.tag.toLowerCase())) return [node];
    if (isAtomicBlockHtml(parts)) return [node];
    var overhead = utf8ByteLength(parts.openTag) + utf8ByteLength(parts.closeTag);
    var innerLimit = maxBytes - overhead;
    if (innerLimit <= 0) return [node];
    var children = parseHtmlNodes(parts.inner);
    var chunks = splitHtmlSequence(children, innerLimit);
    if (chunks.length <= 1) return [node];
    var out = [];
    for (var i = 0; i < chunks.length; i++) {
      var open = i === 0 ? parts.openTag : stripHtmlId(parts.openTag);
      out.push(open + chunks[i] + parts.closeTag);
    }
    return out;
  }

  function splitHtmlSequence(nodes, maxBytes) {
    var units = [];
    nodes.forEach(function (node) {
      if (typeof node === 'string' && node.charAt(0) === '<' && utf8ByteLength(node) > maxBytes) {
        var pieces = splitHtmlNode(node, maxBytes);
        for (var p = 0; p < pieces.length; p++) units.push(pieces[p]);
      } else {
        units.push(node);
      }
    });
    var chunks = [], cur = [], curLen = 0;
    units.forEach(function (u) {
      var len = utf8ByteLength(u);
      if (cur.length && curLen + len > maxBytes) {
        chunks.push(cur.join(''));
        cur = [];
        curLen = 0;
      }
      cur.push(u);
      curLen += len;
    });
    if (cur.length) chunks.push(cur.join(''));
    return chunks;
  }

  function splitHtmlBlocks(html, maxBytes) {
    html = String(html == null ? '' : html);
    if (!(maxBytes > 0)) return [html];
    var nodes = parseHtmlNodes(html);
    if (!nodes.length) return [html];
    var chunks = splitHtmlSequence(nodes, maxBytes);
    return chunks.length ? chunks : [html];
  }

  // ---------------------------------------------------------------------
  // Сборка EPUB
  // ---------------------------------------------------------------------
  function buildEpub(doc, binaries, meta, options) {
    var opts = options || {};
    var splitEnabled = opts.splitLargeChapters === true || opts.splitLargeChapters === 1;
    var maxChapterKb = Number(opts.maxChapterKb);
    if (!(maxChapterKb > 0)) maxChapterKb = 100;
    var maxChapterBytes = maxChapterKb * 1024;

    var zip = new JSZip();
    var warnings = [];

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
      '.empty-line { text-indent: 0; }',
      'blockquote { margin: .8em 1.2em; border-left: 2px solid #bbb; padding-left: .6em; font-style: italic; }',
      'blockquote p { text-indent: 0; }',
      '.poem { margin: .8em 0; } .poem-title, .poem .text-author, p.subtitle { text-align: center; font-style: italic; text-indent: 0; }',
      '.verse { text-indent: 0; }',
      '.text-author { text-align: right; text-indent: 0; font-style: italic; }',
      '.date { text-align: right; text-indent: 0; font-style: italic; }',
      '.chapter-kicker { text-align: center; text-indent: 0; font-size: .9em; letter-spacing: .08em; margin: .2em 0 .1em; }',
      '.chapter-heading-image { text-align: center; text-indent: 0; margin: .4em 0 .2em; }',
      '.chapter-heading-image img { max-width: 100%; height: auto; }',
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
      '.broken-link { text-decoration: underline dotted; }',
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
    serializer.tocEnabled = false;
    var chapters = [];
    var bodies = byTag(doc, 'body');
    var mainBodies = bodies.filter(function (b) { return !isNoteBodyName(attr(b, 'name')); });
    var notesBodies = bodies.filter(function (b) { return isNoteBodyName(attr(b, 'name')); });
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

    function imageIdOf(el) {
      var href = attr(el, 'xlink:href');
      if (!href) href = attr(el, 'href');
      return String(href || '').replace(/^#/, '');
    }
    function imageAltOf(el) {
      return attr(el, 'alt') || attr(el, 'title') || '';
    }
    function imageSizeOf(data) {
      if (!data || data.length < 10) return null;
      if (data[0] === 0x42 && data[1] === 0x4d && data.length >= 26) {
        var bw = ((data[18] | (data[19] << 8) | (data[20] << 16) | (data[21] << 24)) >>> 0);
        var bh = (data[22] | (data[23] << 8) | (data[24] << 16) | (data[25] << 24)) | 0;
        return { w: bw, h: Math.abs(bh) };
      }
      if (data.length >= 30 && data[0] === 0x52 && data[1] === 0x49 && data[2] === 0x46 && data[3] === 0x46 &&
          data[8] === 0x57 && data[9] === 0x45 && data[10] === 0x42 && data[11] === 0x50) {
        var chunk = String.fromCharCode(data[12], data[13], data[14], data[15]);
        if (chunk === 'VP8X') {
          return { w: 1 + (data[24] | (data[25] << 8) | (data[26] << 16)),
                   h: 1 + (data[27] | (data[28] << 8) | (data[29] << 16)) };
        }
        if (chunk === 'VP8 ' && data[23] === 0x9d && data[24] === 0x01 && data[25] === 0x2a) {
          return { w: (data[26] | (data[27] << 8)) & 0x3fff,
                   h: (data[28] | (data[29] << 8)) & 0x3fff };
        }
        if (chunk === 'VP8L' && data[20] === 0x2f) {
          var bits = (data[21] | (data[22] << 8) | (data[23] << 16) | (data[24] << 24)) >>> 0;
          return { w: (bits & 0x3fff) + 1, h: ((bits >>> 14) & 0x3fff) + 1 };
        }
      }
      if (data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) {
        if (data.length < 24) return null;
        var w = ((data[16] << 24) | (data[17] << 16) | (data[18] << 8) | data[19]) >>> 0;
        var h = ((data[20] << 24) | (data[21] << 16) | (data[22] << 8) | data[23]) >>> 0;
        return { w: w, h: h };
      }
      if (data[0] === 0x47 && data[1] === 0x49 && data[2] === 0x46) {
        var gw = data[6] | (data[7] << 8);
        var gh = data[8] | (data[9] << 8);
        return { w: gw, h: gh };
      }
      if (data[0] === 0xFF && data[1] === 0xD8) {
        var i = 2;
        while (i + 9 < data.length) {
          if (data[i] !== 0xFF) { i++; continue; }
          var marker = data[i + 1];
          if (marker === 0xD8 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) { i += 2; continue; }
          var len = (data[i + 2] << 8) | data[i + 3];
          if (marker >= 0xC0 && marker <= 0xCF && marker !== 0xC4 && marker !== 0xC8 && marker !== 0xCC) {
            var jh = (data[i + 5] << 8) | data[i + 6];
            var jw = (data[i + 7] << 8) | data[i + 8];
            return { w: jw, h: jh };
          }
          if (len < 2) break;
          i += 2 + len;
        }
      }
      return null;
    }
    function isHeadingImageId(id) {
      var b = binaries[id];
      if (!b) return false;
      var sz = imageSizeOf(b.data);
      if (!sz || !sz.w || !sz.h) return false;
      // Заголовок-картинка: широкая и невысокая (как «ГЛАВА 1» 400×38).
      return sz.w >= 200 && sz.h <= 160 && (sz.w / sz.h) >= 4;
    }
    function headingImageHtml(imgId, alt) {
      var b = binaries[imgId];
      if (!b) return '';
      return '<h1 class="chapter-heading-image"><img alt="' + escapeXml(alt || '') +
        '" src="images/' + escapeXml(b.file) + '"/></h1>';
    }
    function normHeading(s) {
      var x = String(s || '').toLowerCase().replace(/ё/g, 'е');
      try { return x.replace(/[^\p{L}\p{N}]+/gu, ''); }
      catch (e) { return x.replace(/[^a-z0-9а-я]+/gi, ''); }
    }
    function titleInfo(sec) {
      var t = directChild(sec, 'title');
      if (!t) return { text: '', imageId: '', alt: '', titleImageId: '', titleImageAlt: '' };
      var text = deepText(t).replace(/\s+/g, ' ').trim();
      var imgs = byTag(t, 'image');
      var imgId = '', imgAlt = '';
      if (imgs.length) {
        imgId = imageIdOf(imgs[0]);
        if (!binaries[imgId]) imgId = '';
        else imgAlt = imageAltOf(imgs[0]);
      }
      if (text) return { text: text, imageId: '', alt: '', titleImageId: imgId, titleImageAlt: imgAlt };
      if (imgId) return { text: '', imageId: imgId, alt: imgAlt, titleImageId: '', titleImageAlt: '' };
      return { text: '', imageId: '', alt: '', titleImageId: '', titleImageAlt: '' };
    }
    function hasOwnTitle(sec) {
      var ti = titleInfo(sec);
      return !!(ti.text || ti.imageId);
    }
    function isStrongHeadingImageId(id) {
      var b = binaries[id];
      if (!b) return false;
      var sz = imageSizeOf(b.data);
      return !!(sz && sz.w >= 300 && sz.h <= 70 && sz.h > 0 && (sz.w / sz.h) >= 8);
    }
    function hasOwnChapterContent(node) {
      for (var c = node.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === 3) {
          if (String(c.nodeValue || '').trim()) return true;
          continue;
        }
        if (c.nodeType !== 1) continue;
        var tag = c.localName;
        if (tag === 'title' || tag === 'empty-line') continue;
        if (tag === 'section') {
          if (hasOwnTitle(c)) continue; // отдельная глава-подглава
          if (hasOwnChapterContent(c)) return true;
          continue;
        }
        return true;
      }
      return false;
    }
    function hasTitledChild(node) {
      for (var c = node.firstChild; c; c = c.nextSibling) {
        if (c.nodeType !== 1) continue;
        if (c.localName !== 'section') continue;
        if (hasOwnTitle(c)) return true;
        if (hasTitledChild(c)) return true;
      }
      return false;
    }
    function ensureSectionId(sec, assignAuto) {
      var sid = attr(sec, 'id');
      if (sid) return serializer.nodeId(sec, sid);
      if (assignAuto) return serializer.nextAutoId();
      return '';
    }
    function bodyHasText(node) {
      for (var c = node.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === 3) {
          if (String(c.nodeValue || '').trim()) return true;
          continue;
        }
        if (c.nodeType !== 1) continue;
        if (c.localName === 'title') continue;
        if (c.localName === 'section' && hasOwnTitle(c)) continue;
        if (bodyHasText(c)) return true;
      }
      return false;
    }
    function adjacentEmptyLines(node) {
      var out = [];
      function take(sib, dir) {
        var p = sib;
        while (p) {
          if (p.nodeType === 3 && !String(p.nodeValue || '').trim()) { p = dir === 'prev' ? p.previousSibling : p.nextSibling; continue; }
          if (p.nodeType === 1 && p.localName === 'empty-line') {
            out.push(p);
            p = dir === 'prev' ? p.previousSibling : p.nextSibling;
            continue;
          }
          break;
        }
      }
      take(node.previousSibling, 'prev');
      take(node.nextSibling, 'next');
      return out;
    }
    function findLeadingHeadingImage(sec) {
      var found = null;
      function walk(node, insideUntitled) {
        for (var c = node.firstChild; c; c = c.nextSibling) {
          if (c.nodeType === 3) {
            if (String(c.nodeValue || '').trim()) return 'stop';
            continue;
          }
          if (c.nodeType !== 1) continue;
          var tag = c.localName;
          if (tag === 'title' || tag === 'empty-line') continue;
          if (tag === 'section') {
            if (hasOwnTitle(c)) return 'stop'; // содержимое подглавы-главы
            var r = walk(c, true);
            if (r !== 'none') return r;
            continue;
          }
          if (tag === 'image') {
            var id = imageIdOf(c);
            if (isHeadingImageId(id)) { found = { skipNode: c, imgId: id, alt: imageAltOf(c), adjacent: adjacentEmptyLines(c), insideUntitled: insideUntitled }; return 'found'; }
            return 'stop';
          }
          if (tag === 'p') {
            var els = childElements(c);
            if (els.length === 1 && els[0].localName === 'image' && !deepText(c).trim()) {
              var pid = imageIdOf(els[0]);
              if (isHeadingImageId(pid)) { found = { skipNode: c, imgId: pid, alt: imageAltOf(els[0]), adjacent: adjacentEmptyLines(c), insideUntitled: insideUntitled }; return 'found'; }
            }
            return 'stop';
          }
          // Любой другой блок (стихи, цитата, таблица, текст) — уже содержимое.
          return 'stop';
        }
        return 'none';
      }
      walk(sec, false);
      return found;
    }

    // Рендер содержимого секции (без её заголовка): вложенные <section> с
    // заголовком становятся отдельными главами (preorder), а без заголовка —
    // остаются в текущей главе в обёртке fb2-section. skipSet — узлы, которые
    // уже выведены как заголовок-картинка и не должны повторяться в теле.
    function renderSectionContent(container, domLevel, chapterDepth, skipSet, state) {
      var out = '';
      for (var c = container.firstChild; c; c = c.nextSibling) {
        if (c.nodeType !== 1) continue;
        if (skipSet && skipSet.has(c)) continue;
        if (c.localName === 'title') continue; // заголовок главы выводит wrapChapter
        if (c.localName === 'section') {
          if (hasOwnTitle(c)) {
            buildSectionChapter(c, chapterDepth + 1, '');
          } else {
            var sid = ensureSectionId(c, true);
            var inner = renderSectionContent(c, domLevel + 1, chapterDepth, skipSet, state);
            if (sid) out += '<div class="fb2-section" id="' + escapeXml(sid) + '">' + inner + '</div>';
            else out += inner;
          }
          continue;
        }
        if (c.localName === 'empty-line' && state && state.atStart) continue;
        if (state) state.atStart = false;
        out += serializer.block(c, domLevel);
      }
      return out;
    }

    var autoChapterCounter = 0;
    var pendingKicker = null;
    function buildSectionChapter(sec, depth, fallbackTitle, opts) {
      opts = opts || {};
      var ti = titleInfo(sec);
      var leading = findLeadingHeadingImage(sec);
      var headingAlt = (leading && leading.alt) || '';
      var borrowLeading = false;
      if (leading && leading.imgId) {
        if (ti.text) {
          // Текстовый заголовок не подменяем случайной широкой картинкой:
          // только при совпадении alt/title с текстом заголовка.
          if (headingAlt) borrowLeading = normHeading(headingAlt) === normHeading(ti.text);
          else if (leading.insideUntitled) borrowLeading = isStrongHeadingImageId(leading.imgId);
        } else {
          borrowLeading = true;
        }
      }
      var borrowedImage = ti.imageId || (borrowLeading ? leading.imgId : '');
      var alt = ti.imageId ? ti.alt : (borrowLeading ? headingAlt : '');
      var ownContent = hasOwnChapterContent(sec);
      var childChapters = hasTitledChild(sec);
      // Контейнер («ПРОЛОГ», «КНИГА I»): только заголовок и озаглавленные
      // подсекции — не создаём пустую spine-страницу, оставляем группу в TOC.
      if (ti.text && !ownContent && childChapters) {
        var group = { title: ti.text, html: '', depth: depth, isGroup: true, noHeading: true, notes: false, annotation: false };
        chapters.push(group);
        var prevKicker = pendingKicker;
        pendingKicker = { text: ti.text, used: false };
        renderSectionContent(sec, 1, depth, null, { atStart: true });
        pendingKicker = prevKicker;
        return group;
      }
      // Служебная/титульная секция без заголовка: не даём искусственный
      // «Глава N» и не добавляем в TOC, содержимое остаётся страницей книги.
      var frontMatter = opts.service || (!ti.text && !ti.imageId && !borrowedImage && !childChapters && !bodyHasText(sec));
      if (frontMatter) {
        var chf = { title: (meta && meta.title) ? meta.title : 'Book', html: '', depth: depth, noToc: true, noHeading: true, notes: false, annotation: false };
        chapters.push(chf);
        var frontBody = renderSectionContent(sec, 1, depth, null, { atStart: true });
        if (!String(frontBody || '').trim() && childChapters) {
          var pos = chapters.indexOf(chf);
          if (pos >= 0) chapters.splice(pos, 1);
          return null;
        }
        chf.html = frontBody;
        return chf;
      }
      var title = ti.text || alt || fallbackTitle || '';
      if (!title && borrowedImage) title = alt || ('Глава ' + (++autoChapterCounter));
      if (!title) title = fallbackTitle || ('Глава ' + (++autoChapterCounter));
      var sid = ensureSectionId(sec, depth > 0);
      var ch = { title: title, html: '', depth: depth, notes: false, annotation: false };
      // Название контейнера («КНИГА I») выводим надзаголовком на первой
      // дочерней главе, чтобы в TOC и в футере оставалось имя самой главы.
      if (pendingKicker && !pendingKicker.used) { ch.kicker = pendingKicker.text; pendingKicker.used = true; }
      var skipSet = null;
      if (borrowLeading && leading) {
        skipSet = new Set();
        skipSet.add(leading.skipNode);
        if (leading.adjacent) leading.adjacent.forEach(function (n) { skipSet.add(n); });
      }
      ch.headingHtml = borrowedImage ? headingImageHtml(borrowedImage, alt || title) : '';
      chapters.push(ch);
      var body = renderSectionContent(sec, 1, depth, skipSet, { atStart: true });
      if (sid) ch.html = '<div class="fb2-section" id="' + escapeXml(sid) + '">' + body + '</div>';
      else ch.html = body;
      return ch;
    }

    function renderChapterHtml(node, collectToc) {
      serializer.tocEntries = [];
      serializer.sectionNesting = 0;
      serializer.tocEnabled = !!collectToc;
      var html = serializer.sectionBody(node);
      var entries = serializer.tocEntries || [];
      serializer.tocEnabled = false;
      serializer.tocEntries = [];
      return { html: html, tocEntries: entries };
    }

    function pushBodySections(body, baseTitle, startIndex) {
      var sections = directChildren(body, 'section');
      if (!sections.length) {
        var r0 = renderChapterHtml(body, false);
        chapters.push({ title: baseTitle || '', html: r0.html, depth: 0, notes: false, annotation: false });
        return 1;
      }
      var hasTitled = sections.some(function (s) { return hasOwnTitle(s); });
      var seenTitled = false;
      var n = 0;
      sections.forEach(function (sec) {
        var titled = hasOwnTitle(sec);
        var service = !titled && hasTitled && !seenTitled;
        if (titled) seenTitled = true;
        buildSectionChapter(sec, 0, baseTitle || '', { service: service });
        n++;
      });
      return n;
    }

    var idx = 0;
    mainBodies.forEach(function (body) { idx += pushBodySections(body, null, idx); });
    serializer.inNotes = true;
    serializer.tocEnabled = false;
    var notesRu = /^ru/i.test(meta.lang || '');
    notesBodies.forEach(function (body) {
      // каждое тело примечаний/комментариев — отдельная глава (с сохранением id-якорей)
      var nm = String(attr(body, 'name') || '').toLowerCase();
      var fallbackLabel = nm === 'comments'
        ? (notesRu ? 'Комментарии' : 'Comments')
        : (nm === 'footnotes' ? (notesRu ? 'Примечания' : 'Footnotes') : (notesRu ? 'Примечания' : 'Notes'));
      var label = headingOf(body) || fallbackLabel;
      chapters.push({ title: label, html: serializer.sectionBody(body), depth: 0, notes: true });
      idx++;
    });
    serializer.inNotes = false;
    serializer.tocEnabled = false;

    if (!chapters.length) {
      var whole = doc.documentElement;
      var rw = renderChapterHtml(whole, false);
      chapters.push({ title: (meta.title || 'Book').trim(), html: rw.html, depth: 0, notes: false });
    }

    // Аннотация (<annotation>) — отдельной главой в начале книги.
    var titleInfoEl = directChild(directChild(doc.documentElement, 'description'), 'title-info');
    var annotationEl = directChild(titleInfoEl, 'annotation');
    if (annotationEl) {
      serializer.tocEnabled = false;
      var annHtml = '';
      for (var an = annotationEl.firstChild; an; an = an.nextSibling) {
        if (an.nodeType === 1) annHtml += serializer.block(an, 1);
      }
      if (annHtml) {
        var annTitle = /^ru/i.test(meta.lang) ? 'Аннотация' : 'Annotation';
        chapters.unshift({ title: annTitle, html: annHtml, depth: 0, annotation: true });
      }
    }

    // Обратные ссылки из примечаний — после того как собраны все главы и
    // зарегистрированы id ссылок-источников (включая аннотацию).
    chapters.forEach(function (ch) {
      if (ch.html && ch.html.indexOf('\u0000NOTE_BACK:') >= 0) ch.html = serializer.replaceBacklinks(ch.html);
    });

    // Дробление больших глав на части (опция; по умолчанию выкл).
    // Оно не связано с оглавлением: TOC строится по исходным главам/
    // подглавам, а части остаются только в spine и не добавляют TOC-пунктов.
    var fileEntries = [];
    chapters.forEach(function (ch, ci) {
      if (ch.isGroup) { ch.parts = []; ch.file = ''; return; }
      var htmls = splitEnabled ? splitHtmlBlocks(ch.html, maxChapterBytes) : [ch.html];
      ch.parts = [];
      htmls.forEach(function (h, pi) {
        var ent = { html: h, chapter: ch, chapterIndex: ci, partIndex: pi, file: '' };
        fileEntries.push(ent);
        ch.parts.push(ent);
      });
    });
    fileEntries.forEach(function (ent, k) {
      ent.file = 'chapter-' + (k + 1) + '.xhtml';
    });
    chapters.forEach(function (ch) {
      if (!ch.isGroup) ch.file = ch.parts.length ? ch.parts[0].file : '';
    });

    // --- Кросс-главные якоря: href="#id" → "chapter-N.xhtml#id" ----------
    var idToFile = {};
    fileEntries.forEach(function (ent) {
      var re = /id="([^"]+)"/g, m;
      while ((m = re.exec(ent.html))) {
        if (!(m[1] in idToFile)) idToFile[m[1]] = ent.file;
      }
    });
    fileEntries.forEach(function (ent) {
      var own = ent.file;
      ent.html = ent.html.replace(/href="#([^"]+)"/g, function (all, id) {
        var f = idToFile[id];
        return f && f !== own ? 'href="' + f + '#' + id + '"' : all;
      });
    });
    // Битые внутренние ссылки: цели нет ни в одной главе — снимаем href
    // (иначе переход в никуда), сохраняем текст и id, пишем предупреждение.
    fileEntries.forEach(function (ent) {
      ent.html = ent.html.replace(/<a\b([^>]*?\bhref="#([^"]+)"[^>]*)>([\s\S]*?)<\/a>/g, function (all, attrs, id, inner) {
        if (idToFile[id]) return all;
        warnings.push('link #' + id);
        var idm = /\bid="([^"]*)"/.exec(attrs);
        return '<span class="broken-link"' + (idm ? ' id="' + idm[1] + '"' : '') + '>' + inner + '</span>';
      });
    });

    // --- Вложенное оглавление: каждый пункт = отдельная глава/подглава ---
    function buildTocTree() {
      var roots = [], stack = [];
      chapters.forEach(function (ch) {
        var depth = ch.depth || 0;
        if (!ch.title || ch.noToc) {
          while (stack.length && stack[stack.length - 1].depth >= depth) stack.pop();
          return;
        }
        var node = { title: ch.title, src: ch.file || '', group: !!ch.isGroup, children: [] };
        while (stack.length && stack[stack.length - 1].depth >= depth) stack.pop();
        if (stack.length) stack[stack.length - 1].node.children.push(node);
        else roots.push(node);
        stack.push({ depth: depth, node: node });
      });
      function fillGroupSrc(node) {
        if (node.src) return node.src;
        for (var i = 0; i < node.children.length; i++) {
          var f = fillGroupSrc(node.children[i]);
          if (f) { node.src = f; return f; }
        }
        return '';
      }
      roots.forEach(fillGroupSrc);
      return roots;
    }
    var tocNodes = buildTocTree();

    // --- Запись глав ----------------------------------------------------
    var manifest = [{ id: 'css', href: 'styles.css', mediaType: 'text/css' }];
    var spine = [];

    fileEntries.forEach(function (ent, k) {
      var ch = ent.chapter;
      var fid = 'ch' + (k + 1);
      var fname = ent.file;
      var wrapOpts = {
        notes: !!ch.notes,
        noHeading: ent.partIndex > 0 || !!ch.noHeading
      };
      if (ent.partIndex === 0 && ch.kicker) wrapOpts.kicker = ch.kicker;
      if (ent.partIndex === 0 && ch.headingHtml) wrapOpts.headingHtml = ch.headingHtml;
      oebps.file(fname, wrapChapter(ch.title, ent.html, meta.lang, wrapOpts));
      manifest.push({ id: fid, href: fname, mediaType: 'application/xhtml+xml' });
      spine.push(fid);
    });

    // Картинки: пишем бинарники, которые встречаются в html глав, и обложку.
    var imageManifest = [];
    var coverId = null;
    var usedImageItemIds = {};
    Object.keys(binaries).forEach(function (bid) {
      var b = binaries[bid];
      var fname = 'images/' + b.file;
      var used = false;
      fileEntries.forEach(function (ent) {
        if (ent.html.indexOf('images/' + b.file) >= 0) used = true;
        if (ent.partIndex === 0 && ent.chapter && ent.chapter.headingHtml &&
            ent.chapter.headingHtml.indexOf('images/' + b.file) >= 0) used = true;
      });
      used = used || !!b.isCover;
      if (used) oebps.file(fname, b.data);
      if (b.isCover) coverId = imageManifest.length;
      var itemId = sanitizeIdCandidate('img_' + bid) || ('img_' + (imageManifest.length + 1));
      var baseItemId = itemId, n = 1;
      while (usedImageItemIds[itemId]) itemId = baseItemId + '_' + (n++);
      usedImageItemIds[itemId] = true;
      imageManifest.push({ id: itemId, href: fname, mediaType: b.mime, cover: !!b.isCover, write: used });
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
    oebps.file('nav.xhtml', buildNav(meta, tocNodes, meta.lang));
    manifest.push({ id: 'nav', href: 'nav.xhtml', mediaType: 'application/xhtml+xml', props: 'nav' });

    // toc.ncx (EPUB 2)
    oebps.file('toc.ncx', buildNcx(meta, tocNodes));
    manifest.push({ id: 'ncx', href: 'toc.ncx', mediaType: 'application/x-dtbncx+xml' });

    // content.opf
    oebps.file('content.opf', buildOpf(meta, manifest, spine, imageManifest, coverId, guide));

    return zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } }).then(function (blob) {
      return { blob: blob, warnings: warnings };
    });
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
    var heading = '';
    if (opts && opts.kicker) heading += '<p class="chapter-kicker">' + escapeXml(opts.kicker) + '</p>\n';
    if (opts && opts.headingHtml) heading += opts.headingHtml + '\n';
    else heading += (opts && opts.noHeading) ? '' : '<h1>' + escapeXml(title) + '</h1>\n';
    return '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<!DOCTYPE html>\n' +
      '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="' + escapeXml(lang) + '" lang="' + escapeXml(lang) + '">\n' +
      '<head><meta charset="UTF-8"/><title>' + escapeXml(title) + '</title>' +
      '<link rel="stylesheet" type="text/css" href="styles.css"/></head>\n' +
      bodyTag + '\n' + heading + body + '\n</body>\n</html>';
  }

  function renderNavList(nodes) {
    return '<ol>\n' + nodes.map(function (n) {
      var kids = (n.children && n.children.length) ? '\n' + renderNavList(n.children) : '';
      var label = (n.group || !n.src)
        ? '<span class="toc-group">' + escapeXml(n.title) + '</span>'
        : '<a href="' + escapeXml(n.src) + '">' + escapeXml(n.title) + '</a>';
      return '<li>' + label + kids + '</li>';
    }).join('\n') + '\n</ol>';
  }

  function buildNav(meta, tocNodes, lang) {
    return '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<!DOCTYPE html>\n' +
      '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="' + escapeXml(lang) + '" lang="' + escapeXml(lang) + '">\n' +
      '<head><meta charset="UTF-8"/><title>Table of Contents</title></head>\n' +
      '<body><nav epub:type="toc" id="toc"><h1>' + escapeXml(meta.title) + '</h1>' + renderNavList(tocNodes) + '</nav></body>\n</html>';
  }

  function buildNcx(meta, tocNodes) {
    var playOrder = 0, idCounter = 0;
    function renderNavPoints(nodes) {
      return nodes.map(function (n) {
        var id = 'np' + (++idCounter);
        var inner = (n.children && n.children.length) ? '\n' + renderNavPoints(n.children) + '\n' : '';
        return '<navPoint id="' + escapeXml(id) + '" playOrder="' + (++playOrder) + '">' +
          '<navLabel><text>' + escapeXml(n.title) + '</text></navLabel>' +
          '<content src="' + escapeXml(n.src) + '"/>' + inner +
          '</navPoint>';
      }).join('\n');
    }
    return '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">\n' +
      '<head><meta name="dtb:uid" content="' + escapeXml(meta.uid) + '"/></head>\n' +
      '<docTitle><text>' + escapeXml(meta.title) + '</text></docTitle>\n' +
      '<navMap>\n' + renderNavPoints(tocNodes) + '\n</navMap>\n</ncx>';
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
    var dcDate = normalizeW3CDTF(meta.date) || modified.slice(0, 10);
    var creators = (meta.authors && meta.authors.length) ? meta.authors : (meta.author ? [meta.author] : []);
    var creatorsXml = creators.map(function (a) {
      return '    <dc:creator>' + escapeXml(a) + '</dc:creator>';
    }).join('\n');
    var md = '    <dc:identifier id="pub-id">' + escapeXml(meta.uid) + '</dc:identifier>\n' +
      '    <dc:title>' + escapeXml(meta.title) + '</dc:title>\n' +
      (creatorsXml ? creatorsXml + '\n' : '') +
      '    <dc:language>' + escapeXml(meta.lang) + '</dc:language>\n' +
      '    <dc:date>' + escapeXml(dcDate) + '</dc:date>\n' +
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
    // Без явного <coverpage> и без «говорящего» имени обложкой не угадываем:
    // будет сгенерирована безопасная текстовая обложка.
    return null;
  }

  // ---------------------------------------------------------------------
  // Главная функция
  // ---------------------------------------------------------------------
  function parseFb2Document(input) {
    var text = decodeFB2(input);
    text = fixCommonXmlEntities(text);
    text = escapeInvalidXmlAmpersands(text);
    var parser = new DOMParser();
    var doc;
    try {
      doc = parser.parseFromString(text, 'text/xml');
    } catch (e) {
      throw new Error('Invalid FB2 XML');
    }
    if (!doc || !doc.documentElement) throw new Error('Invalid FB2 XML');
    if (doc.getElementsByTagNameNS) {
      var errs = doc.getElementsByTagNameNS('*', 'parsererror');
      if (errs && errs.length) throw new Error('Invalid FB2 XML');
    }
    return doc;
  }

  function extractFb2Meta(doc) {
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
    return {
      titleInfo: titleInfo,
      title: title,
      authors: authors,
      author: author,
      lang: (lang || 'ru').toLowerCase(),
      date: date
    };
  }

  // Быстрые метаданные (для пропуска уже сконвертированных без полной сборки EPUB).
  function inspectFB2(input) {
    var doc = parseFb2Document(input);
    var m = extractFb2Meta(doc);
    return {
      title: m.title,
      authors: m.authors,
      author: m.author,
      lang: m.lang,
      filename: slugify(m.title) + '.epub'
    };
  }

  // input: ArrayBuffer с данными FB2-файла;
  // options: { splitLargeChapters?: boolean, maxChapterKb?: number }
  function convertFB2(input, options) {
    if (typeof JSZip === 'undefined') {
      return Promise.reject(new Error('JSZip is required to build EPUB'));
    }
    var doc;
    try { doc = parseFb2Document(input); } catch (e) { return Promise.reject(e); }
    var m = extractFb2Meta(doc);

    // Обложка
    var coverId = null;
    var coverEl = directChild(m.titleInfo, 'coverpage');
    if (coverEl) {
      var imgEl = directChild(coverEl, 'image');
      if (imgEl) {
        coverId = attr(imgEl, 'xlink:href').replace(/^#/, '');
        try { coverId = decodeURIComponent(coverId); } catch (e) { /* keep */ }
      }
    }

    // Бинарники: <binary id="" content-type="">base64</binary>
    var binaries = {};
    var usedImageFiles = {};
    var binaryWarnings = [];
    byTag(doc, 'binary').forEach(function (b) {
      var id = attr(b, 'id');
      if (!id) return;
      if (binaries[id]) return;
      var mime = normalizeMime(attr(b, 'content-type') || 'image/jpeg');
      var data;
      try {
        data = base64ToUint8(deepText(b));
      } catch (e) {
        binaryWarnings.push('binary ' + id + ': ' + ((e && e.message) || e));
        return;
      }
      var ext = mimeToExt(mime);
      var baseFile = imageFileName(id, ext);
      var fileName = baseFile, n = 1;
      while (usedImageFiles[fileName.toLowerCase()]) {
        var dot = baseFile.lastIndexOf('.');
        var stem = dot > 0 ? baseFile.slice(0, dot) : baseFile;
        var tail = dot > 0 ? baseFile.slice(dot) : '';
        fileName = stem + '_' + (n++) + tail;
      }
      usedImageFiles[fileName.toLowerCase()] = true;
      binaries[id] = { id: id, mime: mime, ext: ext, file: fileName, data: data, isCover: false };
    });

    // Эвристики обложки: точный id из <coverpage> → basename/вхождение →
    // имя вроде cover/обложка → первая картинка.
    var chosenCover = chooseCoverId(binaries, coverId);
    if (chosenCover) binaries[chosenCover].isCover = true;

    var uidSeed = [m.title, m.authors.join(','), m.date, m.lang, input.byteLength || 0].join('|');
    var meta = {
      uid: stableUid(uidSeed),
      title: m.title,
      authors: m.authors,
      author: m.author,
      lang: m.lang,
      date: m.date
    };

    return buildEpub(doc, binaries, meta, options).then(function (built) {
      return {
        blob: built.blob,
        filename: slugify(m.title) + '.epub',
        title: m.title,
        author: m.author,
        authors: m.authors,
        warnings: binaryWarnings.concat(built.warnings || [])
      };
    });
  }

  root.FB2 = { convert: convertFB2, inspect: inspectFB2, sniff: sniffEncoding };
})(typeof self !== 'undefined' ? self : this);
