import fs from 'fs'; import vm from 'vm'; import JSZip from 'jszip'; import { DOMParser } from '@xmldom/xmldom';
import { fileURLToPath } from 'url';
const base = fileURLToPath(new URL('../fb2-to-epub.crosspoint-plugin/', import.meta.url)).replace(/\/$/, '');
const root = fileURLToPath(new URL('../../', import.meta.url));
let BOOK = null;
try {
  for (const rel of ['Файлы от Шефа', '']) {
    const dir = root + rel;
    if (!fs.existsSync(dir)) continue;
    const f = fs.readdirSync(dir).find(x => /tolk|толкин/i.test(x) && /\.zip$/i.test(x));
    if (f) { BOOK = dir + '/' + f; break; }
  }
} catch (e) {}
if (!BOOK || !fs.existsSync(BOOK)) { console.log('SKIP: LOTR book not found'); process.exit(0); }
console.log('LOTR:', BOOK.split('/').pop());
const src = fs.readFileSync(base + '/fb2.js', 'utf8');
const sb = { console, TextDecoder, TextEncoder, atob, btoa, Blob, crypto: globalThis.crypto, DOMParser, JSZip, setTimeout, clearTimeout };
sb.self = sb; vm.createContext(sb); vm.runInContext(src, sb);
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('PASS', m); } else { fail++; console.log('FAIL', m); } };

const srcZip = await JSZip.loadAsync(fs.readFileSync(BOOK));
let fb2Entry = null;
srcZip.forEach((rel, e) => { if (!fb2Entry && !e.dir && /\.fb2$/i.test(rel)) fb2Entry = srcZip.file(rel); });
const ab = await fb2Entry.async('arraybuffer');

async function analyze(abRes, label) {
  const zip = await JSZip.loadAsync(abRes);
  const names = Object.keys(zip.files);
  const xhtml = names.filter(n => /^OEBPS\/.*\.xhtml$/.test(n));
  const chapters = xhtml.filter(n => /^OEBPS\/chapter-\d+\.xhtml$/.test(n));
  const docs = {};
  for (const n of xhtml) docs[n] = await zip.file(n).async('string');
  const nav = await zip.file('OEBPS/nav.xhtml').async('string');
  const ncx = await zip.file('OEBPS/toc.ncx').async('string');
  const navLinks = [...nav.matchAll(/<a href="([^"]+)"/g)].map(m => m[1]);
  const navPoints = (ncx.match(/<navPoint /g) || []).length;
  let xmlErr = 0, dupIds = 0;
  const idsByFile = {};
  for (const n of xhtml) {
    let errs = 0;
    new DOMParser({ onError: (s, m) => { if (/error|fatal/i.test(s)) errs++; } }).parseFromString(docs[n], 'text/xml');
    if (errs || /parsererror/.test(docs[n])) xmlErr++;
    const ids = [...docs[n].matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
    if (new Set(ids).size !== ids.length) dupIds++;
    idsByFile[n] = new Set(ids);
  }
  let broken = 0;
  for (const n of xhtml) {
    for (const m of docs[n].matchAll(/\b(?:href|src)="([^"]+)"/g)) {
      const val = m[1];
      if (/^(https?:|mailto:|tel:|data:)/i.test(val)) continue;
      if (val === 'styles.css' || val === 'nav.xhtml') continue;
      let file = n, frag = '';
      if (val.includes('#')) { const p = val.split('#'); file = p[0] ? 'OEBPS/' + p[0] : n; frag = p[1]; }
      else if (!/\.(css|xhtml|ncx|jpg|jpeg|png|gif|svg|webp)$/i.test(val) && !val.includes('/')) frag = val;
      else file = 'OEBPS/' + val;
      if (!zip.files[file]) { broken++; console.log('missing file', label, n, val); continue; }
      if (frag && file.endsWith('.xhtml') && (!idsByFile[file] || !idsByFile[file].has(frag))) { broken++; console.log('missing anchor', label, n, val); }
    }
  }
  // TOC src files/anchors resolve (including nested entries pointing into split parts)
  let badToc = 0, tocWithAnchor = 0;
  const tocFiles = new Set();
  for (const link of navLinks) {
    let file = 'OEBPS/' + link, frag = '';
    if (link.includes('#')) { const p = link.split('#'); file = 'OEBPS/' + p[0]; frag = p[1]; tocWithAnchor++; }
    if (!zip.files[file]) { badToc++; continue; }
    tocFiles.add(file);
    if (frag && (!idsByFile[file] || !idsByFile[file].has(frag))) badToc++;
  }
  const allCh = chapters.map(n => docs[n]).join('\n');
  const headings = [...allCh.matchAll(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/g)].map(m => m[1]);
  const autoIds = (allCh.match(/id="fb2-toc-sec-\d+"/g) || []).length;
  let maxPart = 0;
  for (const n of chapters) maxPart = Math.max(maxPart, (await zip.file(n).async('uint8array')).length);
  console.log(label + ': xhtml=' + xhtml.length + ' chapters=' + chapters.length + ' nav=' + navLinks.length + ' ncx=' + navPoints + ' autoIds=' + autoIds + ' headings=' + headings.length + ' maxPartKB=' + Math.round(maxPart / 1024));
  return { xhtml: xhtml.length, chapters: chapters.length, navLinks: navLinks.length, navPoints, xmlErr, dupIds, broken, badToc, tocWithAnchor, tocFiles: tocFiles.size, headings, autoIds, maxPart };
}

