import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const module = { exports: {} };
const source = fs.readFileSync('src/lib/pos/appearance-catalog-preview.ts', 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
vm.runInNewContext(js, { module, exports: module.exports, require: name => {
  if (name === '../../../packages/own-storefront/catalog-contract') return { catalogSorts: ['newest', 'price_asc', 'price_desc', 'name'] };
  throw Error(name);
} });
const { appearanceCatalogPreview, catalogPreviewOptions } = module.exports;
assert.throws(() => catalogPreviewOptions('arbitrary', '48'));
assert.throws(() => catalogPreviewOptions('name', '49'));
assert.equal(catalogPreviewOptions('price_desc', '12').perPage, 12);
const calls = [];
const productId = n => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const fetchPage = async (page, sort) => {
  calls.push({ page, sort });
  return { total: 34, page, perPage: 8, products: Array.from({length: Math.min(8, 34 - (page - 1) * 8)}, (_, i) => ({id: productId((page - 1) * 8 + i)})), categories: [], colors: [], sizes: [] };
};
const result = await appearanceCatalogPreview(fetchPage, 'name', 24);
assert.equal(result.products.length, 24);
assert.equal(result.total, 34);
assert.equal(result.perPage, 24);
assert.deepEqual(calls.map(x => x.page).sort(), [1, 2, 3]);
assert.ok(calls.every(x => x.sort === 'name'));
assert.equal(result.products[23].id, productId(23));
await assert.rejects(() => appearanceCatalogPreview(async page => ({...(await fetchPage(page, 'name')), total: page === 1 ? 34 : 33}), 'name', 24));
await assert.rejects(() => appearanceCatalogPreview(async page => ({...(await fetchPage(page, 'name')), products: Array.from({length: 8}, () => ({id: 'duplicate'}))}), 'name', 24));
await assert.rejects(() => appearanceCatalogPreview(fetchPage, 'name', 49));

// Exercise the real route with synthetic authorization and RPC dependencies.
class PosApiError extends Error { constructor(status, code, message) { super(message); this.status=status; this.code=code; } }
let authorized = true, administrator = true, rpcCalls = [];
const imageModule={exports:{}};
const imageSource=fs.readFileSync('src/lib/pos/storefront-general-images.ts','utf8');
vm.runInNewContext(ts.transpileModule(imageSource,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{module:imageModule,exports:imageModule.exports});
const routeMocks = {
  '@/lib/pos/access': { requirePosOperationalAccess: async ({brandSlug}) => {
    if (!authorized) throw new PosApiError(401, 'AUTH_REQUIRED', 'Inicia sesión.');
    if (brandSlug !== 'fixture') throw new PosApiError(403, 'BRAND_DENIED', 'Marca no autorizada.');
    return {brand:{slug:'fixture'},admin:{storage:{from:()=>({getPublicUrl:()=>({data:{publicUrl:'https://fixture.supabase.co/storage/v1/object/public/pos-products/'}})})},rpc:async (name,params)=>{rpcCalls.push({name,params});if(name==='brand_storefront_general_images_v1')return {data:params.p_ids.includes(productId(999))?[{id:productId(2),path:`fixture/web/${productId(2)}/${productId(55)}.jpg`}]:[],error:null};if(name==='brand_storefront_related_order_v1')return {data:[productId(2),productId(1)],error:null};if(name==='brand_storefront_product_m5')return {data:{product:params.p_product===productId(999)?{id:productId(999),related:[{id:productId(1),name:'Primera',image:null,price:30},{id:productId(2),name:'Segunda',image:null,price:75}]}:{id:params.p_product,content:{colors:params.p_product===productId(1)?[{photos:[{path:`fixture/web/${productId(1)}/${productId(55)}.jpg`}]}]:[{photos:[]}]}}},error:null};return {data:await fetchPage(params.p_query.page,params.p_query.sort),error:null};}}};
  } },
  '@/lib/pos/mutation-access': {},
  '@/lib/pos/server': { getBrandSlugFromUrl: request => new URL(request.url).searchParams.get('brandSlug'), PosApiError,
    handlePosError: error => Response.json({ok:false,code:error.code||'ERROR'}, {status:error.status||500}),
    ok: value => Response.json({ok:true,...value}) },
  '@/lib/pos/product-web': { assertWebAdministrator: () => {if(!administrator) throw new PosApiError(403,'DENIED','Sin acceso.');} },
  '@/lib/pos/staff-server': { getPosMode: async () => 'RETAIL' },
  '@/lib/workspace/online-store-access': {},
  '@/lib/pos/appearance-catalog-preview': { appearanceCatalogPreview, catalogPreviewOptions },
  '@/lib/pos/storefront-presentation': { storefrontPresentation: () => ({style:'legacy',testPreview:false}) },
  '@/lib/pos/storefront-general-images': imageModule.exports,
  '../../../../../../packages/own-storefront/video-contract': {},
  '../../../../../../packages/own-storefront/contract': {},
};
const routeModule = {exports:{}};
const routeSource = fs.readFileSync('src/app/api/pos/online-store/appearance/route.ts','utf8');
const routeJs = ts.transpileModule(routeSource,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
vm.runInNewContext(routeJs,{module:routeModule,exports:routeModule.exports,URL,Response,require:name=>{if(!(name in routeMocks))throw Error(name);return routeMocks[name];}});
const request = suffix => new Request('https://admin.example.test/api/pos/online-store/appearance?brandSlug=fixture&preview=catalog'+suffix);
let response = await routeModule.exports.GET(request('&sort=price_desc&perPage=12'));
assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'private, no-store');
assert.equal((await response.json()).preview.products.length,12);
assert.deepEqual(rpcCalls.filter(x=>x.name==='brand_storefront_catalog_m4').map(x=>x.params.p_query.page),[1,2]);
assert.ok(rpcCalls.filter(x=>x.name==='brand_storefront_catalog_m4').every(x=>x.params.p_brand_slug==='fixture'&&x.params.p_query.sort==='price_desc'));
const imagesCall=rpcCalls.find(x=>x.name==='brand_storefront_general_images_v1');
assert.equal(imagesCall.params.p_brand_slug,'fixture');assert.equal(imagesCall.params.p_ids.length,12);assert.equal(imagesCall.params.p_media_base,'https://fixture.supabase.co/storage/v1/object/public/pos-products/');
rpcCalls=[];response=await routeModule.exports.GET(request('&sort=price_desc&sort=name&perPage=12'));assert.equal(response.status,400);assert.equal(rpcCalls.length,0);
authorized=false;response=await routeModule.exports.GET(request('&sort=name&perPage=12'));assert.equal(response.status,401);assert.equal(rpcCalls.length,0);
authorized=true;administrator=false;response=await routeModule.exports.GET(request('&sort=name&perPage=12'));assert.equal(response.status,403);assert.equal(rpcCalls.length,0);
administrator=true;response=await routeModule.exports.GET(new Request('https://admin.example.test/api/pos/online-store/appearance?brandSlug=other&preview=catalog&sort=name&perPage=12'));assert.equal(response.status,403);assert.equal(rpcCalls.length,0);
rpcCalls=[];response=await routeModule.exports.GET(new Request(`https://admin.example.test/api/pos/online-store/appearance?brandSlug=fixture&preview=product&product=${productId(999)}`));
assert.equal(response.status,200);const item=(await response.json()).preview.product;
assert.deepEqual(item.related.map(card=>card.id),[productId(2),productId(1)]);
assert.deepEqual(item.content.relatedIds,[productId(2),productId(1)]);
assert.equal(item.related[0].generalImage,`fixture/web/${productId(2)}/${productId(55)}.jpg`);
assert.equal(item.related[0].price,75);assert.equal(item.related[1].image,`fixture/web/${productId(1)}/${productId(55)}.jpg`);assert.equal(item.related[1].generalImage,null);
assert.deepEqual(Array.from(rpcCalls.find(x=>x.name==='brand_storefront_general_images_v1').params.p_ids),[productId(999),productId(2),productId(1)]);
console.log('PASS bounded catalog draft preview: paging, consistent data, no-store, validation, authentication and brand isolation.');
