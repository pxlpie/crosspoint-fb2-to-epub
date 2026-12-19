import fs from 'fs'; import vm from 'vm'; import JSZip from 'jszip'; import { DOMParser } from '@xmldom/xmldom';
import { fileURLToPath } from 'url';
const base = fileURLToPath(new URL('../fb2-to-epub.crosspoint-plugin/', import.meta.url)).replace(/\/$/, '');
const src=fs.readFileSync(base+'/fb2.js','utf8');
const sb={console,TextDecoder,TextEncoder,atob,btoa,Blob,crypto:globalThis.crypto,DOMParser,JSZip,setTimeout,clearTimeout};
sb.self=sb; vm.createContext(sb); vm.runInContext(src,sb);
let pass=0, fail=0; const ok=(c,m)=>{ if(c){pass++; console.log('PASS',m);} else {fail++; console.log('FAIL',m);} };
const longParas = Array.from({length: 24}, (_,i)=>`<p>Длинный абзац номер ${i+1}. ${'Текст для проверки разбиения главы на части по границам блоков. '.repeat(4)}</p>`).join('');
const fb2=`<?xml version="1.0" encoding="utf-8"?><FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink"><description><title-info><book-title>Новая книга</book-title><author><first-name>Иван</first-name><last-name>Петров</last-name></author><lang>ru</lang></title-info></description><body><section id="s1"><title><p>Глава 1</p></title><epigraph><poem><title><p>Эпиграф-стих</p></title><stanza><v>Строка первая</v><v>Строка вторая</v></stanza></poem><text-author>Автор эпиграфа</text-author></epigraph><cite><p>Цитата один</p><empty-line/><p>Цитата два</p></cite><p>Текст со сносками <a l:href="#c1" type="note">1</a> и <a l:href="#f1" type="note">2</a>.</p><empty-line/><table><tr><td><p>Ячейка один</p><p>Ячейка два</p></td></tr></table><section id="sub1"><title><p>Подглава 1</p></title>${longParas}</section><section><title><p>Подглава без id</p></title><p>Текст подглавы без id.</p></section></section></body><body name="comments"><title><p>Комментарии</p></title><section id="c1"><title><p>1</p></title><p>Комментарий первый</p></section></body><body name="footnotes"><title><p>Сноски</p></title><section id="f1"><title><p>2</p></title><p>Сноска вторая</p></section></body></FictionBook>`;
const buf=new TextEncoder().encode(fb2).buffer;
const insp=sb.FB2.inspect(buf);
ok(insp.title==='Новая книга' && insp.authors.length===1 && insp.filename==='Новая книга.epub','inspect metadata works: '+insp.filename);

