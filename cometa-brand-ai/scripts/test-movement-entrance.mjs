// Synthetic render and observer checks: no server, account, checkout or network.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import ts from 'typescript';

const require=createRequire(import.meta.url),React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
const compile=file=>ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true,resolveJsonModule:true}}).outputText;
const element=(type,props,children)=>React.createElement(type,props,children);
const section=(kind,props={})=>({kind,enabled:true,title:'',text:'',image:'',url:'',entries:[],...props});
const hero=section('hero',{title:'Prueba',image:'fixture/web/a.jpg',url:'/catalogo'});
const videos=section('videos',{entries:[{title:'Prueba',text:'',image:'fixture/web/poster.jpg',url:'/catalogo',productId:'',videoPath:'fixture/web/movie.mp4'}]});
const image=path=>path?`https://assets.test/${path}`:undefined;
const atelierContent=(a,_base,_slug,env={})=>{
 const selected=a.sections.find(s=>s.enabled);
 return {testPreview:!!env.VERCEL_ENV,logo:'/atelier/magenta-logo.png',copy:value=>value||'',image,hero:selected?.kind==='hero'?selected:undefined,heroImage:selected?.kind==='hero'?image(selected.image):undefined,heroLayout:undefined,heroMobileImage:undefined,categoryEntries:[],videoEntries:selected?.kind==='videos'?selected.entries.map((entry,editorEntry)=>({...entry,editorEntry,source:'https://assets.test/fixture/web/movie.mp4',image:image(entry.image)})):[],wholesaleImage:undefined,wholesale:undefined};
};
const reference={global:{accent:'#d00056',paper:'#f7f3ef',ink:'#161616',wine:'#620d30',soft:'#eee6e1',on_dark:'#fff',blush:'#f2d8df',body_size:16,button_radius:0,image_radius:0,page_width:1500,gutter:60,gutter_mobile:20,logo_width:170,logo_width_mobile:135,drawer_width:420},sections:{footer:{background:'#181718',foreground:'#fff',padding_top:50,padding_bottom:30,logo_width:170}}};
const deps={
 'react':React,
 'react/jsx-runtime':require('react/jsx-runtime'),
 'next/link':{__esModule:true,default:({href,children,...props})=>element('a',{href,...props},children)},
 '../../apps/magenta-storefront/lib/atelier-logo':{AtelierLogo:()=>null},
 '../../apps/magenta-storefront/lib/atelier-content':{atelierContent,commerceDestination:value=>!!value},
 '../../apps/magenta-storefront/lib/atelier-controls':{AtelierHeader:({name})=>element('header',{'data-header':'shared','data-name':name}),AtelierIcon:()=>null,AtelierMotion:()=>element('span',{'data-motion-observer':'active'}),AtelierProductImage:()=>null,AtelierVideos:({motion})=>element('div',{'data-autoplay-motion':String(motion)})},
 '../../apps/magenta-storefront/lib/atelier-reference.json':reference,
 '../../apps/magenta-storefront/lib/newsletter-popup':{NewsletterPopup:({buttonLabel,delayMs,previewHidden})=>element('div',{'data-newsletter-label':buttonLabel,'data-newsletter-delay':delayMs,'data-preview-hidden':String(previewHidden)})},
 './contract':{catalogDestination:value=>value==='/catalogo',safeLink:()=>true},
 './catalog':{CatalogCard:()=>null},'./catalog-contract':{defaultCatalog:()=>({})},
 './section-registry':{sectionId:s=>s.id||s.kind,sectionRegistry:{}},
 './movement-style':{movementDesignStyle:()=>undefined,movementImageLayout:()=>undefined,movementImageStyle:()=>undefined},
 './movement-arrow':{MovementArrow:()=>null},
};
const module={exports:{}};
vm.runInNewContext(compile('packages/own-storefront/movement-home.tsx'),{module,exports:module.exports,URL,Intl,Date,process:{env:{}},require:name=>{if(!(name in deps))throw Error(name);return deps[name];},fetch:()=>{throw Error('Unexpected network request');},localStorage:{getItem(){throw Error('Unexpected storage access');}}});
const {MovementHome}=module.exports;
const base={name:'Prueba',logo:'',announcement:'',footer:'',motion:true,entrance:true,navigation:[],sections:[hero,videos]};
function render(motion,entrance,preview){return renderToStaticMarkup(element(MovementHome,{slug:'fixture',appearance:{...base,motion,entrance},products:[],mediaBase:'https://assets.test/',preview}));}
for(const preview of [false,true])for(const motion of [false,true])for(const entrance of [false,true]){
 const html=render(motion,entrance,preview);
 assert.equal(/class="movement-home[^\"]*movement-intro/.test(html),motion&&entrance,`intro gate ${motion}/${entrance}/${preview}`);
 assert.equal(html.includes('data-motion-observer="active"'),motion,`reveal observer ${motion}/${entrance}/${preview}`);
 assert.equal(html.includes('data-autoplay-motion="true"'),motion&&!preview,`video autoplay ${motion}/${preview}`);
 assert.match(html,/Prueba/);assert.match(html,/href="\/catalogo"/);
 assert.doesNotMatch(html,/mag-entrance|position:fixed|checkout|pedidos de prueba/i);
}
const settings={name:'Nombre configurado',policies:{privacy:''},payments:{stripe:false},pickup:{enabled:false}};
for(const preview of [false,true]){
 const named=renderToStaticMarkup(element(MovementHome,{slug:'fixture',appearance:{...base,name:'Nombre editado'},settings,products:[],mediaBase:'https://assets.test/',preview}));
 assert.match(named,/data-name="Nombre editado"/);assert.doesNotMatch(named,/Nombre configurado/);
 const fallback=renderToStaticMarkup(element(MovementHome,{slug:'fixture',appearance:{...base,name:''},settings,products:[],mediaBase:'https://assets.test/',preview}));
 assert.match(fallback,/data-name="Nombre configurado"/);
 const newsletter=section('newsletter',{buttonLabel:'Unirme al club'});
 const popup=renderToStaticMarkup(element(MovementHome,{slug:'fixture',appearance:{...base,sections:[newsletter],newsletterDelayMs:5000},settings,products:[],mediaBase:'https://assets.test/',preview:true,selectedSectionId:'newsletter'}));
 assert.match(popup,/data-newsletter-label="Unirme al club"/);assert.match(popup,/data-newsletter-delay="5000"/);assert.match(popup,/data-preview-hidden="false"/);
 const hiddenNewsletter=renderToStaticMarkup(element(MovementHome,{slug:'fixture',appearance:{...base,sections:[{...newsletter,enabled:false}]},settings,products:[],mediaBase:'https://assets.test/',preview:true,selectedSectionId:'newsletter'}));
 assert.match(hiddenNewsletter,/data-preview-hidden="true"/);
}
for(const preview of [false,true]) {
 const configured={...base,buttonLabels:{hero:'Hero heredado',wholesale:'Mayoreo heredado',newsletter:'Newsletter heredado'},sections:[section('hero',{title:'Hero',url:'/catalogo',buttonLabel:''}),section('wholesale',{title:'Mayoreo',url:'/catalogo',buttonLabel:''})]};
 const html=renderToStaticMarkup(element(MovementHome,{slug:'fixture',appearance:configured,products:[],mediaBase:'https://assets.test/',preview}));
 assert.match(html,/Explorar colección/);assert.match(html,/Conocer la regla/);
 assert.doesNotMatch(html,/Hero heredado|Mayoreo heredado/);
 const inherited=renderToStaticMarkup(element(MovementHome,{slug:'fixture',appearance:{...configured,sections:[section('hero',{url:'/catalogo'})]},products:[],mediaBase:'https://assets.test/',preview}));
 assert.match(inherited,/Hero heredado/);
 const newsletter=renderToStaticMarkup(element(MovementHome,{slug:'fixture',appearance:{...configured,sections:[section('newsletter',{buttonLabel:''})]},products:[],mediaBase:'https://assets.test/',preview:true,selectedSectionId:'newsletter'}));
 assert.match(newsletter,/data-newsletter-label=""/);assert.doesNotMatch(newsletter,/Newsletter heredado/);
}
// Every selected and eligible product is rendered in its document order; no truncation to four.
const products=Array.from({length:7},(_,i)=>({id:`product-${i}`,name:`Prenda ${i}`,price:100,currency:'MXN',image:null,soldOut:false}));
for(const kind of ['featured','look'])for(const preview of [false,true]){
 const chosen=section(kind,{title:'Selección',entries:products.slice(0,6).map(product=>({title:'',text:'',image:'',url:'',productId:product.id}))});
 const original=JSON.stringify(chosen);
 const output=renderToStaticMarkup(element(MovementHome,{slug:'fixture',appearance:{...base,sections:[chosen]},settings,products,mediaBase:'https://assets.test/',preview}));
 let last=-1;for(let i=0;i<6;i++){const position=output.indexOf(`Prenda ${i}`);assert.ok(position>last,`${kind}/${preview}: product ${i} missing or out of order`);last=position;}
 assert.doesNotMatch(output,/Prenda 6/);assert.equal((output.match(/data-editor-entry=/g)||[]).length,6);assert.equal(JSON.stringify(chosen),original);
 assert.doesNotMatch(output,/% de descuento|más vendidos/i);
}
// Changing the delay remounts the inert preview so it cannot flash the old dialog.
function popupNode(delay){
 const tree=MovementHome({slug:'fixture',appearance:{...base,sections:[section('newsletter')],newsletterDelayMs:delay},settings,products:[],mediaBase:'https://assets.test/',preview:true,selectedSectionId:'newsletter'});
 const found=[];function walk(node){if(Array.isArray(node)){node.forEach(walk);return;}if(node&&typeof node==='object'){if(node.type===deps['../../apps/magenta-storefront/lib/newsletter-popup'].NewsletterPopup)found.push(node);walk(node.props?.children);}}walk(tree);
 assert.equal(found.length,1);return found[0];
}
assert.notEqual(popupNode(500).key,popupNode(5000).key);
// Render the real popup with the same label in public and inert preview modes.
const popupModule={exports:{}};
const popupReact={...React,useState:init=>[init===false?true:init,()=>{}],useEffect:()=>{},useRef:()=>({current:null})};
vm.runInNewContext(compile('apps/magenta-storefront/lib/newsletter-popup.tsx'),{module:popupModule,exports:popupModule.exports,require:name=>name==='react'?popupReact:name==='./newsletter-contract'?{newsletterConsentText:'Consentimiento'}:name==='../../../packages/own-storefront/movement-style'?{movementDesignStyle:()=>undefined,movementImageStyle:()=>undefined}:require(name),fetch:()=>{throw Error('Unexpected newsletter request');},localStorage:{getItem(){throw Error('Unexpected storage access');}}});
for(const preview of [false,true]){
 const popup=renderToStaticMarkup(element(popupModule.exports.NewsletterPopup,{title:'Suscríbete',text:'Texto',buttonLabel:'Unirme al club',image:'',policy:'Aviso',policyHash:'',delayMs:0,preview}));
 assert.match(popup,/Unirme al club/);assert.match(popup,/type="submit"/);assert.match(popup,/Consentimiento/);
 const disabled=renderToStaticMarkup(element(popupModule.exports.NewsletterPopup,{title:'Suscríbete',text:'Texto',image:'',policy:'Aviso',policyHash:'',delayMs:0,preview,previewHidden:true}));
 assert.equal(disabled.includes('Sección desactivada en este borrador'),preview);
}
const publicPage=fs.readFileSync('apps/magenta-storefront/app/page.tsx','utf8');
assert.match(publicPage,/buttonLabel=\{newsletter\.buttonLabel\?\?appearance\.buttonLabels\?\.newsletter\}/);

// Exercise scheduling, cancellation and inert interactions with a virtual clock.
function previewTimerHarness(){
 let clock=0,next=0,cursor=0;const state=[],effects=[],jobs=new Map();
 const fakeReact={...React,useState:init=>{const i=cursor++;if(!(i in state))state[i]=init;return [state[i],value=>{state[i]=value;}];},useEffect:effect=>effects.push(effect),useRef:()=>({current:null})};
 const popup={exports:{}};
 vm.runInNewContext(compile('apps/magenta-storefront/lib/newsletter-popup.tsx'),{module:popup,exports:popup.exports,require:name=>name==='react'?fakeReact:name==='./newsletter-contract'?{newsletterConsentText:'Consentimiento'}:name==='../../../packages/own-storefront/movement-style'?{movementDesignStyle:()=>undefined,movementImageStyle:()=>undefined}:require(name),setTimeout:(fn,ms)=>{const id=++next;jobs.set(id,{at:clock+ms,fn});return id;},clearTimeout:id=>jobs.delete(id),fetch:()=>{throw Error('Unexpected preview request');},localStorage:{getItem(){throw Error('Unexpected preview storage');},setItem(){throw Error('Unexpected preview storage');}},document:new Proxy({}, {get(){throw Error('Unexpected preview document interaction');}})});
 const props=(delayMs,previewHidden=false)=>({title:'Boletín',text:'Texto',image:'',policy:'Aviso',policyHash:'',delayMs,preview:true,previewHidden});
 function mount(delay,previewHidden=false){cursor=0;effects.length=0;const waiting=popup.exports.NewsletterPopup(props(delay,previewHidden));const cleanups=effects.map(effect=>effect()).filter(Boolean);return {waiting,cleanup:()=>cleanups.forEach(fn=>fn())};}
 function advance(ms){clock+=ms;for(const [id,job] of [...jobs])if(job.at<=clock){jobs.delete(id);job.fn();}}
 return {mount,advance,state,jobs,popup:popup.exports,props,resetRender:()=>{cursor=0;effects.length=0;}};
}
const timer=previewTimerHarness(),first=timer.mount(5000);
assert.equal(first.waiting.props.role,'status');assert.equal(timer.state[0],false);assert.equal(timer.jobs.size,1);
timer.advance(4999);assert.equal(timer.state[0],false);first.cleanup();assert.equal(timer.jobs.size,0);
timer.advance(10);assert.equal(timer.state[0],false,'a cancelled timer must not reopen a removed preview');
const second=timer.mount(1000);timer.advance(999);assert.equal(timer.state[0],false);timer.advance(1);assert.equal(timer.state[0],true);
timer.resetRender();const opened=timer.popup.NewsletterPopup(timer.props(1000)),nodes=[];
function collect(node){if(Array.isArray(node)){node.forEach(collect);return;}if(node&&typeof node==='object'){nodes.push(node);collect(node.props?.children);}}collect(opened);
const form=nodes.find(node=>node.type==='form'),close=nodes.find(node=>node.props?.['data-newsletter-close']);
assert.equal(close.props['data-editor-preview-action'],'newsletter-close');
assert.equal(nodes.find(node=>node.props?.className==='movement-newsletter-later').props['data-editor-preview-action'],'newsletter-close');
let prevented=false;await form.props.onSubmit({preventDefault(){prevented=true;}});close.props.onClick();assert.equal(prevented,true);assert.equal(timer.state[0],false);assert.equal(timer.state[5],true);second.cleanup();assert.equal(timer.jobs.size,0);
const closed=timer.mount(1000);assert.equal(timer.jobs.size,0);nodes.length=0;collect(closed.waiting);
const reopen=nodes.find(node=>node.props?.['data-editor-preview-action']==='newsletter-reopen');assert.ok(reopen);reopen.props.onClick();assert.equal(timer.state[5],false);closed.cleanup();
const replay=timer.mount(1000);assert.equal(timer.jobs.size,1);timer.advance(999);assert.equal(timer.state[0],false);timer.advance(1);assert.equal(timer.state[0],true);replay.cleanup();assert.equal(timer.jobs.size,0);
// An outstanding replay is cancelled when navigating away before it opens.
timer.state[0]=false;timer.state[5]=false;const abandoned=timer.mount(5000);assert.equal(timer.jobs.size,1);abandoned.cleanup();timer.advance(5000);assert.equal(timer.state[0],false);assert.equal(timer.jobs.size,0);
const hiddenTimer=previewTimerHarness(),hiddenWaiting=hiddenTimer.mount(500,true);
assert.match(renderToStaticMarkup(hiddenWaiting.waiting),/Sección desactivada en este borrador/);hiddenTimer.advance(500);hiddenTimer.resetRender();
assert.match(renderToStaticMarkup(hiddenTimer.popup.NewsletterPopup(hiddenTimer.props(500,true))),/Sección desactivada en este borrador/);hiddenWaiting.cleanup();
const css=fs.readFileSync('apps/magenta-storefront/app/atelier/movement-home.css','utf8');
assert.match(css,/\.movement-home\.movement-intro \.movement-hero-content h1\{animation:movement-entrance/);
assert.match(css,/\.movement-home\.movement-intro \.movement-hero-media img\{animation:movement-photo-entrance/);
assert.match(css,/@media\(prefers-reduced-motion:reduce\)\{\.movement-home\.movement-intro \.movement-hero-content h1,\.movement-home\.movement-intro \.movement-hero-media img[^}]*\{animation:none\}/);
assert.doesNotMatch(css.match(/@keyframes movement-entrance\{[^}]*\}[^}]*\}/)?.[0]||'',/opacity\s*:\s*0|visibility\s*:\s*hidden/);

