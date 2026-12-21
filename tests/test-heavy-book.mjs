import fs from 'fs'; import vm from 'vm'; import JSZip from 'jszip'; import { DOMParser } from '@xmldom/xmldom';
import { fileURLToPath } from 'url';
const base = fileURLToPath(new URL('../fb2-to-epub.crosspoint-plugin/', import.meta.url)).replace(/\/$/, '');
import { fileURLToPath as _fu } from 'url';
let BOOK = _fu(new URL('../../andzhej_sapkovskij-bashnya_lastochki-61f1af9139c99.fb2.zip', import.meta.url));
if (!fs.existsSync(BOOK)) BOOK = _fu(new URL('../../books/andzhej_sapkovskij-bashnya_lastochki-61f1af9139c99.fb2.zip', import.meta.url));
const src=fs.readFileSync(base+'/fb2.js','utf8');
if (!fs.existsSync(BOOK)) { console.log('SKIP: heavy book not found at '+BOOK); process.exit(0); }
const sb={console,TextDecoder,TextEncoder,atob,btoa,Blob,crypto:globalThis.crypto,DOMParser,JSZip,setTimeout,clearTimeout};
sb.self=sb; vm.createContext(sb); vm.runInContext(src,sb);
let pass=0, fail=0; const ok=(c,m)=>{ if(c){pass++; console.log('PASS',m);} else {fail++; console.log('FAIL',m);} };

const srcZip=await JSZip.loadAsync(fs.readFileSync(BOOK));
let fb2Entry=null;
srcZip.forEach((rel,e)=>{ if(!fb2Entry && !e.dir && /\.fb2$/i.test(rel)) fb2Entry=srcZip.file(rel); });
ok(!!fb2Entry,'FB2 entry found in '+BOOK.split('/').pop()+' ('+fb2Entry.name+')');
const fb2Ab=await fb2Entry.async('arraybuffer');
const insp=sb.FB2.inspect(fb2Ab);
console.log('inspect:', JSON.stringify(insp));
ok(insp && /Башня Ласточки/.test(insp.title),'inspect title: '+insp.title);
ok(insp.authors && insp.authors.some(a=>/Сапковский/.test(a)),'inspect author: '+insp.authors.join(', '));
ok(insp.filename==='Башня Ласточки.epub','inspect filename: '+insp.filename);

// Parse raw FB2 counts (to compare with output)
const rawXml=new TextDecoder('utf-8').decode(new Uint8Array(fb2Ab));
const rawDoc=new DOMParser({onError:(s,m)=>{ if(/error|fatal/i.test(s)) console.log('RAW XMLERR',m); }}).parseFromString(rawXml,'text/xml');
const rawBodies=Array.from(rawDoc.getElementsByTagNameNS('*','body'));
const rawMain=rawBodies.find(b=>!b.getAttribute('name')) || rawBodies[0];
const rawEmptyLines=Array.from(rawMain.getElementsByTagNameNS('*','empty-line')).length;
const rawImages=Array.from(rawMain.getElementsByTagNameNS('*','image')).length;
const rawBinaries=Array.from(rawDoc.getElementsByTagNameNS('*','binary')).length;
console.log('raw: empty-lines='+rawEmptyLines+' images='+rawImages+' binaries='+rawBinaries);
ok(rawEmptyLines>200 && rawImages>15,'heavy book fixture looks right');

