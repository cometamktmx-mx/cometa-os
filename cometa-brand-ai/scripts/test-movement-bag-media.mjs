import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const transpile=file=>ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const generalModule={exports:{}};vm.runInNewContext(transpile('src/lib/pos/storefront-general-images.ts'),{module:generalModule,exports:generalModule.exports,console});
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const file=id(999)+'.jpg',slug='fixture',products=new Map(),line=[];
for(let n=1;n<=20;n++){const p=id(n),v=id(n+100);line.push({productId:p,variantId:v});products.set(p,{id:p,variants:[{id:v,options:{talla:'S',color:'Azul'}}],content:{colors:[{name:'Azul',variantIds:[v],photos:[{path:`${slug}/web/${p}/${file}`}]}]}});}
// Unpublished and another product's variant cannot be resolved; wrong-brand
// paths and ambiguous colors never become color images.
products.delete(id(2));products.get(id(3)).variants=[];products.get(id(4)).content.colors[0].photos[0].path=`other/web/${id(4)}/${file}`;
products.get(id(5)).content.colors.push({name:'Otro',variantIds:[id(105)],photos:[{path:`${slug}/web/${id(5)}/${file}`}]});
products.get(id(6)).content.colors[0].photos[0].path=`${slug}/web/${id(7)}/${file}`;
let inFlight=0,peak=0;
const store={slug,mediaBase:'https://cdn.invalid/',client:{rpc:async(name,args)=>{if(name==='brand_storefront_general_images_v1')return {data:args.p_ids.filter(x=>[id(4),id(5),id(6)].includes(x)).map(x=>({id:x,path:`${slug}/web/${x}/${file}`})),error:null};assert.equal(name,'brand_storefront_product_m5');inFlight++;peak=Math.max(peak,inFlight);await new Promise(resolve=>setTimeout(resolve,2));inFlight--;return {data:products.has(args.p_product)?{product:products.get(args.p_product)}:null,error:null};}}};
const deps={'../../../../lib/public-store':{publicStore:()=>store},'../../../../../../packages/own-storefront/product-contract':{uuidPattern:/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i},'../../../../../../packages/own-storefront/contract':{mediaUrl:(base,path)=>base+path.split('/').map(encodeURIComponent).join('/')},'../../../../../../src/lib/pos/storefront-general-images':generalModule.exports};
const mod={exports:{}};vm.runInNewContext(transpile('apps/magenta-storefront/app/api/bolsa/media/route.ts'),{module:mod,exports:mod.exports,require:name=>{assert.ok(name in deps,name);return deps[name];},Response,console});
const request=lines=>({text:async()=>JSON.stringify({lines})});
const response=await mod.exports.POST(request(line)),body=await response.json();assert.equal(response.status,200);assert.ok(peak<=6,`too many concurrent RPCs: ${peak}`);
assert.equal(body.images[id(101)].kind,'color');assert.equal(body.variants[id(101)].options.talla,'S');assert.equal(body.variants[id(101)].colorName,'Azul');
assert.equal(body.images[id(102)],undefined);assert.equal(body.images[id(103)],undefined);
for(const n of [4,5,6])assert.equal(body.images[id(n+100)].kind,'general');assert.equal(body.variants[id(105)].colorName,undefined);
assert.equal((await mod.exports.POST(request([...line,...Array(81).fill(line[0])]))).status,400);
console.log('PASS medios: concurrencia, publicación, variante, marca, rutas, color ambiguo y ausencia. RPC sintéticas.');
