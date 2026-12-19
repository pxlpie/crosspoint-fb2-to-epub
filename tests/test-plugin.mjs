import fs from 'fs'; import vm from 'vm'; import JSZip from 'jszip';
import { fileURLToPath } from 'url';
const base = fileURLToPath(new URL('../fb2-to-epub.crosspoint-plugin/', import.meta.url)).replace(/\/$/, '');
const src=fs.readFileSync(base+'/plugin.js','utf8');
function extract(name){
  const i=src.indexOf('function '+name+'(zip) {')>=0?src.indexOf('function '+name+'(zip) {'):src.indexOf('function '+name+'(');
  if(i<0) throw new Error('not found '+name);
  let start=src.indexOf('{', i), depth=0, j=start;
  for(; j<src.length; j++){ if(src[j]==='{') depth++; else if(src[j]==='}'){ depth--; if(depth===0) break; } }
  return src.slice(i, j+1);
}
const ctx={console, Set, Map, JSZip, decodeURIComponent}; vm.createContext(ctx);
vm.runInContext(extract('pickImageState')+'\n'+extract('isSeparatorLike')+'\n'+'async '+extract('detectCoverPaths'), ctx);
let pass=0, fail=0; const ok=(c,m)=>{ if(c){pass++; console.log('PASS',m);} else {fail++; console.log('FAIL',m);} };

// Reference: FilesPage applyStateToAll eligibility
function expected(mode, w, h, maxW, maxH){
  const fits = (w<=maxW && h<=maxH);
  const isLand = w>h;
  const canHSplit = (w>=maxH) && !fits;
  const canVSplit = (h>=maxH) && !fits;
  if (fits) return 0;
  if (mode==='hsplit') return (isLand && canHSplit) ? 1 : 0;
  if (mode==='vsplit') return canVSplit ? 2 : 0;
  if (mode==='rotate') return (isLand && !fits) ? 3 : 0;
  if (mode==='landscape-rotate') {
    if (isLand) return canHSplit ? 1 : 3;
    return canVSplit ? 2 : 0;
  }
  return 0;
}
const dims=[[300,400],[1000,600],[900,500],[700,500],[400,1200],[300,1500],[800,800],[1600,500],[200,1000],[480,800]];
const profiles=[[480,800],[528,792],[600,800],[960,540]];
let mismatches=0;
for (const [mw,mh] of profiles) for (const [w,h] of dims) for (const mode of ['none','hsplit','vsplit','rotate','landscape-rotate']) {
  const got = mode==='none' ? 0 : ctx.pickImageState(mode,w,h,mw,mh);
  const exp = expected(mode,w,h,mw,mh);
  if (got!==exp) { mismatches++; console.log('MISMATCH', {mode,w,h,mw,mh,got,exp}); }
}
ok(mismatches===0, 'pickImageState matches FilesPage rules across matrix ('+profiles.length*dims.length*5+' cases)');

ok(ctx.isSeparatorLike('sep.png',100,50)===true, 'separator by name');
ok(ctx.isSeparatorLike('x.png',500,40)===true, 'separator by extreme aspect');
ok(ctx.isSeparatorLike('x.png',500,500)===false, 'non-small image not separator');
ok(ctx.isSeparatorLike('x.png',5,5)===true, 'tiny (<10) separator');
ok(ctx.isSeparatorLike('pic.png',140,140)===false, '140x140 unnamed not separator by lightweight heuristic');

// detectCoverPaths against a real converted EPUB
const fb2src=fs.readFileSync(base+'/fb2.js','utf8');
const sb={console,TextDecoder,TextEncoder,atob,btoa,Blob,crypto:globalThis.crypto,setTimeout,clearTimeout,JSZip};
const {DOMParser}=await import('@xmldom/xmldom'); sb.DOMParser=DOMParser; sb.self=sb; vm.createContext(sb); vm.runInContext(fb2src,sb);
const PNG='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const fb2=`<?xml version="1.0" encoding="utf-8"?><FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink"><description><title-info><book-title>T</book-title><author><first-name>A</first-name></author><lang>ru</lang><coverpage><image l:href="#cover.png"/></coverpage></title-info></description><body><section><title><p>C</p></title><p>t</p><image l:href="#pic.png"/></section></body><binary id="cover.png" content-type="image/png">${PNG}</binary><binary id="pic.png" content-type="image/png">${PNG}</binary></FictionBook>`;
const res=await sb.FB2.convert(new TextEncoder().encode(fb2).buffer);
const zip=await JSZip.loadAsync(await res.blob.arrayBuffer());
const covers=await ctx.detectCoverPaths(zip);
ok(covers.has('OEBPS/images/cover.png'), 'detectCoverPaths finds OEBPS/images/cover.png');
ok(!covers.has('OEBPS/images/pic.png'), 'detectCoverPaths excludes regular image');

console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
process.exit(fail?1:0);
