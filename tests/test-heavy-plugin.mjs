import fs from 'fs'; import vm from 'vm'; import JSZip from 'jszip'; import { DOMParser } from '@xmldom/xmldom';
import { fileURLToPath } from 'url';
const base = fileURLToPath(new URL('../fb2-to-epub.crosspoint-plugin/', import.meta.url)).replace(/\/$/, '');
import { fileURLToPath as _fu } from 'url';
let BOOK = _fu(new URL('../../andzhej_sapkovskij-bashnya_lastochki-61f1af9139c99.fb2.zip', import.meta.url));
if (!fs.existsSync(BOOK)) BOOK = _fu(new URL('../../books/andzhej_sapkovskij-bashnya_lastochki-61f1af9139c99.fb2.zip', import.meta.url));
const fb2src=fs.readFileSync(base+'/fb2.js','utf8');
if (!fs.existsSync(BOOK)) { console.log('SKIP: heavy book not found at '+BOOK); process.exit(0); }
const psrc=fs.readFileSync(base+'/plugin.js','utf8');
function extract(name,needlePrefix){
  const needle=(needlePrefix||'function ')+name+'(';
  const i=psrc.indexOf(needle); if(i<0) throw new Error('not found '+name);
  let j=psrc.indexOf('{', i), depth=0, k=j;
  for(;k<psrc.length;k++){ if(psrc[k]==='{')depth++; else if(psrc[k]==='}'){depth--; if(depth===0)break;} }
  return psrc.slice(i,k+1);
}
let pass=0, fail=0; const ok=(c,m)=>{ if(c){pass++; console.log('PASS',m);} else {fail++; console.log('FAIL',m);} };
// actual FB2 core
const core={console,TextDecoder,TextEncoder,atob,btoa,Blob,crypto:globalThis.crypto,DOMParser,JSZip,setTimeout,clearTimeout};
core.self=core; vm.createContext(core); vm.runInContext(fb2src,core);
const zsrc=await JSZip.loadAsync(fs.readFileSync(BOOK));
let zentry=null; zsrc.forEach((rel,e)=>{if(!zentry&&!e.dir&&/\.fb2$/i.test(rel)) zentry=rel;});
async function extractFb2(ab){
  const z=await JSZip.loadAsync(ab);
  let t=null; z.forEach((rel,e)=>{ if(!t && !e.dir && /\.fb2$/i.test(rel)) t=z.file(rel); });
  return t.async('arraybuffer');
}
function makeCtx(state){
  const ctx={console,Promise,Set,Map,RegExp,Number,String,Math,TextDecoder,TextEncoder,atob,btoa,Blob,DOMParser,JSZip,crypto:globalThis.crypto,setTimeout,clearTimeout};
  ctx.ensureDeps=async()=>{};
  ctx.L=(k,p)=>k;
  ctx.isZip=n=>/\.zip$/i.test(String(n||''));
  ctx.fileFromZip=extractFb2;
  ctx.sanitizeBaseName=(name)=>{ let n=String(name||'').split('/').pop().replace(/\.(fb2\.zip|fb2|zip|epub)$/i,''); return n; };
  ctx.buildTitleAuthorBase=(t,a)=>a?t+' - '+a:t;
  ctx.isNameTaken=(set,name)=>set.has(String(name).toLowerCase());
  ctx.calls=[];
  ctx.uploadWithUniqueName=async(dest,blob,base,names)=>{ ctx.calls.push({op:'upload',base}); if(names) names.add((base+'.epub').toLowerCase()); return {dest:dest+'/'+base+'.epub',filename:base+'.epub'}; };
  ctx.window={FB2:{
    inspect:(buf)=>{ ctx.calls.push({op:'inspect'}); return core.FB2.inspect(buf); },
    convert:async(buf,opts)=>{ ctx.calls.push({op:'convert',opts}); return core.FB2.convert(buf,opts); }
  }};
  vm.createContext(ctx);
  vm.runInContext('async '+extract('processTask'), ctx);
  return ctx;
}
const ab=fs.readFileSync(BOOK); const zipAb=ab.buffer.slice(ab.byteOffset, ab.byteOffset+ab.byteLength);
const fakeTask={name:'andzhej_sapkovskij-bashnya_lastochki-61f1af9139c99.fb2.zip', read:async()=>zipAb};
const rep=()=>{};
// skip title-author on real book
{
  const ctx=makeCtx({});
  const names=new Set(['башня ласточки - анджей сапковский.epub']);
  const r=await ctx.processTask(fakeTask,'/books',false,rep,{}, {nameMode:'title-author',reserved:names,skipExisting:true}, {});
  ok(r.skipped===true && r.filename==='Башня Ласточки - Анджей Сапковский.epub','real book skip title-author: '+JSON.stringify(r));
  ok(!ctx.calls.some(c=>c.op==='convert') && !ctx.calls.some(c=>c.op==='upload'),'real book skip: no convert/upload');
  ok(ctx.calls.some(c=>c.op==='inspect'),'real book skip used inspect');
}
// skip source on real book (before reading)
{
  const ctx=makeCtx({});
  const names=new Set(['andzhej_sapkovskij-bashnya_lastochki-61f1af9139c99.epub']);
  let read=0;
  const r=await ctx.processTask({name:fakeTask.name, read:async()=>{read++; return zipAb;}},'/books',false,rep,{}, {nameMode:'source',reserved:names,skipExisting:true}, {});
  ok(r.skipped===true && r.filename==='andzhej_sapkovskij-bashnya_lastochki-61f1af9139c99.epub','real book skip source: '+JSON.stringify(r));
  ok(read===0 && ctx.calls.length===0,'real book source skip: no read/inspect/convert');
}
// convert with options no collision
{
  const ctx=makeCtx({});
  const r=await ctx.processTask(fakeTask,'/books',false,rep,{}, {nameMode:'title-author',reserved:new Set(),skipExisting:true}, {splitLargeChapters:true,maxChapterKb:100});
  ok(!r.skipped && r.filename==='Башня Ласточки - Анджей Сапковский.epub','real book convert + upload filename: '+JSON.stringify(r));
  const conv=ctx.calls.find(c=>c.op==='convert');
  ok(conv && conv.opts && conv.opts.splitLargeChapters===true && conv.opts.maxChapterKb===100,'real book convert receives options');
  ok(ctx.calls.some(c=>c.op==='upload'),'real book uploaded');
}
console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
process.exit(fail?1:0);
