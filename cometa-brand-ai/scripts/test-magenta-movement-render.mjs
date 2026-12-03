// Server-rendered home integration with synthetic published documents only.
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import ts from 'typescript';
const require=createRequire(import.meta.url),React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
const transpile=file=>ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true,resolveJsonModule:true}}).outputText;
const packageCache=new Map();
function loadPackage(name){if(packageCache.has(name))return packageCache.get(name);const module={exports:{}};vm.runInNewContext(transpile(`packages/own-storefront/${name}.ts`),{module,exports:module.exports,URL,URLSearchParams,DataView,Uint8Array,require:path=>path.startsWith('./')?loadPackage(path.slice(2)):require(path)});packageCache.set(name,module.exports);return module.exports;}
const contract=loadPackage('contract');
const contentModule={exports:{}};vm.runInNewContext(transpile('apps/magenta-storefront/lib/atelier-content.ts'),{module:contentModule,exports:contentModule.exports,URL,process:{env:{VERCEL_ENV:'preview',STOREFRONT_PAYMENTS_MODE:'test'}},require:name=>{if(name==='../../../packages/own-storefront/contract')return contract;throw Error(name);}});
const elem=(type,props,children)=>React.createElement(type,props,children);
const id='11111111-1111-4111-8111-111111111111',unselected='22222222-2222-4222-8222-222222222222';
const catalog=[{id,name:'Producto seleccionado',min:100,max:100,currency:'MXN',available:true,colors:[]},{id:unselected,name:'Producto ajeno a selección',min:200,max:200,currency:'MXN',available:true,colors:[]}];
const settings={name:'Tienda de prueba',policies:{},payments:{stripe:false},pickup:{enabled:false},shipping:{enabled:false},tiers:[]};
const store={slug:'fixture',client:{rpc:async name=>name==='store_brand_context_m6'?{data:{brandId:'brand'},error:null}:name==='store_public_settings_m7'?{data:settings,error:null}:{data:{products:catalog},error:null}}};
const controlsModule={exports:{}};
vm.runInNewContext(transpile('apps/magenta-storefront/lib/atelier-controls.tsx'),{module:controlsModule,exports:controlsModule.exports,URL,require:name=>name==='next/link'?{__esModule:true,default:({href,children,...props})=>elem('a',{href,...props},children)}:name==='./atelier-logo'?{AtelierLogo:()=>elem('span',{'data-logo':true},'Logo original')}:name==='../../../packages/own-storefront/bag'?{}:name==='../../../packages/own-storefront/checkout-contract'?{}:require(name)});
const mocks={
 'react/jsx-runtime':require('react/jsx-runtime'),
 'next/link':{__esModule:true,default:({href,children,...props})=>elem('a',{href,...props},children)},
 './atelier-logo':{AtelierLogo:()=>elem('span',{},'Logo original')},
 './atelier-content':contentModule.exports,
 '../../../packages/own-storefront/contract':contract,
 '../../../packages/own-storefront/catalog':{CatalogCard:({product})=>elem('article',{'data-product':product.id},product.name)},
 '../../../packages/own-storefront/catalog-contract':{defaultCatalog:()=>({})},
 './public-store':{publicStore:()=>store},
 './atelier-controls':{AtelierHeader:controlsModule.exports.AtelierHeader,AtelierIcon:()=>null,AtelierMotion:()=>null,AtelierProductImage:controlsModule.exports.AtelierProductImage,AtelierVideos:({videos})=>elem('div',{'data-videos':videos.length},videos.map(v=>elem('p',{key:v.source},v.title)))},
 './atelier-reference.json':JSON.parse(fs.readFileSync('apps/magenta-storefront/lib/atelier-reference.json','utf8')),
};
const homeModule={exports:{}};vm.runInNewContext(transpile('apps/magenta-storefront/lib/atelier-store.tsx'),{module:homeModule,exports:homeModule.exports,URL,Intl,Date,process:{env:{VERCEL_ENV:'preview',STOREFRONT_PAYMENTS_MODE:'test'}},require:name=>{if(!(name in mocks))throw Error(name);return mocks[name];}});
const entry=(fields={})=>({title:'',text:'',image:'',url:'',productId:'',...fields}),section=(kind,fields={})=>({kind,enabled:true,title:'',text:'',image:'',url:'',entries:[],...fields});
const appearance={name:'Tienda de prueba',logo:'',announcement:'',footer:'',motion:false,navigation:[],sections:[
 section('hero',{title:'Campaña',image:'fixture/web/a/hero.jpg',url:'/catalogo'}),
 section('categories',{title:'Colecciones',entries:[entry({title:'Categoría',image:'fixture/web/a/category.jpg',url:'/catalogo'})]}),
 section('featured',{title:'Selección',entries:[entry({productId:id})]}),
 section('wholesale',{title:'Mayoreo',text:'Consulta condiciones',url:'https://wa.me/123'}),
 section('videos',{title:'Videos',entries:[entry({title:'Video original',videoPath:'fixture/web/a/video.mp4',image:'fixture/web/a/poster.jpg',productId:id})]}),
]};
const props={appearance,products:[{id,name:'Producto seleccionado',price:100,currency:'MXN',image:null,soldOut:false}],mediaBase:'https://assets.test/storage/v1/object/public/pos-products/'};
const html=renderToStaticMarkup(await homeModule.exports.AtelierStore(props));
const inOrder=['movement-hero','movement-categories','movement-featured','movement-wholesale','movement-videos','<footer'];
for(let i=1;i<inOrder.length;i++)assert.ok(html.indexOf(inOrder[i])>html.indexOf(inOrder[i-1]),inOrder[i]);
assert.match(html,/Producto seleccionado/);assert.doesNotMatch(html,/Producto ajeno a selección/);
assert.doesNotMatch(html,/hero-demo|look-demo|campaign-demo|wa\.me|por ciento|\% de descuento/);
assert.match(html,/data-videos="1"/);assert.match(html,/Entorno de pruebas/);
const inner=renderToStaticMarkup(await homeModule.exports.AtelierStore({...props,children:elem('div',{id:'child-checkout'},'Contenido existente')}));
assert.match(inner,/child-checkout/);assert.doesNotMatch(inner,/movement-home/);assert.equal((inner.match(/<footer/g)||[]).length,1);
console.log('PASS movement home section order, selected products, safe links, no demo media and existing child pages.');

