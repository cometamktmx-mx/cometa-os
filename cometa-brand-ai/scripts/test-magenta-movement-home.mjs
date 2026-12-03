// Focused, local tests: no real media, credentials, data writes or network.
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import ts from 'typescript';

const module={exports:{}};
const source=ts.transpileModule(fs.readFileSync('apps/magenta-storefront/lib/atelier-content.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
vm.runInNewContext(source,{module,exports:module.exports,URL,process:{env:{}},require:name=>{
 if(name==='../../../packages/own-storefront/contract')return {mediaUrl:(base,key)=>base+key.split('/').map(encodeURIComponent).join('/'),safeLink:value=>value.startsWith('/')&&!value.startsWith('//')||value.startsWith('#')||/^https:\/\//.test(value)};
 throw Error(name);
}});
const {atelierContent,ownedVideo,commerceDestination}=module.exports;
for(const url of ['/catalogo','#categories','https://example.test/contacto'])assert.equal(commerceDestination(url),true);
for(const url of ['','javascript:alert(1)','//example.test','https://wa.me/123','https://wa.me./123','https://api.whatsapp.com/send?phone=123','https://web.whatsapp.com/'])assert.equal(commerceDestination(url),false);
const base='https://assets.test/storage/v1/object/public/pos-products/';
assert.equal(ownedVideo(base+'brand/web/a/b.mp4',base,'brand'),true);
assert.equal(ownedVideo(base+'brand/web/a/b.webm',base,'brand'),true);
for(const url of [
 'https://elsewhere.test/brand/web/a/b.mp4',base+'other/web/a/b.mp4',base+'brand-other/web/a/b.mp4',
 base+'brand/web/a/b.mp4?credential=fixture',base+'brand/web/a/b.mp4#fragment',base+'brand/web/a/b.jpg',
 base+'brand/web/a/%2e%2e/b.mp4',base+'brand/web/a%2fb.mp4','https://user:password@assets.test/brand/web/a/b.mp4',
])assert.equal(ownedVideo(url,base,'brand'),false,url);
const entry=(fields={})=>({title:'',text:'',image:'',url:'',productId:'',...fields});
const section=(kind,fields={})=>({kind,enabled:true,title:'',text:'',image:'',url:'',entries:[],...fields});
const appearance={logo:'brand/web/a/logo.png',mediaLayout:{'brand/web/a/hero.jpg':{mobileImage:'brand/web/a/mobile.jpg',x:30,y:40,mobileX:70,mobileY:50}},sections:[
 section('hero',{title:'Campaña',image:'brand/web/a/hero.jpg',url:'/catalogo'}),
 section('categories',{entries:[entry({title:'Con imagen',image:'brand/web/a/category.jpg',url:'/catalogo'}),entry({title:'Sin imagen',image:'other/web/a/photo.jpg'})]}),
 section('featured',{entries:[entry({productId:'11111111-1111-4111-8111-111111111111'})]}),
 section('wholesale',{image:'brand/web/a/wholesale.jpg'}),
 section('videos',{entries:[entry({title:'Propio',videoPath:'brand/web/a/video.mp4',image:'brand/web/a/poster.jpg',url:'/catalogo'}),entry({title:'Ajeno',videoPath:'other/web/a/video.mp4'}),entry({title:'Enlace externo',videoPath:'https://elsewhere.test/a.mp4'})]}),
]};
const data=atelierContent(appearance,base,'brand',{VERCEL_ENV:'preview',STOREFRONT_PAYMENTS_MODE:'test'});
assert.equal(data.testPreview,true);
assert.equal(data.heroImage,base+'brand/web/a/hero.jpg');
assert.equal(data.heroMobileImage,base+'brand/web/a/mobile.jpg');
assert.equal(data.categoryEntries.length,2);
assert.equal(data.categoryEntries[1].image,undefined);
assert.equal(data.videoEntries.length,1);
assert.equal(data.videoEntries[0].source,base+'brand/web/a/video.mp4');
assert.equal(data.videoEntries[0].url,'/catalogo');
assert.equal(atelierContent({...appearance,sections:appearance.sections.map(s=>({...s,enabled:false}))},base,'brand',{}).hero,undefined);
assert.equal(atelierContent(appearance,base,'other',{VERCEL_ENV:'preview'}).heroImage,undefined);
const demoCopy='ENTORNO DE PRUEBAS · STRIPE TEST · Fotografías editoriales demo del ZIP Atelier';
const preview=atelierContent(appearance,base,'magenta-preview',{VERCEL_ENV:'preview',STOREFRONT_PAYMENTS_MODE:'test'});
assert.equal(preview.copy(demoCopy),'');
assert.equal(preview.copy('Fotografía editorial de demostración Atelier. No representa al producto sintético del catálogo.'),'');
assert.equal(preview.copy('Looks que quieres llevar a todas partes. Imagen editorial demo.'),'Looks que quieres llevar a todas partes.');
assert.equal(preview.copy('Catálogo real del backend de pruebas. Los productos sintéticos no tienen fotografía comercial.'),'');
assert.equal(preview.copy('Texto aprobado de la marca'),'Texto aprobado de la marca');
assert.equal(atelierContent(appearance,base,'other',{VERCEL_ENV:'preview'}).copy(demoCopy),demoCopy);
console.log('PASS brand-owned media, no demo substitution, responsive crop, missing photos and video isolation.');
