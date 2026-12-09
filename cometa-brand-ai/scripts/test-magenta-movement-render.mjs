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
vm.runInNewContext(transpile('apps/magenta-storefront/lib/atelier-controls.tsx'),{module:controlsModule,exports:controlsModule.exports,URL,require:name=>name==='next/link'?{__esModule:true,default:({href,children,...props})=>elem('a',{href,...props},children)}:name==='./atelier-logo'?{AtelierLogo:()=>elem('span',{'data-logo':true},'Logo original')}:name==='./atelier-bag.css'?{}:name==='../../../packages/own-storefront/product-contract'?{}:name==='../../../packages/own-storefront/movement-arrow'?{MovementArrow:()=>null}:name==='../../../packages/own-storefront/movement-style'?loadPackage('movement-style'):name==='../../../packages/own-storefront/bag'?{}:name==='../../../packages/own-storefront/checkout-contract'?{}:require(name)});
const link={__esModule:true,default:({href,children,...props})=>elem('a',{href,...props},children)};
const newsletterModule={exports:{}};
vm.runInNewContext(transpile('apps/magenta-storefront/lib/newsletter-popup.tsx'),{module:newsletterModule,exports:newsletterModule.exports,require:name=>name==='./newsletter-contract'?{newsletterConsentText:'Consentimiento'}:name==='../../../packages/own-storefront/movement-style'?loadPackage('movement-style'):require(name)});
const movementMocks={
 'react':React,
 'react/jsx-runtime':require('react/jsx-runtime'),
 'next/link':link,
 '../../apps/magenta-storefront/lib/atelier-logo':{AtelierLogo:()=>elem('span',{'data-logo':true},'Logo original')},
 '../../apps/magenta-storefront/lib/atelier-content':contentModule.exports,
 '../../apps/magenta-storefront/lib/newsletter-popup':newsletterModule.exports,
 '../../apps/magenta-storefront/lib/atelier-controls':{AtelierHeader:controlsModule.exports.AtelierHeader,AtelierIcon:()=>null,AtelierMotion:()=>null,AtelierProductImage:controlsModule.exports.AtelierProductImage,AtelierVideos:({videos})=>elem('div',{'data-videos':videos.length,'data-video-mobile':videos[0]?.posterLayout?.mobileImage,'data-video-x':videos[0]?.posterLayout?.x},videos.map(v=>elem('p',{key:v.source+'|'+v.editorEntry,'data-editor-entry':v.editorEntry},v.title)))},
 '../../apps/magenta-storefront/lib/atelier-reference.json':JSON.parse(fs.readFileSync('apps/magenta-storefront/lib/atelier-reference.json','utf8')),
 './contract':contract,
 './movement-style':loadPackage('movement-style'),
 './movement-arrow':{MovementArrow:()=>null},
 './section-registry':loadPackage('section-registry'),
 './catalog':{CatalogCard:({product})=>elem('article',{'data-product':product.id},product.name)},
 './catalog-contract':{defaultCatalog:()=>({})},
};
const movementModule={exports:{}};vm.runInNewContext(transpile('packages/own-storefront/movement-home.tsx'),{module:movementModule,exports:movementModule.exports,URL,Intl,Date,process:{env:{}},require:name=>{if(!(name in movementMocks))throw Error(name);return movementMocks[name];}});
const mocks={
 'react/jsx-runtime':require('react/jsx-runtime'),
 './atelier-content':contentModule.exports,
 '../../../packages/own-storefront/movement-home':movementModule.exports,
 './public-store':{publicStore:()=>store},
 '../../../src/lib/pos/storefront-general-images':{addGeneralImages:async products=>products.map(product=>({...product,generalImage:null}))},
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
vm.runInNewContext(transpile('apps/magenta-storefront/lib/atelier-controls.tsx'),{module:isolatedControls,exports:isolatedControls.exports,URL,require:name=>name==='react'?{...React,useState:()=>[imageFailed,value=>{imageFailed=value;}]}:name==='next/link'?{__esModule:true,default:({href,children,...props})=>elem('a',{href,...props},children)}:name==='./atelier-logo'?{AtelierLogo:()=>elem('span',{'data-logo':true},'Logo original')}:name==='./atelier-bag.css'?{}:name==='../../../packages/own-storefront/product-contract'?{}:name==='../../../packages/own-storefront/movement-arrow'?{MovementArrow:()=>null}:name==='../../../packages/own-storefront/movement-style'?loadPackage('movement-style'):name==='../../../packages/own-storefront/bag'?{}:name==='../../../packages/own-storefront/checkout-contract'?{}:require(name)});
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

// A single document and data projection produce the same public structure in either host.
const duplicate={...appearance,sections:[
 section('hero',{id:'s-hero-one',title:'Primera portada',image:'fixture/web/a/hero.jpg'}),
 section('featured',{id:'s-feature-one',title:'Primera selección',entries:[entry({productId:id})]}),
 section('hero',{id:'s-hero-two',title:'Segunda portada'}),
 section('featured',{id:'s-feature-two',title:'Segunda selección',entries:[entry({productId:id})]}),
 section('wholesale',{id:'s-hidden',title:'Mayoreo oculto',enabled:false}),
 section('newsletter',{id:'s-news',title:'Boletín editorial',text:'Novedades de prueba',enabled:false}),
]};
const common={...props,appearance:duplicate,slug:'fixture',brandId:'brand',settings,catalogProducts:catalog,testPreview:true};
const publicMarkup=renderToStaticMarkup(React.createElement(movementModule.exports.MovementHome,common));
const previewMarkup=renderToStaticMarkup(React.createElement(movementModule.exports.MovementHome,{...common,preview:true}));
// Closed buyer dialogs have intentionally inert inputs and explanatory text in
// the editor. The visible storefront markup must remain identical.
const visibleHome = html => html.replace(/<dialog\b[^>]*>[\s\S]*?<\/dialog>/g, '');
assert.equal(visibleHome(previewMarkup),visibleHome(publicMarkup),'El mismo documento y datos conservan la misma presentación visible en ambos entornos');
assert.match(previewMarkup,/La búsqueda se ejecuta en la tienda/);
assert.match(previewMarkup,/Vista previa con bolsa vacía/);
for(const marker of ['s-hero-one','s-feature-one','s-hero-two','s-feature-two']){
 assert.match(publicMarkup,new RegExp(`data-editor-section="${marker}"`));
 assert.match(previewMarkup,new RegExp(`data-editor-section="${marker}"`));
}
const order=['s-hero-one','s-feature-one','s-hero-two','s-feature-two'];
for(let i=1;i<order.length;i++)for(const view of [publicMarkup,previewMarkup])assert.ok(view.indexOf(`data-editor-section="${order[i]}"`)>view.indexOf(`data-editor-section="${order[i-1]}"`));
assert.doesNotMatch(publicMarkup,/Mayoreo oculto|Boletín editorial/);
assert.doesNotMatch(previewMarkup,/Mayoreo oculto|Boletín editorial/);
const selectedHidden=renderToStaticMarkup(React.createElement(movementModule.exports.MovementHome,{...common,preview:true,selectedSectionId:'s-hidden'}));
assert.match(selectedHidden,/Mayoreo oculto/);assert.match(selectedHidden,/Sección oculta en la tienda publicada/);
const selectedNewsletter=renderToStaticMarkup(React.createElement(movementModule.exports.MovementHome,{...common,preview:true,selectedSectionId:'s-news'}));
assert.match(selectedNewsletter,/El newsletter aparecerá en 1\.8 segundos/);assert.doesNotMatch(selectedNewsletter,/movement-newsletter-backdrop/);
assert.doesNotMatch(publicMarkup,/movement-newsletter-backdrop/);
assert.match(previewMarkup,/data-editor-part="title"/);assert.match(previewMarkup,/data-editor-entry="0"/);

// Execute preview effects and submit handler with an unavailable fetch and storage;
// any accidental checkout/newsletter request or storage read fails the test.
const isolatedNewsletter={exports:{}};
let previewStateIndex=0,previewTimers=0;
const ReactPreview={...React,useEffect:effect=>effect(),useRef:()=>({current:null}),useState:value=>[previewStateIndex++===0?true:value,()=>{}]};
vm.runInNewContext(transpile('apps/magenta-storefront/lib/newsletter-popup.tsx'),{module:isolatedNewsletter,exports:isolatedNewsletter.exports,require:name=>name==='react'?ReactPreview:name==='./newsletter-contract'?{newsletterConsentText:'Consentimiento'}:name==='../../../packages/own-storefront/movement-style'?loadPackage('movement-style'):require(name),fetch:()=>{throw Error('preview requested network');},localStorage:{getItem:()=>{throw Error('preview read storage');},setItem:()=>{throw Error('preview wrote storage');}},setTimeout:()=>{previewTimers++;return 1;},clearTimeout:()=>{}});
const popup=isolatedNewsletter.exports.NewsletterPopup({title:'Boletín',text:'Texto',image:'',policy:'Política',policyHash:'',delayMs:0,preview:true});
assert.equal(popup.props.className,'movement-newsletter-backdrop');assert.equal(previewTimers,1);
const descendants=[];function walk(node){if(Array.isArray(node)){node.forEach(walk);return;}if(node&&typeof node==='object'){descendants.push(node);walk(node.props?.children);}}walk(popup);
const form=descendants.find(node=>node.type==='form'),closeButton=descendants.find(node=>node.props?.['data-newsletter-close']);
let prevented=false;await form.props.onSubmit({preventDefault(){prevented=true;}});assert.equal(prevented,true);closeButton.props.onClick();

console.log('PASS shared home order, duplicate section IDs, hidden draft selection, safe popup and preview controls.');

// Explicit document design is validated and applied per section, including duplicate kinds.
const makeDesign=()=>({...loadPackage('design-contract').defaultElementDesign(),background:'#abcdef',color:'#102030',font:'modern',titleSize:71,mobileTitleSize:38,textSize:20,mobileTextSize:17,padding:65,mobilePadding:31,align:'right',columns:5,mobileColumns:1,buttonColor:'#aabbcc',buttonText:'#010203',buttonRadius:22});
const desktop='fixture/web/a/category.jpg',mobile='fixture/web/a/mobile.jpg',wholesale='fixture/web/a/wholesale.jpg';
const crop={mobileImage:mobile,x:12,y:34,mobileX:56,mobileY:78};
const styled={...appearance,design:{categories:makeDesign()},sections:appearance.sections.map(s=>s.kind==='categories'?{...s,id:'s-cat',mediaLayout:{[desktop]:crop}}:s.kind==='wholesale'?{...s,id:'s-wholesale',image:wholesale,design:makeDesign(),mediaLayout:{[wholesale]:crop}}:s.kind==='videos'?{...s,mediaLayout:{[poster]:crop},entries:[entry({title:'Clip',videoPath,image:poster,productId:id})]}:s)};
const styledMarkup=renderToStaticMarkup(React.createElement(movementModule.exports.MovementHome,{...common,appearance:styled}));
assert.match(styledMarkup,/data-editor-section="s-cat"[^>]*movement-design/);assert.match(styledMarkup,/--movement-design-bg:#abcdef/);assert.match(styledMarkup,/--movement-design-title:71px/);assert.match(styledMarkup,/--movement-design-title-mobile:38px/);assert.match(styledMarkup,/--movement-design-columns:5/);assert.match(styledMarkup,/--movement-design-columns-mobile:1/);assert.match(styledMarkup,/--movement-design-button-radius:22px/);
assert.match(styledMarkup,/--movement-image-x:12%/);assert.match(styledMarkup,/--movement-image-mobile-x:56%/);assert.match(styledMarkup,/source media="\(max-width: 650px\)" srcSet="https:\/\/assets\.test\/storage\/v1\/object\/public\/pos-products\/fixture\/web\/a\/mobile\.jpg"/);
assert.match(styledMarkup,/data-video-x="12"/);assert.match(styledMarkup,/data-video-mobile="https:\/\/assets\.test/);
const poisoned={...makeDesign(),background:'red;display:none'};
const poisonedDoc={...appearance,sections:appearance.sections.map(s=>s.kind==='featured'?{...s,design:poisoned}:s)};
const safeMarkup=renderToStaticMarkup(React.createElement(movementModule.exports.MovementHome,{...common,appearance:poisonedDoc}));
assert.doesNotMatch(safeMarkup,/red;display:none|movement-featured movement-design/);
const cssSource=fs.readFileSync('apps/magenta-storefront/app/atelier/movement-home.css','utf8');
assert.match(cssSource,/var\(--movement-design-title-mobile\)/);assert.match(cssSource,/var\(--movement-design-columns-mobile\)/);assert.match(cssSource,/var\(--movement-image-mobile-x/);
console.log('PASS validated section design, safe values, unique IDs, desktop and mobile image layouts.');

const newsletterDoc={...appearance,sections:[section('newsletter',{id:'s-newsletter-styled',image:desktop,title:'Boletín',design:makeDesign(),mediaLayout:{[desktop]:crop}})]};
const newsletterTree=movementModule.exports.MovementHome({...common,appearance:newsletterDoc,preview:true,selectedSectionId:'s-newsletter-styled'});
const configuredPopup=nodes(newsletterTree).find(node=>typeof node.type==='function'&&node.type.name==='NewsletterPopup');assert.ok(configuredPopup);assert.equal(configuredPopup.props.delayMs,1800);
previewStateIndex=0;const newsletterView=renderToStaticMarkup(isolatedNewsletter.exports.NewsletterPopup(configuredPopup.props));
assert.match(newsletterView,/movement-newsletter movement-design/);assert.match(newsletterView,/--movement-image-mobile-x:56%/);assert.match(newsletterView,/max-width: 700px/);assert.match(newsletterView,/--movement-design-title:71px/);
const noColors={...makeDesign(),background:'',color:'',buttonColor:'',buttonText:'',font:'inherit'};
const noColorsDoc={...appearance,sections:[section('hero',{title:'Portada sin colores',design:noColors})]};
const noColorsView=renderToStaticMarkup(React.createElement(movementModule.exports.MovementHome,{...common,appearance:noColorsDoc}));
const heroTag=noColorsView.match(/<section[^>]*data-editor-section="hero"[^>]*>/)?.[0]??'';
assert.match(heroTag,/movement-design/);assert.doesNotMatch(heroTag,/data-design-(bg|color|font|button-bg|button-color)=/);
assert.match(cssSource,/movement-design\[data-design-button-bg\]/);assert.match(cssSource,/movement-design\[data-design-font\]/);
console.log('PASS newsletter image layout and optional style overrides preserve default colors.');

const dupCategory=entry({title:'Colección repetida',image:desktop,url:'/catalogo'}),dupVideo=entry({title:'Clip repetido',videoPath,image:poster,productId:id});
const duplicates={...appearance,sections:[section('categories',{entries:[entry(),dupCategory,{...dupCategory}]}),section('videos',{entries:[entry({title:'Ajeno',videoPath:videoPath.replace('fixture/','other/'),image:poster,productId:id}),dupVideo,{...dupVideo}]})]};
const duplicateMarkup=renderToStaticMarkup(React.createElement(movementModule.exports.MovementHome,{...common,appearance:duplicates}));
assert.equal((duplicateMarkup.match(/data-editor-entry="1"/g)||[]).length,2);
assert.equal((duplicateMarkup.match(/data-editor-entry="2"/g)||[]).length,2);
assert.doesNotMatch(duplicateMarkup,/data-editor-entry="0"/);
console.log('PASS duplicate category and video entries retain original indices through filtering.');

// Global Atelier-only controls and non-rendered page designs must not promise edits in Movimiento.
const sectionUtilities={exports:{}};vm.runInNewContext(transpile('src/app/brand/[brandSlug]/pos/online-store/appearance/appearance-sections.ts'),{module:sectionUtilities,exports:sectionUtilities.exports,require:name=>name==='../../../../../../../packages/own-storefront/section-registry'?loadPackage('section-registry'):require(name)});
const surfaceMocks={
 'react/jsx-runtime':require('react/jsx-runtime'),
 'react':React,
 '../../../../../../../packages/own-storefront/section-registry':loadPackage('section-registry'),
 '../../../../../../../packages/own-storefront/templates':{resetTemplateDesign:a=>a},
 '../../../../../../../packages/own-storefront/contract':contract,
 '../../../../../../../apps/magenta-storefront/lib/atelier-content':contentModule.exports,
 './design-controls':{DesignControls:()=>elem('span',{'data-design-control':true},'Diseño específico'),FooterControls:()=>null,HeaderControls:()=>null,PageLayoutControls:()=>elem('span',{'data-page-layout':true},'Orden de bloques')},
 './media-control':{MediaControl:()=>elem('span',{'data-media-control':true},'Logotipo'),VideoControl:()=>null},
 './product-settings':{ProductSettings:()=>null},'./catalog-settings':{CatalogSettings:()=>elem('span',{'data-catalog-settings':true},'Configuración específica')},
 './visual-editor':{AppearanceEditor:()=>null},'./appearance-sections':sectionUtilities.exports,
};
const surfaceModule={exports:{}};vm.runInNewContext(transpile('src/app/brand/[brandSlug]/pos/online-store/appearance/appearance-editor.tsx'),{module:surfaceModule,exports:surfaceModule.exports,URL,require:name=>{if(!(name in surfaceMocks))throw Error(name);return surfaceMocks[name];}});
let changes=0;const surfaceProps={document:appearance,products:[],mediaBase:'/',selected:'style',onChange:()=>changes++,upload:async()=>'',uploadVideo:async()=>''};
const originalDocument=JSON.stringify(appearance);
const movementSurface=renderToStaticMarkup(React.createElement(surfaceModule.exports.AppearanceSurface,{...surfaceProps,movement:true}));
for(const value of ['Nombre público','Logotipo','Movimiento suave','Entrada breve de la marca','ajustes globales heredados de Atelier'])assert.match(movementSurface,new RegExp(value));
for(const value of ['appearance-colors','Tipografía','Espaciado:','Texto de entrada','Restaurar diseño inicial'])assert.doesNotMatch(movementSurface,new RegExp(value));
const otherSurface=renderToStaticMarkup(React.createElement(surfaceModule.exports.AppearanceSurface,{...surfaceProps,movement:false}));
for(const value of ['appearance-colors','Tipografía','Espaciado:','Entrada breve de la marca','Texto de entrada','Restaurar diseño inicial'])assert.match(otherSurface,new RegExp(value));
const movementCatalog=renderToStaticMarkup(React.createElement(surfaceModule.exports.AppearanceSurface,{...surfaceProps,selected:'catalog',movement:true}));
assert.match(movementCatalog,/data-catalog-settings/);assert.doesNotMatch(movementCatalog,/data-page-layout/);
const otherCatalog=renderToStaticMarkup(React.createElement(surfaceModule.exports.AppearanceSurface,{...surfaceProps,selected:'catalog'}));assert.match(otherCatalog,/data-page-layout/);
assert.equal(changes,0);assert.equal(JSON.stringify(appearance),originalDocument);
console.log('PASS Movimiento hides unapplied global and layout controls without mutating documents or affecting other tenants.');

const designTabModule={exports:{}};const designTabMocks={...surfaceMocks,react:{...React,useState:initial=>React.useState(initial==='content'?'design':initial)}};
vm.runInNewContext(transpile('src/app/brand/[brandSlug]/pos/online-store/appearance/appearance-editor.tsx'),{module:designTabModule,exports:designTabModule.exports,URL,require:name=>{if(!(name in designTabMocks))throw Error(name);return designTabMocks[name];}});
for(const target of ['header','footer','catalog','product','bag']){
 const html=renderToStaticMarkup(React.createElement(designTabModule.exports.AppearanceSurface,{...surfaceProps,selected:target,movement:true}));
 assert.match(html,/diseño de este bloque todavía no se aplica/);assert.doesNotMatch(html,/data-design-control/);
}
const supported=renderToStaticMarkup(React.createElement(designTabModule.exports.AppearanceSurface,{...surfaceProps,selected:'hero',movement:true}));assert.match(supported,/data-design-control/);
const otherHeader=renderToStaticMarkup(React.createElement(designTabModule.exports.AppearanceSurface,{...surfaceProps,selected:'header'}));assert.match(otherHeader,/data-design-control/);
console.log('PASS generic design controls are hidden only for unsupported Movimiento targets.');
// Swatches are illustrative until changed, with tenant-specific defaults.
const controlModule={exports:{}};
const controlMocks={'react/jsx-runtime':require('react/jsx-runtime'),react:React,'../../../../../../../packages/own-storefront/design-contract':loadPackage('design-contract'),'../../../../../../../packages/own-storefront/section-registry':loadPackage('section-registry')};
vm.runInNewContext(transpile('src/app/brand/[brandSlug]/pos/online-store/appearance/design-controls.tsx'),{module:controlModule,exports:controlModule.exports,require:name=>{if(!(name in controlMocks))throw Error(name);return controlMocks[name];}});
let swatchChanges=0;const colorProps={value:{...appearance,design:{...appearance.design,hero:loadPackage('design-contract').defaultElementDesign()}},target:'hero',onChange:()=>swatchChanges++};
const magentaColors=renderToStaticMarkup(React.createElement(controlModule.exports.DesignControls,{...colorProps,movement:true}));
for(const color of ['#f7f3ef','#161616','#d00056','#ffffff'])assert.match(magentaColors,new RegExp(color));
assert.match(magentaColors,/predeterminado puede variar según el bloque/);
const otherColors=renderToStaticMarkup(React.createElement(controlModule.exports.DesignControls,colorProps));
assert.match(otherColors,new RegExp(appearance.accent));assert.doesNotMatch(otherColors,/#d00056/);assert.equal(swatchChanges,0);
console.log('PASS Movimiento swatches show approved illustrative defaults without writing or affecting other tenants.');

// Controls that Movimiento does not render must not change preserved legacy data.
const inheritedDoc={...appearance,sections:[section('faq',{title:'Preguntas históricas',text:'Texto conservado',entries:[entry({title:'Dato',text:'Detalle conservado'})]}),section('categories',{entries:[entry({title:'Colección',text:'Descripción heredada',url:'/catalogo'})]}),section('videos',{entries:[entry({title:'Video',text:'Texto heredado'})]}),section('newsletter',{title:'Boletín',url:'https://example.test/legacy',buttonLabel:'Recibir novedades'})]};
const snapshotBefore=JSON.stringify(inheritedDoc);
const markupFor=(target,movement=true,doc=inheritedDoc)=>renderToStaticMarkup(React.createElement(surfaceModule.exports.AppearanceSurface,{...surfaceProps,document:doc,selected:target,movement}));
const faqMarkup=markupFor('faq');assert.match(faqMarkup,/sección heredada no se muestra/);assert.doesNotMatch(faqMarkup,/Activar|Título \/ nombre|Detalle conservado/);
assert.match(markupFor('faq',false),/Activar/);
for(const target of ['categories','videos']){assert.doesNotMatch(markupFor(target),/data-editor-field="Contenido"/);assert.match(markupFor(target,false),/data-editor-field="Contenido"/);}
const newsletterMarkup=markupFor('newsletter');assert.match(newsletterMarkup,/Texto del botón/);assert.match(newsletterMarkup,/botón envía el formulario/);assert.doesNotMatch(newsletterMarkup,/Al hacer clic/);assert.match(markupFor('newsletter',false),/Al hacer clic/);
assert.match(newsletterMarkup,/<option value="1800" selected="">1\.8 segundos<\/option>/);
assert.match(markupFor('newsletter',false),/<option value="2000" selected="">2 segundos<\/option>/);
const bagMarkup=markupFor('bag');assert.match(bagMarkup,/Título de la bolsa/);assert.match(bagMarkup,/Bolsa vacía/);assert.doesNotMatch(bagMarkup,/>Continuar con entrega</);assert.doesNotMatch(bagMarkup,/>Título del resumen</);assert.match(markupFor('bag',false),/>Continuar con entrega</);
assert.equal(JSON.stringify(inheritedDoc),snapshotBefore);
const noCtaDoc={...inheritedDoc,design:{...inheritedDoc.design,categories:loadPackage('design-contract').defaultElementDesign()}};
const noCta=renderToStaticMarkup(React.createElement(controlModule.exports.DesignControls,{value:noCtaDoc,target:'categories',movement:true,onChange:()=>changes++}));
assert.doesNotMatch(noCta,/Fondo del botón|Texto del botón|Redondeado del botón/);
const legacyNoCta=renderToStaticMarkup(React.createElement(controlModule.exports.DesignControls,{value:inheritedDoc,target:'categories',onChange:()=>changes++}));assert.match(legacyNoCta,/Fondo del botón/);
const inheritedDesign=makeDesign(),localDesign={...makeDesign(),titleSize:62};
const resetDoc={...appearance,design:{...appearance.design,hero:inheritedDesign},sections:[section('hero',{design:localDesign}),section('hero',{id:'s-second',design:localDesign})]};
const resetBefore=JSON.stringify(resetDoc);const resetMarkup=renderToStaticMarkup(React.createElement(controlModule.exports.DesignControls,{value:resetDoc,target:'hero',movement:true,onChange:()=>{throw Error('must not mutate');}}));
assert.match(resetMarkup,/Restablecer el diseño requiere antes una copia recuperable/);assert.doesNotMatch(resetMarkup,/Restaurar diseño del bloque|Volver al diseño heredado/);assert.equal(JSON.stringify(resetDoc),resetBefore);
const legacyReset=renderToStaticMarkup(React.createElement(controlModule.exports.DesignControls,{value:resetDoc,target:'hero',onChange:()=>{}}));assert.match(legacyReset,/Restaurar diseño del bloque/);
const header=renderToStaticMarkup(React.createElement(controlModule.exports.HeaderControls,{value:{...appearance,logo:'',headerDesign:undefined},movement:true,onChange:()=>changes++}));assert.match(header,/<option value="logo" selected="">/);assert.match(header,/value="135"/);
const footer=renderToStaticMarkup(React.createElement(controlModule.exports.FooterControls,{value:{...appearance,footerDesign:undefined},movement:true,onChange:()=>changes++,destination:()=>null}));assert.match(footer,/enlaces y contacto predeterminados/);assert.match(footer,/Personalizarlo requiere antes una copia recuperable/);assert.doesNotMatch(footer,/<select/);
assert.equal(changes,0);console.log('PASS truthful Movimiento controls, backup-required reset and aligned header/footer defaults.');

// URL fields keep transient/invalid values out of the document and enforce the
// same destination gates as the rendered storefront.
function hookHarness(){let state=[],cursor=0;return {react:{...React,useState(initial){const n=cursor++;if(!(n in state))state[n]=initial;return [state[n],value=>{state[n]=typeof value==='function'?value(state[n]):value;}];},useRef:()=>({current:null}),useEffect:()=>{}},run(fn){cursor=0;return fn();},reset(){state=[];cursor=0;}};}
function nodes(tree){const out=[];function visit(node){if(Array.isArray(node)){node.forEach(visit);return;}if(node&&typeof node==='object'){out.push(node);visit(node.props?.children);}}visit(tree);return out;}
const h=hookHarness(),interactiveSurface={exports:{}};
vm.runInNewContext(transpile('src/app/brand/[brandSlug]/pos/online-store/appearance/appearance-editor.tsx'),{module:interactiveSurface,exports:interactiveSurface.exports,URL,require:name=>name==='react'?h.react:name in surfaceMocks?surfaceMocks[name]:require(name)});
let saved=[];const destinationDoc={...appearance,sections:[section('hero',{url:'https://example.test/original'})]};
const surfaceTree=h.run(()=>interactiveSurface.exports.AppearanceSurface({...surfaceProps,document:destinationDoc,selected:'hero',movement:true,onChange:value=>saved.push(value)}));
const destinationElement=nodes(surfaceTree).find(node=>typeof node.type==='function'&&node.type.name==='MovementDestination');assert.ok(destinationElement);h.reset();
let destinationTree=h.run(()=>destinationElement.type(destinationElement.props));
let destinationInput=nodes(destinationTree).find(node=>node.type==='input');assert.ok(destinationInput);
destinationInput.props.onChange({target:{value:'https://wa.me/123'}});destinationTree=h.run(()=>destinationElement.type(destinationElement.props));nodes(destinationTree).find(node=>node.type==='input').props.onBlur();
assert.equal(saved.length,0);destinationTree=h.run(()=>destinationElement.type(destinationElement.props));assert.ok(nodes(destinationTree).some(node=>node.props?.role==='alert'));
destinationInput=nodes(destinationTree).find(node=>node.type==='input');destinationInput.props.onChange({target:{value:'https://example.test/campana'}});destinationTree=h.run(()=>destinationElement.type(destinationElement.props));nodes(destinationTree).find(node=>node.type==='input').props.onBlur();
assert.equal(saved.length,1);assert.equal(saved[0].sections[0].url,'https://example.test/campana');
const navigationProps={...destinationElement.props,commerce:false,value:'https://example.test/original',onChange:value=>saved.push(value)};h.reset();
destinationTree=h.run(()=>destinationElement.type(navigationProps));nodes(destinationTree).find(node=>node.type==='input').props.onChange({target:{value:'https://wa.me/123'}});destinationTree=h.run(()=>destinationElement.type(navigationProps));nodes(destinationTree).find(node=>node.type==='input').props.onBlur();assert.equal(saved.at(-1),'https://wa.me/123');
const legacyProps={...destinationElement.props,value:'https://wa.me/123'};h.reset();destinationTree=h.run(()=>destinationElement.type(legacyProps));assert.ok(nodes(destinationTree).some(node=>node.type==='span'&&String(node.props.children).includes('enlace anterior se conserva')));
const hs=hookHarness(),interactiveControls={exports:{}};
vm.runInNewContext(transpile('src/app/brand/[brandSlug]/pos/online-store/appearance/design-controls.tsx'),{module:interactiveControls,exports:interactiveControls.exports,URL,require:name=>name==='react'?hs.react:name in controlMocks?controlMocks[name]:require(name)});
const socialDoc={...appearance,footerDesign:{...loadPackage('design-contract').defaultFooterDesign(),social:[{title:'Red',url:'/catalogo'}]}};
const footerTree=interactiveControls.exports.FooterControls({value:socialDoc,movement:true,onChange:()=>{},destination:()=>null});
const socialElement=nodes(footerTree).find(node=>typeof node.type==='function'&&node.type.name==='MovementSocialLink');assert.ok(socialElement);let socialSaved=[];const socialProps={...socialElement.props,onChange:value=>socialSaved.push(value)};hs.reset();let socialTree=hs.run(()=>socialElement.type(socialProps));
assert.ok(nodes(socialTree).some(node=>node.type==='span'&&String(node.props.children).includes('enlace anterior se conserva')));
nodes(socialTree).find(node=>node.type==='input').props.onChange({target:{value:'https://user:password@example.test/'}});socialTree=hs.run(()=>socialElement.type(socialProps));nodes(socialTree).find(node=>node.type==='input').props.onBlur();assert.equal(socialSaved.length,0);
socialTree=hs.run(()=>socialElement.type(socialProps));nodes(socialTree).find(node=>node.type==='input').props.onChange({target:{value:'https://example.test/social'}});socialTree=hs.run(()=>socialElement.type(socialProps));nodes(socialTree).find(node=>node.type==='input').props.onBlur();assert.equal(socialSaved.at(-1),'https://example.test/social');
console.log('PASS URL controls preserve legacy values, block unsupported commerce links, allow contact links and validate HTTPS before saving.');

// Reel links obey the same no-WhatsApp gate as the public video renderer.
h.reset();const videoDoc={...appearance,sections:[section('videos',{entries:[entry({title:'Video',socialUrl:'https://example.test/reel'})]})]};saved=[];
const videoSurface=h.run(()=>interactiveSurface.exports.AppearanceSurface({...surfaceProps,document:videoDoc,selected:'videos',movement:true,onChange:value=>saved.push(value)}));
const videoSocial=nodes(videoSurface).find(node=>typeof node.type==='function'&&node.type.name==='SocialLinkControl');assert.ok(videoSocial);h.reset();let socialVideoTree=h.run(()=>videoSocial.type(videoSocial.props));
nodes(socialVideoTree).find(node=>node.type==='input').props.onChange({target:{value:'https://wa.me/123'}});socialVideoTree=h.run(()=>videoSocial.type(videoSocial.props));nodes(socialVideoTree).find(node=>node.type==='input').props.onBlur();assert.equal(saved.length,0);socialVideoTree=h.run(()=>videoSocial.type(videoSocial.props));assert.ok(nodes(socialVideoTree).some(node=>node.props?.role==='alert'));
nodes(socialVideoTree).find(node=>node.type==='input').props.onChange({target:{value:'https://example.test/new-reel'}});socialVideoTree=h.run(()=>videoSocial.type(videoSocial.props));nodes(socialVideoTree).find(node=>node.type==='input').props.onBlur();assert.equal(saved.at(-1).sections[0].entries[0].socialUrl,'https://example.test/new-reel');
h.reset();const legacyVideoProps={...videoSocial.props,value:'https://wa.me/123'};socialVideoTree=h.run(()=>videoSocial.type(legacyVideoProps));assert.ok(nodes(socialVideoTree).some(node=>node.type==='span'&&String(node.props.children).includes('enlace anterior se conserva')));
let otherSocial='';h.reset();const otherVideoProps={...videoSocial.props,movement:false,onChange:value=>{otherSocial=value;}};socialVideoTree=h.run(()=>videoSocial.type(otherVideoProps));nodes(socialVideoTree).find(node=>node.type==='input').props.onChange({target:{value:'https://wa.me/123'}});socialVideoTree=h.run(()=>videoSocial.type(otherVideoProps));nodes(socialVideoTree).find(node=>node.type==='input').props.onBlur();assert.equal(otherSocial,'https://wa.me/123');
console.log('PASS video social links preserve legacy data and reject unsupported WhatsApp destinations for Movimiento only.');
