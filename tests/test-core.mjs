import fs from 'fs';
import vm from 'vm';
import JSZip from 'jszip';
import { DOMParser } from '@xmldom/xmldom';
import iconv from 'iconv-lite';

import { fileURLToPath } from 'url';
const base = fileURLToPath(new URL('../fb2-to-epub.crosspoint-plugin/', import.meta.url)).replace(/\/$/, '');
const src = fs.readFileSync(base + '/fb2.js', 'utf8');

const sandbox = {
  console, TextDecoder, TextEncoder, atob, btoa, Blob, crypto: globalThis.crypto,
  DOMParser, JSZip, setTimeout, clearTimeout,
};
sandbox.self = sandbox;
vm.createContext(sandbox);
vm.runInContext(src, sandbox);
const FB2 = sandbox.FB2;
let pass = 0, fail = 0;
function ok(cond, msg) { if (cond) { pass++; console.log('PASS', msg); } else { fail++; console.log('FAIL', msg); } }

const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const fb2 = `<?xml version="1.0" encoding="utf-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
<description><title-info>
<book-title>Тестовая книга</book-title>
<author><first-name>Иван</first-name><last-name>Петров</last-name></author>
<author><first-name>Анна</first-name><last-name>Сидорова</last-name></author>
<annotation><p>Аннотация&nbsp;книги</p></annotation>
<lang>ru</lang>
<coverpage><image l:href="#cover.png"/></coverpage>
</title-info>
<stylesheet type="text/css">.my { color: red; }</stylesheet>
</description>
<body>
 <title><p>Книга</p></title>
 <section id="1s">
  <title><p>Глава 1</p></title>
  <p id="dup">Текст&nbsp;первый <a l:href="#n1" type="note">1</a></p>
  <p id="dup">Дубль <a l:href="#1s">назад</a></p>
  <image l:href="#pic.png"/>
 </section>
</body>
<body name="notes">
 <title><p>Примечания</p></title>
 <section id="n1"><title><p>1</p></title><p>Сноска</p></section>
</body>
<binary id="cover.png" content-type="image/png">${PNG_B64}</binary>
<binary id="pic.png" content-type="image/png">${PNG_B64}</binary>
</FictionBook>`;

const buf = new TextEncoder().encode(fb2).buffer;
const res = await FB2.convert(buf);
ok(res && res.blob, 'convert returns blob');
ok(/\.epub$/.test(res.filename), 'filename ends with .epub: ' + res.filename);
ok(res.author.includes('Иван') && res.author.includes('Анна'), 'two authors in result: ' + res.author);

const ab = await res.blob.arrayBuffer();
const zip = await JSZip.loadAsync(ab);
const names = Object.keys(zip.files);
console.log('entries:', names.join(', '));
ok(zip.files['mimetype'], 'mimetype exists');
ok(zip.files['mimetype']._data && zip.files['mimetype']._data.compression && zip.files['mimetype']._data.compression.magic === '\x00\x00', 'mimetype stored (uncompressed)');
ok(!!zip.files['OEBPS/content.opf'], 'content.opf exists');
ok(!!zip.files['OEBPS/nav.xhtml'] && !!zip.files['OEBPS/toc.ncx'], 'nav.xhtml + toc.ncx exist');
ok(!!zip.files['OEBPS/cover.xhtml'], 'cover.xhtml exists');

const opf = await zip.file('OEBPS/content.opf').async('string');
ok((opf.match(/<dc:creator>/g) || []).length === 2, 'two dc:creator in OPF');
ok(/properties="cover-image"/.test(opf), 'cover-image property set');
ok(/name="cover"/.test(opf), 'meta name=cover set');

const ch1 = await zip.file('OEBPS/chapter-1.xhtml').async('string');
const ch2 = (await zip.file('OEBPS/chapter-2.xhtml').async('string')) + (await zip.file('OEBPS/chapter-3.xhtml').async('string'));
const notes = (ch1 + ch2).includes('note-section') || names.some(n => n.includes('chapter-3'));
ok(/&amp;nbsp;|&#160;| /.test(ch1), 'nbsp resolved (no raw &nbsp;)');
ok(!/&nbsp;/.test(ch1), 'no invalid &nbsp; entity remains');
ok(/noteref/.test(ch2), 'noteref epub:type present');
ok(/id="id_1s"/.test(ch2), 'sanitized section id present');
ok(/id="dup"/.test(ch2) && /id="dup_1"/.test(ch2), 'duplicate ids remapped');
ok(/images\/cover\.png/.test(opf), 'cover image in manifest');
// Validate all xhtml well-formed
for (const n of names.filter(n => /\.(xhtml|opf|ncx)$/.test(n))) {
  const txt = await zip.file(n).async('string');
  const doc = new DOMParser({ onError: (sev, msg) => { if (/error|fatal/i.test(sev)) { fail++; console.log('XML ERROR in', n, msg); } } }).parseFromString(txt, 'text/xml');
  ok(!/parsererror/.test(txt), 'XML well-formed: ' + n);
}

// windows-1251 decode test
const ruText = fb2.replace('encoding="utf-8"', 'encoding="windows-1251"');
const cp = iconv.encode(ruText, 'win1251');
const res2 = await FB2.convert(cp.buffer.slice(cp.byteOffset, cp.byteOffset + cp.byteLength));
ok(res2.title === 'Тестовая книга', 'windows-1251 decoded correctly: ' + res2.title);

console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