function analyzeZip(ab, label, opts) {
  return (async()=>{
    const zip=await JSZip.loadAsync(ab);
    const names=Object.keys(zip.files);
    const exists=n=>!!zip.files[n];
    ok(exists('mimetype') && exists('OEBPS/content.opf') && exists('OEBPS/nav.xhtml') && exists('OEBPS/toc.ncx') && exists('OEBPS/styles.css') && exists('OEBPS/cover.xhtml'), label+': required EPUB files present');
    const opf=await zip.file('OEBPS/content.opf').async('string');
    const nav=await zip.file('OEBPS/nav.xhtml').async('string');
    const ncx=await zip.file('OEBPS/toc.ncx').async('string');
    ok(/properties="cover-image"/.test(opf) && /name="cover"/.test(opf), label+': cover metadata in OPF');
    // manifest & spine resolve
    const manifestIds=new Set([...opf.matchAll(/<item\b[^>]*\bid="([^"]+)"/g)].map(m=>m[1]));
    const itemHrefs=[...opf.matchAll(/<item\b[^>]*\bhref="([^"]+)"/g)].map(m=>m[1]);
    const missingManifest=itemHrefs.filter(h=>!exists('OEBPS/'+h));
    ok(missingManifest.length===0, label+': all manifest hrefs exist'+(missingManifest.length?': '+missingManifest.slice(0,3):''));
    const spineIds=[...opf.matchAll(/<itemref\b[^>]*\bidref="([^"]+)"/g)].map(m=>m[1]);
    ok(spineIds.length>0 && spineIds.every(id=>manifestIds.has(id)), label+': spine idrefs in manifest ('+spineIds.length+')');

    const xhtmlNames=names.filter(n=>/^OEBPS\/.*\.xhtml$/.test(n));
    const docs={};
    let xmlErr=0, dupIds=0;
    for (const n of xhtmlNames) {
      const txt=await zip.file(n).async('string');
      docs[n]=txt;
      let thisErr=0;
      const doc=new DOMParser({onError:(s,m)=>{ if(/error|fatal/i.test(s)) thisErr++; }}).parseFromString(txt,'text/xml');
      if (thisErr || /parsererror/.test(txt)) { xmlErr++; console.log('XML error',label,n); }
      const ids=[...txt.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
      if (new Set(ids).size!==ids.length) { dupIds++; console.log('dup ids',label,n); }
    }
    ok(xmlErr===0, label+': all '+xhtmlNames.length+' xhtml well-formed');
    ok(dupIds===0, label+': no duplicate ids inside each xhtml');
    // XML well-formed opf/ncx too
    let opfErr=0, ncxErr=0;
    new DOMParser({onError:(s,m)=>{ if(/error|fatal/i.test(s)) opfErr++; }}).parseFromString(opf,'text/xml');
    new DOMParser({onError:(s,m)=>{ if(/error|fatal/i.test(s)) ncxErr++; }}).parseFromString(ncx,'text/xml');
    ok(opfErr===0 && ncxErr===0, label+': OPF and NCX well-formed');

    // IDs per file + anchor/link check
    const idsByFile={};
    for (const n of xhtmlNames) idsByFile[n]=new Set([...docs[n].matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]));
    let brokenLinks=0, externalLinks=0;
    for (const n of xhtmlNames) {
      const txt=docs[n];
      for (const m of txt.matchAll(/\b(?:href|src)="([^"]+)"/g)) {
        const val=m[1];
        if (/^(https?:|mailto:|tel:|data:)/i.test(val)) { externalLinks++; continue; }
        if (val==='styles.css' || val==='nav.xhtml') continue;
        let file=n, frag='';
        if (val.includes('#')) { const p=val.split('#'); file=p[0]?('OEBPS/'+p[0].replace(/^\.\//,'')):n; frag=p[1]; }
        else if (!/\.(css|xhtml|ncx|jpg|jpeg|png|gif|svg|webp)$/i.test(val) && !val.includes('/')) { frag=val; }
        else { file='OEBPS/'+val.replace(/^\.\//,''); }
        if (!exists(file)) { brokenLinks++; console.log('missing link target',label,n,val); continue; }
        if (frag && file.endsWith('.xhtml')) {
          if (!idsByFile[file] || !idsByFile[file].has(frag)) { brokenLinks++; console.log('missing anchor',label,n,val); }
        }
      }
    }
    ok(brokenLinks===0, label+': all links/images/anchors resolve (external '+externalLinks+')');

    const chapterFiles=xhtmlNames.filter(n=>/^OEBPS\/chapter-\d+\.xhtml$/.test(n));
    const mainHtml=chapterFiles.filter(n=>!/class="notes"/.test(docs[n])).map(n=>docs[n]).join('\n');
    const allHtml=xhtmlNames.map(n=>docs[n]).join('\n');
    const noteSections=(allHtml.match(/note-section/g)||[]).length;
    const noterefs=(mainHtml.match(/epub:type="noteref"/g)||[]).length;
    const refsWithId=(mainHtml.match(/id="ref_[^"]+"/g)||[]).length;
    const backlinks=(allHtml.match(/class="note-backlink"/g)||[]).length;
    const emptyOut=(allHtml.match(/<p class="empty-line"/g)||[]).length;
    const imagesInHtml=(allHtml.match(/<img\b[^>]*src="images\/[^"]+"/g)||[]).length;
    const hrCount=(allHtml.match(/<hr\s*\/?>/g)||[]).length;
    const navLinks=[...nav.matchAll(/<a href="([^"]+)"/g)].map(m=>m[1]);
    console.log(label+': files='+xhtmlNames.length+' chapters='+chapterFiles.length+' noterefs='+noterefs+' refIds='+refsWithId+' backlinks='+backlinks+' noteSections='+noteSections+' emptyLines='+emptyOut+' images='+imagesInHtml+' navEntries='+navLinks.length);
    ok(noterefs>=30 && noterefs===backlinks, label+': footnote references and backlinks balanced ('+noterefs+'/'+backlinks+')');
    ok(refsWithId>=30,'label: note refs have ids ('+refsWithId+')');
    ok(emptyOut>=rawEmptyLines-5 && hrCount===0, label+': empty-line paragraphs present ('+emptyOut+'), no <hr/> ('+hrCount+')');
    ok(imagesInHtml>=rawImages-2, label+': images rendered ('+imagesInHtml+'/'+rawImages+')');
    const imageFiles=names.filter(n=>/^OEBPS\/images\//.test(n));
    ok(imageFiles.length>=rawBinaries-1, label+': image files in EPUB ('+imageFiles.length+'/'+rawBinaries+')');
    ok(navLinks.length===13, label+': TOC entries ('+navLinks.length+': Аннотация + 11 глав + Сноски)');
    ok(!/<a href="[^"]+">Глава [12]<\/a>/.test(nav) && !/<text>Глава [12]<\/text>/.test(ncx), label+': no synthetic Глава 1/2 in TOC');
    ok(!/<h1>Глава [12]<\/h1>/.test(docs['OEBPS/chapter-2.xhtml']||'') && !/<h1>Глава [12]<\/h1>/.test(docs['OEBPS/chapter-3.xhtml']||''), label+': imprint/epigraph pages have no synthetic h1');
    ok(/<p>|<blockquote>/.test(docs['OEBPS/chapter-2.xhtml']||'') && /<blockquote>/.test(docs['OEBPS/chapter-3.xhtml']||''), label+': imprint/epigraph pages kept in EPUB');
    ok(!/&nbsp;/.test(allHtml), label+': no raw &nbsp; entities');
    // chapter part sizes
    const sizes=[];
    for (const n of chapterFiles) sizes.push((await zip.file(n).async('uint8array')).length);
    const maxPart=Math.max(...sizes);
    if (opts && opts.splitLargeChapters) {
      const lim=opts.maxChapterKb*1024;
      ok(maxPart<=lim+4096, label+': max part size '+maxPart+' <= '+lim+'+4096');
    }
    return { chapterCount:chapterFiles.length, navEntries:navLinks.length, maxPart, size:ab.byteLength };
  })();
}

const t0=Date.now();
const resDefault=await sb.FB2.convert(fb2Ab);
const defStats=await analyzeZip(await resDefault.blob.arrayBuffer(),'default',{});
const res100=await sb.FB2.convert(fb2Ab,{splitLargeChapters:true,maxChapterKb:100});
const s100=await analyzeZip(await res100.blob.arrayBuffer(),'split100',{splitLargeChapters:true,maxChapterKb:100});
const res30=await sb.FB2.convert(fb2Ab,{splitLargeChapters:true,maxChapterKb:30});
const s30=await analyzeZip(await res30.blob.arrayBuffer(),'split30',{splitLargeChapters:true,maxChapterKb:30});
ok(defStats.chapterCount>=15,'default: chapters >= 15 (main+annotation+notes): '+defStats.chapterCount);
ok(s100.chapterCount>defStats.chapterCount,'split100 creates more files: '+s100.chapterCount+' > '+defStats.chapterCount);
ok(s30.chapterCount>s100.chapterCount,'split30 creates more files: '+s30.chapterCount+' > '+s100.chapterCount);
ok(s100.navEntries===defStats.navEntries && s30.navEntries===defStats.navEntries,'TOC entries unchanged by splitting ('+defStats.navEntries+')');
console.log('elapsed ms:', Date.now()-t0);

console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
process.exit(fail?1:0);