const fallbackId='33333333-3333-4333-8333-333333333333';
const fallbackAppearance={...appearance,sections:appearance.sections.map(s=>s.kind==='featured'?{...s,entries:[entry({productId:fallbackId})]}:s)};
const fallback=renderToStaticMarkup(await homeModule.exports.AtelierStore({...props,appearance:fallbackAppearance,products:[{id:fallbackId,name:'Producto sin foto',price:100,currency:'NO-ES-UNA-MONEDA',image:null,soldOut:false}]}));
assert.match(fallback,/Producto sin foto/);assert.match(fallback,/Fotografía no disponible/);assert.doesNotMatch(fallback,/NO-ES-UNA-MONEDA/);
let imageFailed=false;
const isolatedControls={exports:{}};
vm.runInNewContext(transpile('apps/magenta-storefront/lib/atelier-controls.tsx'),{module:isolatedControls,exports:isolatedControls.exports,URL,require:name=>name==='react'?{...React,useState:()=>[imageFailed,value=>{imageFailed=value;}]}:name==='next/link'?{__esModule:true,default:({href,children,...props})=>elem('a',{href,...props},children)}:name==='./atelier-logo'?{AtelierLogo:()=>elem('span',{'data-logo':true},'Logo original')}:name==='../../../packages/own-storefront/bag'?{}:name==='../../../packages/own-storefront/checkout-contract'?{}:require(name)});
let image=isolatedControls.exports.AtelierProductImage({src:'https://assets.test/fixture/web/photo.jpg',alt:'Prenda'});
assert.equal(image.type,'img');image.props.onError();assert.equal(imageFailed,true);
image=isolatedControls.exports.AtelierProductImage({src:'https://assets.test/fixture/web/photo.jpg',alt:'Prenda'});
assert.equal(image.type,'span');assert.equal(image.props.children,'Fotografía no disponible');

