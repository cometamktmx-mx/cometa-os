import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';

// Real HTTP handlers, channel projection and mutation-access policy, with an
// in-memory repository and simulated identity/operator/RPC boundaries. This
// test uses no network, credentials, Supabase connection or real mutations.
const brand = '11111111-1111-4111-8111-111111111111';
const product = '22222222-2222-4222-8222-222222222222';
const actor = '33333333-3333-4333-8333-333333333333';
const productRow = {id:product,brand_slug:'magenta-preview',brand_id:brand,active:true,sellable:true,product_type:'physical',inventory_mode:'direct'};
const state = {
  channels: {product_id:product,physical_requested:true,online_requested:false,revision:3},
  product: productRow,
  variants: [{id:'44444444-4444-4444-8444-444444444444',product_id:product,brand_slug:'magenta-preview',active:true,price:75}],
  inventory: [{quantity:5,reserved_quantity:0}], publication: {published:true},
};
const protectedState = () => JSON.stringify({product:state.product,variants:state.variants,inventory:state.inventory,publication:state.publication});
const before = protectedState();
let session = true, membershipWrite = true, operator = true, operatorWrite = true, onlinePermission = true;
const rpcCalls = [];
class PosApiError extends Error { constructor(status, code, message) { super(message); this.status=status; this.code=code; } }
const server = {
  PosApiError,
  getBrandSlugFromUrl: request => new URL(request.url).searchParams.get('brandSlug'),
  uuidValue: (value, label) => {
    if (!value) return null;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) throw new PosApiError(400,'POS_VALIDATION_ERROR',`${label} inválido`);
    return value;
  },
  ok: value => Response.json({ok:true,...value},{headers:{'Cache-Control':'private, no-store'}}),
  handlePosError: error => Response.json({ok:false,code:error.code || 'ERROR'}, {status:error.status || 500}),
};
const admin = {
  from(table) {
    const rows = () => {
      if (table === 'pos_products') return [state.product];
      if (table === 'pos_product_sales_channels') return [state.channels];
      if (table === 'pos_product_variants') return state.variants;
      if (table === 'brands') return [{id:brand,slug:'magenta-preview',status:'active'}];
      throw Error(`Unexpected table ${table}`);
    };
    const filters=[];
    const matched = () => rows().filter(row=>filters.every(([key,value])=>row[key]===value));
    const query = {
      select() { return query; }, eq(key,value) { filters.push([key,value]); return query; },
      async maybeSingle() { const found=matched(); return {data:found[0] ?? null,error:null}; },
      async limit(n) { return {data:matched().slice(0,n),error:null}; },
    };
    return query;
  },
  async rpc(name,args) {
    assert.equal(name,'pos_set_product_channels_m1'); rpcCalls.push(JSON.parse(JSON.stringify(args)));
    assert.deepEqual(Object.keys(args).sort(),['p_actor','p_brand_slug','p_online','p_physical','p_product_id','p_revision']);
    if (args.p_brand_slug!=='magenta-preview' || args.p_product_id!==product || args.p_actor!==actor) return {data:null,error:{message:'NOT_FOUND'}};
    if (!onlinePermission && args.p_online!==state.channels.online_requested) return {data:null,error:{message:'DENIED'}};
    if (args.p_revision!==state.channels.revision) return {data:null,error:{message:'CONFLICT'}};
    state.channels = {product_id:product,physical_requested:args.p_physical,online_requested:args.p_online,revision:args.p_revision+1};
    return {data:{},error:null};
  },
};
const requireOperational = async ({brandSlug,entitlement}) => {
  assert.equal(entitlement,'pos.products');
  if (!session) throw new PosApiError(401,'POS_UNAUTHORIZED','Sin sesión');
  if (brandSlug!=='magenta-preview') throw new PosApiError(403,'POS_BRAND_DENIED','Marca ajena');
  return {admin,brand:{id:brand,slug:brandSlug},user:{userId:actor,isAdmin:false},membership:{role:'admin',permissions:membershipWrite?['pos.products.write']:[]}};
};
const staff = {
  getPosMode:async ()=>'RETAIL',
  requireRetailPermission:async (_context,permission)=>{
    assert.equal(permission,'PRODUCTS_WRITE');
    if (!operator) throw new PosApiError(401,'POS_STAFF_SESSION_REQUIRED','Sin operador');
    if (!operatorWrite) throw new PosApiError(403,'POS_STAFF_PERMISSION_REQUIRED','Sin permiso');
  },
};
function loadHandlers() {
  const cache=new Map();
  const mocks={
    'server-only':{},
    '@/lib/pos/server':server,
    '@/lib/pos/access':{requirePosOperationalAccess:requireOperational},
    '@/lib/pos/staff-server':staff,
    '@/lib/pos/device-server':{assertDeviceLocation:()=>{}},
    '@/lib/pos/staff-shared':{staffHasAnyRole:()=>false},
    '@/lib/workspace/online-store-access':{readOnlineStoreService:async()=>({status:'enabled'})},
  };
  function load(file) {
    file=path.resolve(file);
    if(cache.has(file)) return cache.get(file).exports;
    const mod={exports:{}}; cache.set(file,mod);
    const js=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
    const require = name => {
      if(name in mocks) return mocks[name];
      const base=name.startsWith('@/')?path.resolve('src',name.slice(2)):path.resolve(path.dirname(file),name);
      const canonical='@/'+path.relative(path.resolve('src'),base).replaceAll('\\','/');
      if(canonical in mocks) return mocks[canonical];
      if(fs.existsSync(base+'.ts')) return load(base+'.ts');
      throw Error(`Unexpected module ${name}`);
    };
    vm.runInNewContext(js,{module:mod,exports:mod.exports,require,URL,Request,Response,console}, {filename:file});
    return mod.exports;
  }
  return load('src/app/api/pos/products/[productId]/channels/route.ts');
}
let handlers=loadHandlers();
async function request(method='GET',body,slug='magenta-preview',id=product) {
  const req=new Request(`https://preview.invalid/api/pos/products/${id}/channels?brandSlug=${slug}`,{method,headers:{'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
  const res=await handlers[method](req,{params:Promise.resolve({productId:id})});
  return {status:res.status,body:await res.json(),cache:res.headers.get('cache-control')};
}
const desired={physicalRequested:false,onlineRequested:true,revision:3};
let result=await request();
assert.equal(result.status,200); assert.equal(result.cache,'private, no-store');
assert.equal(result.body.channels.physicalRequested,true); assert.equal(result.body.channels.onlineRequested,false); assert.equal(result.body.channels.revision,3);
session=false; assert.equal((await request()).status,401); assert.equal((await request('PATCH',desired)).status,401); session=true;
assert.equal((await request('GET',undefined,'other')).status,403); assert.equal((await request('PATCH',desired,'other')).status,403);
membershipWrite=false; assert.equal((await request('PATCH',desired)).status,403); membershipWrite=true;
operator=false; assert.equal((await request('PATCH',desired)).status,401); operator=true;
operatorWrite=false; assert.equal((await request('PATCH',desired)).status,403); operatorWrite=true;
assert.equal((await request('GET',undefined,'magenta-preview','invalid-id')).status,400);
assert.equal((await request('PATCH',{...desired,price:1})).status,400);
onlinePermission=false; assert.equal((await request('PATCH',desired)).status,403); onlinePermission=true;
assert.deepEqual(state.channels,{product_id:product,physical_requested:true,online_requested:false,revision:3});
result=await request('PATCH',desired); assert.equal(result.status,200); assert.equal(result.body.channels.revision,4);
assert.equal(result.body.channels.physicalRequested,false); assert.equal(result.body.channels.onlineRequested,true);
assert.equal((await request('PATCH',desired)).status,409);
// Reconstruct the actual route and its imports as a fresh request after reload;
// only the deliberately shared in-memory repository survives the reload.
handlers=loadHandlers(); result=await request();
assert.equal(result.status,200); assert.equal(result.body.channels.physicalRequested,false);
assert.equal(result.body.channels.onlineRequested,true); assert.equal(result.body.channels.revision,4);
assert.equal(protectedState(),before);
assert.equal(rpcCalls.length,3); // denied, successful, stale; invalid inputs never invoke it
console.log('PASS channels HTTP: actual handlers, projection and mutation policy with simulated identity/operator/RPC and in-memory persistence across handler reload; no real I/O.');
