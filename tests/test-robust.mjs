import fs from 'fs'; import vm from 'vm'; import JSZip from 'jszip'; import { DOMParser } from '@xmldom/xmldom';
import { fileURLToPath } from 'url';
const base = fileURLToPath(new URL('../fb2-to-epub.crosspoint-plugin/', import.meta.url)).replace(/\/$/, '');
const src = fs.readFileSync(base + '/fb2.js', 'utf8');
const sb = { console, TextDecoder, TextEncoder, atob, btoa, Blob, crypto: globalThis.crypto, DOMParser, JSZip, setTimeout, clearTimeout };
sb.self = sb; vm.createContext(sb); vm.runInContext(src, sb);
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('PASS', m); } else { fail++; console.log('FAIL', m); } };
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
function fb2With(body, binaries = '', extra = '') {
  return `<?xml version="1.0" encoding="utf-8"?><FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink"><description><title-info><book-title>Тест устойчивости</book-title><lang>ru</lang></title-info>${extra}</description><body><section><title><p>Глава</p></title>${body}</section></body>${binaries}</FictionBook>`;
}
// 1) UTF-16LE with BOM
{
  const xml = fb2With('<p>Текст в UTF-16.</p>');
  const le = Buffer.from(xml, 'utf16le'); const buf = Buffer.concat([Buffer.from([0xFF, 0xFE]), le]);
  const res = await sb.FB2.convert(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  const zip = await JSZip.loadAsync(await res.blob.arrayBuffer());
  const ch = await zip.file('OEBPS/chapter-1.xhtml').async('string');
  ok(/Текст в UTF-16\./.test(ch), 'UTF-16LE FB2 decoded');
  ok(res.title === 'Тест устойчивости', 'UTF-16LE title parsed');
}
// 2) UTF-16BE with BOM
{
  const xml = fb2With('<p>Текст в UTF-16BE.</p>');
  const le = Buffer.from(xml, 'utf16le');
  for (let i = 0; i < le.length; i += 2) { const t = le[i]; le[i] = le[i + 1]; le[i + 1] = t; }
  const buf = Buffer.concat([Buffer.from([0xFE, 0xFF]), le]);
  const res = await sb.FB2.convert(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  const zip = await JSZip.loadAsync(await res.blob.arrayBuffer());
  const ch = await zip.file('OEBPS/chapter-1.xhtml').async('string');
  ok(/Текст в UTF-16BE\./.test(ch), 'UTF-16BE FB2 decoded');
}
// 3) broken <binary> is skipped with warning, book still builds
{
  const xml = fb2With('<p>До.</p><p><image l:href="#bad"/></p><p>После.</p>',
    '<binary id="bad" content-type="image/png">%%%not-base64%%%</binary>');
  let res = null, err = null;
  try { res = await sb.FB2.convert(new TextEncoder().encode(xml).buffer); } catch (e) { err = e; }
  ok(!err, 'broken binary does not abort conversion' + (err ? ': ' + err.message : ''));
  if (res) {
    ok(Array.isArray(res.warnings) && res.warnings.some(w => /bad/.test(w)), 'broken binary reported in warnings: ' + JSON.stringify(res.warnings));
    const zip = await JSZip.loadAsync(await res.blob.arrayBuffer());
    const ch = await zip.file('OEBPS/chapter-1.xhtml').async('string');
    ok(/<p>До\.<\/p>/.test(ch) && /<p>После\.<\/p>/.test(ch), 'rest of chapter survives broken binary');
    ok(!/<img[^>]*bad/.test(ch), 'broken image reference removed from chapter');
  }
}
// 4) no coverpage => generated text cover; image/jpg normalized to image/jpeg
{
  const xml = fb2With('<p>Текст.</p><p><image l:href="#pic"/></p>',
    `<binary id="pic" content-type="image/jpg">${PNG}</binary>`);
  const res = await sb.FB2.convert(new TextEncoder().encode(xml).buffer);
  const zip = await JSZip.loadAsync(await res.blob.arrayBuffer());
  const cover = await zip.file('OEBPS/cover.xhtml').async('string');
  ok(/cover-text/.test(cover) && !/<img\b/.test(cover), 'no coverpage: text cover generated instead of guessing first image');
  const opf = await zip.file('OEBPS/content.opf').async('string');
  ok(/media-type="image\/jpeg"/.test(opf) && !/media-type="image\/jpg"/.test(opf), 'image/jpg content-type normalized to image/jpeg');
}
// 5) broken internal link downgraded to span + warning; id kept; valid same-file link kept
{
  const xml = fb2With('<p id="ok"><a l:href="#ok">Внутренняя</a> и <a l:href="#missing" id="lnk">битая</a>.</p>');
  const res = await sb.FB2.convert(new TextEncoder().encode(xml).buffer);
  const zip = await JSZip.loadAsync(await res.blob.arrayBuffer());
  const ch = await zip.file('OEBPS/chapter-1.xhtml').async('string');
  ok(/<a href="#ok" class="internal-link">Внутренняя<\/a>/.test(ch), 'valid internal link kept');
  ok(/<span class="broken-link" id="lnk">битая<\/span>/.test(ch), 'broken link downgraded to span with id kept');
  ok(res.warnings.some(w => /link #missing/.test(w)), 'broken link reported in warnings: ' + JSON.stringify(res.warnings));
}
console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