const rDefault = await sb.FB2.convert(ab);
const d = await analyze(await rDefault.blob.arrayBuffer(), 'default');
ok(d.xhtml === 78 && d.chapters === 76, 'LOTR default: 76 chapter/subchapter files + cover/nav = 78 XHTML');
ok(d.navLinks === 76 && d.navPoints === 76, 'LOTR default: full nested TOC 76 entries in nav/ncx');
ok(d.tocWithAnchor === 0 && d.tocFiles === d.chapters, 'LOTR default: each chapter/subchapter is its own TOC target file (no anchors)');
ok(d.autoIds === 66, 'LOTR default: 66 nested sections get auto ids without split');
ok(/<li><a href="chapter-\d+\.xhtml">ПРОЛОГ<\/a>\s*<ol>/.test(await (await JSZip.loadAsync(await rDefault.blob.arrayBuffer())).file('OEBPS/nav.xhtml').async('string')), 'LOTR default: nested TOC has second level');
ok(d.xmlErr === 0 && d.dupIds === 0 && d.broken === 0 && d.badToc === 0, 'LOTR default: XHTML valid, ids unique, links/anchors and TOC targets resolve');

const r100 = await sb.FB2.convert(ab, { splitLargeChapters: true, maxChapterKb: 100 });
const s100 = await analyze(await r100.blob.arrayBuffer(), 'split100');
ok(s100.xhtml === 82 && s100.chapters === 80, 'LOTR split100: 82 XHTML (80 chapter parts + cover/nav)');
ok(s100.navLinks === 76 && s100.navPoints === 76, 'LOTR split100: TOC unchanged (76), parts not added');
ok(s100.maxPart <= 100 * 1024 + 4096, 'LOTR split100: max part <= 100 KB + 4 KB (' + s100.maxPart + ')');
ok(s100.xmlErr === 0 && s100.dupIds === 0 && s100.broken === 0 && s100.badToc === 0, 'LOTR split100: XHTML valid, no duplicate ids, all links/anchors/TOC resolve');
ok(s100.headings.length === d.headings.length && s100.headings.every((h, i) => h === d.headings[i]), 'LOTR split100: chapter/subchapter headings kept exactly once (' + s100.headings.length + ')');
ok(s100.autoIds === 66, 'LOTR split100: 66 nested section anchors kept');

const r30 = await sb.FB2.convert(ab, { splitLargeChapters: true, maxChapterKb: 30 });
const s30 = await analyze(await r30.blob.arrayBuffer(), 'split30');
ok(s30.xhtml === 181 && s30.chapters === 179, 'LOTR split30: 181 XHTML (179 chapter parts + cover/nav)');
ok(s30.navLinks === 76 && s30.navPoints === 76, 'LOTR split30: TOC unchanged (76), parts not added');
ok(s30.maxPart <= 30 * 1024 + 4096, 'LOTR split30: max part <= 30 KB + 4 KB (' + s30.maxPart + ')');
ok(s30.xmlErr === 0 && s30.dupIds === 0 && s30.broken === 0 && s30.badToc === 0, 'LOTR split30: XHTML valid, no duplicate ids, all links/anchors/TOC resolve');
ok(s30.headings.length === d.headings.length && s30.headings.every((h, i) => h === d.headings[i]), 'LOTR split30: chapter/subchapter headings kept exactly once (' + s30.headings.length + ')');
ok(s30.autoIds === 66, 'LOTR split30: 66 nested section anchors kept');

console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
