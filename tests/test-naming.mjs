import fs from 'fs'; import vm from 'vm';
import { fileURLToPath } from 'url';
const base = fileURLToPath(new URL('../fb2-to-epub.crosspoint-plugin/', import.meta.url)).replace(/\/$/, '');
const src=fs.readFileSync(base+'/plugin.js','utf8');
function extract(name, isAsync){
  const needle=(isAsync?'async function ':'function ')+name+'(';
  const i=src.indexOf(needle); if(i<0) throw new Error('not found '+name);
  let j=src.indexOf('{', i), depth=0, k=j;
  for(;k<src.length;k++){ if(src[k]==='{')depth++; else if(src[k]==='}'){depth--; if(depth===0)break;} }
  return src.slice(i,k+1);
}
const ctx={console, Set, Map, decodeURIComponent}; vm.createContext(ctx);
for (const n of ['sanitizeBaseName','sanitizeMetaPart','buildTitleAuthorBase','splitEpubName','normNameKey','isNameTaken','addName','isFileExistsError']) {
  vm.runInContext(extract(n), ctx);
}
// reference firmware naming functions
const optimPath='/tmp/optim-2.1.0.js';
const optim=fs.existsSync(optimPath)?fs.readFileSync(optimPath,'utf8'):null;
const fw={};
if (optim) {
  vm.createContext(fw);
  const s1=optim.indexOf('function sanitizeMetadataFilenamePart'), s2=optim.indexOf('async function getMetadataFilenameForEpub');
  vm.runInContext(optim.slice(s1,s2), fw);
}

let pass=0, fail=0; const ok=(c,m)=>{ if(c){pass++; console.log('PASS',m);} else {fail++; console.log('FAIL',m);} };

const samples=['Война и мир','  A  B  ','x/y\\z:q*?<>|"','..dots..','a'.repeat(250), '', 'Ёлка. Книга', 'a/b'];
if (optim) {
  for (const s of samples) {
    const got=ctx.sanitizeMetaPart(s), exp=fw.sanitizeMetadataFilenamePart(s);
    if (got!==exp) { fail++; console.log('FAIL sanitizeMetaPart mismatch', JSON.stringify(s), {got,exp}); } else pass++;
  }
  console.log('sanitizeMetaPart parity checked on', samples.length, 'samples');
} else { console.log('SKIP sanitizeMetaPart parity (firmware optimizer file not available)'); }

const taPairs=[['Война и мир','Лев Толстой'],['','Автор'],['Title',''],['x'.repeat(200),'Author'],['a b c '.repeat(50),'Au']];
if (optim) {
  for (const [t,a] of taPairs) {
    const got=ctx.buildTitleAuthorBase(t,a); const exp=fw.buildMetadataFilename(t,a).replace(/\.epub$/,'');
    if (got!==exp) { fail++; console.log('FAIL buildTitleAuthorBase mismatch', {t:t.slice(0,30),a,got,exp}); } else pass++;
  }
  console.log('buildTitleAuthorBase parity checked on', taPairs.length, 'pairs');
} else { console.log('SKIP buildTitleAuthorBase parity (firmware optimizer file not available)'); }

ok(ctx.sanitizeBaseName('book.fb2')==='book','sanitizeBaseName .fb2');
ok(ctx.sanitizeBaseName('book.fb2.zip')==='book','sanitizeBaseName .fb2.zip');
ok(ctx.sanitizeBaseName('dir/BOOK.epub')==='BOOK','sanitizeBaseName .epub + path');
ok(ctx.sanitizeBaseName('a:b*c?.fb2')==='abc','sanitizeBaseName invalid chars');
ok(ctx.sanitizeBaseName('   .fb2')==='' ,'sanitizeBaseName empty after strip');
ok(ctx.sanitizeBaseName('a'.repeat(120)+'.fb2').length===80,'sanitizeBaseName 80 cap');

// unique name via stubs
const ctx2={console, Set, Map, decodeURIComponent, encodeURIComponent, DEFAULT_DEST:'/books'};
ctx2.window={location:{hostname:'crosspoint.local'}};
vm.createContext(ctx2);
for (const n of ['normalizeDirPath','splitEpubName','normNameKey','isNameTaken','addName','isFileExistsError','wsUrl']) vm.runInContext(extract(n), ctx2);
vm.runInContext('async '+extract('uploadWithUniqueName'), ctx2);
let calls=[];
ctx2.ensureDir=async()=>{};
ctx2.fetchDirNames=async()=>new Set();
ctx2.uploadViaWebSocket=async(blob,name,dest,onp)=>{ calls.push('ws:'+name); if (name==='Book.epub') throw new Error('File already exists: Book.epub'); if (name==='Book (2).epub') throw new Error('File already exists: Book (2).epub'); };
ctx2.httpUploadNoOverwrite=async(dest,blob,name)=>{ calls.push('http:'+name); return dest+'/'+name; };
const names=new Set(['book.epub']); // lowercase existing
const r1=await ctx2.uploadWithUniqueName('/books', {}, 'Book', names);
ok(r1.filename==='Book (3).epub','existing lower-case name triggers suffix: '+r1.filename);
ok(names.has('book (3).epub'),'reserved name added to set');
calls=[];
ctx2.uploadViaWebSocket=async()=>{ throw new Error('WebSocket connection failed'); };
ctx2.httpUploadNoOverwrite=async(dest,blob,name)=>{ calls.push('http:'+name); if (name==='X.epub') { const e=new Error('File already exists: X.epub'); throw e; } return dest+'/'+name; };
const r2=await ctx2.uploadWithUniqueName('/books', {}, 'X', new Set());
ok(r2.filename==='X (2).epub','HTTP fallback suffix retry: '+r2.filename);
ok(calls.join(',')==='http:X.epub,http:X (2).epub','HTTP called twice with suffix: '+calls.join(','));
// partial WS failure => HTTP never overwrites the same name (even own partial); takes next suffix
ctx2.uploadViaWebSocket=async()=>{ const e=new Error('WebSocket closed during upload'); e.partial=true; throw e; };
let httpCalls=[];
ctx2.httpUploadNoOverwrite=async(dest,blob,name)=>{ httpCalls.push(name); if (name==='P.epub') { const e=new Error('File already exists: P.epub'); throw e; } return dest+'/'+name; };
const r3=await ctx2.uploadWithUniqueName('/books', {}, 'P', new Set());
ok(r3.filename==='P (2).epub','partial WS collision moves to next free name: '+r3.filename);
ok(httpCalls.join(',')==='P.epub,P (2).epub','HTTP retried with suffix and no overwrite: '+httpCalls.join(','));
ok(!/overwrite=1/.test(src),'upload never sends overwrite=1');
// wsUrl on HTTPS returns null (HTTP fallback only)
ctx2.window={location:{hostname:'crosspoint.local',protocol:'https:'}};
ok(ctx2.wsUrl()===null,'wsUrl disabled on HTTPS page');
ctx2.window={location:{hostname:'crosspoint.local',protocol:'http:'}};
ok(ctx2.wsUrl()==='ws://crosspoint.local:81/','wsUrl works on HTTP page');

console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
process.exit(fail?1:0);
