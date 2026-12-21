import fs from 'fs'; import vm from 'vm'; import JSZip from 'jszip'; import { DOMParser } from '@xmldom/xmldom';
import { fileURLToPath } from 'url';
const base = fileURLToPath(new URL('../fb2-to-epub.crosspoint-plugin/', import.meta.url)).replace(/\/$/, '');
const src = fs.readFileSync(base + '/fb2.js', 'utf8');
const sb = { console, TextDecoder, TextEncoder, atob, btoa, Blob, crypto: globalThis.crypto, DOMParser, JSZip, setTimeout, clearTimeout };
sb.self = sb; vm.createContext(sb); vm.runInContext(src, sb);
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('PASS', m); } else { fail++; console.log('FAIL', m); } };

// 1x1 PNG and a fake wide PNG (400x38 header) for heading detection.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
function widePng(w, h) {
  const b = Buffer.from(PNG, 'base64');
  b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
  return b.toString('base64');
}
const WIDE = widePng(400, 38);
const TALL = widePng(300, 600);

const fb2 = `<?xml version="1.0" encoding="utf-8"?><FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
<description><title-info><book-title>Image Titles</book-title><lang>ru</lang></title-info></description>
<body>
<section><empty-line/><image l:href="#front1"/><empty-line/><image l:href="#front2"/></section>
<section><title><p>ГЛАВА 1</p></title><section><empty-line/><image l:href="#h1"/><empty-line/><p>Текст главы 1.</p><empty-line/><p>Второй абзац.</p></section></section>
<section><title><image l:href="#titleimg" alt="Подглава-картинка"/></title><section><title><p>Подглава 1</p></title><p>Текст.</p></section></section>
<section><title><p>Глава с ведущей пустой строкой</p></title><empty-line/><empty-line/><p>Начало.</p></section>
<section><title><p>Глава с картинкой в тексте</p></title><p>Перед картинкой.</p><p><image l:href="#h3"/></p><p>Текст.</p></section>
</body>
<binary id="front1" content-type="image/png">${TALL}</binary>
<binary id="front2" content-type="image/png">${TALL}</binary>
<binary id="h1" content-type="image/png">${WIDE}</binary>
<binary id="titleimg" content-type="image/png">${WIDE}</binary>
<binary id="h3" content-type="image/png">${WIDE}</binary>
</FictionBook>`;
const res = await sb.FB2.convert(new TextEncoder().encode(fb2).buffer);
const zip = await JSZip.loadAsync(await res.blob.arrayBuffer());
const chapters = Object.keys(zip.files).filter(n => /^OEBPS\/chapter-\d+\.xhtml$/.test(n)).sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
const docs = {};
for (const n of chapters) docs[n] = await zip.file(n).async('string');
const nav = await zip.file('OEBPS/nav.xhtml').async('string');
ok(chapters.length === 6, 'chapters: front matter + ch1 + image-title + subchapter + leading-empty + image-in-text: ' + chapters.length);
ok(!/<h1>/.test(docs[chapters[0]]) && !/Глава 1/.test(nav.split('<ol>')[1].split('</li>')[0]), 'front matter image-only section: no synthetic h1 and no TOC entry');
ok(/<h1 class="chapter-heading-image"><img alt="ГЛАВА 1" src="images\//.test(docs[chapters[1]]) && !/<h1>ГЛАВА 1<\/h1>/.test(docs[chapters[1]]), 'leading wide image used as chapter heading instead of h1');
ok(/<\/h1>\s*<div[^>]*>\s*<p>Текст главы 1\.<\/p>/.test(docs[chapters[1]].replace(/<\/h1>\s*<div[^>]*>\s*/, '</h1><div>')), 'no empty-line between heading image and first paragraph');
ok(docs[chapters[1]].indexOf('<p>Текст главы 1.</p><p class="empty-line">&#160;</p><p>Второй абзац.</p>') >= 0, 'empty-line between paragraphs inside chapter preserved');
ok(/<h1>Глава с ведущей пустой строкой<\/h1>\s*<p>Начало\.<\/p>/.test(docs[chapters[4]]), 'leading empty-line skipped after text heading');
ok(/ГЛАВА 1/.test(nav) && !/Глава 1<\//.test(nav), 'text title still used for TOC');
ok(/<h1 class="chapter-heading-image"><img alt="Подглава-картинка"/.test(docs[chapters[2]]) && /Подглава-картинка/.test(nav), 'image inside <title> becomes visual heading and alt becomes TOC title');
ok(docs[chapters[3]].includes('<h1>Подглава 1</h1>'), 'nested subchapter remains separate chapter');
ok(/<h1>Глава с картинкой в тексте<\/h1>/.test(docs[chapters[5]]) && /<img alt="" src="images\//.test(docs[chapters[5]]), 'wide image after paragraph text is not mistaken for heading');
const opf = await zip.file('OEBPS/content.opf').async('string');
const imgs = Object.keys(zip.files).filter(n => /^OEBPS\/images\/[^/]+$/.test(n));
ok(imgs.length >= 4, 'heading images are written into EPUB (' + imgs.length + ')');
console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