const media=(name)=>`fixture/web/01234567-89ab-4def-8123-0123456789ab/${name}`;
const videoPath=media('fedcba98-7654-4321-8123-fedcba987654.mp4'),poster=media('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg');
const videoAppearance={...appearance,sections:appearance.sections.map(s=>s.kind==='videos'?{...s,entries:[
 entry({title:'Propio',videoPath,image:poster,productId:id}),
 entry({title:'Sin portada',videoPath,image:'',productId:id}),
 entry({title:'Destino externo',videoPath,image:poster,url:'https://outside.example/shop'}),
 entry({title:'Sin destino',videoPath,image:poster}),
 entry({title:'Otra marca',videoPath:videoPath.replace('fixture/','other/'),image:poster,productId:id}),
 entry({title:'Producto no elegible',videoPath,image:poster,productId:unselected}),
 entry({title:'Dos destinos',videoPath,image:poster,productId:id,url:'/catalogo'}),
 entry({title:'Producto no elegible y catálogo',videoPath,image:poster,productId:unselected,url:'/catalogo'}),
]}:s)};
const checked=renderToStaticMarkup(await homeModule.exports.AtelierStore({...props,appearance:videoAppearance}));
assert.match(checked,/data-videos="1"/);assert.match(checked,/Propio/);
assert.doesNotMatch(checked,/Sin portada|Destino externo|Sin destino|Otra marca|Producto no elegible|outside\.example/);
for (const bad of videoAppearance.sections.find(s=>s.kind==='videos').entries.slice(1)) {
 const one={...appearance,sections:appearance.sections.map(s=>s.kind==='videos'?{...s,entries:[bad]}:s)};
 const result=renderToStaticMarkup(await homeModule.exports.AtelierStore({...props,appearance:one}));
 assert.doesNotMatch(result,/data-videos=/,`No se muestra video inválido: ${bad.title}`);
}
console.log('PASS invalid currency and missing-photo fallback; video requires owned media, poster and eligible destination.');

const configured={...appearance,announcement:'Anuncio privado de prueba',navigation:[{title:'Navegación publicada',url:'/catalogo'},{title:'Enlace inseguro',url:'javascript:alert(1)'}],headerDesign:{identity:'both',centered:true,logoWidth:180,mobileLogoWidth:120,showAnnouncement:false,showNavigation:false},footerDesign:{identity:'both',wordmark:true,wordmarkText:'MARCA',wordmarkSize:150,mobileWordmarkSize:60,columns:[{title:'Ayuda publicada',links:[{title:'Colección publicada',url:'/catalogo'},{title:'Enlace peligroso',url:'javascript:alert(1)'},{title:'Sección',url:'#contact'}]}],contact:'Contacto publicado',social:[{title:'Social publicada',url:'https://example.com'},{title:'Social insegura',url:'javascript:alert(1)'}]}};
const designed=renderToStaticMarkup(await homeModule.exports.AtelierStore({...props,appearance:configured}));
assert.match(designed,/movement-header-centered/);assert.match(designed,/movement-header-name/);assert.match(designed,/--logo-width:180px/);assert.match(designed,/--logo-width-mobile:120px/);
assert.doesNotMatch(designed,/Anuncio privado de prueba|Navegación publicada|Abrir menú|Enlace inseguro/);
assert.match(designed,/Consultar mis pedidos/);assert.match(designed,/Abrir bolsa/);assert.match(designed,/Ayuda publicada/);assert.match(designed,/Colección publicada/);assert.match(designed,/href="\/#contact"/);assert.match(designed,/Contacto publicado/);assert.match(designed,/Social publicada/);assert.match(designed,/movement-footer-wordmark/);
assert.doesNotMatch(designed,/Enlace peligroso|Social insegura|javascript:/);
const hidden=renderToStaticMarkup(await homeModule.exports.AtelierStore({...props,appearance:{...configured,headerDesign:{...configured.headerDesign,identity:'text',centered:false,showAnnouncement:true,showNavigation:true},footerDesign:{...configured.footerDesign,identity:'none',wordmark:false,columns:[],contact:'',social:[]}}}));
assert.match(hidden,/Anuncio privado de prueba/);assert.match(hidden,/Navegación publicada/);assert.match(hidden,/Abrir menú/);assert.doesNotMatch(hidden,/Enlace inseguro|movement-footer-wordmark|class="footer-logo"|Tu Magenta|Contacto publicado/);
const textHeader=hidden.slice(hidden.indexOf('<header'),hidden.indexOf('</header>'));
assert.match(textHeader,/movement-header-name/);assert.doesNotMatch(textHeader,/data-logo/);
console.log('PASS published header and footer design, visibility, identities, widths, safe links and empty content.');
store.slug='magenta-preview';
const oldCopy=renderToStaticMarkup(await homeModule.exports.AtelierStore({...props,appearance:{...appearance,announcement:'Fotografías editoriales demo del ZIP Atelier',footer:'Fotografía editorial de demostración Atelier. No representa al producto sintético del catálogo.'}}));
assert.doesNotMatch(oldCopy,/demo del ZIP Atelier|editorial de demostración Atelier/);
store.slug='fixture';
console.log('PASS stale demo copy is hidden in the test brand header and footer.');
