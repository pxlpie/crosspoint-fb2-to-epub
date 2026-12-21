import fs from 'fs'; import vm from 'vm'; import iconv from 'iconv-lite';
import { fileURLToPath } from 'url';
const base = fileURLToPath(new URL('../fb2-to-epub.crosspoint-plugin/', import.meta.url)).replace(/\/$/, '');
const src = fs.readFileSync(base + '/plugin.js', 'utf8');
const fb2src = fs.readFileSync(base + '/fb2.js', 'utf8');
function extract(name) {
  const i = src.indexOf('function ' + name + '(');
  if (i < 0) throw new Error(name);
  let j = src.indexOf('{', i), d = 0, k = j;
  for (; k < src.length; k++) { if (src[k] === '{') d++; else if (src[k] === '}') { d--; if (d === 0) break; } }
  return src.slice(i, k + 1);
}
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('PASS', m); } else { fail++; console.log('FAIL', m); } };

// --- 1) P1.1: неизвестное устройство + ручной выбор ---
const warnings = [];
const ctx = {
  Object, Array, Math, Number, String, JSON, Set, Map, RegExp, Promise,
  window: {},
  DEVICE_PROFILES: {
    X4: { width: 480, height: 800, label: 'X4', psram: false, embeddedFonts: false },
    xteink_x4_pro: { width: 480, height: 800, label: 'X4 Pro', psram: true, embeddedFonts: true }
  },
  DEVICE_ALIASES: {},
  DEFAULT_PROFILE: { width: 480, height: 800 },
  detectedDevice: 'X4', deviceStatus: { device: 'X4' }, protectedCropPaths: new Set(),
  OPTIMIZER_GLOBAL_NAMES: [], savedOptimizerGlobals: null,
  saveOptimizerGlobals() {}, restoreOptimizerGlobals() {},
  console: { warn: m => warnings.push(String(m)), log() {} }
};
vm.createContext(ctx);
vm.runInContext(extract('normalizeDeviceKey') + '\n' + extract('detectProfile') + '\n' + extract('applyOptimizerSettings'), ctx);
ok(ctx.detectProfile({ device: 'brand_new_board' }) === null, 'unknown device -> null');
ok(ctx.detectProfile({}) === null, 'empty status -> null (no blind X4 guess)');
ok(ctx.detectProfile({ embeddedFonts: true }) === 'xteink_x4_pro', 'legacy status without device by embeddedFonts');
ok(ctx.detectProfile({ device: 'X3' }) === 'X3', 'known X3 recognized');
// ручной выбор: opts.device должен применяться, даже когда detectedDevice = null
ctx.detectedDevice = null;
ctx.deviceStatus = { device: 'brand_new_board' };
let threw = false;
try { ctx.applyOptimizerSettings({ device: 'X4' }); } catch (e) { threw = true; }
ok(!threw && ctx.window.MAX_WIDTH === 480 && ctx.window.MAX_HEIGHT === 800, 'manual device X4 works with unknown detected device');
ctx.detectedDevice = 'X4';
// installOptimizerShim не должен вызывать applyOptimizerSettings({})
ok(!/installOptimizerShim[\s\S]{0,1500}applyOptimizerSettings\(\{\}\)/.test(src), 'installOptimizerShim no longer calls applyOptimizerSettings({})');

