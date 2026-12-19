import fs from 'fs'; import vm from 'vm';
import { fileURLToPath } from 'url';
const base = fileURLToPath(new URL('../fb2-to-epub.crosspoint-plugin/', import.meta.url)).replace(/\/$/, '');
const src=fs.readFileSync(base+'/plugin.js','utf8');
function extract(name){
  const needle='function '+name+'(';
  const i=src.indexOf(needle); if(i<0) throw new Error('not found '+name);
  let j=src.indexOf('{', i), depth=0, k=j;
  for(;k<src.length;k++){ if(src[k]==='{')depth++; else if(src[k]==='}'){depth--; if(depth===0)break;} }
  return src.slice(i,k+1);
}
let pass=0, fail=0; const ok=(c,m)=>{ if(c){pass++; console.log('PASS',m);} else {fail++; console.log('FAIL',m);} };

function makeCtx(state){
  const ctx={console, Promise, Set, Map, RegExp, Number, String, Math};
  ctx.ensureDeps=async()=>{};
  ctx.L=(k,p)=> p?k+':'+JSON.stringify(p):k;
  ctx.isZip=(n)=>/\.zip$/i.test(String(n||''));
  ctx.fileFromZip=async()=>{ throw new Error('unexpected unzip'); };
  ctx.sanitizeBaseName=(name)=>{
    let n=String(name||'').split('/').pop().replace(/\.(fb2\.zip|fb2|zip|epub)$/i,'');
    return n;
  };
  ctx.buildTitleAuthorBase=(t,a)=>a?t+' - '+a:t;
  ctx.isNameTaken=(set,name)=>set.has(String(name).toLowerCase());
  let calls=[];
  ctx.uploadWithUniqueName=async(dest,blob,base,names)=>{ calls.push({op:'upload', base}); if(names) names.add((base+'.epub').toLowerCase()); return {dest:dest+'/'+base+'.epub', filename:base+'.epub'}; };
  ctx.window={
    FB2:{
      inspect:(buf)=>{ calls.push({op:'inspect'}); if(state.inspectError) throw new Error('bad xml'); return state.inspect || {title:'Новая книга', authors:['Иван Петров'], author:'Иван Петров', filename:'Новая книга.epub'}; },
      convert:async(buf, opts)=>{ calls.push({op:'convert', opts}); return state.convert || {blob:'BLOB', filename:'Новая книга.epub', title:'Новая книга', authors:['Иван Петров'], author:'Иван Петров'}; }
    }
  };
  ctx.calls=calls;
  vm.createContext(ctx);
  vm.runInContext('async '+extract('processTask'), ctx);
  return ctx;
}
const reports=[];
function report(frac,stage){ reports.push([frac,stage]); }

// 1) title-author skip
{
  const state={inspect:{title:'Новая книга', authors:['Иван Петров'], author:'Иван Петров', filename:'Новая книга.epub'}};
  const ctx=makeCtx(state);
  let reads=0;
  const names=new Set(['новая книга - иван петров.epub']);
  const r=await ctx.processTask({name:'x.fb2', read:async()=>{reads++; return new ArrayBuffer(1);} }, '/books', false, report, {}, {nameMode:'title-author', reserved:names, skipExisting:true}, {});
  ok(r.skipped===true && r.filename==='Новая книга - Иван Петров.epub','title-author skip returns skipped: '+JSON.stringify(r));
  ok(!ctx.calls.some(c=>c.op==='convert') && !ctx.calls.some(c=>c.op==='upload'),'title-author skip: no convert/upload');
  ok(reports.some(x=>/stage_skipped/.test(x[1])),'title-author skip reports stage_skipped');
  ok(reads===1,'title-author skip reads source before metadata check');
}
// 2) title-only skip via inspect.filename
{
  const state={inspect:{title:'Книга', authors:[], author:'', filename:'Книга.epub'}};
  const ctx=makeCtx(state);
  const r=await ctx.processTask({name:'x.fb2', read:async()=>new ArrayBuffer(1)}, '/books', false, report, {}, {nameMode:'title', reserved:new Set(['книга.epub']), skipExisting:true}, {});
  ok(r.skipped===true && r.filename==='Книга.epub','title mode skip uses inspect filename: '+JSON.stringify(r));
}
// 3) source skip before reading
{
  const state={};
  const ctx=makeCtx(state);
  let reads=0;
  const r=await ctx.processTask({name:'Book.fb2', read:async()=>{reads++; return new ArrayBuffer(1);} }, '/books', false, report, {}, {nameMode:'source', reserved:new Set(['book.epub']), skipExisting:true}, {});
  ok(r.skipped===true && r.filename==='Book.epub','source skip returns skipped without read');
  ok(reads===0 && ctx.calls.length===0,'source skip: no read / inspect / convert');
}
// 4) skipExisting false => converts even if name reserved; convertOptions passed
{
  const state={inspect:{title:'Новая книга', authors:['Иван Петров'], author:'Иван Петров', filename:'Новая книга.epub'}};
  const ctx=makeCtx(state);
  const names=new Set(['новая книга - иван петров.epub']);
  const opts={splitLargeChapters:true, maxChapterKb:350};
  const r=await ctx.processTask({name:'x.fb2', read:async()=>new ArrayBuffer(1)}, '/books', false, report, {}, {nameMode:'title-author', reserved:names, skipExisting:false}, opts);
  ok(!r.skipped && ctx.calls.some(c=>c.op==='convert'),'skipExisting false still converts');
  const conv=ctx.calls.find(c=>c.op==='convert');
  ok(conv && conv.opts===opts,'convert receives convertOptions');
  ok(ctx.calls.some(c=>c.op==='upload'),'skipExisting false uploads');
}
// 5) skipExisting true + no collision => convert passes options
{
  const state={inspect:{title:'Новая книга', authors:['Иван Петров'], author:'Иван Петров', filename:'Новая книга.epub'}};
  const ctx=makeCtx(state);
  const opts={splitLargeChapters:true, maxChapterKb:30};
  const r=await ctx.processTask({name:'x.fb2', read:async()=>new ArrayBuffer(1)}, '/books', false, report, {}, {nameMode:'title-author', reserved:new Set(), skipExisting:true}, opts);
  ok(!r.skipped && ctx.calls.some(c=>c.op==='convert' && c.opts===opts),'no collision: converts with options');
}
// 6) inspect error falls back to conversion
{
  const state={inspectError:true};
  const ctx=makeCtx(state);
  const r=await ctx.processTask({name:'x.fb2', read:async()=>new ArrayBuffer(1)}, '/books', false, report, {}, {nameMode:'title-author', reserved:new Set(['новая книга - иван петров.epub']), skipExisting:true}, {});
  ok(!r.skipped && ctx.calls.some(c=>c.op==='convert'),'inspect failure falls back to conversion');
}
// 7) no reserved names => inspect is skipped (no double XML parse)
{
  const state={inspect:{title:'Новая книга', authors:['Иван Петров'], author:'Иван Петров', filename:'Новая книга.epub'}};
  const ctx=makeCtx(state);
  const r=await ctx.processTask({name:'x.fb2', read:async()=>new ArrayBuffer(1)}, '/books', false, report, {}, {nameMode:'title-author', reserved:new Set(), skipExisting:true}, {});
  ok(!r.skipped && ctx.calls.some(c=>c.op==='convert'),'empty reserved: converts');
  ok(!ctx.calls.some(c=>c.op==='inspect'),'empty reserved: inspect not called');
}
console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
process.exit(fail?1:0);
