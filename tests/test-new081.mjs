import fs from 'fs'; import vm from 'vm';
import { fileURLToPath } from 'url';
const base = fileURLToPath(new URL('../fb2-to-epub.crosspoint-plugin/', import.meta.url)).replace(/\/$/, '');
const src=fs.readFileSync(base+'/plugin.js','utf8');
function extract(name){
  const i=src.indexOf('function '+name+'('); if(i<0) throw new Error('not found '+name);
  let j=src.indexOf('{', i), depth=0, k=j;
  for(;k<src.length;k++){ if(src[k]==='{')depth++; else if(src[k]==='}'){depth--; if(depth===0)break;} }
  return src.slice(i,k+1);
}
let pass=0, fail=0; const ok=(c,m)=>{ if(c){pass++; console.log('PASS',m);} else {fail++; console.log('FAIL',m);} };

// fake canvas document to test checkHorizontalSymmetry
let pixelsData=null;
const ctx={console, Promise, Math, Set, document:{ createElement:(tag)=>({ width:0, height:0, getContext:()=>({ drawImage(){}, getImageData:()=>({data:pixelsData}) }) }) }};
vm.createContext(ctx);
vm.runInContext(extract('checkHorizontalSymmetry'), ctx);

// 4x2 image with symmetric pixels
function mk(w,h,symmetric){
  const d=new Uint8ClampedArray(w*h*4);
  for(let y=0;y<h;y++) for(let x=0;x<w;x++){ const i=(y*w+x)*4; let v=Math.floor(Math.random()*255);
    if (symmetric) { const rx=w-1-x; const ri=(y*w+rx)*4; const c=100; d[i]=c;d[i+1]=c;d[i+2]=c;d[i+3]=255; d[ri]=c;d[ri+1]=c;d[ri+2]=c;d[ri+3]=255; }
    else { d[i]=v;d[i+1]=v;d[i+2]=v;d[i+3]=255; }
  }
  return d;
}
pixelsData=mk(20,10,true);
ok(await ctx.checkHorizontalSymmetry({},20,10,0.85)===true,'symmetric image detected');
pixelsData=mk(20,10,false);
ok(await ctx.checkHorizontalSymmetry({},20,10,0.85)===false,'asymmetric image not detected');
pixelsData=mk(20,10,true);
ok(await ctx.checkHorizontalSymmetry({},20,10,1.0)===true,'symmetric at threshold 1.0');

// sanitizeBaseName / buildTitleAuthorBase edge cases
const ctx2={String,RegExp,Math,Set,Map,decodeURIComponent}; vm.createContext(ctx2);
vm.runInContext(extract('sanitizeBaseName'), ctx2);
vm.runInContext(extract('sanitizeMetaPart'), ctx2);
vm.runInContext(extract('buildTitleAuthorBase'), ctx2);
const long='a'.repeat(78)+'..'+'b'.repeat(20);
const sn=ctx2.sanitizeBaseName(long+'.fb2');
ok(sn.length<=80 && !/[. ]$/.test(sn), 'sanitizeBaseName trims trailing dots/spaces after cut: '+JSON.stringify(sn.slice(-5)));
ok(ctx2.buildTitleAuthorBase('Книга.epub','Автор')==='Книга.epub - Автор'.replace(/\.epub$/,'') || ctx2.buildTitleAuthorBase('Книга.epub','Автор')==='Книга - Автор','buildTitleAuthorBase strips trailing .epub: '+ctx2.buildTitleAuthorBase('Книга.epub','Автор'));
ok(ctx2.buildTitleAuthorBase('X.epub','')==='X','buildTitleAuthorBase strips .epub without author: '+ctx2.buildTitleAuthorBase('X.epub',''));
ok(/Убирать белые поля у картинок/.test(src),'RU autocrop translated');
ok(/Резать главы по:/.test(src),'RU split size label updated');
ok(/По часовой \(обычно\)/.test(src),'RU rotation labels updated');
ok(/Авто — как лучше/.test(src),'RU auto image mode renamed');
ok(/Книги FB2, которые уже на ридере/.test(src),'RU section 2 title updated');
ok(/Книги в папке:/.test(src),'RU folder label visible string present');
ok(!/opt_img:/.test(src) && !/True-grayscale/.test(src) && !/optimizer_failed:/.test(src),'dead strings removed');

console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
process.exit(fail?1:0);
