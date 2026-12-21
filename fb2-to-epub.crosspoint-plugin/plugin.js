/*
 * plugin.js — браузерная часть плагина «FB2 to EPUB» для CrossPoint 2.0.
 *
 * Выполняется в веб-интерфейсе устройства (страница /plugins и др.),
 * в браузере телефона/ПК. Умеет:
 *   - принимать FB2 / FB2.ZIP с телефона или ПК (выбор файлов / drag&drop),
 *     конвертировать и загружать EPUB в папку /books на SD-карте;
 *   - пакетно конвертировать книги, уже лежащие в папке на устройстве;
 *   - по желанию прогонять EPUB через встроенный оптимизатор прошивки
 *     (/js/epub-optimizer.js: серый масштаб, уменьшение картинок под экран);
 *   - показывать прогресс-бар;
 *   - выполнять действие `convert` из очереди заданий (/api/plugin-jobs).
 *
 * Зависимости: JSZip (/js/jszip.min.js), ядро fb2.js (api.pluginFile),
 * оптимизатор (/js/epub-optimizer.js, по требованию).
 */
(function () {
  'use strict';

  if (typeof CrossPoint === 'undefined' || typeof CrossPoint.registerPlugin !== 'function') {
    return;
  }

  var DEFAULT_DEST = '/books';

  function normalizeDirPath(value, fallback) {
    var s = String(value === undefined || value === null ? '' : value).trim();
    if (!s) return fallback || DEFAULT_DEST;
    if (s.charAt(0) !== '/') s = '/' + s;
    s = s.replace(/\/+/g, '/');
    if (s.length > 1) s = s.replace(/\/+$/, '');
    return s || '/';
  }

  function cloneOptSettings(o) {
    var c = {};
    for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) c[k] = o[k];
    return c;
  }

  function defaultOptSettings() {
    return {
      quality: 85,
      device: 'auto',
      handedness: 'right',
      overlap: 5,
      autoCrop: false,
      imageMode: 'none'
    };
  }

  // ------------------------------------------------------------------
  // Локализация интерфейса: RU / EN (переключатель в карточке плагина)
  // ------------------------------------------------------------------
  var STRINGS = {
    en: {
      desc: 'Turns FB2 books into EPUB right in your browser and saves them to the reader.',
      language: 'Language', lang_label: 'Язык', lang_auto: 'Auto (browser)',
      sec1: 'Add books from your phone or computer',
      drop: 'Drop .fb2 / .fb2.zip files here or click to choose',
      remove: 'Remove', selected: 'Selected: {n}',
      convert_upload: 'Convert & upload', convert_upload_n: 'Convert & upload ({n})',
      dest: 'Save to:',
      optimize: 'Optimize for the reader screen (recommended)',
      optimize_desc: 'Shrinks images and strips unused fonts.',
      extra_toggle: 'Optimization settings',
      extra_summary_fmt: 'To: {dest} · Name: {name}',
      summary_rotation_fmt: 'Rotation: {dir}',
      rot_summary_cw: 'clockwise (usually)', rot_summary_ccw: 'counter-clockwise',
      sec2_count: 'Found on the reader: {n}',
      presets_label: 'Presets',
      preset_reader: 'For the reader (recommended)',
      preset_economy: 'Economy',
      mode_hint: 'Usually "As is" is enough; for wide illustrations try "Auto — best fit".',
      book_section: 'When converting',
      skip_existing: "Don't convert again if the file already exists",
      split_chapters: 'Split large leaf chapters (for slow books)',
      split_chapters_desc: 'Helps if a large leaf chapter opens slowly: it is split into parts at block boundaries. The TOC does not change.',
      split_size: 'Split chapters at:',
      split_30: '30 KB — smaller parts',
      split_100: '100 KB — normal',
      split_max: '350 KB — only huge chapters',
      split_hint: 'Paragraphs, poems, tables and images are never broken; each part starts on a new page. The TOC stays the same.',
      opt_quality: 'Image quality', opt_device: 'Reader screen',
      dev_auto: 'Auto — your {device}', dev_auto_none: 'Auto', dev_other: 'Other device…',
      rot_cw: 'Clockwise (usually)', rot_ccw: 'Counter-clockwise',
      rot_label: 'Image rotation', rot_desc: 'Which way to rotate a wide image (map, spread) to fit the reader screen. Usually leave default; change if the image or its parts read in an inconvenient order.',
      autocrop: 'Trim blank margins?',
      autocrop_on: 'Yes, trim margins', autocrop_desc: 'Crops empty borders and fits the image to the screen',
      opt_overlap: 'Overlap when cutting',
      opt_overlap_desc: 'A small overlap at the cut so a line of text is not lost.',
      opt_mode: 'Large images',
      mode_normal: 'As is', mode_h: 'Cut horizontally', mode_v: 'Cut vertically',
      mode_rotate: 'Rotate & fit', mode_auto: 'Auto — best fit',
      opt_hint: 'By default the built-in firmware optimizer settings are used. Change them only if the result looks wrong.',
      not_supported_files: 'Skipped {n} unsupported file(s); only .fb2 / .fb2.zip are accepted.',
      drop_hint: 'FB2 or FB2.ZIP · several files at once allowed',
      clear_all: 'Clear all', open_fm: 'Open file manager',
      dev_unknown: 'Device not detected — select the reader screen to enable image optimization.',
      kb: '{n} KB',
      sec2: 'FB2 books already on the reader',
      keep_sources: 'Original .fb2 / .fb2.zip files stay on the reader — the plugin does not delete or move them. The EPUB is saved next to them.',
      refresh: 'Refresh', convert_all: 'Convert all', convert: 'Convert',
      no_books: 'No FB2 books in {folder} — add books above.',
      no_files_selected: 'No .fb2 / .fb2.zip files selected.',
      added: 'Files added: {n}',
      err: 'Error: {msg}',
      batch_line: '({i}/{n}) {name} — {stage}',
      stage_reading: 'reading…', stage_unpacking: 'unpacking…', stage_converting: 'converting…',
      stage_optimizing: 'shrinking for the screen…', stage_optimizing_pct: 'shrinking for the screen {pct}%',
      stage_uploading: 'uploading to the reader…', stage_uploading_pct: 'uploading to the reader {pct}%',
      stage_done: 'done',
      stage_skipped: 'already there — skipped',
      done_summary: 'Done: {ok} added, {skipped} skipped (already existed), {fail} failed',
      optimizer_fallback: 'Could not shrink the book: {msg}. It will be saved without shrinking.',
      convert_warnings: 'Some embedded files could not be read and were skipped ({n}): {msg}',
      name_mode_label: 'File name on the reader:',
      name_title_author: 'Title — Author',
      name_title: 'Title only',
      name_source: 'Same as source file',
      progress_label: 'Conversion progress',
      folder_label: 'Books in folder:',
      remember_settings: 'Remember settings',
    },
    ru: {
      desc: 'Превращает книги FB2 в EPUB прямо в браузере и кладёт их на ридер',
      language: 'Язык', lang_label: 'Language', lang_auto: 'Авто (по браузеру)',
      sec1: 'Добавить книги с телефона или компьютера',
      drop: 'Перетащите сюда .fb2 / .fb2.zip или нажмите, чтобы выбрать',
      remove: 'Удалить', selected: 'Выбрано: {n}',
      convert_upload: 'Конвертировать и загрузить', convert_upload_n: 'Конвертировать и загрузить ({n})',
      dest: 'Сохранить в:',
      optimize: 'Оптимизировать под экран ридера (рекомендуется)',
      optimize_desc: 'Уменьшит картинки и уберёт лишние шрифты.',
      extra_toggle: 'Доп. настройки оптимизации',
      extra_summary_fmt: 'Куда: {dest} · Имя: {name}',
      summary_rotation_fmt: 'Поворот: {dir}',
      rot_summary_cw: 'по часовой (обычно)', rot_summary_ccw: 'против часовой',
      sec2_count: 'Найдено на ридере: {n} шт',
      presets_label: 'Пресеты',
      preset_reader: 'Для ридера (рекомендуется)',
      preset_economy: 'Экономно',
      mode_hint: 'Обычно достаточно «Как есть»; для широких иллюстраций попробуйте «Авто — как лучше».',
      book_section: 'При конвертации',
      skip_existing: 'Не конвертировать повторно (если файл уже есть)',
      split_chapters: 'Дробить большие конечные главы (для медленных книг)',
      split_chapters_desc: 'Помогает, если большая конечная глава тяжело открывается: она режется на части по абзацам. Оглавление не меняется.',
      split_size: 'Резать главы по:',
      split_30: '30 КБ — сильнее дробить',
      split_100: '100 КБ — обычное',
      split_max: '350 КБ — только огромные главы',
      split_hint: 'Абзацы, стихи, таблицы и картинки не разрываются; части начинаются с новой страницы. Оглавление остаётся прежним.',
      opt_quality: 'Качество картинок', opt_device: 'Экран ридера',
      dev_auto: 'Авто — ваш {device}', dev_auto_none: 'Авто', dev_other: 'Другое устройство…',
      rot_cw: 'По часовой (обычно)', rot_ccw: 'Против часовой',
      rot_label: 'Поворот картинки', rot_desc: 'В какую сторону повернуть широкую картинку (карту, разворот), чтобы она влезла в экран ридера. Обычно оставьте как есть; меняйте, если картинка или её части читаются в неудобном порядке.',
      autocrop: 'Убирать белые поля у картинок?',
      autocrop_on: 'Да, обрезать поля', autocrop_desc: 'Срежет пустые края и подгонит картинку под экран',
      opt_overlap: 'Перекрытие при разрезе',
      opt_overlap_desc: 'Небольшой повтор полосы у разреза, чтобы не потерять строку.',
      opt_mode: 'Большие картинки',
      mode_normal: 'Как есть', mode_h: 'Разрезать по горизонтали', mode_v: 'Разрезать по вертикали',
      mode_rotate: 'Повернуть и вписать', mode_auto: 'Авто — как лучше',
      opt_hint: 'По умолчанию используются настройки встроенного оптимизатора прошивки. Меняйте, только если результат выглядит не так.',
      not_supported_files: 'Пропущено неподходящих файлов: {n}; нужны .fb2 / .fb2.zip.',
      drop_hint: 'FB2 или FB2.ZIP · можно несколько файлов сразу',
      clear_all: 'Очистить всё', open_fm: 'Открыть файловый менеджер',
      dev_unknown: 'Устройство не определено — выберите экран ридера, чтобы включить оптимизацию картинок.',
      kb: '{n} КБ',
      sec2: 'Книги FB2, которые уже на ридере',
      keep_sources: 'Исходные файлы .fb2 / .fb2.zip остаются на ридере — плагин их не удаляет и не перемещает. EPUB сохраняется рядом с ними.',
      refresh: 'Обновить', convert_all: 'Конвертировать все', convert: 'Конвертировать',
      no_books: 'В папке {folder} пока нет FB2 — добавьте книги выше.',
      no_files_selected: 'Не выбрано файлов .fb2 / .fb2.zip.',
      added: 'Файлы добавлены: {n}',
      err: 'Ошибка: {msg}',
      batch_line: '({i}/{n}) {name} — {stage}',
      stage_reading: 'читаем…', stage_unpacking: 'распаковываем…', stage_converting: 'конвертируем…',
      stage_optimizing: 'ужимаем под экран…', stage_optimizing_pct: 'ужимаем под экран {pct}%',
      stage_uploading: 'загружаем на ридер…', stage_uploading_pct: 'загружаем на ридер {pct}%',
      stage_done: 'готово',
      stage_skipped: 'уже есть — пропущено',
      done_summary: 'Готово: добавлено книг — {ok}, пропущено (уже были) — {skipped}, с ошибками — {fail}',
      optimizer_fallback: 'Не удалось ужать книгу: {msg}. Книга загрузится без сжатия.',
      convert_warnings: 'Не удалось прочитать часть встроенных файлов, они пропущены ({n}): {msg}',
      name_mode_label: 'Название файла на ридере:',
      name_title_author: 'Название — Автор',
      name_title: 'Только название',
      name_source: 'Как у исходного файла',
      progress_label: 'Прогресс конвертации',
      folder_label: 'Книги в папке:',
      remember_settings: 'Запоминать настройки',
    }
  };
  var LANG_KEY = 'crosspoint.fb2toepub.lang';
  var STATE_KEY = 'crosspoint.fb2toepub.settings';
  var REMEMBER_KEY = 'crosspoint.fb2toepub.remember';

  function defaultUiState() {
    return {
      remember: true,
      dest: DEFAULT_DEST,
      folder: DEFAULT_DEST,
      nameMode: 'title-author',
      optimize: true,
      optOpen: false,
      skipExisting: true,
      splitLargeChapters: false,
      maxChapterKb: 100,
      quality: 85,
      device: 'auto',
      devOther: '',
      handedness: 'right',
      autoCrop: false,
      overlap: 5,
      imageMode: 'none'
    };
  }

  function loadUiState() {
    var st = defaultUiState();
    var remember = true;
    try { remember = window.localStorage.getItem(REMEMBER_KEY) !== '0'; } catch (e) {}
    st.remember = remember;
    if (!remember) return st;
    try {
      var raw = window.localStorage.getItem(STATE_KEY);
      if (raw) {
        var saved = JSON.parse(raw);
        if (saved && typeof saved === 'object') {
          Object.keys(st).forEach(function (k) {
            if (k !== 'remember' && saved[k] !== undefined && saved[k] !== null) st[k] = saved[k];
          });
        }
      }
    } catch (e) { /* localStorage может быть недоступен */ }
    st.remember = remember;
    if (st.nameMode !== 'title-author' && st.nameMode !== 'title' && st.nameMode !== 'source') st.nameMode = 'title-author';
    if (!st.dest || typeof st.dest !== 'string') st.dest = DEFAULT_DEST;
    if (!st.folder || typeof st.folder !== 'string') st.folder = DEFAULT_DEST;
    st.optimize = st.optimize !== false;
    st.optOpen = !!st.optOpen;
    st.skipExisting = st.skipExisting !== false;
    st.splitLargeChapters = !!st.splitLargeChapters;
    st.maxChapterKb = Number(st.maxChapterKb);
    if ([30, 100, 350].indexOf(st.maxChapterKb) < 0) st.maxChapterKb = 100;
    st.quality = Number(st.quality);
    if ([30, 45, 60, 75, 85, 95].indexOf(st.quality) < 0) st.quality = 85;
    if (typeof st.device !== 'string' || !st.device) st.device = 'auto';
    if (typeof st.devOther !== 'string') st.devOther = '';
    st.handedness = st.handedness === 'left' ? 'left' : 'right';
    st.autoCrop = !!st.autoCrop;
    st.overlap = Number(st.overlap);
    if ([5, 10, 15].indexOf(st.overlap) < 0) st.overlap = 5;
    if (['none', 'hsplit', 'vsplit', 'rotate', 'landscape-rotate'].indexOf(st.imageMode) < 0) st.imageMode = 'none';
    return st;
  }

  function saveUiState(state) {
    try {
      if (state && state.remember === false) {
        window.localStorage.setItem(REMEMBER_KEY, '0');
        window.localStorage.removeItem(STATE_KEY);
        window.localStorage.removeItem(LANG_KEY);
      } else {
        window.localStorage.setItem(REMEMBER_KEY, '1');
        window.localStorage.setItem(STATE_KEY, JSON.stringify(state));
      }
    } catch (e) {}
  }

  CrossPoint.registerPlugin(function (container, api) {
    var ready = null;      // JSZip + FB2
    var optReady = null;   // встроенный оптимизатор + шим его глобалов
    var busy = false;
    var ensuredDirs = {};
    var uiButtons = [];
    var uiState = loadUiState();
    var localFiles = []; // выбранные локальные файлы (File нельзя сохранить в localStorage)

    var langSetting = 'auto';
    if (uiState.remember !== false) {
      try { langSetting = window.localStorage.getItem(LANG_KEY) || 'auto'; } catch (e) {}
    }
    function currentLang() {
      if (langSetting === 'ru' || langSetting === 'en') return langSetting;
      try {
        var nav = String(navigator.language || navigator.userLanguage || 'en').toLowerCase();
        if (nav.indexOf('ru') === 0) return 'ru';
      } catch (e) {}
      return 'en';
    }
    function L(key, params) {
      var lang = currentLang();
      var dict = STRINGS[lang] || STRINGS.en;
      var s = dict[key] !== undefined ? dict[key] : (STRINGS.en[key] !== undefined ? STRINGS.en[key] : key);
      if (params) {
        s = s.replace(/\{(\w+)\}/g, function (all, name) {
          return params[name] !== undefined ? params[name] : '';
        });
      }
      return s;
    }
    function bindText(el, key) {
      el.textContent = L(key);
      return el;
    }

    // ----------------------------------------------------------------
    // Загрузка зависимостей
    // ----------------------------------------------------------------
    function loadScript(src) {
      return new Promise(function (resolve, reject) {
        var s = document.createElement('script');
        s.src = src;
        s.onload = resolve;
        s.onerror = function () {
          // Неудачный тег не остаётся в DOM и не мешает повторной загрузке.
          try { if (s.parentNode) s.parentNode.removeChild(s); } catch (e) {}
          reject(new Error('Failed to load ' + src));
        };
        document.body.appendChild(s);
      });
    }

    function ensureDeps() {
      if (!ready) {
        ready = (async function () {
          var tasks = [];
          if (typeof window.JSZip === 'undefined') tasks.push(loadScript('/js/jszip.min.js'));
          tasks.push(loadScript(api.pluginFile('fb2.js')));
          await Promise.all(tasks);
          if (typeof window.JSZip === 'undefined') throw new Error('JSZip unavailable');
          if (!window.FB2) throw new Error('FB2 core unavailable');
          return true;
        })().catch(function (e) {
          ready = null;
          throw e;
        });
      }
      return ready;
    }

    // Встроенный оптимизатор прошивки — набор глобальных функций и
    // переменных со страницы FilesPage. Подставляем шим, чтобы вызвать
    // convertEpubFile() вне файлового менеджера; настройки берём из UI.
    //
    // Профили экранов всех устройств, поддерживаемых прошивкой 2.1.0
    // (BoardConfig::BoardProfile: displayWidth × displayHeight; в портретной
    // ориентации — короткая сторона × длинная, как в FilesPage). Ключи
    // совпадают с полем "device" в /api/status (BoardConfig::ACTIVE.name)
    // либо с коротким именем для X3/X4.
    var DEVICE_PROFILES = {
      // ESP32-C3 (X3/X4 — один бинарник, выбор в рантайме)
      X4:              { width: 480,  height: 800,  label: 'Xteink X4',                 psram: false, embeddedFonts: false },
      X3:              { width: 528,  height: 792,  label: 'Xteink X3',                 psram: false, embeddedFonts: false },
      xteink_x3_uc8279:{ width: 528,  height: 792,  label: 'Xteink X3 (UC8279d)',       psram: false, embeddedFonts: false },
      // ESP32-S3 / S3-подобные
      xteink_x4_pro:   { width: 480,  height: 800,  label: 'Xteink X4 Pro',             psram: true,  embeddedFonts: true  },
      xteink_x4_classic:{ width: 480, height: 800,  label: 'Xteink X4 Classic',         psram: true,  embeddedFonts: true  },
      sticky:          { width: 480,  height: 800,  label: 'Seeed reTerminal Sticky',   psram: true,  embeddedFonts: true  },
      metalio_eink4:   { width: 480,  height: 800,  label: 'Metalio E-Ink 4',           psram: true,  embeddedFonts: true  },
      metalio_eink4_plus:{ width: 684, height: 1216, label: 'Metalio E-Ink 4 Plus',      psram: true,  embeddedFonts: true  },
      eego_a4:         { width: 552,  height: 768,  label: 'EEGO Reader A4',             psram: true,  embeddedFonts: true  },
      picco:           { width: 480,  height: 800,  label: 'BOOX Picco',                 psram: true,  embeddedFonts: true  },
      ws397:           { width: 480,  height: 800,  label: 'Waveshare 3.97"',            psram: true,  embeddedFonts: true  },
      onepage:         { width: 480,  height: 800,  label: 'OnePage Reader',             psram: false, embeddedFonts: false },
      m5stack_paper_mono:{ width: 480, height: 800, label: 'M5Stack Paper Mono',         psram: true,  embeddedFonts: true  },
      seeed_e1001:     { width: 480,  height: 800,  label: 'Seeed reTerminal E1001',     psram: true,  embeddedFonts: true  },
      lilygo_t5s3:     { width: 540,  height: 960,  label: 'LILYGO T5 S3',               psram: true,  embeddedFonts: true  },
      m5paper_v11:     { width: 540,  height: 960,  label: 'M5Paper v1.1',               psram: true,  embeddedFonts: true  },
      m5paper_s3:      { width: 540,  height: 960,  label: 'M5Paper S3',                 psram: true,  embeddedFonts: true  },
      silkscreen:      { width: 480,  height: 800,  label: 'Silkscreen',                 psram: true,  embeddedFonts: true  },
      murphy_m4:       { width: 480,  height: 800,  label: 'Murphy M4',                  psram: true,  embeddedFonts: true  },
      murphy_m3:       { width: 240,  height: 416,  label: 'Murphy M3',                  psram: true,  embeddedFonts: true  },
      m5stack_papercolor:{ width: 400, height: 600, label: 'M5Stack PaperColor',         psram: true,  embeddedFonts: true  }
    };
    // Синонимы имён из BoardConfig/BoardKind (на случай смены имени в API)
    var DEVICE_ALIASES = {
      'xteink_x4': 'X4', 'xteink_x3': 'X3',
      'xteink_x4pro': 'xteink_x4_pro', 'x4pro': 'xteink_x4_pro',
      'xteink_x4classic': 'xteink_x4_classic', 'xteink_x4c': 'xteink_x4_classic', 'x4c': 'xteink_x4_classic',
      'xteinkx4pro': 'xteink_x4_pro', 'xteinkx4classic': 'xteink_x4_classic',
      'eegoa4': 'eego_a4', 'ws_epaper_397': 'ws397', 'wsepapor397': 'ws397',
      'metalio_eink4p': 'metalio_eink4_plus', 'm5paper': 'm5paper_v11',
      'murphy': 'murphy_m4', 'lilygo': 'lilygo_t5s3', 'papermono': 'm5stack_paper_mono',
      'paper_mono': 'm5stack_paper_mono', 'm5stack_paper': 'm5stack_papercolor'
    };
    var DEFAULT_PROFILE = DEVICE_PROFILES.X4;
    var detectedDevice = 'X4';
    var deviceStatus = null;   // ответ /api/status (кэш)
    var protectedCropPaths = new Set();  // autoCropProtectedPaths из File Manager
    var OPTIMIZER_GLOBAL_NAMES = [
      'escapeHtml', 'formatBytes', 'getTimestamp', 'log', 'logFix', 'logImage', 'logSkip',
      'logError', 'logSummary', 'clearLog', 'showLog', 'hideLog', 'exportLogToFile',
      'MAX_WIDTH', 'MAX_HEIGHT', 'JPEG_QUALITY', 'ENABLE_GRAYSCALE', 'ENABLE_AUTO_CROP',
      'autoCropProtectedPaths', 'HANDEDNESS', 'OVERLAP_PERCENT', 'DEVICE_EMBEDDED_FONTS',
      'PSRAM', 'MAX_DEVICE_FONT_BYTES', 'MAX_FONT_BYTES', 'MAX_DEVICE_FONT_FACE_BODY',
      'MAX_DEVICE_FONT_FACE_HREF', 'MAX_FONT_FACE_HREF', 'imageStates', '_imgMode',
      '_imgStateByPath', 'getImageState', 'operationCancelled', 'isBatchMode',
      'exportLogCheckbox', 'conversionStats'
    ];
    var savedOptimizerGlobals = null;

    function saveOptimizerGlobals() {
      if (savedOptimizerGlobals) return;
      savedOptimizerGlobals = {};
      for (var i = 0; i < OPTIMIZER_GLOBAL_NAMES.length; i++) {
        var n = OPTIMIZER_GLOBAL_NAMES[i];
        savedOptimizerGlobals[n] = {
          had: Object.prototype.hasOwnProperty.call(window, n),
          value: window[n]
        };
      }
    }

    function restoreOptimizerGlobals() {
      if (!savedOptimizerGlobals) return;
      for (var i = 0; i < OPTIMIZER_GLOBAL_NAMES.length; i++) {
        var n = OPTIMIZER_GLOBAL_NAMES[i];
        var rec = savedOptimizerGlobals[n];
        if (rec.had) {
          try { window[n] = rec.value; } catch (e) {}
        } else {
          try { delete window[n]; } catch (e) { window[n] = undefined; }
        }
      }
      savedOptimizerGlobals = null;
    }

    function normalizeDeviceKey(name) {
      var raw = String(name || '').trim();
      if (DEVICE_PROFILES[raw]) return raw;           // 'X4', 'X3'
      if (raw.toUpperCase() === 'X4') return 'X4';
      if (raw.toUpperCase() === 'X3') return 'X3';
      var k = raw.toLowerCase().replace(/\s+/g, '_');
      if (DEVICE_PROFILES[k]) return k;
      if (DEVICE_ALIASES[k]) return DEVICE_ALIASES[k];
      // частичное совпадение (например "xteink_x4_pro" vs "xteink_x4pro")
      var compact = k.replace(/_/g, '');
      for (var p in DEVICE_PROFILES) {
        if (p.replace(/_/g, '') === compact) return p;
      }
      return null;
    }

    function detectProfile(status) {
      var key = normalizeDeviceKey(status && status.device);
      if (key) return key;
      // Неизвестное имя устройства: не угадываем размеры экрана вслепую —
      // оптимизация будет отключена с предупреждением, пока пользователь не
      // выберет устройство вручную.
      if (status && status.device) {
        try {
          console.warn('FB2 to EPUB: unknown device "' + status.device + '"; image optimization disabled until a target device is selected.');
        } catch (e) {}
        return null;
      }
      // Старая прошивка без поля device (есть версия или поля статуса):
      // X3/X4 по косвенному признаку. Пустой статус (сбой /api/status) —
      // не угадываем X4 вслепую, оптимизация ждёт выбора устройства.
      if (status && typeof status === 'object' && !status._failed) {
        if (status.embeddedFonts === true) return 'xteink_x4_pro';
        if (status.version || status.device === undefined) {
          if (status.version) return 'X4';
        }
      }
      return null;
    }

    function applyOptimizerSettings(opts) {
      var key = (opts.device && opts.device !== 'auto') ? normalizeDeviceKey(opts.device) : null;
      var devKey = key || detectedDevice;
      if (!devKey || !DEVICE_PROFILES[devKey]) {
        throw new Error('Unknown reader device' + (deviceStatus && deviceStatus.device ? ': ' + deviceStatus.device : '') +
          '. Select the target device in optimization settings.');
      }
      var profile = DEVICE_PROFILES[devKey];
      window.MAX_WIDTH = profile.width;
      window.MAX_HEIGHT = profile.height;
      window.JPEG_QUALITY = Number(opts.quality) || 85;
      window.ENABLE_GRAYSCALE = true;  // как в File Manager: для e-ink всегда ч/б
      window.ENABLE_AUTO_CROP = !!opts.autoCrop;
      // Оптимизатор 2.1.0 в shouldSkipAutoCrop читает autoCropProtectedPaths
      // (в File Manager — Set путей обложек/разделителей, которые нельзя
      // обрезать). Без этого глобала auto-crop падал с ReferenceError.
      window.autoCropProtectedPaths = protectedCropPaths;
      window.HANDEDNESS = opts.handedness === 'left' ? 'left' : 'right';
      window.OVERLAP_PERCENT = Number(opts.overlap) || 5;
      // Модель устройства влияет на оптимизатор шрифтов в 2.1.0:
      // DEVICE_EMBEDDED_FONTS=true — оставлять TTF/OTF из EPUB (S3/PSRAM),
      // false — вырезать (ESP32-C3). PSRAM и лимиты шрифтов для develop.
      window.DEVICE_EMBEDDED_FONTS = !!profile.embeddedFonts;
      window.PSRAM = !!profile.psram;
      var maxFont = profile.embeddedFonts ? (profile.psram ? 8 * 1024 * 1024 : 1024 * 1024) : 0;
      window.MAX_DEVICE_FONT_BYTES = maxFont;
      window.MAX_FONT_BYTES = maxFont;
      window.MAX_DEVICE_FONT_FACE_BODY = maxFont;
      window.MAX_DEVICE_FONT_FACE_HREF = 2048;
      window.MAX_FONT_FACE_HREF = 2048;
      // Состояние картинок (0 Normal, 1 H-Split, 2 V-Split, 3 Rotate) —
      // карта считается заранее (computeSmartImageStates) по тем же правилам,
      // что и «применить ко всем» в File Manager: только подходящие по
      // размерам картинки, обложки/разделители/tiny заблокированы.
      window.imageStates = {};
      window._imgMode = opts.imageMode || 'none';
      window._imgStateByPath = opts.map || {};
      window.getImageState = function (imagePath) {
        if (/(^|\/)(cover|thumbnail|thumb|icon)[^\/]*\.(jpe?g|png|gif|webp|bmp)$/i.test(imagePath)) return 0;
        return window._imgStateByPath[imagePath] || 0;
      };
      window.operationCancelled = false;
      window.isBatchMode = true;        // не пытаться авто-экспортировать лог
      window.exportLogCheckbox = null;
      window.conversionStats = { images: 0, splits: 0, splitParts: 0, fixes: 0, skipped: 0, errors: 0, originalSize: 0, newSize: 0 };
    }

    function installOptimizerShim() {
      saveOptimizerGlobals();
      window.escapeHtml = function (s) {
        return String(s).replace(/[&<>"']/g, function (c) {
          return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
      };
      window.formatBytes = function (b) {
        if (b < 1024) return b + ' B';
        var units = ['KB', 'MB', 'GB'], i = -1;
        do { b = b / 1024; i++; } while (b >= 1024 && i < units.length - 1);
        return b.toFixed(2) + ' ' + units[i];
      };
      window.getTimestamp = function () { return ''; };
      window.log = function () {};
      window.logFix = function () {};
      window.logImage = function () {};
      window.logSkip = function () {};
      window.logError = function () {};
      window.logSummary = function () {};
      window.clearLog = function () {};
      window.showLog = function () {};
      window.hideLog = function () {};
      window.exportLogToFile = function () {};
      // Настройки (профиль экрана и т. п.) применяет applyOptimizerSettings
      // в момент оптимизации; здесь кэшированный статус может быть ещё не
      // известен (неизвестное устройство / повторный запрос /api/status).
    }

    async function loadDeviceStatus(force) {
      if (deviceStatus && !deviceStatus._failed && !force) return deviceStatus;
      try {
        var r = await fetch('/api/status');
        if (!r.ok) throw new Error('/api/status ' + r.status);
        var st = await r.json();
        deviceStatus = (st && typeof st === 'object') ? st : { _failed: true };
      } catch (e) {
        // Ошибку не кэшируем навсегда: объект помечен _failed и запрос
        // повторится при следующем вызове; устройство не угадываем.
        deviceStatus = { _failed: true };
      }
      detectedDevice = detectProfile(deviceStatus);
      return deviceStatus;
    }

    function ensureOptimizer() {
      if (!optReady) {
        optReady = (async function () {
          await ensureDeps();
          await loadDeviceStatus();
          await loadScript('/js/epub-optimizer.js');
          if (typeof window.convertEpubFile !== 'function') {
            throw new Error('Built-in EPUB optimizer unavailable');
          }
          installOptimizerShim();
          return true;
        })().catch(function (e) {
          optReady = null;
          restoreOptimizerGlobals();
          throw e;
        });
      }
      return optReady.then(async function () {
        try {
          // Повтор /api/status, если прошлый запрос не удался (ошибка не
          // кэшируется навсегда); при успехе detectedDevice обновится.
          if (!deviceStatus || deviceStatus._failed) await loadDeviceStatus();
          installOptimizerShim();
          return true;
        } catch (e) {
          // Ошибка в .then не должна навсегда оставлять отклонённый промис:
          // сбрасываем кэш загрузки и восстанавливаем глобалы оптимизатора.
          optReady = null;
          restoreOptimizerGlobals();
          throw e;
        }
      });
    }

    async function optimizeEpub(blob, filename, opts, onPct) {
      try {
        // Ручной выбор устройства передаётся в applyOptimizerSettings через
        // opts.device и не меняет глобальный detectedDevice (иначе следующий
        // запуск с «Авто» унаследует прошлый ручной профиль).
        await ensureOptimizer();
        protectedCropPaths = new Set();
        if (opts && opts.autoCrop) {
          // Защищаем обложку (cover-image из OPF), как это делает File Manager.
          try {
            if (opts._covers) protectedCropPaths = new Set(opts._covers);
            else protectedCropPaths = await detectCoverPaths(await window.JSZip.loadAsync(blob));
          } catch (e) { /* защита не критична */ }
        }
        applyOptimizerSettings(opts || {});
        window.operationCancelled = false;
        if (window.conversionStats) {
          window.conversionStats.images = 0; window.conversionStats.splits = 0;
          window.conversionStats.splitParts = 0; window.conversionStats.fixes = 0;
          window.conversionStats.skipped = 0; window.conversionStats.errors = 0;
        }
        var file = new File([blob], filename, { type: 'application/epub+zip' });
        return await window.convertEpubFile(file, function (percent) {
          if (onPct) onPct(Number(percent) || 0);
        });
      } finally {
        protectedCropPaths = new Set();
        restoreOptimizerGlobals();
      }
    }

    // ----------------------------------------------------------------
    // Работа с файлами и SD-картой
    // ----------------------------------------------------------------
    function isFb2(name) {
      var n = String(name || '').toLowerCase();
      return n.endsWith('.fb2') || n.endsWith('.fb2.zip') || n.endsWith('.zip');
    }
    function isZip(name) { return /\.zip$/i.test(String(name || '')); }

    async function fetchAsBuffer(path) {
      var r = await fetch('/download?path=' + encodeURIComponent(path));
      if (!r.ok) throw new Error('/download ' + r.status + ' ' + path);
      return r.arrayBuffer();
    }

    async function fileFromZip(ab, name) {
      var zip = await window.JSZip.loadAsync(ab);
      var target = null;
      zip.forEach(function (rel, entry) {
        if (!target && !entry.dir && /\.fb2$/i.test(entry.name)) target = entry;
      });
      if (!target) throw new Error('No .fb2 inside archive: ' + name);
      return target.async('arraybuffer');
    }

    async function ensureDir(dir) {
      dir = normalizeDirPath(dir, '/');
      if (!dir || dir === '/') return;
      if (ensuredDirs[dir]) return;
      var parts = dir.split('/').filter(Boolean);
      var cur = '';
      var allOk = true;
      for (var i = 0; i < parts.length; i++) {
        var parent = cur || '/';
        cur = cur + '/' + parts[i];
        var body = new URLSearchParams();
        body.set('name', parts[i]);
        body.set('path', parent);
        try {
          var r = await fetch('/mkdir', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: body.toString()
          });
          // 409/уже существует — каталог на месте; 5xx/сеть — не кэшируем,
          // чтобы следующая попытка загрузки снова попробовала создать папку.
          if (!r.ok && r.status !== 409) allOk = false;
        } catch (e) {
          allOk = false;
        }
      }
      if (allOk) ensuredDirs[dir] = true;
      else delete ensuredDirs[dir];
    }

    // ----------------------------------------------------------------
    // Загрузка на SD: WebSocket (порт 81, быстрый путь для X4) с откатом
    // на HTTP /upload. При занятом имени подбирается суффикс « (2)»,
    // « (3)»…; overwrite не используется никогда.
    // ----------------------------------------------------------------
    function wsUrl() {
      var loc = window.location;
      // На HTTPS-странице браузер заблокирует ws:// (mixed content), а на
      // нестандартном порту порт 81 почти наверняка закрыт — сразу HTTP-путь.
      if (!loc || loc.protocol === 'https:') return null;
      var host = loc.hostname || 'crosspoint.local';
      return 'ws://' + host + ':81/';
    }

    var WS_IDLE_TIMEOUT_MS = 15000;
    async function uploadViaWebSocket(blob, filename, destDir, onProgress) {
      var buf = await blob.arrayBuffer();
      var CHUNK = 4096;
      return await new Promise(function (resolve, reject) {
        var settled = false;
        var sentAny = false;
        var ws;
        var timer = null;
        function clearTimer() { if (timer) { clearTimeout(timer); timer = null; } }
        function armTimer() {
          clearTimer();
          timer = setTimeout(function () { fail('WebSocket upload timeout'); }, WS_IDLE_TIMEOUT_MS);
        }
        function fail(msg) {
          if (settled) return; settled = true;
          clearTimer();
          try { ws.close(); } catch (e) {}
          var err = new Error(msg);
          err.partial = sentAny;
          reject(err);
        }
        var url = wsUrl();
        if (!url) { reject(new Error('WebSocket unavailable')); return; }
        try {
          ws = new WebSocket(url);
        } catch (e) { reject(new Error('WS connect failed')); return; }
        ws.binaryType = 'arraybuffer';
        armTimer();
        ws.onerror = function () { fail('WebSocket connection failed'); };
        ws.onclose = function () { if (!settled) fail('WebSocket closed during upload'); };
        ws.onopen = function () {
          armTimer();
          ws.send('START:' + filename + ':' + buf.byteLength + ':' + destDir);
        };
        ws.onmessage = async function (ev) {
          var msg = ev.data;
          if (typeof msg !== 'string') { armTimer(); return; }
          armTimer();
          if (msg === 'READY') {
            try {
              var offset = 0;
              while (offset < buf.byteLength && ws.readyState === WebSocket.OPEN) {
                var end = Math.min(offset + CHUNK, buf.byteLength);
                while (ws.bufferedAmount > CHUNK * 2 && ws.readyState === WebSocket.OPEN) {
                  await new Promise(function (r) { setTimeout(r, 5); });
                }
                if (ws.readyState !== WebSocket.OPEN) throw new Error('WebSocket closed during upload');
                ws.send(buf.slice(offset, end));
                sentAny = true;
                offset = end;
                armTimer();
                if (onProgress) onProgress(offset / buf.byteLength);
              }
            } catch (e) { fail((e && e.message) || 'WebSocket send failed'); }
          } else if (msg === 'DONE') {
            if (settled) return;
            settled = true;
            clearTimer();
            if (onProgress) onProgress(1);
            try { ws.close(); } catch (e) {}
            resolve();
          } else if (msg.indexOf('ERROR:') === 0) {
            fail(msg.slice(6));
          }
        };
      });
    }

    // ----------------------------------------------------------------
    // Имена файлов: исходное имя / slugify(title), суффикс « (2)», « (3)»…
    // при коллизии, без перезаписи (как reserveAvailableUploadFilename
    // в File Manager).
    // ----------------------------------------------------------------
    function sanitizeBaseName(name) {
      var n = String(name || '').normalize('NFC').split('/').pop();
      n = n.replace(/\.(fb2\.zip|fb2|zip|epub)$/i, '');
      n = n.replace(/[\u0000-\u001f<>:"\/\\|?*]+/g, '').replace(/\s+/g, ' ').trim();
      n = n.replace(/[. ]+$/g, '');
      if (n.length > 80) n = n.substring(0, 80).replace(/[. ]+$/g, '').trim();
      return n;
    }
    // Как sanitizeMetadataFilenamePart / buildMetadataFilename из
    // epub-optimizer.js прошивки: «Title - Author.epub» (без расширения).
    function sanitizeMetaPart(value) {
      var text = String(value || '').replace(/\s+/g, ' ').trim();
      try { text = text.normalize('NFC'); } catch (e) { /* keep */ }
      return text
        .replace(/[<>:"\/\\|?*\x00-\x1F]/g, ' ')
        .replace(/\s+/g, ' ')
        .replace(/^[. ]+/, '')
        .replace(/[. ]+$/, '')
        .trim();
    }
    function buildTitleAuthorBase(title, author) {
      title = sanitizeMetaPart(title);
      author = sanitizeMetaPart(author);
      if (!title) return '';
      var base = author ? title + ' - ' + author : title;
      base = base.replace(/\.epub$/i, '').trim();
      if (base.length > 180) {
        base = base.substring(0, 180).replace(/\s+\S*$/g, '').trim() || base.substring(0, 180).trim();
      }
      return base;
    }
    function splitEpubName(name) {
      var m = /^(.*?)(\.epub)$/i.exec(String(name || ''));
      return m ? [m[1], m[2]] : [String(name || 'book'), '.epub'];
    }
    function normNameKey(name) { return String(name || '').normalize('NFC').toLowerCase(); }
    function isNameTaken(set, name) { return set.has(normNameKey(name)); }
    function addName(set, name) { set.add(normNameKey(name)); }
    function isFileExistsError(e) {
      var m = String((e && e.message) || e || '').toLowerCase();
      return m.indexOf('file already exists') >= 0 || m.indexOf('folder with this name') >= 0;
    }
    async function fetchDirNames(destDir) {
      var names = new Set();
      destDir = normalizeDirPath(destDir, DEFAULT_DEST);
      try {
        var r = await fetch('/api/files?path=' + encodeURIComponent(destDir));
        if (r.ok) {
          var items = await r.json();
          if (Array.isArray(items)) {
            items.forEach(function (it) { if (it && it.name) addName(names, it.name); });
          }
        }
      } catch (e) { /* пустой набор — коллизии разрулит сервер */ }
      return names;
    }
    async function httpUploadNoOverwrite(destDir, blob, filename) {
      destDir = normalizeDirPath(destDir, DEFAULT_DEST);
      var form = new FormData();
      form.append('file', blob, filename);
      var url = '/upload?path=' + encodeURIComponent(destDir);
      var r = await fetch(url, { method: 'POST', body: form });
      var text = '';
      try { text = await r.text(); } catch (e) {}
      if (!r.ok) throw new Error(text || ('/upload ' + r.status));
      return (destDir === '/' ? '' : destDir) + '/' + filename;
    }

    // WS (быстро) → при «File already exists» берём следующий суффикс;
    // если WS недоступен — HTTP /upload без overwrite, тоже с перебором.
    async function uploadWithUniqueName(destDir, blob, baseName, names, onProgress) {
      destDir = normalizeDirPath(destDir, DEFAULT_DEST);
      await ensureDir(destDir);
      if (!names) names = await fetchDirNames(destDir);
      var parts = splitEpubName(baseName + '.epub');
      var base = parts[0], ext = parts[1];
      var counter = 1;
      function nextFree() {
        var cand;
        do {
          cand = counter === 1 ? base + ext : base + ' (' + counter + ')' + ext;
          counter++;
        } while (isNameTaken(names, cand));
        addName(names, cand);
        return cand;
      }
      var wsOK = !!wsUrl();
      var candidate = nextFree();
      for (var guard = 0; guard < 200; guard++) {
        if (wsOK) {
          try {
            await uploadViaWebSocket(blob, candidate, destDir, onProgress);
            return { dest: (destDir === '/' ? '' : destDir) + '/' + candidate, filename: candidate };
          } catch (e) {
            if (isFileExistsError(e)) { candidate = nextFree(); continue; }
            console.warn('WS upload failed, falling back to HTTP:', e && e.message);
            wsOK = false;
          }
        }
        try {
          if (onProgress) onProgress(0.05);
          var destPath = await httpUploadNoOverwrite(destDir, blob, candidate);
          if (onProgress) onProgress(1);
          return { dest: destPath, filename: candidate };
        } catch (e2) {
          // Никогда не перезаписываем существующий файл (в т. ч. после
          // оборванной WS-передачи): при коллизии берём следующий суффикс.
          if (isFileExistsError(e2)) { candidate = nextFree(); continue; }
          delete ensuredDirs[destDir];
          throw e2;
        }
      }
      delete ensuredDirs[destDir];
      throw new Error('Could not find a free file name');
    }

    // ---------- 1) Состояния картинок по правилам File Manager ----------
    // Пути обложек (cover-image) из OPF — их нельзя ни резать, ни авто-обр.
    async function detectCoverPaths(zip) {
      var covers = new Set();
      try {
        var opfFile = zip.file('OEBPS/content.opf');
        if (!opfFile) {
          zip.forEach(function (rel, e) {
            if (!opfFile && !e.dir && /\.opf$/i.test(rel)) opfFile = zip.file(rel);
          });
        }
        if (!opfFile) return covers;
        var opfText = await opfFile.async('string');
        var base = opfFile.name && opfFile.name.lastIndexOf('/') >= 0
          ? opfFile.name.substring(0, opfFile.name.lastIndexOf('/') + 1) : '';
        var re = /<item\b[^>]*>/g, m;
        while ((m = re.exec(opfText))) {
          if (/properties="[^"]*cover-image/.test(m[0])) {
            var hm = /\bhref="([^"]+)"/.exec(m[0]);
            if (hm) {
              var href = hm[1].replace(/^\.?\//, '');
              try { href = decodeURIComponent(href); } catch (e) { /* keep */ }
              covers.add(base + href);
            }
          }
        }
      } catch (e) { /* ignore */ }
      return covers;
    }

    // Файлы-разделители/орнаменты — облегчённая эвристика File Manager
    // (без попиксельной проверки симметрии): мелкие + имя/пропорции.
    function isSeparatorLike(name, w, h) {
      var small = h < 150 || w < 150;
      if (!small) return false;
      if (/(separator|divider|ornament|break|flourish|scene|divid|decor|(^|[\/_.-])sep([\/_.-]|$))/i.test(String(name || ''))) return true;
      var aspect = w / (h || 1);
      if (aspect > 10 || aspect < 0.1) return true;
      if (w < 10 || h < 10) return true;
      return false;
    }

    // Горизонтальная симметрия, как в FilesPage isSeparatorImage /
    // checkHorizontalSymmetry (малый канвас, сравнение половин, порог 0.85).
    function checkHorizontalSymmetry(img, width, height, threshold) {
      return new Promise(function (resolve) {
        try {
          var scale = Math.min(1, 100 / width);
          var w = Math.max(2, Math.floor(width * scale));
          var h = Math.max(1, Math.floor(height * scale));
          var canvas = document.createElement('canvas');
          canvas.width = w; canvas.height = h;
          var ctx = canvas.getContext && canvas.getContext('2d');
          if (!ctx) { resolve(false); return; }
          ctx.drawImage(img, 0, 0, w, h);
          var data = ctx.getImageData(0, 0, w, h).data;
          var halfW = Math.floor(w / 2);
          var matching = 0, total = 0;
          for (var y = 0; y < h; y++) {
            for (var x = 0; x < halfW; x++) {
              var li = (y * w + x) * 4;
              var ri = (y * w + (w - 1 - x)) * 4;
              if (Math.abs(data[li] - data[ri]) < 30 &&
                  Math.abs(data[li + 1] - data[ri + 1]) < 30 &&
                  Math.abs(data[li + 2] - data[ri + 2]) < 30) matching++;
              total++;
            }
          }
          resolve(total > 0 && matching / total >= threshold);
        } catch (e) { resolve(false); }
      });
    }

    // Совместимость с правилами applyStateToAll из FilesPage:
    //   canHSplit — landscape && width >= MAX_HEIGHT && !fitsScreen
    //   canVSplit — height >= MAX_HEIGHT && !fitsScreen
    //   Rotate    — landscape && !fitsScreen
    function pickImageState(mode, w, h, maxW, maxH) {
      var fits = (w <= maxW && h <= maxH);
      if (fits) return 0;
      var landscape = w > h;
      var canHSplit = landscape && w >= maxH;
      var canVSplit = h >= maxH;
      if (mode === 'hsplit') return canHSplit ? 1 : 0;
      if (mode === 'vsplit') return canVSplit ? 2 : 0;
      if (mode === 'rotate') return landscape ? 3 : 0;
      if (mode === 'landscape-rotate') {
        if (landscape) return canHSplit ? 1 : 3; // широкие: H-Split, иначе Rotate
        return canVSplit ? 2 : 0;                 // портретные высокие: V-Split
      }
      return 0;
    }

    async function computeSmartImageStates(blob, mode) {
      var states = {};
      var covers = new Set();
      var separators = new Set();
      try {
        var zip = await window.JSZip.loadAsync(blob);
        covers = await detectCoverPaths(zip);
        var files = [];
        zip.forEach(function (rel, entry) {
          if (!entry.dir && /\.(png|jpe?g|gif|webp|bmp)$/i.test(rel)) files.push(rel);
        });
        // Ограничиваем параллелизм (2–4 картинки): сотни одновременных
        // Blob URL + Image + canvas — пик памяти на телефоне.
        var CONCURRENCY = 3;
        var nextIdx = 0;
        async function worker() {
          while (nextIdx < files.length) {
            var rel = files[nextIdx++];
            await new Promise(function (resolve) {
              var img = new Image();
              var url = null;
              var done = false;
              var timer = null;
              function finish() {
                if (done) return; done = true;
                if (timer) { clearTimeout(timer); timer = null; }
                if (url) { try { URL.revokeObjectURL(url); } catch (e) {} url = null; }
                resolve();
              }
              img.onload = function () {
                if (done) return;
                var w = img.width, h = img.height;
                var isSep = isSeparatorLike(rel, w, h);
                if (isSep) separators.add(rel);
                var locked = covers.has(rel) ||
                  /(^|\/)(cover|thumbnail|thumb|icon)[^\/]*\.(jpe?g|png|gif|webp|bmp)$/i.test(rel) ||
                  (w < 200 && h < 200) ||
                  isSep;
                states[rel] = locked ? 0 : pickImageState(mode, w, h, window.MAX_WIDTH, window.MAX_HEIGHT);
                if (!locked && (w < 150 || h < 150)) {
                  checkHorizontalSymmetry(img, w, h, 0.85).then(function (sym) {
                    if (done) return;
                    if (sym) { states[rel] = 0; separators.add(rel); }
                    finish();
                  });
                  return;
                }
                finish();
              };
              img.onerror = function () { if (done) return; states[rel] = 0; finish(); };
              timer = setTimeout(function () {
                if (done) return;
                console.warn('FB2 to EPUB: image state timeout for ' + rel);
                states[rel] = 0;
                finish();
              }, 8000);
              zip.file(rel).async('uint8array').then(function (u8) {
                if (done) return;
                url = URL.createObjectURL(new Blob([u8]));
                img.src = url;
              }).catch(function () { if (done) return; states[rel] = 0; finish(); });
            });
          }
        }
        var workers = [];
        var nWorkers = Math.min(CONCURRENCY, files.length);
        for (var wi = 0; wi < nWorkers; wi++) workers.push(worker());
        await Promise.all(workers);
      } catch (e) { /* пустая карта — все Normal */ }
      return { states: states, covers: covers, separators: separators };
    }

    // Один файл: чтение → (распаковка) → проверка «уже сконвертировано» →
    // FB2→EPUB → (оптимизация) → запись.
    async function processTask(task, destDir, optimize, report, optSettings, naming, convertOptions) {
      await ensureDeps();
      var nameMode = (naming && naming.nameMode) || 'title-author';
      var skipExisting = !!(naming && naming.skipExisting);
      var reservedNames = naming && naming.reserved;
      if (skipExisting && nameMode === 'source') {
        var srcBasePre = sanitizeBaseName(task.name);
        if (srcBasePre && reservedNames && isNameTaken(reservedNames, srcBasePre + '.epub')) {
          report(1, L('stage_skipped'));
          return { skipped: true, filename: srcBasePre + '.epub' };
        }
      }
      report(0.05, L('stage_reading'));
      var ab = await task.read();
      report(0.15, L('stage_unpacking'));
      var fb2Buf = isZip(task.name) ? await fileFromZip(ab, task.name) : ab;
      // Быстрый предпросмотр метаданных нужен только если среди занятых имён
      // есть хотя бы один .epub: иначе шансов на совпадение имени нет, а
      // inspect() — полный XML-разбор книги.
      var hasReservedEpub = false;
      if (reservedNames && typeof reservedNames.forEach === 'function') {
        reservedNames.forEach(function (rn) { if (/\.epub$/i.test(String(rn))) hasReservedEpub = true; });
      }
      if (skipExisting && nameMode !== 'source' && hasReservedEpub) {
        try {
          var insp = window.FB2.inspect ? window.FB2.inspect(fb2Buf) : null;
          var preBase = '';
          if (insp) {
            if (nameMode === 'title-author') {
              var ia = insp.authors || (insp.author ? [insp.author] : []);
              preBase = buildTitleAuthorBase(insp.title, ia[0] || '');
            } else {
              preBase = insp.filename ? String(insp.filename).replace(/\.epub$/i, '') : '';
            }
          }
          if (preBase && reservedNames && isNameTaken(reservedNames, preBase + '.epub')) {
            report(1, L('stage_skipped'));
            return { skipped: true, filename: preBase + '.epub' };
          }
        } catch (e) { /* если метаданные не прочитались — обычный путь */ }
      }
      report(0.25, L('stage_converting'));
      var res = await window.FB2.convert(fb2Buf, convertOptions || {});
      var outBlob = res.blob;
      var optimizerWarning = '';
      if (optimize) {
        report(0.48, L('stage_optimizing'));
        try {
          var set = optSettings || defaultOptSettings();
          await ensureOptimizer();
          applyOptimizerSettings(set); // профиль/размеры для расчёта состояний
          if (set.imageMode && set.imageMode !== 'none') {
            var imgInfo = await computeSmartImageStates(outBlob, set.imageMode);
            set.map = imgInfo.states;
            // Как File Manager: от auto-crop защищаем и обложки, и разделители.
            set._covers = new Set(imgInfo.covers);
            if (imgInfo.separators) imgInfo.separators.forEach(function (p) { set._covers.add(p); });
          }
          outBlob = await optimizeEpub(res.blob, res.filename, set, function (pct) {
            report(0.48 + 0.36 * Math.max(0, Math.min(100, pct)) / 100, L('stage_optimizing_pct', { pct: Math.round(pct) }));
          });
        } catch (e) {
          // Ошибка оптимизатора не должна блокировать конвертацию:
          // предупреждаем и загружаем неоптимизированный EPUB.
          console.warn('EPUB optimizer failed:', e);
          optimizerWarning = L('optimizer_fallback', { msg: (e && e.message) || e });
          outBlob = res.blob;
        } finally {
          protectedCropPaths = new Set();
          restoreOptimizerGlobals();
        }
      }
      // Имя результата: «Название — Автор» (как в оригинале), «Только
      // название» (slugify из fb2.js) или исходное имя .fb2/.fb2.zip;
      // при совпадении — суффикс « (2)», « (3)»…
      var baseName = res.filename.replace(/\.epub$/i, '');
      if (nameMode === 'source') {
        var srcBase = sanitizeBaseName(task.name);
        if (srcBase) baseName = srcBase;
      } else if (nameMode === 'title-author') {
        var authors = res.authors || (res.author ? [res.author] : []);
        var taBase = buildTitleAuthorBase(res.title, authors[0] || '');
        if (taBase) baseName = taBase;
      } // 'title' — оставляем slugify(title) из fb2.js
      report(0.88, L('stage_uploading'));
      var up = await uploadWithUniqueName(destDir, outBlob, baseName, naming && naming.reserved, function (frac) {
        report(0.88 + 0.12 * frac, L('stage_uploading_pct', { pct: Math.round(frac * 100) }));
      });
      report(1, L('stage_done'));
      var convertWarning = '';
      if (res.warnings && res.warnings.length) {
        convertWarning = L('convert_warnings', { n: res.warnings.length, msg: res.warnings.join('; ') });
      }
      var allWarnings = [convertWarning, optimizerWarning].filter(Boolean).join(' ');
      return { dest: up.dest, filename: up.filename, title: res.title, warning: allWarnings };
    }

    function jobOptSettings(args) {
      var s = defaultOptSettings();
      if (args.quality !== undefined) {
        var q = Number(args.quality);
        if (isFinite(q) && q >= 1 && q <= 100) s.quality = q;
      }
      if (args.device !== undefined) {
        if (String(args.device) === 'auto') s.device = 'auto';
        else {
          var dk = normalizeDeviceKey(args.device);
          if (dk) s.device = dk;
        }
      }
      if (args.autoCrop !== undefined) {
        s.autoCrop = args.autoCrop === true || args.autoCrop === 1 || args.autoCrop === 'true';
      }
      if (args.overlap !== undefined) {
        var o = Number(args.overlap);
        if (isFinite(o) && o >= 0 && o <= 50) s.overlap = o;
      }
      if (args.handedness !== undefined) {
        s.handedness = args.handedness === 'left' ? 'left' : 'right';
      }
      if (args.imageMode !== undefined) {
        var mode = String(args.imageMode);
        if (['none', 'hsplit', 'vsplit', 'rotate', 'landscape-rotate'].indexOf(mode) >= 0) s.imageMode = mode;
      }
      return s;
    }

    // Действие для внешней автоматизации (рез-т < 192 байт JSON).
    api.registerAction('convert', async function (args) {
      if (!args || !args.path) throw new Error('missing args.path');
      var destDir = normalizeDirPath(args.dest, DEFAULT_DEST);
      var optimize = args.optimize === true || args.optimize === 1;
      var nameMode = (args.nameMode === 'title' || args.nameMode === 'source' || args.nameMode === 'title-author')
        ? args.nameMode
        : ((args.keepName === true || args.keepName === 1) ? 'source' : 'title-author');
      var skipExisting = args.skipExisting === undefined
        ? true
        : (args.skipExisting === true || args.skipExisting === 1);
      var convertOptions = {
        splitLargeChapters: args.splitLargeChapters === true || args.splitLargeChapters === 1,
        maxChapterKb: Number(args.maxChapterKb) > 0 ? Number(args.maxChapterKb) : 100
      };
      var names = await fetchDirNames(destDir);
      // URL-декодирование имени (в args.path путь может быть %-закодирован).
      var srcName = String(args.path);
      var srcBase;
      try {
        srcBase = decodeURIComponent(srcName).split('/').pop();
      } catch (e) {
        srcBase = srcName.split('/').pop();
      }
      var res = await processTask({
        name: srcBase,
        read: function () { return fetchAsBuffer(String(args.path)); }
      }, destDir, optimize, function () {}, jobOptSettings(args),
      { nameMode: nameMode, reserved: names, skipExisting: skipExisting }, convertOptions);
      // Результат не должен превышать лимит 192 байт на поле `result` в
      // /api/plugin-jobs (char[192]), поэтому полный путь не возвращаем.
      return { ok: true, skipped: !!(res && res.skipped) };
    });

    // Адаптивные стили плагина: не даём grid-элементу #plugin-container
    // расползаться от длинных <option>, выравниваем стрелку селекта
    // (собственный ::after вместо background-image прошивки, который
    // на мобильных браузерах уезжал вверх) и увеличиваем touch-цели.
    function injectStyles() {
      if (document.getElementById('fb2x-style')) return;
      var st = document.createElement('style');
      st.id = 'fb2x-style';
      st.textContent = [
        '#plugin-container { grid-template-columns: minmax(0, 1fr); }',
        '#plugin-container > .card { min-width: 0; max-width: 100%; box-sizing: border-box; }',
        '.fb2x { box-sizing: border-box; min-width: 0; max-width: 100%; overflow-wrap: anywhere; padding: 12px 4px; color: var(--font-color, inherit); }',
        '.fb2x * { box-sizing: border-box; }',
        '.fb2x h2 { margin: 0 0 8px; }',
        '.fb2x h3 { font-size: 16px; line-height: 1.3; margin: 10px 0 6px; }',
        '.fb2x .fb2x-desc { color: var(--muted-color, #777); margin: 0 0 8px; }',
        '.fb2x .fb2x-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 8px 0; }',
        '.fb2x .fb2x-row > label { flex: 1 1 180px; min-width: 0; display: flex; flex-direction: column; gap: 4px; }',
        '.fb2x .fb2x-row > input[type="text"] { flex: 1 1 140px; width: auto; min-width: 0; }',
        '.fb2x select, .fb2x input[type="text"] { width: 100%; max-width: 100%; min-width: 0; font-size: 16px; }',
        '.fb2x .fb2x-row > label select, .fb2x .fb2x-row > label input { font-size: 16px; }',
        '.fb2x select { -webkit-appearance: none; appearance: none; background-image: none !important; padding-right: 38px; }',
        '.fb2x .fb2x-select { position: relative; display: block; width: 100%; min-width: 0; }',
        '.fb2x .fb2x-select::after { content: ""; position: absolute; right: 14px; top: 50%; width: 9px; height: 9px; margin-top: -7px; border-right: 2px solid var(--muted-color, #8a8f98); border-bottom: 2px solid var(--muted-color, #8a8f98); transform: rotate(45deg); pointer-events: none; }',
        '.fb2x .fb2x-drop { border: 2px dashed var(--control-border, #b9c6d8); border-radius: 8px; padding: 16px 12px; text-align: center; cursor: pointer; }',
        '.fb2x .fb2x-drop.fb2x-dragover { border-color: var(--accent-color, #b9c6d8); background: var(--accent-color-10, #eef3fa); }',
        '.fb2x .fb2x-checks { display: flex; flex-wrap: wrap; gap: 4px 14px; margin-top: 4px; }',
        '.fb2x .fb2x-check { display: flex; align-items: flex-start; gap: 6px; width: 100%; max-width: 100%; min-height: 44px; cursor: pointer; font-size: 15px; line-height: 1.35; }',
        '.fb2x .fb2x-check > span { flex: 1 1 auto; min-width: 0; white-space: normal; overflow-wrap: anywhere; }',
        '.fb2x .fb2x-check input { width: 18px !important; height: 18px; margin: 2px 0 0 0 !important; flex: 0 0 auto; }',
        '.fb2x .fb2x-panel { border: 1px solid var(--border-color, #dde3ea); border-radius: 8px; padding: 10px 12px; margin: 6px 0 10px; font-size: 14px; min-width: 0; }',
        '.fb2x .fb2x-panel.fb2x-disabled { opacity: .5; }',
        '.fb2x .fb2x-sec.fb2x-disabled { opacity: .5; }',
        '.fb2x .fb2x-details { margin: 6px 0 10px; }',
        '.fb2x .fb2x-details > summary { list-style: none; cursor: pointer; display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 6px 2px; font-size: 15px; font-weight: 600; user-select: none; flex-wrap: wrap; }',
        '.fb2x .fb2x-details > summary .fb2x-summary { min-width: 0; }',
        '.fb2x .fb2x-details > summary::-webkit-details-marker { display: none; }',
        '.fb2x .fb2x-details > summary::before { content: "\\25B8"; display: inline-block; width: 14px; text-align: center; font-size: 12px; color: var(--muted-color, #8a8f98); }',
        '.fb2x .fb2x-details[open] > summary::before { content: "\\25BE"; }',
        '.fb2x .fb2x-sec { margin: 8px 0; min-width: 0; }',
        '.fb2x .fb2x-sec-title { font-weight: 600; margin-bottom: 4px; }',
        '.fb2x .fb2x-split-sub { margin: 2px 0 4px 26px; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }',
        '.fb2x .fb2x-split-sub label { flex: 1 1 180px; min-width: 0; display: flex; flex-direction: column; gap: 4px; font-size: 15px; }',
        '.fb2x .fb2x-split-sub.fb2x-disabled { opacity: .5; }',
        '.fb2x .fb2x-split-hint { margin: 0 0 6px 26px; font-size: 13px; color: var(--muted-color, #555); }',
        '.fb2x .fb2x-split-desc { margin: -2px 0 4px 26px; font-size: 13px; }',
        '.fb2x .fb2x-radio { display: flex; flex-wrap: wrap; gap: 6px 14px; }',
        '.fb2x .fb2x-radio label { display: inline-flex; align-items: center; gap: 6px; min-height: 44px; font-size: 15px; cursor: pointer; }',
        '.fb2x .fb2x-radio input { width: 18px !important; height: 18px; margin: 0; flex: 0 0 auto; }',
        '.fb2x button.fb2x-btn { min-height: 48px; padding: 8px 14px; font-size: 15px; line-height: 1.2; border-radius: 8px; border: 1px solid var(--button-bg, #4a7a62); background: var(--button-bg, #4a7a62); color: var(--button-text, #fff); flex: 0 0 auto; cursor: pointer; }',
        '.fb2x button.fb2x-btn:disabled { opacity: .55; }',
        '.fb2x button.fb2x-btn-secondary { background: transparent; color: var(--font-color, #2c3e50); border-color: var(--control-border, #b9c6d8); }',
        '.fb2x button.fb2x-btn-ghost { background: transparent; color: var(--muted-color, #555); border-color: transparent; padding: 8px 10px; }',
        '.fb2x .fb2x-status { white-space: pre-line; color: var(--font-color, #2c3e50); }',
        '.fb2x .fb2x-status.fb2x-warn { color: var(--warning-text, #78561d); }',
        '.fb2x .fb2x-summary { font-size: 13px; color: var(--muted-color, #555); margin-top: 2px; }',
        '.fb2x .fb2x-sticky { position: sticky; bottom: 0; background: var(--card-bg, #fff); padding: 6px 0; z-index: 2; border-top: 1px solid var(--border-color, #ddd); }',
        '.fb2x .fb2x-btn-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }',
        '.fb2x .fb2x-extra { margin: 6px 0 10px; }',
        '.fb2x .fb2x-list-meta { font-size: 12px; color: var(--muted-color, #555); margin-left: 6px; }',
        '.fb2x .fb2x-list-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 4px 0; min-width: 0; }',
        '.fb2x .fb2x-list-row > span { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
        '.fb2x .fb2x-head { display: flex; align-items: center; justify-content: space-between; gap: 8px 12px; flex-wrap: wrap; }',
        '.fb2x .fb2x-head h2 { margin: 0; }',
        '.fb2x .fb2x-lang-wrap { display: flex; align-items: center; gap: 8px; margin-left: auto; min-width: 0; }',
        '.fb2x .fb2x-lang-label { font-size: 13px; color: var(--muted-color, #555); white-space: nowrap; }',
        '.fb2x .fb2x-select.fb2x-lang { flex: 0 0 auto; width: auto; min-width: 0; font-size: 14px; }',
        '.fb2x .fb2x-lang select { font-size: 14px; padding: 6px 32px 6px 10px; min-height: 44px; }',
        '.fb2x .fb2x-select.fb2x-lang::after { right: 10px; }',
        '@media (max-width: 480px) {',
        '  .fb2x .fb2x-lang-wrap { margin-left: 0; width: 100%; justify-content: space-between; }',
        '}',
        '.fb2x .fb2x-drop-hint { font-size: 13px; color: var(--muted-color, #555); margin-top: 4px; }',
        '.fb2x .fb2x-res-error { color: var(--danger-color, #c0392b); }',
        '.fb2x .fb2x-res-warn { color: var(--warning-text, #78561d); }',
        '.fb2x .fb2x-result-list { margin: 4px 0 8px; }',
        '.fb2x .fb2x-progress { margin: 6px 0 2px; max-width: 100%; min-width: 0; }',
        '.fb2x .fb2x-progress progress { width: 100%; display: block; }',
        '.fb2x .fb2x-progress .fb2x-status { font-size: 13px; word-break: break-word; }',
        '.fb2x .fb2x-muted { font-size: 14px; color: var(--muted-color, #555); }',
        '.fb2x .fb2x-status.fb2x-error { color: var(--danger-color, #c0392b); }',
        '.fb2x .fb2x-icon-btn { min-width: 44px; min-height: 44px; padding: 0 10px; font-size: 20px; line-height: 1; border: 0; background: transparent; color: var(--muted-color, #555); cursor: pointer; }',
        '.fb2x progress { width: 100%; }',
        '@media (max-width: 640px) {',
        '  #plugin-fb2-to-epub { padding: 16px !important; }',
        '  .fb2x { padding: 0; }',
        '  .fb2x .fb2x-panel { padding: 8px 10px; }',
        '  .fb2x .fb2x-row > label { flex-basis: 100%; }',
        '  .fb2x .fb2x-details > summary { min-height: 44px; font-size: 16px; }',
        '}'
      ].join('\n');
      document.head.appendChild(st);
    }

    function wrapSelect(sel) {
      var w = document.createElement('span');
      w.className = 'fb2x-select';
      w.appendChild(sel);
      return w;
    }

    function buildCard(container, api) {
      injectStyles();
      var card = document.createElement('div');
      card.className = 'fb2x';

      // --- Шапка: заголовок + компактный выбор языка ---
      var head = document.createElement('div');
      head.className = 'fb2x-head';
      var h2 = document.createElement('h2');
      h2.textContent = 'FB2 to EPUB';
      head.appendChild(h2);
      var langSel = document.createElement('select');
      langSel.setAttribute('aria-label', L('language'));
      [['auto', 'lang_auto'], ['ru', 'ru'], ['en', 'en']].forEach(function (o) {
        var opt = document.createElement('option');
        opt.value = o[0];
        opt.textContent = o[1] === 'lang_auto' ? L('lang_auto') : (o[1] === 'ru' ? 'Русский' : 'English');
        if (o[0] === langSetting) opt.selected = true;
        langSel.appendChild(opt);
      });
      langSel.onchange = function () {
        if (busy) { langSel.value = langSetting; return; }
        persistState();
        langSetting = langSel.value;
        if (uiState.remember !== false) {
          try { window.localStorage.setItem(LANG_KEY, langSetting); } catch (e) {}
        } else {
          try { window.localStorage.removeItem(LANG_KEY); } catch (e) {}
        }
        container.replaceChildren();
        uiButtons.length = 0;
        loadDeviceStatus().then(function () { buildCard(container, api); });
      };
      var langRow = document.createElement('label');
      langRow.className = 'fb2x-lang-wrap';
      var langLabel = document.createElement('span');
      langLabel.className = 'fb2x-lang-label';
      bindText(langLabel, 'lang_label');
      langRow.appendChild(langLabel);
      var langWrap = document.createElement('span');
      langWrap.className = 'fb2x-select fb2x-lang';
      langWrap.appendChild(langSel);
      langRow.appendChild(langWrap);
      head.appendChild(langRow);
      card.appendChild(head);

      var desc = document.createElement('p');
      desc.className = 'fb2x-desc';
      bindText(desc, 'desc');
      card.appendChild(desc);

      var rememberRow = document.createElement('label');
      rememberRow.className = 'fb2x-check';
      var rememberCheck = document.createElement('input');
      rememberCheck.type = 'checkbox';
      rememberCheck.checked = uiState.remember !== false;
      rememberRow.appendChild(rememberCheck);
      var rememberText = document.createElement('span');
      bindText(rememberText, 'remember_settings');
      rememberRow.appendChild(rememberText);
      card.appendChild(rememberRow);

      // --- Прогресс показывается под той кнопкой, которая нажата ---
      // У каждой кнопки/строки свой небольшой блок (полоса + стадия + итог).
      var panels = [];
      var activePanel = null;
      var localPanel = null, refreshPanel = null, convertAllPanel = null;

      function makeProgressPanel(host, afterEl) {
        var el = document.createElement('div');
        el.className = 'fb2x-progress';
        el.hidden = true;
        var pr = document.createElement('progress');
        pr.max = 100; pr.value = 0;
        pr.setAttribute('aria-label', L('progress_label'));
        pr.setAttribute('role', 'progressbar');
        pr.setAttribute('aria-valuemin', '0');
        pr.setAttribute('aria-valuemax', '100');
        pr.setAttribute('aria-valuenow', '0');
        el.appendChild(pr);
        var st = document.createElement('div');
        st.className = 'fb2x-muted fb2x-status';
        st.setAttribute('role', 'status');
        st.setAttribute('aria-live', 'polite');
        st.textContent = '';
        el.appendChild(st);
        var rl = document.createElement('div');
        rl.className = 'fb2x-result-list';
        el.appendChild(rl);
        var fm = document.createElement('button');
        fm.type = 'button';
        fm.className = 'fb2-btn fb2x-btn fb2x-btn-ghost';
        bindText(fm, 'open_fm');
        fm.hidden = true;
        fm.onclick = function () {
          try { window.open('/files', '_blank', 'noopener'); } catch (e) {}
        };
        el.appendChild(fm);
        if (afterEl && afterEl.parentNode === host) host.insertBefore(el, afterEl.nextSibling);
        else host.appendChild(el);
        var panel = {
          el: el, bar: pr, status: st, results: rl, link: fm,
          reset: function () {
            pr.value = 0; pr.setAttribute('aria-valuenow', '0');
            st.textContent = '';
            st.classList.remove('fb2x-error', 'fb2x-warn');
            rl.replaceChildren();
            fm.hidden = true;
          },
          show: function () { el.hidden = false; }
        };
        panels.push(panel);
        return panel;
      }
      function setProgress(frac, text) {
        var p = activePanel || localPanel;
        if (!p) return;
        p.show();
        var v = Math.max(0, Math.min(100, Math.round(frac * 100)));
        p.bar.value = v;
        p.bar.setAttribute('aria-valuenow', String(v));
        if (text !== undefined) p.status.textContent = text;
      }
      function setStatus(msg, isErr, panel) {
        var p = panel || activePanel || localPanel || refreshPanel;
        if (!p) return;
        p.show();
        p.status.textContent = msg;
        p.status.classList.toggle('fb2x-error', !!isErr);
        p.status.classList.remove('fb2x-warn');
      }
      function renderResults(results, panel) {
        var p = panel || activePanel || localPanel;
        if (!p) return;
        p.results.replaceChildren();
        results.forEach(function (r) {
          var row = document.createElement('div');
          row.className = 'fb2x-list-row fb2x-muted' +
            (r.kind === 'error' ? ' fb2x-res-error' : (r.kind === 'warn' ? ' fb2x-res-warn' : ''));
          var sp = document.createElement('span');
          sp.textContent = r.text;
          row.appendChild(sp);
          p.results.appendChild(row);
        });
      }

      function setBusy(v) {
        busy = v;
        uiButtons.forEach(function (b) {
          if (v) {
            b.dataset.wasDisabled = b.disabled ? '1' : '0';
            b.disabled = true;
          } else {
            b.disabled = b.dataset.wasDisabled === '1';
          }
        });
      }

      function makeButton(label, onClick, variant) {
        var b = document.createElement('button');
        b.type = 'button';
        b.textContent = label;
        b.className = 'fb2-btn fb2x-btn' + (variant ? ' fb2x-btn-' + variant : '');
        b.onclick = onClick;
        uiButtons.push(b);
        return b;
      }

      function formatSize(bytes) {
        var n = Number(bytes) || 0;
        if (n < 1024) return n + ' B';
        if (n < 1024 * 1024) return L('kb', { n: Math.round(n / 1024) });
        return (n / 1024 / 1024).toFixed(1) + ' MB';
      }

      // ============ Секция 1: книги с телефона / ПК → /books ============
      var sec1 = document.createElement('div');
      sec1.style.borderTop = '1px solid var(--border-color, #ddd)';
      sec1.style.paddingTop = '8px';

      var h3a = document.createElement('h3');
      bindText(h3a, 'sec1');
      sec1.appendChild(h3a);

      var dropZone = document.createElement('div');
      dropZone.className = 'fb2x-drop';
      dropZone.setAttribute('role', 'button');
      dropZone.tabIndex = 0;
      dropZone.setAttribute('aria-label', L('drop') + '. ' + L('drop_hint'));
      var dropMain = document.createElement('div');
      bindText(dropMain, 'drop');
      dropZone.appendChild(dropMain);
      var dropHint = document.createElement('div');
      dropHint.className = 'fb2x-drop-hint';
      bindText(dropHint, 'drop_hint');
      dropZone.appendChild(dropHint);
      var fileInput = document.createElement('input');
      fileInput.type = 'file';
      fileInput.multiple = true;
      fileInput.accept = '.fb2,.zip';
      fileInput.style.display = 'none';
      dropZone.onclick = function () { fileInput.click(); };
      dropZone.onkeydown = function (e) {
        if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
          e.preventDefault();
          fileInput.click();
        }
      };
      dropZone.ondragover = function (e) { e.preventDefault(); dropZone.classList.add('fb2x-dragover'); };
      dropZone.ondragleave = function () { dropZone.classList.remove('fb2x-dragover'); };
      dropZone.ondrop = function (e) {
        e.preventDefault();
        dropZone.classList.remove('fb2x-dragover');
        addLocalFiles(e.dataTransfer.files);
      };
      fileInput.onchange = function () { addLocalFiles(fileInput.files); fileInput.value = ''; };
      sec1.appendChild(dropZone);
      sec1.appendChild(fileInput);

      var localList = document.createElement('div');
      localList.style.margin = '6px 0';
      sec1.appendChild(localList);

      var localInfoRow = document.createElement('div');
      localInfoRow.className = 'fb2x-list-row';
      var localCount = document.createElement('div');
      localCount.className = 'fb2x-muted';
      var clearAllBtn = makeButton(L('clear_all'), function () {
        localFiles = [];
        renderLocalList();
      }, 'ghost');
      clearAllBtn.hidden = true;
      localInfoRow.appendChild(localCount);
      localInfoRow.appendChild(clearAllBtn);
      sec1.appendChild(localInfoRow);

      function renderLocalList() {
        localList.replaceChildren();
        localFiles.forEach(function (item, idx) {
          var row = document.createElement('div');
          row.className = 'fb2x-list-row fb2x-muted';
          var n = document.createElement('span');
          n.textContent = item.name;
          var meta = document.createElement('span');
          meta.className = 'fb2x-list-meta';
          meta.textContent = formatSize(item.file && item.file.size);
          var x = document.createElement('button');
          x.type = 'button';
          x.className = 'fb2x-icon-btn';
          x.textContent = '×';
          x.title = L('remove');
          x.setAttribute('aria-label', L('remove'));
          x.onclick = function () { localFiles.splice(idx, 1); renderLocalList(); };
          row.appendChild(n);
          row.appendChild(meta);
          row.appendChild(x);
          localList.appendChild(row);
        });
        localCount.textContent = localFiles.length ? L('selected', { n: localFiles.length }) : '';
        clearAllBtn.hidden = !localFiles.length;
        localBtn.disabled = busy || !localFiles.length;
        localBtn.textContent = localFiles.length ? L('convert_upload_n', { n: localFiles.length }) : L('convert_upload');
      }

      function addLocalFiles(list) {
        if (!list) return;
        var added = 0, skipped = 0;
        for (var i = 0; i < list.length; i++) {
          var f = list[i];
          if (!f) continue;
          if (!isFb2(f.name)) { skipped++; continue; }
          if (localFiles.some(function (x) { return x.name === f.name && x.file.size === f.size; })) continue;
          localFiles.push({ file: f, name: f.name });
          added++;
        }
        if (added || skipped) renderLocalList();
        if (added) setStatus(L('added', { n: added }));
        else if (skipped) setStatus(L('not_supported_files', { n: skipped }), true);
        else if (!localFiles.length) setStatus(L('no_files_selected'), true);
      }

      // --- Главный переключатель оптимизации ---
      var optRow = document.createElement('label');
      optRow.className = 'fb2x-check';
      optRow.style.display = 'flex';
      optRow.style.alignItems = 'flex-start';
      optRow.style.width = '100%';
      optRow.style.margin = '8px 0 2px';
      var optCheck = document.createElement('input');
      optCheck.type = 'checkbox';
      optCheck.checked = uiState.optimize !== false;
      optRow.appendChild(optCheck);
      optRow.appendChild(document.createTextNode(' '));
      var optLabel = document.createElement('span');
      bindText(optLabel, 'optimize');
      optRow.appendChild(optLabel);
      sec1.appendChild(optRow);
      var optDesc = document.createElement('div');
      optDesc.className = 'fb2x-muted';
      bindText(optDesc, 'optimize_desc');
      sec1.appendChild(optDesc);

      // --- Всё остальное — в свёрнутом блоке «Дополнительно» ---
      var optDetails = document.createElement('details');
      optDetails.className = 'fb2x-details fb2x-extra';
      optDetails.open = !!uiState.optOpen;
      var optSummary = document.createElement('summary');
      var optSummaryLabel = document.createElement('span');
      bindText(optSummaryLabel, 'extra_toggle');
      optSummary.appendChild(optSummaryLabel);
      var extraMeta = document.createElement('span');
      extraMeta.className = 'fb2x-summary';
      optSummary.appendChild(extraMeta);
      optDetails.appendChild(optSummary);

      var optPanel = document.createElement('div');
      optPanel.className = 'fb2x-panel';
      optDetails.appendChild(optPanel);

      function syncOptControls() {
        var disabled = !optCheck.checked;
        var secs = optPanel.querySelectorAll('.fb2x-opt-only');
        for (var j = 0; j < secs.length; j++) {
          secs[j].classList.toggle('fb2x-disabled', disabled);
        }
        var controls = optPanel.querySelectorAll('.fb2x-opt-only input, .fb2x-opt-only select, .fb2x-opt-only button');
        for (var i = 0; i < controls.length; i++) {
          controls[i].disabled = disabled;
        }
        syncSplitControls();
      }
      optCheck.onchange = syncOptControls;

      function makeSection(title) {
        var sec = document.createElement('div');
        sec.className = 'fb2x-sec fb2x-opt-only';
        var t = document.createElement('div');
        t.className = 'fb2x-sec-title';
        t.textContent = title;
        sec.appendChild(t);
        optPanel.appendChild(sec);
        return sec;
      }
      function makeRadioGroup(sec, name, options, selected) {
        var wrap = document.createElement('div');
        wrap.className = 'fb2x-radio';
        options.forEach(function (o) {
          var lab = document.createElement('label');
          var r = document.createElement('input');
          r.type = 'radio'; r.name = name; r.value = o.value;
          r.checked = o.value === selected;
          lab.appendChild(r);
          lab.appendChild(document.createTextNode(o.label));
          wrap.appendChild(lab);
        });
        sec.appendChild(wrap);
        return wrap;
      }

      // Пресеты (в «Дополнительно» больше 5 параметров)
      var presetsSec = document.createElement('div');
      presetsSec.className = 'fb2x-sec fb2x-opt-only';
      var presetsTitle = document.createElement('div');
      presetsTitle.className = 'fb2x-sec-title';
      bindText(presetsTitle, 'presets_label');
      presetsSec.appendChild(presetsTitle);
      var presetsRow = document.createElement('div');
      presetsRow.className = 'fb2x-btn-row';
      presetsRow.appendChild(makeButton(L('preset_reader'), function () { applyPreset('reader'); }, 'secondary'));
      presetsRow.appendChild(makeButton(L('preset_economy'), function () { applyPreset('economy'); }, 'secondary'));
      presetsSec.appendChild(presetsRow);
      optPanel.appendChild(presetsSec);

      // Папка назначения
      var optsRow = document.createElement('div');
      optsRow.className = 'fb2x-row';
      var destLabel = document.createElement('label');
      bindText(destLabel, 'dest');
      var destInput = document.createElement('input');
      destInput.type = 'text';
      destInput.value = uiState.dest || DEFAULT_DEST;
      destLabel.appendChild(destInput);
      optsRow.appendChild(destLabel);
      optPanel.appendChild(optsRow);

      // Имя результата
      var nameRow = document.createElement('div');
      nameRow.className = 'fb2x-row';
      var nameLabel = document.createElement('label');
      var nameLabelText = document.createElement('span');
      bindText(nameLabelText, 'name_mode_label');
      nameLabel.appendChild(nameLabelText);
      var nameSel = document.createElement('select');
      [['title-author', L('name_title_author')], ['title', L('name_title')], ['source', L('name_source')]].forEach(function (o) {
        var opt = document.createElement('option');
        opt.value = o[0]; opt.textContent = o[1];
        if (o[0] === (uiState.nameMode || 'title-author')) opt.selected = true;
        nameSel.appendChild(opt);
      });
      if (!nameSel.value) nameSel.value = 'title-author';
      nameLabel.appendChild(wrapSelect(nameSel));
      nameRow.appendChild(nameLabel);
      optPanel.appendChild(nameRow);

      // Пояснение к оптимизации
      var optHint = document.createElement('div');
      optHint.className = 'fb2x-muted';
      bindText(optHint, 'opt_hint');
      optPanel.appendChild(optHint);

      // --- Группа «Книга» ---
      var bookSec = document.createElement('div');
      bookSec.className = 'fb2x-sec fb2x-book-group';
      var bookTitle = document.createElement('div');
      bookTitle.className = 'fb2x-sec-title';
      bindText(bookTitle, 'book_section');
      bookSec.appendChild(bookTitle);

      var skipRow = document.createElement('label');
      skipRow.className = 'fb2x-check';
      var skipCheck = document.createElement('input');
      skipCheck.type = 'checkbox';
      skipCheck.checked = uiState.skipExisting !== false;
      skipRow.appendChild(skipCheck);
      var skipText = document.createElement('span');
      bindText(skipText, 'skip_existing');
      skipRow.appendChild(skipText);
      bookSec.appendChild(skipRow);

      var splitRow = document.createElement('label');
      splitRow.className = 'fb2x-check';
      var splitCheck = document.createElement('input');
      splitCheck.type = 'checkbox';
      splitCheck.checked = !!uiState.splitLargeChapters;
      splitRow.appendChild(splitCheck);
      var splitText = document.createElement('span');
      bindText(splitText, 'split_chapters');
      splitRow.appendChild(splitText);
      bookSec.appendChild(splitRow);

      var splitDesc = document.createElement('div');
      splitDesc.className = 'fb2x-split-desc fb2x-muted';
      bindText(splitDesc, 'split_chapters_desc');
      bookSec.appendChild(splitDesc);

      var splitSub = document.createElement('div');
      splitSub.className = 'fb2x-split-sub';
      var splitSizeLabel = document.createElement('label');
      var splitSizeText = document.createElement('span');
      bindText(splitSizeText, 'split_size');
      splitSizeLabel.appendChild(splitSizeText);
      var splitSizeSel = document.createElement('select');
      [['30', 'split_30'], ['100', 'split_100'], ['350', 'split_max']].forEach(function (o) {
        var opt = document.createElement('option');
        opt.value = o[0];
        opt.textContent = L(o[1]);
        if (o[0] === String(uiState.maxChapterKb || 100)) opt.selected = true;
        splitSizeSel.appendChild(opt);
      });
      if (!splitSizeSel.value) splitSizeSel.value = '100';
      splitSizeLabel.appendChild(wrapSelect(splitSizeSel));
      splitSub.appendChild(splitSizeLabel);
      bookSec.appendChild(splitSub);

      var splitHint = document.createElement('div');
      splitHint.className = 'fb2x-split-hint';
      bindText(splitHint, 'split_hint');
      bookSec.appendChild(splitHint);

      function syncSplitControls() {
        var off = !splitCheck.checked;
        splitSizeSel.disabled = off;
        splitSub.classList.toggle('fb2x-disabled', off);
      }
      splitCheck.onchange = syncSplitControls;
      syncSplitControls();
      optPanel.appendChild(bookSec);

      // Качество картинок
      var qSec = makeSection(L('opt_quality'));
      var qSel = document.createElement('select');
      [30, 45, 60, 75, 85, 95].forEach(function (v) {
        var o = document.createElement('option');
        o.value = v; o.textContent = v + '%';
        if (v === uiState.quality) o.selected = true;
        qSel.appendChild(o);
      });
      if (!qSel.value) qSel.value = '85';
      qSec.appendChild(wrapSelect(qSel));

      // Экран ридера: Авто + Другое устройство…
      var DEVICE_ORDER = ['X4', 'X3', 'xteink_x3_uc8279', 'xteink_x4_pro', 'xteink_x4_classic', 'sticky', 'metalio_eink4',
        'metalio_eink4_plus', 'eego_a4', 'picco', 'ws397', 'onepage', 'm5stack_paper_mono', 'lilygo_t5s3',
        'm5paper_v11', 'm5paper_s3', 'silkscreen', 'seeed_e1001', 'murphy_m4', 'murphy_m3', 'm5stack_papercolor'];
      var devSec = makeSection(L('opt_device'));
      var devSel = document.createElement('select');
      var autoOpt = document.createElement('option');
      autoOpt.value = 'auto';
      var detectedName = '';
      if (detectedDevice && DEVICE_PROFILES[detectedDevice]) {
        detectedName = DEVICE_PROFILES[detectedDevice].label;
      } else if (deviceStatus && deviceStatus.device) {
        detectedName = String(deviceStatus.device);
      }
      autoOpt.textContent = detectedName ? L('dev_auto', { device: detectedName }) : L('dev_auto_none');
      if (deviceStatus && deviceStatus.version) autoOpt.title = 'CrossPoint ' + deviceStatus.version;
      devSel.appendChild(autoOpt);
      var otherOpt = document.createElement('option');
      otherOpt.value = 'other';
      otherOpt.textContent = L('dev_other');
      devSel.appendChild(otherOpt);
      devSec.appendChild(wrapSelect(devSel));

      var devOtherRow = document.createElement('div');
      devOtherRow.className = 'fb2x-row';
      var devOtherSel = document.createElement('select');
      var seenDev = {};
      DEVICE_ORDER.forEach(function (k) {
        if (seenDev[k] || !DEVICE_PROFILES[k]) return;
        seenDev[k] = true;
        var e = document.createElement('option');
        e.value = k;
        e.textContent = DEVICE_PROFILES[k].label + ' (' + DEVICE_PROFILES[k].width + '×' + DEVICE_PROFILES[k].height + ')';
        devOtherSel.appendChild(e);
      });
      devOtherRow.appendChild(wrapSelect(devOtherSel));
      devSec.appendChild(devOtherRow);
      var devWarn = document.createElement('div');
      devWarn.className = 'fb2x-muted';
      bindText(devWarn, 'dev_unknown');
      devSec.appendChild(devWarn);

      var savedDev = (uiState.device && uiState.device !== 'auto')
        ? (normalizeDeviceKey(uiState.device) || uiState.device) : 'auto';
      if (savedDev !== 'auto' && DEVICE_PROFILES[savedDev]) {
        devSel.value = 'other';
        devOtherSel.value = savedDev;
      } else {
        devSel.value = 'auto';
      }
      function syncDeviceControls() {
        var other = devSel.value === 'other';
        devOtherRow.style.display = other ? '' : 'none';
        devWarn.style.display = (!other && !detectedDevice) ? '' : 'none';
      }
      devSel.onchange = syncDeviceControls;
      syncDeviceControls();

      // Большие картинки (режим)
      var mSec = makeSection(L('opt_mode'));
      var modeWrap = makeRadioGroup(mSec, 'fb2-imgmode', [
        { value: 'none', label: L('mode_normal') },
        { value: 'hsplit', label: L('mode_h') },
        { value: 'vsplit', label: L('mode_v') },
        { value: 'rotate', label: L('mode_rotate') },
        { value: 'landscape-rotate', label: L('mode_auto') }
      ], uiState.imageMode || 'none');
      var modeHint = document.createElement('div');
      modeHint.className = 'fb2x-muted';
      bindText(modeHint, 'mode_hint');
      mSec.appendChild(modeHint);

      // Поворот картинки — показываем только в режимах с поворотом
      var gSec = makeSection(L('rot_label'));
      makeRadioGroup(gSec, 'fb2-hand', [
        { value: 'right', label: L('rot_cw') },
        { value: 'left', label: L('rot_ccw') }
      ], uiState.handedness === 'left' ? 'left' : 'right');
      var rotDesc = document.createElement('div');
      rotDesc.className = 'fb2x-muted';
      bindText(rotDesc, 'rot_desc');
      gSec.appendChild(rotDesc);

      function getSelectedImageMode() {
        var modeEl = optPanel.querySelector('input[name="fb2-imgmode"]:checked');
        return modeEl ? modeEl.value : 'none';
      }
      function syncRotationVisibility() {
        var m = getSelectedImageMode();
        var need = (m === 'hsplit' || m === 'rotate' || m === 'landscape-rotate');
        gSec.style.display = need ? '' : 'none';
        oSec.style.display = (m === 'hsplit' || m === 'vsplit' || m === 'landscape-rotate') ? '' : 'none';
      }
      modeWrap.addEventListener('change', function () { syncRotationVisibility(); persistState(); });

      // Обрезка полей
      var cSec = makeSection(L('autocrop'));
      var cropLab = document.createElement('label');
      cropLab.className = 'fb2x-check';
      var cropCheck = document.createElement('input');
      cropCheck.type = 'checkbox';
      cropCheck.checked = !!uiState.autoCrop;
      cropLab.appendChild(cropCheck);
      cropLab.appendChild(document.createTextNode(L('autocrop_on')));
      cSec.appendChild(cropLab);
      var cropDesc = document.createElement('div');
      cropDesc.className = 'fb2x-muted';
      cropDesc.textContent = L('autocrop_desc');
      cSec.appendChild(cropDesc);

      // Перекрытие при разрезе
      var oSec = makeSection(L('opt_overlap'));
      var oSel = document.createElement('select');
      [5, 10, 15].forEach(function (v) {
        var e = document.createElement('option');
        e.value = v; e.textContent = v + '%';
        if (v === uiState.overlap) e.selected = true;
        oSel.appendChild(e);
      });
      if (!oSel.value) oSel.value = '5';
      oSec.appendChild(wrapSelect(oSel));
      var oDesc = document.createElement('div');
      oDesc.className = 'fb2x-muted';
      bindText(oDesc, 'opt_overlap_desc');
      oSec.appendChild(oDesc);
      syncRotationVisibility();

      function setImageMode(v) {
        var el = optPanel.querySelector('input[name="fb2-imgmode"][value="' + v + '"]');
        if (el) el.checked = true;
      }
      function applyPreset(kind) {
        if (kind === 'economy') {
          qSel.value = '45';
          cropCheck.checked = true;
          oSel.value = '15';
          setImageMode('landscape-rotate');
        } else {
          qSel.value = '85';
          cropCheck.checked = false;
          oSel.value = '5';
          setImageMode('none');
        }
        syncRotationVisibility();
        persistState();
      }

      function readOptSettings() {
        var hand = optPanel.querySelector('input[name="fb2-hand"]:checked');
        var mode = optPanel.querySelector('input[name="fb2-imgmode"]:checked');
        return {
          quality: Number(qSel.value) || 85,
          device: (devSel.value === 'other') ? (devOtherSel.value || 'auto') : 'auto',
          handedness: hand ? hand.value : 'right',
          overlap: Number(oSel.value) || 5,
          autoCrop: cropCheck.checked,
          imageMode: mode ? mode.value : 'none'
        };
      }

      function readFeatureOptions() {
        return {
          skipExisting: !!skipCheck.checked,
          splitLargeChapters: !!splitCheck.checked,
          maxChapterKb: Number(splitSizeSel.value) || 100
        };
      }

      function updateExtraSummary() {
        var nm = (nameSel.options[nameSel.selectedIndex] && nameSel.options[nameSel.selectedIndex].textContent) || '';
        var dst = normalizeDirPath(destInput.value, DEFAULT_DEST);
        var text = L('extra_summary_fmt', { dest: dst, name: nm });
        var modeEl = optPanel.querySelector('input[name="fb2-imgmode"]:checked');
        var mode = modeEl ? modeEl.value : 'none';
        if (mode === 'hsplit' || mode === 'rotate' || mode === 'landscape-rotate') {
          var handEl = optPanel.querySelector('input[name="fb2-hand"]:checked');
          var dir = handEl && handEl.value === 'left' ? L('rot_summary_ccw') : L('rot_summary_cw');
          text += ' · ' + L('summary_rotation_fmt', { dir: dir });
        }
        extraMeta.textContent = text;
      }

      function captureStateFromDom() {
        uiState.remember = !!rememberCheck.checked;
        uiState.dest = normalizeDirPath(destInput.value, DEFAULT_DEST);
        uiState.folder = normalizeDirPath(folderInput.value, DEFAULT_DEST);
        uiState.nameMode = nameSel.value || 'title-author';
        uiState.optimize = !!optCheck.checked;
        uiState.optOpen = !!optDetails.open;
        uiState.skipExisting = !!skipCheck.checked;
        uiState.splitLargeChapters = !!splitCheck.checked;
        uiState.maxChapterKb = Number(splitSizeSel.value) || 100;
        uiState.quality = Number(qSel.value) || 85;
        uiState.device = devSel.value === 'other' ? (devOtherSel.value || 'auto') : 'auto';
        uiState.devOther = devOtherSel.value || '';
        var handEl = optPanel.querySelector('input[name="fb2-hand"]:checked');
        uiState.handedness = handEl && handEl.value === 'left' ? 'left' : 'right';
        uiState.autoCrop = !!cropCheck.checked;
        uiState.overlap = Number(oSel.value) || 5;
        var modeEl = optPanel.querySelector('input[name="fb2-imgmode"]:checked');
        uiState.imageMode = modeEl && modeEl.value ? modeEl.value : 'none';
      }

      function persistState() {
        captureStateFromDom();
        saveUiState(uiState);
        if (uiState.remember !== false) {
          try { window.localStorage.setItem(LANG_KEY, langSetting); } catch (e) {}
        }
        updateExtraSummary();
      }

      // --- Главная кнопка конвертации ---
      var localBtn = makeButton(L('convert_upload'), function () {
        if (!localFiles.length) return;
        var dest = normalizeDirPath(destInput.value, DEFAULT_DEST);
        var tasks = localFiles.map(function (item) {
          return { name: item.name, read: function () { return item.file.arrayBuffer(); } };
        });
        runBatch(tasks, dest, optCheck.checked, nameSel.value, readFeatureOptions(), localPanel).then(function () {
          localFiles = [];
          renderLocalList();
        });
      }, 'primary');
      localBtn.disabled = true;
      sec1.appendChild(optDetails);
      sec1.appendChild(localBtn);
      localPanel = makeProgressPanel(sec1, localBtn);
      card.appendChild(sec1);

      // ============ Секция 2: книги на ридере ============
      var sec2 = document.createElement('div');
      sec2.style.borderTop = '1px solid var(--border-color, #ddd)';
      sec2.style.marginTop = '12px';
      sec2.style.paddingTop = '8px';

      var sec2Head = document.createElement('div');
      sec2Head.style.display = 'flex';
      sec2Head.style.alignItems = 'center';
      sec2Head.style.justifyContent = 'space-between';
      sec2Head.style.gap = '8px';
      var h3b = document.createElement('h3');
      h3b.textContent = L('sec2');
      var refreshBtn = makeButton(L('refresh'), function () { renderList(); }, 'ghost');
      sec2Head.appendChild(h3b);
      sec2Head.appendChild(refreshBtn);
      sec2.appendChild(sec2Head);
      refreshPanel = makeProgressPanel(sec2, sec2Head);

      var keepHint = document.createElement('div');
      keepHint.className = 'fb2x-muted';
      bindText(keepHint, 'keep_sources');
      sec2.appendChild(keepHint);

      var row = document.createElement('div');
      row.className = 'fb2x-row';
      var folderLabel = document.createElement('label');
      var folderLabelText = document.createElement('span');
      bindText(folderLabelText, 'folder_label');
      folderLabel.appendChild(folderLabelText);
      var folderInput = document.createElement('input');
      folderInput.type = 'text';
      folderInput.value = uiState.folder || DEFAULT_DEST;
      folderLabel.appendChild(folderInput);
      row.appendChild(folderLabel);
      sec2.appendChild(row);

      var deviceList = document.createElement('div');
      sec2.appendChild(deviceList);

      var convertAllBtn = makeButton(L('convert_all'), function () {
        var folder = normalizeDirPath(folderInput.value, DEFAULT_DEST);
        var files = currentDeviceFiles.slice();
        if (!files.length) return;
        var tasks = files.map(function (f) {
          return { name: f.name, read: function () { return fetchAsBuffer(f.path); } };
        });
        runBatch(tasks, folder, optCheck.checked, nameSel.value, readFeatureOptions(), convertAllPanel);
      }, 'secondary');
      sec2.appendChild(convertAllBtn);
      convertAllPanel = makeProgressPanel(sec2, convertAllBtn);
      card.appendChild(sec2);

      var currentDeviceFiles = [];

      async function listFb2(folder) {
        var r = await fetch('/api/files?path=' + encodeURIComponent(folder || '/'));
        if (!r.ok) throw new Error('/api/files ' + r.status);
        var items = await r.json();
        if (!Array.isArray(items)) throw new Error('Unexpected /api/files response');
        return items
          .filter(function (it) { return !it.isDirectory && isFb2(it.name); })
          .map(function (it) { return { name: it.name, path: (folder === '/' ? '' : folder) + '/' + it.name }; });
      }

      async function renderList() {
        deviceList.replaceChildren();
        try {
          var folder = normalizeDirPath(folderInput.value, DEFAULT_DEST);
          folderInput.value = folder;
          currentDeviceFiles = await listFb2(folder);
          h3b.textContent = currentDeviceFiles.length
            ? L('sec2_count', { n: currentDeviceFiles.length })
            : L('sec2');
          convertAllBtn.disabled = busy || !currentDeviceFiles.length;
          if (!currentDeviceFiles.length) {
            var empty = document.createElement('div');
            empty.className = 'fb2x-muted';
            empty.textContent = L('no_books', { folder: folder });
            deviceList.appendChild(empty);
            return;
          }
          currentDeviceFiles.forEach(function (f) {
            var el = document.createElement('div');
            el.className = 'fb2x-list-row';
            var span = document.createElement('span');
            span.textContent = f.name;
            var rowPanel = null;
            var btn = makeButton(L('convert'), function () {
              runBatch([{ name: f.name, read: function () { return fetchAsBuffer(f.path); } }],
                folder, optCheck.checked, nameSel.value, readFeatureOptions(), rowPanel);
            }, 'secondary');
            el.appendChild(span);
            el.appendChild(btn);
            deviceList.appendChild(el);
            rowPanel = makeProgressPanel(deviceList, el);
          });
        } catch (e) {
          currentDeviceFiles = [];
          h3b.textContent = L('sec2');
          convertAllBtn.disabled = true;
          setStatus(L('err', { msg: (e && e.message) || e }), true, refreshPanel);
        }
      }

      async function runBatch(tasks, destDir, optimize, nameMode, featureOptions, panel) {
        if (busy || !tasks.length) return;
        var active = panel || activePanel || localPanel;
        activePanel = active;
        panels.forEach(function (p) {
          if (p !== active) { p.el.hidden = true; p.reset(); }
        });
        active.reset();
        active.show();
        setBusy(true);
        var feat = featureOptions || {};
        var names = await fetchDirNames(destDir);
        var naming = {
          nameMode: nameMode || 'title-author',
          reserved: names,
          skipExisting: feat.skipExisting !== false
        };
        var convertOptions = {
          splitLargeChapters: !!feat.splitLargeChapters,
          maxChapterKb: Number(feat.maxChapterKb) > 0 ? Number(feat.maxChapterKb) : 100
        };
        var ok = 0, skipped = 0, failedCount = 0;
        var results = [];
        // Снимок оптимизаторных настроек на весь батч: изменения в UI во
        // время обработки не влияют на уже запущенные книги.
        var optSnapshot = readOptSettings();
        for (var i = 0; i < tasks.length; i++) {
          var t = tasks[i];
          try {
            setProgress(i / tasks.length, L('batch_line', { i: i + 1, n: tasks.length, name: t.name, stage: L('stage_reading') }));
            var result = await processTask(t, destDir, optimize, function (frac, stage) {
              setProgress((i + frac) / tasks.length, L('batch_line', { i: i + 1, n: tasks.length, name: t.name, stage: stage }));
            }, cloneOptSettings(optSnapshot), naming, convertOptions);
            if (result && result.skipped) {
              skipped++;
              results.push({ kind: 'skip', text: t.name + ' — ' + L('stage_skipped') });
            } else {
              ok++;
              results.push({
                kind: (result && result.warning) ? 'warn' : 'ok',
                text: t.name + (result && result.filename ? ' → ' + result.filename : '') +
                  (result && result.warning ? ' — ' + result.warning : '')
              });
            }
          } catch (e) {
            failedCount++;
            results.push({ kind: 'error', text: t.name + ' — ' + ((e && e.message) || e) });
          }
        }
        if (!active) active = activePanel || localPanel;
        if (active) {
          renderResults(results, active);
          active.link.hidden = false;
          setProgress(1, L('done_summary', { ok: ok, skipped: skipped, fail: failedCount }));
          if (failedCount) active.status.classList.add('fb2x-error');
          else if (results.some(function (r) { return r.kind === 'warn'; })) active.status.classList.add('fb2x-warn');
        }
        setBusy(false);
        renderLocalList();
      }

      card.addEventListener('change', persistState);
      card.addEventListener('input', persistState);
      optDetails.addEventListener('toggle', function () {
        uiState.optOpen = !!optDetails.open;
        saveUiState(uiState);
      });

      container.appendChild(card);
      syncOptControls();
      renderLocalList();
      updateExtraSummary();
      renderList();
    }

    // Определить модель устройства (для «Авто» и списка) до отрисовки карточки
    loadDeviceStatus().then(function () {
      buildCard(container, api);
    });
  });
})();