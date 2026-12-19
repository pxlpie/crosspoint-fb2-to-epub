import fs from 'fs'; import vm from 'vm';
import { fileURLToPath } from 'url';
const base = fileURLToPath(new URL('../fb2-to-epub.crosspoint-plugin/', import.meta.url)).replace(/\/$/, '');
const src=fs.readFileSync(base+'/plugin.js','utf8');
function extract(name){ const i=src.indexOf('function '+name+'('); if(i<0)throw Error(name); let j=src.indexOf('{',i),d=0,k=j; for(;k<src.length;k++){ if(src[k]==='{')d++; else if(src[k]==='}'){d--; if(d===0)break;} } return src.slice(i,k+1); }
let pass=0,fail=0; const ok=(c,m)=>{ if(c){pass++;console.log('PASS',m);}else{fail++;console.log('FAIL',m);} };
const warnings=[];
const win={hostVal:'HOST', keep:'keep'};
const ctx={
  console:{warn:m=>warnings.push(String(m))},
  Object, Array, Math, Number, String, JSON,
  window:win,
  DEVICE_PROFILES:{X4:{width:480,height:800,label:'X4',psram:false,embeddedFonts:false}, xteink_x4_pro:{width:480,height:800,label:'X4 Pro',psram:true,embeddedFonts:true}},
  DEVICE_ALIASES:{'xteink_x4':'X4'},
  DEFAULT_PROFILE:{width:480,height:800},
  detectedDevice:'X4', deviceStatus:{device:'X4'}, protectedCropPaths:new Set(),
  OPTIMIZER_GLOBAL_NAMES:['hostVal','shimOnly'], savedOptimizerGlobals:null,
  applyOptimizerSettings:()=>{}
};
vm.createContext(ctx);
vm.runInContext(extract('normalizeDeviceKey')+'\n'+extract('detectProfile')+'\n'+extract('saveOptimizerGlobals')+'\n'+extract('restoreOptimizerGlobals'), ctx);
ok(ctx.detectProfile({device:'X4'})==='X4','known device X4');
ok(ctx.detectProfile({device:'xteink_x4'})==='X4','device alias');
ok(ctx.detectProfile({device:'brand_new_board'})===null,'unknown device returns null (no blind X4 guess)');
ok(warnings.some(w=>/unknown device/.test(w)),'unknown device logged warning');
ok(ctx.detectProfile({embeddedFonts:true})==='xteink_x4_pro','legacy missing device fallback by embeddedFonts');
// save/restore globals
ctx.saveOptimizerGlobals();
win.hostVal='SHIM'; win.shimOnly='TEMP';
ctx.restoreOptimizerGlobals();
ok(win.hostVal==='HOST' && win.keep==='keep','original host globals restored');
ok(!Object.prototype.hasOwnProperty.call(win,'shimOnly'),'temporary shim globals deleted');
// static: restore called in finally paths
ok(/finally\s*\{\s*restoreOptimizerGlobals\(\)/.test(src) || /finally\s*\{\s*[\s\S]{0,80}restoreOptimizerGlobals\(\)/.test(src),'restoreOptimizerGlobals in finally');
console.log(`\nRESULT: ${pass} passed, ${fail} failed`); process.exit(fail?1:0);
