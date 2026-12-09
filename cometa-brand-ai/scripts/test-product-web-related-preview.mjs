import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function load(file, dependencies) {
  const loaded={exports:{}};
  const js=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  vm.runInNewContext(js,{module:loaded,exports:loaded.exports,URL,console,require:name=>{if(name in dependencies)return dependencies[name];throw Error(name);}});
  return loaded.exports;
}
const images=load('src/lib/pos/storefront-general-images.ts',{});
class PosApiError extends Error {constructor(status,code,message){super(message);this.status=status;this.code=code;}}
const api=load('src/lib/pos/product-web.ts',{'server-only':{},'./server':{PosApiError},'./staff-server':{},'./product-channels':{},'./product-web-contract':{},'./storefront-general-images':images,'./storefront-presentation':{storefrontPresentation:()=>({style:'legacy',testPreview:false})},'../../../packages/own-storefront/factory-info':{},'../../../packages/own-storefront/contract':{}});
const id1='11111111-1111-4111-8111-111111111111',id2='22222222-2222-4222-8222-222222222222',id3='33333333-3333-4333-8333-333333333333';
const path=`fixture/web/${id1}/${id2}.jpg`, general=`fixture/web/${id2}/${id3}.jpg`;
let invalid=false, failed=false, homePublished=true;const calls=[];
const ctx={brand:{slug:'fixture'},admin:{storage:{from:()=>({getPublicUrl:()=>({data:{publicUrl:'https://example.test/storage/v1/object/public/pos-products/'}})})},rpc:async(name,args)=>{
  calls.push({name,args});
  if(name==='brand_storefront_home_m3')return {error:null,data:homePublished?{}:null};
  if(name==='brand_storefront_cards_m3') return failed?{error:{},data:null}:{error:null,data:invalid?[{id:'other',name:'ajeno',image:null,price:1,currency:'MXN',soldOut:false}]:[{id:id2,name:'B',image:null,price:50,currency:'MXN',soldOut:false},{id:id1,name:'A',image:path,price:75,currency:'MXN',soldOut:null}]};
  if(name==='brand_storefront_product_m5')return {error:null,data:{product:{id:args.p_product,content:{colors:args.p_product===id1?[{photos:[{path}]}]:[]}}}};
  if(name==='brand_storefront_general_images_v1')return {error:null,data:[{id:id2,path:general}]};
  throw Error(name);
}}};
const choices=[{id:id3,name:'No publicado'},{id:id1,name:'A'},{id:id2,name:'B'}];
const result=await api.readRelatedChoices(ctx,choices);
assert.equal(result.length,3);assert.equal(result[0].id,id3);assert.equal(result[0].card,undefined);
assert.equal(result[1].card.image,path);assert.equal(result[1].card.price,75);
assert.equal(result[2].card.generalImage,general);assert.equal(result[2].card.currency,'MXN');
assert.equal(calls[0].args.p_brand_slug,'fixture');assert.equal(calls[1].args.p_brand_slug,'fixture');assert.equal(calls[2].args.p_brand_slug,'fixture');
assert.deepEqual(JSON.parse(JSON.stringify(calls.find(call=>call.name==='brand_storefront_general_images_v1').args.p_ids)).sort(),[id1,id2].sort());
invalid=true;await assert.rejects(()=>api.readRelatedChoices(ctx,choices));invalid=false;
failed=true;await assert.rejects(()=>api.readRelatedChoices(ctx,choices));
failed=false;homePublished=false;const hidden=await api.readRelatedChoices(ctx,choices);assert.equal(hidden.length,3);assert.ok(hidden.every(item=>!item.card));
console.log('PASS relacionados: conserva orden y no elegibles, imagen/valor real, marca y rechazo de IDs ajenos; sin red.');