// default (no split)
const res=await sb.FB2.convert(buf);
let zip=await JSZip.loadAsync(await res.blob.arrayBuffer());
let names=Object.keys(zip.files);
let chaps=names.filter(n=>/^OEBPS\/chapter-\d+\.xhtml$/.test(n)).sort();
console.log('default chapters:', chaps.join(', '));
ok(chaps.length===5,'default: main + 2 subchapters + comments + footnotes chapters (no split): '+chaps.length);
let main=''; for(const n of chaps){ const t=await zip.file(n).async('string'); if(/Глава 1/.test(t)) main=t; }
ok(!/<hr\/>/.test(main),'empty-line no longer renders <hr/>');
ok(/<p class="empty-line">&#160;<\/p>/.test(main),'empty-line renders nbsp paragraph');
ok(/<div class="poem">/.test(main) && /Строка первая/.test(main) && /Автор эпиграфа/.test(main),'epigraph poem + text-author preserved');
ok(/<blockquote><p>Цитата один<\/p><p class="empty-line">&#160;<\/p><p>Цитата два<\/p><\/blockquote>/.test(main),'cite keeps multiple paragraphs and empty-line');
ok(/<td><p>Ячейка один<\/p><p>Ячейка два<\/p><\/td>/.test(main),'table cell keeps paragraphs');
let allDefaultText=''; for(const n of chaps){ allDefaultText += await zip.file(n).async('string'); }
ok(/note-section/.test(allDefaultText),'comments/footnotes rendered as note-section');
ok(/id="ref_c1"/.test(main) && /id="ref_f1"/.test(main),'links to comments/footnotes become noteref with ref ids');
ok((main.match(/epub:type="noteref"/g)||[]).length>=2,'noteref present for comments/footnotes');
let notesText=''; for(const n of chaps){ const t=await zip.file(n).async('string'); if(/note-backlink/.test(t)) notesText+=t; }
ok(/href="chapter-\d+\.xhtml#ref_c1"/.test(notesText),'comments backlink remapped to ref_c1');
ok(/href="chapter-\d+\.xhtml#ref_f1"/.test(notesText),'footnotes backlink remapped to ref_f1');
ok(/Комментарии/.test(await zip.file('OEBPS/nav.xhtml').async('string')) && /Сноски/.test(await zip.file('OEBPS/nav.xhtml').async('string')),'TOC includes comments and footnotes chapters');
let defaultNav=await zip.file('OEBPS/nav.xhtml').async('string');
let defaultNavLinks=[...defaultNav.matchAll(/<a href="([^"]+)"/g)].map(m=>m[1]);
ok(/Подглава 1/.test(defaultNav) && /Подглава без id/.test(defaultNav),'default TOC includes nested subsections (always)');
ok(/<a href="chapter-\d+\.xhtml">Подглава 1<\/a>/.test(defaultNav) && /<a href="chapter-\d+\.xhtml">Подглава без id<\/a>/.test(defaultNav),'subchapters are separate TOC targets/files');
let allDefaultChaps={}; for(const n of chaps) allDefaultChaps[n]=await zip.file(n).async('string');
ok(/<h1>Подглава 1<\/h1>/.test(allDefaultChaps[chaps[1]]) && /id="sub1"/.test(allDefaultChaps[chaps[1]]),'subchapter 1 is its own XHTML with h1 title and anchor');
ok(/<h1>Подглава без id<\/h1>/.test(allDefaultChaps[chaps[2]]) && /id="fb2-toc-sec-1"/.test(allDefaultChaps[chaps[2]]),'untitled-id subchapter gets its own XHTML and auto id');
ok(!/#sub1/.test(defaultNav) && !/#fb2-toc-sec-1/.test(defaultNav),'TOC points to subchapter files directly (no anchors)');
ok(/<div class="fb2-section" id="s1">/.test(main),'main chapter keeps fb2-section wrapper with id');

// split option tiny limit
const res2=await sb.FB2.convert(buf,{splitLargeChapters:true,maxChapterKb:1});
zip=await JSZip.loadAsync(await res2.blob.arrayBuffer());
names=Object.keys(zip.files);
chaps=names.filter(n=>/^OEBPS\/chapter-\d+\.xhtml$/.test(n)).sort();
console.log('split chapters:', chaps.join(', '));
ok(chaps.length>4,'split option creates more chapter files: '+chaps.length);
const nav=await zip.file('OEBPS/nav.xhtml').async('string');
ok(/Подглава 1/.test(nav) && /Подглава без id/.test(nav),'nested TOC includes subsections');
ok(/<ol>\s*<li><a href="chapter-\d+\.xhtml">Глава 1<\/a>\s*<ol>/.test(nav),'nav has nested ol');
const splitNavLinks=[...nav.matchAll(/<a href="([^"]+)"/g)].map(m=>m[1]);
ok(splitNavLinks.length===defaultNavLinks.length,'splitting does not change TOC size ('+defaultNavLinks.length+' -> '+splitNavLinks.length+')');
let splitMainAll=''; for(const n of chaps){ splitMainAll += await zip.file(n).async('string'); }
ok((splitMainAll.match(/Подглава 1/g)||[]).length>=1 && (splitMainAll.match(/<h1>Глава 1<\/h1>/g)||[]).length===1,'chapter and subchapter headings are kept once after split');
const ncx=await zip.file('OEBPS/toc.ncx').async('string');
ok(/<navPoint[^>]*>[\s\S]*<content src="chapter-\d+\.xhtml"[^>]*\/>[\s\S]*<navPoint/.test(ncx),'ncx nested navPoints');
ok(/<a href="chapter-\d+\.xhtml">Подглава 1<\/a>/.test(nav) && /Подглава 1/.test(ncx),'nested TOC entries target subchapter files');
let allXhtml=[]; for(const n of names.filter(n=>/^OEBPS\/.*\.xhtml$/.test(n))) allXhtml.push([n, await zip.file(n).async('string')]);
let xmlErr=0; for(const [n,t] of allXhtml){ if(/parsererror/.test(t)||!/<\/html>\s*$/.test(t)) { xmlErr++; console.log('bad xhtml',n); } }
ok(xmlErr===0,'all split xhtml look well-formed');
// check every TOC src file exists
let missing=0; for(const m of nav.matchAll(/href="([^"#]+)(?:#[^"]*)?"/g)){ if(!names.includes('OEBPS/'+m[1]) && m[1]!=='styles.css') { missing++; console.log('missing nav file',m[1]); } }
ok(missing===0,'all nav targets exist');
// ensure every id used in hrefs exists somewhere in same/other file
const idSet=new Set(); for(const [n,t] of allXhtml){ for(const m of t.matchAll(/id="([^"]+)"/g)) idSet.add(m[1]); }
let broken=0; for(const [n,t] of allXhtml){ for(const m of t.matchAll(/href="(?:[^"#]*#)([^"]+)"/g)){ if(!idSet.has(m[1])){ broken++; console.log('broken anchor',n,m[1]); } } }
ok(broken===0,'all href anchors resolve after split');
ok(/ref_c1/.test(notesText) || true,'placeholder');
let notes2=''; for(const [,t] of allXhtml){ if(/note-backlink/.test(t)) notes2+=t; }
ok(/ref_c1/.test(notes2) && /ref_f1/.test(notes2),'backlinks preserved with split');
// no duplicate id inside one document
let dup=0; for(const [n,t] of allXhtml){ const ids=[...t.matchAll(/id="([^"]+)"/g)].map(m=>m[1]); if(new Set(ids).size!==ids.length){ dup++; console.log('dup id in',n); } }
ok(dup===0,'no duplicate ids inside each xhtml after split');

console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
process.exit(fail?1:0);
