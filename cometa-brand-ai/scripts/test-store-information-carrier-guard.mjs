import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),env={};
function load(file,deps){const compiled={exports:{}};const js=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;vm.runInNewContext(js,{module:compiled,exports:compiled.exports,process:{env},Error,require:name=>{assert.ok(name in deps,name);return deps[name];}},{filename:file});return compiled.exports;}
const guard=load('apps/magenta-storefront/lib/carrier-quote-guard.ts',{});
const settings={status:'OPEN',name:'Tienda de prueba',address:'Domicilio de prueba',email:'fixture@example.test',phone:'000',shipping:{enabled:true,country:'MX',postalPrefixes:['00'],minDays:1,maxDays:3},pickup:{enabled:true,address:'Sucursal de prueba',hours:'Horario de prueba',instructions:'Instrucciones de prueba'},policies:{privacy:'Privacidad de prueba',returns:'Devoluciones de prueba',terms:'Términos de prueba'}};
const store={slug:'fixture',client:{rpc:async(name,args)=>{assert.equal(name,'store_public_settings_m7');assert.equal(args.p_brand,'fixture');return {data:settings,error:null};}}};
const {StoreInformation}=load('apps/magenta-storefront/lib/store-information.tsx',{'react/jsx-runtime':require('react/jsx-runtime'),'./public-store':{publicStore:()=>store},'./carrier-quote-guard':guard});
const {renderToStaticMarkup}=require('react-dom/server');
for(const [flag,blocked] of [[undefined,false],['false',false],['true',true],['invalid',true]]){
 if(flag===undefined)delete env.STOREFRONT_REQUIRE_CARRIER_QUOTE;else env.STOREFRONT_REQUIRE_CARRIER_QUOTE=flag;
 const html=renderToStaticMarkup(await StoreInformation());
 assert.match(html,/Contacto:.*Tienda de prueba/);assert.match(html,/Recolección:.*Sucursal de prueba/);assert.match(html,/Horario de prueba/);assert.match(html,/Privacidad de prueba/);
 if(blocked){assert.match(html,/El envío no está disponible temporalmente/);assert.doesNotMatch(html,/Envíos a|códigos postales|Plazo:|días|El costo final se confirma/);}
 else {assert.match(html,/Envíos a.*MX/);assert.match(html,/códigos postales/);assert.match(html,/Plazo:.*1–.*3.*días/);assert.match(html,/El costo final se confirma en checkout/);assert.doesNotMatch(html,/no está disponible temporalmente/);}
}
console.log('PASS store information: carrier guard hides unverified coverage and delivery window; pickup, contact and policies remain; no flag retains previous copy. Synthetic settings only.');