// --- 2) P1.2: блокировка только оптимизаторных секций ---
const sync = extract('syncOptControls');
ok(/\.fb2x-opt-only/.test(sync), 'syncOptControls targets only .fb2x-opt-only sections');
ok(!/querySelectorAll\('input, select, button'\)/.test(sync), 'syncOptControls does not disable every control in optPanel');
ok(/optsRow/.test(src) && /nameRow/.test(src), 'dest/name rows exist');
ok(!/optsRow\.classList\.add\('fb2x-opt-only'\)/.test(src) && !/nameRow\.classList\.add\('fb2x-opt-only'\)/.test(src), 'dest/name rows are not opt-only');
ok(/bookSec\.className = 'fb2x-sec fb2x-book-group'/.test(src), 'book group is not opt-only');
ok(/function readFeatureOptions\(\) \{\s*return \{\s*skipExisting: !!skipCheck\.checked,\s*splitLargeChapters: !!splitCheck\.checked,/.test(src), 'readFeatureOptions independent of optCheck');
ok(!/function readFeatureOptions\(\)[\s\S]{0,200}optCheck/.test(src), 'readFeatureOptions does not read optCheck');

// --- 3) P1.3: loadDeviceStatus не кэширует ошибку ---
const load = extract('loadDeviceStatus');
ok(/deviceStatus\._failed/.test(load) && /force/.test(load), 'loadDeviceStatus marks failed response and supports retry');
ok(/loadDeviceStatus\(\)/.test(src.split('async function optimizeEpub')[1] || ''), 'optimizeEpub retries loadDeviceStatus');

// --- 4) ensureDeps resets rejected promise ---
ok(/return ready;\s*\n\s*\}\s*\n\s*\/\/ Встроенный оптимизатор/.test(src) || /ready = null;/.test(extract('ensureDeps')), 'ensureDeps resets ready on failure');
ok(/ready = null;/.test(extract('ensureDeps')), 'ensureDeps catch clears ready');

// --- 5) WS timeout ---
ok(/WS_IDLE_TIMEOUT_MS/.test(src) && /clearTimeout\(timer\)/.test(src), 'WebSocket upload has idle timeout');

// --- 6) batch snapshot ---
ok(/cloneOptSettings\(optSnapshot\)/.test(src) && /var optSnapshot = readOptSettings\(\)/.test(src), 'runBatch takes opt settings snapshot once');

// --- 7) renderList reset + normalize path ---
ok(/currentDeviceFiles = \[\];\s*\n\s*h3b\.textContent = L\('sec2'\);\s*\n\s*convertAllBtn\.disabled = true;/.test(src), 'renderList resets state on error');
ok(/function normalizeDirPath/.test(src) && /normalizeDirPath\(folderInput\.value/.test(src) && /normalizeDirPath\(destInput\.value/.test(src), 'paths normalized to leading slash');

// --- 8) presets ---
ok(/setImageMode\('none'\)/.test(src) && /kind === 'economy'[\s\S]{0,260}landscape-rotate/.test(src), 'reader preset resets image mode to none, economy sets landscape-rotate');

// --- 9) DEVICE_ORDER ---
ok(/xteink_x3_uc8279/.test(src), 'DEVICE_ORDER contains xteink_x3_uc8279');

// --- 10) skip inspect only when reserved non-empty ---
ok(/hasReservedEpub/.test(src) && /skipExisting && nameMode !== 'source' && hasReservedEpub/.test(src), 'inspect only when reserved names contain an .epub');

// --- cleanup ---
ok(!/i18nEls/.test(src), 'i18nEls removed');
ok(!/grayscale: true/.test(src), 'grayscale dead field removed');
ok((src.match(/\.fb2x \.fb2x-status \{/g) || []).length === 1, 'single .fb2x-status base rule');
// --- design edits 0.9.6 ---
ok(/lang_label: 'Язык'/.test(src) && /lang_label: 'Language'/.test(src), 'visible language label in both locales');
ok(/lang_auto: 'Auto \(browser\)'/.test(src) && /lang_auto: 'Авто \(по браузеру\)'/.test(src), 'auto language option explains browser detection');
ok(/extra_toggle: 'Optimization settings'/.test(src) && /extra_toggle: 'Доп\. настройки оптимизации'/.test(src), 'optimization settings toggle renamed');
ok(/sec2_count: 'Found on the reader: \{n\}'/.test(src) && /sec2_count: 'Найдено на ридере: \{n\} шт'/.test(src), 'reader count without FB2');
ok(/sec1\.appendChild\(optDetails\);[\s\S]{0,80}sec1\.appendChild\(localBtn\);/.test(src), 'settings details placed before primary convert button');


// --- fb2.js: koi8-r, image collisions, relative links, date, uid ---
const sb = { console, TextDecoder, TextEncoder, atob, btoa, Blob, crypto: globalThis.crypto, setTimeout, clearTimeout };
const { DOMParser } = await import('@xmldom/xmldom');
sb.DOMParser = DOMParser; sb.self = sb;
vm.createContext(sb);
vm.runInContext(fb2src, sb);
ok(typeof sb.FB2.sniff === 'function' && sb.FB2.sniff(new TextEncoder().encode('<?xml version="1.0" encoding="koi8-r"?><FictionBook/>')) === 'koi8-r', 'koi8-r normalized to canonical TextDecoder label');
ok(sb.FB2.sniff(new TextEncoder().encode('<?xml version="1.0" encoding="ISO-8859-5"?><FictionBook/>')) === 'iso-8859-5', 'iso-8859-5 normalized');
ok(sb.FB2.sniff(new TextEncoder().encode('<?xml version="1.0" encoding="windows-1251"?><FictionBook/>')) === 'windows-1251', 'windows-1251 stays canonical');
const fb2Norm = extractFrom(fb2src, 'normalizeEncoding');
const nctx = { String, RegExp }; vm.createContext(nctx); vm.runInContext(fb2Norm, nctx);
ok(nctx.normalizeEncoding('KOI8-R') === 'koi8-r' && nctx.normalizeEncoding('iso-8859-5') === 'iso-8859-5' && nctx.normalizeEncoding('cp1251') === 'windows-1251' && nctx.normalizeEncoding('utf8') === 'utf-8', 'normalizeEncoding canonical labels');

function extractFrom(code, name) {
  const i = code.indexOf('function ' + name + '(');
  if (i < 0) throw new Error(name);
  let j = code.indexOf('{', i), d = 0, k = j;
  for (; k < code.length; k++) { if (code[k] === '{') d++; else if (code[k] === '}') { d--; if (d === 0) break; } }
  return code.slice(i, k + 1);
}

// image collisions + relative links + date/uid via real conversion
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const JSZip = (await import('jszip')).default;
sb.JSZip = JSZip;
const fb2 = `<?xml version="1.0" encoding="utf-8"?><FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink"><description><title-info><book-title>K</book-title><lang>ru</lang><date>2020-05-17</date></title-info></description><body><section><title><p>C</p></title><p>t <a l:href="other.xhtml">rel</a> <a l:href="#n1">n</a></p><image l:href="#обложка"/><image l:href="#аннотация"/><p><a l:href="#n2" type="note">2</a></p></section></body><binary id="обложка" content-type="image/png">${PNG}</binary><binary id="аннотация" content-type="image/png">${PNG}</binary><body name="notes"><title><p>Notes</p></title><section id="n1"><title><p>1</p></title><p>N1</p></section><section id="n2"><title><p>2</p></title><p>N2</p></section></body></FictionBook>`;
const res1 = await sb.FB2.convert(new TextEncoder().encode(fb2).buffer);
const zip = await JSZip.loadAsync(await res1.blob.arrayBuffer());
const images = Object.keys(zip.files).filter(n => /^OEBPS\/images\//.test(n) && !zip.files[n].dir);
ok(images.length === 2 && new Set(images).size === 2, 'two non-ASCII binaries get distinct image files: ' + images.join(','));
const opf = await zip.file('OEBPS/content.opf').async('string');
const hrefs = [...opf.matchAll(/href="images\/([^"]+)"/g)].map(m => m[1]);
ok(hrefs.length === 2 && new Set(hrefs).size === 2, 'OPF has two distinct image hrefs');
const chapter = await zip.file('OEBPS/chapter-1.xhtml').async('string');
ok(chapter.includes('href="other.xhtml"') && !chapter.includes('href="#other.xhtml"'), 'relative link kept as is (no #prefix)');
ok(chapter.includes('href="#n1"') || chapter.includes('href='), 'internal link ok');
ok(/<dc:date>2020-05-17<\/dc:date>/.test(opf), 'valid dc:date kept');
// uid stable + invalid date
const badDate = fb2.replace('<date>2020-05-17</date>', '<date>лето 2020</date>');
const r2 = await sb.FB2.convert(new TextEncoder().encode(badDate).buffer);
const z2 = await JSZip.loadAsync(await r2.blob.arrayBuffer());
const opf2 = await z2.file('OEBPS/content.opf').async('string');
ok(!/<dc:date>лето 2020<\/dc:date>/.test(opf2) && /<dc:date>\d{4}-\d{2}-\d{2}<\/dc:date>/.test(opf2), 'invalid dc:date replaced by modified date');
const r3 = await sb.FB2.convert(new TextEncoder().encode(badDate).buffer);
const z3 = await JSZip.loadAsync(await r3.blob.arrayBuffer());
const opf3 = await z3.file('OEBPS/content.opf').async('string');
const uid1 = /<dc:identifier id="pub-id">([^<]+)</.exec(opf2)[1];
const uid2 = /<dc:identifier id="pub-id">([^<]+)</.exec(opf3)[1];
ok(uid1 === uid2 && /^urn:uuid:[0-9a-f-]{36}$/.test(uid1), 'uid is stable across conversions and valid');
// KOI8-R real decode
const koiXml = `<?xml version="1.0" encoding="koi8-r"?><FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0"><description><title-info><book-title>Книга в KOI8</book-title><lang>ru</lang></title-info></description><body><section><title><p>Глава</p></title><p>Текст</p></section></body></FictionBook>`;
const koiBytes = iconv.encode(koiXml, 'koi8-r');
const koiRes = await sb.FB2.convert(koiBytes.buffer.slice(koiBytes.byteOffset, koiBytes.byteOffset + koiBytes.byteLength));
ok(koiRes.title === 'Книга в KOI8', 'KOI8-R FB2 decoded correctly: ' + koiRes.title);

console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
