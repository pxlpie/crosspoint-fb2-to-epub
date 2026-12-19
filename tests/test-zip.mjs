import fs from 'fs'; import vm from 'vm'; import JSZip from 'jszip';
import { fileURLToPath } from 'url';
const base = fileURLToPath(new URL('../fb2-to-epub.crosspoint-plugin/', import.meta.url)).replace(/\/$/, '');
const src=fs.readFileSync(base+'/plugin.js','utf8');
const i=src.indexOf('async function fileFromZip('); let s=src.indexOf('{',i), d=0, j=s;
for(;j<src.length;j++){ if(src[j]==='{')d++; else if(src[j]==='}'){d--; if(d===0)break;} }
const ctx={JSZip, TextDecoder, console}; ctx.window=ctx; vm.createContext(ctx);
vm.runInContext(src.slice(i,j+1), ctx);
const z=new JSZip(); z.file('book.fb2', '<FictionBook>ok</FictionBook>');
const buf=await z.generateAsync({type:'nodebuffer'});
const out=await ctx.fileFromZip(buf.buffer.slice(buf.byteOffset,buf.byteOffset+buf.byteLength), 'book.fb2.zip');
console.log('extracted bytes:', out.byteLength, '->', new TextDecoder().decode(out));
try { await ctx.fileFromZip(buf.buffer.slice(buf.byteOffset,buf.byteOffset+buf.byteLength), 'x'); } catch(e){} 
const z2=new JSZip(); z2.file('a.txt','x'); const b2=await z2.generateAsync({type:'nodebuffer'});
try { await ctx.fileFromZip(b2.buffer.slice(b2.byteOffset,b2.byteOffset+b2.byteLength),'bad.zip'); console.log('FAIL: no error'); }
catch(e){ console.log('PASS error on zip without fb2:', e.message); }