// The shared observer uses the iframe ownerDocument and performs no checkout or storage calls.
function runObserver(reduced){
 let callback,observerCount=0,observed=0,disconnected=0,added=[];
 const nodes=[{classList:{add:value=>added.push(value)}}];
 const view={matchMedia:()=>({matches:reduced}),IntersectionObserver:class{constructor(cb){callback=cb;observerCount++;}observe(target){observed++;callback([{isIntersecting:true,target}]);}unobserve(){}disconnect(){disconnected++;}}};
 const doc={defaultView:view,querySelectorAll:()=>nodes};
 const react={...React,useRef:()=>({current:{ownerDocument:doc}}),useEffect:effect=>{const cleanup=effect();cleanup?.();}};
 const controls={exports:{}};
 vm.runInNewContext(compile('apps/magenta-storefront/lib/atelier-controls.tsx'),{module:controls,exports:controls.exports,URL,require:name=>name==='react'?react:name==='next/link'?deps['next/link']:name==='./atelier-logo'?{AtelierLogo:()=>null}:name==='./atelier-bag.css'?{}:name==='../../../packages/own-storefront/movement-style'?{}:name==='../../../packages/own-storefront/movement-arrow'?{MovementArrow:()=>null}:name==='../../../packages/own-storefront/product-contract'?{}:name==='../../../packages/own-storefront/bag'?{}:name==='../../../packages/own-storefront/checkout-contract'?{}:require(name),fetch:()=>{throw Error('Unexpected network');},localStorage:{getItem(){throw Error('Unexpected storage');}}});
 controls.exports.AtelierMotion();return {observerCount,observed,disconnected,added};
}
assert.deepEqual(runObserver(false),{observerCount:1,observed:1,disconnected:1,added:['movement-revealed']});
assert.deepEqual(runObserver(true),{observerCount:0,observed:0,disconnected:0,added:[]});
console.log('PASS shared entrance gates, reduced-motion CSS, iframe ownerDocument observer and inert preview video. Synthetic only.');
