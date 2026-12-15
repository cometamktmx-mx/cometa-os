// Exercise the actual Next proxy boundary with synthetic responses and no I/O.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const jwt = (ref, role) => `fixture.${Buffer.from(JSON.stringify({ ref, role })).toString('base64url')}.fixture`;
const env = {
  VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'fix/magenta-apertura-acotada-20261215',
  NEXT_PUBLIC_SUPABASE_URL: 'https://ephmrsjnpkcgddulvckj.supabase.co',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: jwt('ephmrsjnpkcgddulvckj', 'anon'),
  SUPABASE_SERVICE_ROLE_KEY: jwt('ephmrsjnpkcgddulvckj', 'service_role'),
  STOREFRONT_PAYMENTS_MODE: 'test', STOREFRONT_LIVE_ENABLED: 'false', STOREFRONT_STRIPE_TEST_SECRET_KEY: 'sk_test_fixture',
};
for (const name of ['CRON_SECRET', 'SALES_AI_INTERNAL_SECRET', 'OPENAI_API_KEY', 'WHATSAPP_ACCESS_TOKEN',
  'WHATSAPP_TOKEN_ENCRYPTION_KEY', 'WHATSAPP_WEBHOOK_VERIFY_TOKEN', 'SKYDROPX_CLIENT_ID', 'SKYDROPX_CLIENT_SECRET',
  'SKYDROPX_WEBHOOK_SECRET', 'WHATSAPP_WABA_ID', 'WHATSAPP_PHONE_NUMBER_ID']) env[name] = 'PREVIEW_DISABLED';
let sideEffects = 0;
const forbidden = () => { sideEffects++; throw Error('Unexpected side effect'); };
function load(path, dependencies = {}) {
  const source = fs.readFileSync(path, 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  vm.runInNewContext(compiled, { exports, process: { env }, URL, atob, TextDecoder, Uint8Array, console: { log() {}, warn() {}, error() {} },
    require: name => { assert.ok(Object.hasOwn(dependencies, name), `Unexpected import ${name}`); return dependencies[name]; },
  }, { filename: path });
  return exports;
}
const isolation = load('src/lib/comu/magenta-preview-isolation.ts');
const runtime = load('packages/own-storefront/stripe-runtime.ts');
const boundary = load('src/lib/comu/magenta-preview-api.ts', {'../../../packages/own-storefront/stripe-runtime':runtime});
class PosApiError extends Error {}
const proxy = load('src/proxy.ts', {
  'next/server': { NextResponse: { json: (body, init) => ({ body, status: init.status }), next: () => ({ next: true }), redirect: url => ({ destination: String(url) }) } },
  '@supabase/ssr': { createServerClient: forbidden },
  './lib/supabase/middleware': { copySupabaseCookies: forbidden, updateSession: forbidden },
  './lib/pos/navigation': { posReturnTo: forbidden }, './lib/pos/admin-access': { requirePosPageAccess: forbidden },
  './lib/pos/server': { PosApiError }, './lib/comu/public-routes': { isPublicComuRoute: forbidden },
  './lib/comu/auth-navigation': { comuLoginHref: forbidden, isComuBuyerPrivatePath: () => false },
  './lib/pos/beta-policy': { assertBetaBackend: forbidden, betaPublicPath: forbidden },
  './lib/comu/purchase-access': { isClosedComuPurchaseRequest: () => false },
  './lib/comu/magenta-preview-isolation': isolation, './lib/comu/magenta-preview-api': boundary,
});
const request = (path, method = 'GET', origin = 'https://fixture.invalid') => ({ method, url: `https://fixture.invalid${path}`, nextUrl: new URL(`https://fixture.invalid${path}`), headers: { get: name => name === 'origin' ? origin : null } });

// Calls that might use shared production credentials, onboarding or DB writes
// stop at the boundary before handlers, provider transports or request bodies.
for (const [path, method] of [
  ['/api/cron/sales-ai-followups', 'GET'], ['/api/sales-ai/followups/run', 'POST'],
  ['/api/sales-ai/send-message', 'POST'], ['/api/webhooks/whatsapp', 'POST'],
  ['/api/whatsapp/embedded-signup/complete', 'POST'], ['/api/mercury/run', 'POST'],
  ['/api/catalog-ai/generate', 'POST'], ['/api/admin/brands/test/strategy', 'POST'],
  ['/api/pos/reports/pulsar', 'POST'], ['/api/pos/billing/checkout', 'POST'],
  ['/api/pos/team/invitations', 'POST'], ['/api/pos/online-store/payments', 'POST'],
  ['/api/pos/online-store/operations', 'POST'], ['/api/pos/unknown', 'GET'],
  ['/api/pos/staff', 'PATCH'], ['/api/pos/staff', 'DELETE'], ['/api/pos/staff/extra', 'POST'],
  ['/api/pos/session', 'GET'], ['/api/pos/session', 'POST'], ['/api/pos/session', 'PATCH'],
  ['/api/pos/session?brandSlug=other', 'DELETE'], ['/api/pos/session?brandSlug=magenta-preview', 'DELETE'],
  ['/api/pos/session/extra', 'DELETE'],
  ['/comu/seller/connect-settings', 'POST'], ['/api', 'POST'], ['/signup', 'GET'], ['/comu', 'GET'],
  ['/brand/magenta-fitwear/pos', 'GET'], ['/brand/magenta-preview/pos/online-store', 'POST'],
]) {
  const result = await proxy.proxy(request(path, method));
  assert.equal(result.status, 503, `${method} ${path}`);
  assert.equal(result.body.code, 'MAGENTA_PREVIEW_API_DISABLED');
}
for (const [path, method] of [
  ['/api/pos/bootstrap?brandSlug=magenta-preview', 'GET'], ['/api/pos/operator-session', 'POST'],
  ['/api/pos/operator-session', 'GET'], ['/api/pos/online-store/operations?view=notifications', 'GET'],
  ['/api/pos/online-store/appearance?brandSlug=magenta-preview', 'GET'], ['/api/pos/online-store/payments', 'GET'],
  ['/api/pos/retail-orders', 'GET'], ['/api/pos/devices', 'GET'],
  ['/api/pos/staff', 'GET'], ['/api/pos/staff', 'POST'],
]) assert.equal((await proxy.proxy(request(path, method))).next, true, `${method} ${path}`);
for (const path of ['/api/pos/session','/api/pos/session/']) {
  assert.equal((await proxy.proxy(request(path,'DELETE'))).next,true,`same-origin ${path}`);
  for(const origin of ['https://other.invalid','null',null]) {
    const denied=await proxy.proxy(request(path,'DELETE',origin));
    assert.equal(denied.status,403,`origin rejected ${path}`);
    assert.equal(denied.body.code,'MAGENTA_PREVIEW_ORIGIN_DENIED');
  }
}
env.VERCEL_PROJECT_ID='prj_ecEVtItINKExbKMjTCfterMj1tJy';
env.STOREFRONT_PURCHASE_BLOCKED_BRANDS='magenta-preview';
const postBody=(path,body,origin='https://fixture.invalid',type='application/json')=>{
  const req=new Request('https://fixture.invalid'+path,{method:'POST',headers:{origin,'content-type':type},body:JSON.stringify(body)});
  req.nextUrl=new URL(req.url);return req;
};
const operations='/api/pos/online-store/operations?brandSlug=magenta-preview';
const devicePath='/api/pos/online-store/administrative-device?brandSlug=magenta-preview';
const deviceBody={brandSlug:'magenta-preview',locationId:'11111111-1111-4111-8111-111111111111',label:'Terminal administrativa'};
assert.equal(boundary.isAllowedMagentaPreviewPage('/brand/magenta-preview/pos/online-store/terminal'),true);
assert.equal((await proxy.proxy(request('/api/pos/locations?brandSlug=magenta-preview'))).next,true);
assert.equal((await proxy.proxy(postBody(devicePath,deviceBody))).next,true);
for(const body of [{...deviceBody,brandSlug:'other'},{...deviceBody,role:'ADMIN'},{...deviceBody,locationId:'invalid'},{...deviceBody,label:' '},{locationId:deviceBody.locationId,label:deviceBody.label}])assert.equal((await proxy.proxy(postBody(devicePath,body))).status,403);
for(const origin of ['https://other.invalid','null'])assert.equal((await proxy.proxy(postBody(devicePath,deviceBody,origin))).status,403);
for(const path of ['/api/pos/devices?brandSlug=magenta-preview','/api/pos/online-store/administrative-device','/api/pos/online-store/administrative-device?brandSlug=other','/api/pos/online-store/administrative-device?brandSlug=magenta-preview&brandSlug=magenta-preview','/api/pos/online-store/administrative-device?brandSlug=magenta-preview&slug=other'])assert.equal((await proxy.proxy(postBody(path,deviceBody))).status,503);
assert.equal((await proxy.proxy(postBody(devicePath,deviceBody,'https://fixture.invalid','text/plain'))).status,403);
assert.equal((await proxy.proxy(postBody(operations,{action:'closeShipping',revision:11}))).next,true);
const recId='11111111-1111-4111-8111-111111111111',recActor={brand:'magenta-preview',host:recId,session:recId,staff:recId,staffLocation:recId,location:recId,device:recId},reconcileBody={action:'reconcileSettings',revision:11,actor:recActor};
assert.equal((await proxy.proxy(postBody(operations,reconcileBody))).next,true,'scoped explicit reconciliation');
// Restricted isolation remains active for the historical branch, but this
// candidate's privileged TEST mutations are bound exclusively to its new branch.
env.VERCEL_GIT_COMMIT_REF='fix/magenta-launch-preview';
assert.equal((await proxy.proxy(postBody(operations,{action:'closeShipping',revision:11}))).status,403);
assert.equal((await proxy.proxy(postBody(operations,reconcileBody))).status,403);
assert.equal((await proxy.proxy(postBody('/api/pos/online-store/payments?brandSlug=magenta-preview',{action:'restore'}))).status,503);
env.VERCEL_GIT_COMMIT_REF='fix/magenta-apertura-acotada-20261215';
assert.equal((await proxy.proxy(postBody('/api/pos/online-store/payments?brandSlug=magenta-preview',{action:'restore'}))).next,true);

for(const body of [{...reconcileBody,actor:{...recActor,staff:'invalid'}},{...reconcileBody,actor:{...recActor,brand:'other'}},{...reconcileBody,actor:{...recActor,extra:'x'}},{...reconcileBody,extra:true},{...reconcileBody,revision:-1}])assert.equal((await proxy.proxy(postBody(operations,body))).status,403);
assert.equal((await proxy.proxy(postBody(operations,reconcileBody,'https://other.invalid'))).status,403);
assert.equal((await proxy.proxy(postBody(operations,{action:'read',event:'11111111-1111-4111-8111-111111111111'}))).next,true);
for(const body of [{action:'read',event:'bad'},{action:'read',event:'11111111-1111-4111-8111-111111111111',brandSlug:'other'},{action:'read',event:'11111111-1111-4111-8111-111111111111',scope:'forged'},{action:'read'},{action:'READ',event:'11111111-1111-4111-8111-111111111111'}])assert.equal((await proxy.proxy(postBody(operations,body))).status,403);
assert.equal((await proxy.proxy(postBody(operations,{action:'read',event:'11111111-1111-4111-8111-111111111111'},'https://other.invalid'))).status,403);
assert.equal((await proxy.proxy(postBody('/api/pos/online-store/operations?brandSlug=other',{action:'read',event:'11111111-1111-4111-8111-111111111111'}))).status,503);
for(const body of [{action:'settings',revision:11,document:{}},{action:'closeShipping',revision:11,document:{}},{action:'closeShipping',revision:11,protective:true},{action:'closeShipping',revision:-1},{action:'closeShipping',revision:11.5},{action:'closeShipping',revision:2147483647},{action:'PREPARE',revision:11,order:'11111111-1111-4111-8111-111111111111'}]){
 const denied=await proxy.proxy(postBody(operations,body));assert.equal(denied.status,403);assert.equal(denied.body.code,'MAGENTA_PREVIEW_ORDER_DENIED');
}
for(const path of ['/api/pos/online-store/operations?brandSlug=other','/api/pos/online-store/operations?brandSlug=magenta-preview&brandSlug=magenta-preview','/api/pos/online-store/operations?brandSlug=magenta-preview&slug=other'])assert.equal((await proxy.proxy(postBody(path,{action:'closeShipping',revision:11}))).status,503);
for(const origin of ['https://other.invalid','null'])assert.equal((await proxy.proxy(postBody(operations,{action:'closeShipping',revision:11},origin))).status,403);
assert.equal((await proxy.proxy(postBody(operations,{action:'closeShipping',revision:11},'https://fixture.invalid','text/plain'))).status,403);
env.STOREFRONT_PURCHASE_BLOCKED_BRANDS='other';assert.equal((await proxy.proxy(postBody(operations,{action:'closeShipping',revision:11}))).status,403);
env.STOREFRONT_PURCHASE_BLOCKED_BRANDS='magenta-preview';
console.log('PASS Preview proxy protective close: exact tenant, origin, bounded body, project and explicit hold; other POST denied.');
// Additional editor routes remain tenant-bound even for privileged users.
const product = '11111111-1111-4111-8111-111111111111';
const editorRoutes = [
  ['/api/pos/online-store/appearance', 'GET'], ['/api/pos/online-store/appearance', 'PATCH'], ['/api/pos/online-store/appearance', 'POST'],
  ['/api/pos/retail-reports', 'GET'],
  ['/api/pos/products', 'GET'], ['/api/pos/categories', 'GET'], ['/api/pos/product-config', 'GET'],
  [`/api/pos/products/${product}/web`, 'GET'], [`/api/pos/products/${product}/web`, 'PATCH'],
  [`/api/pos/products/${product}/channels`, 'GET'], [`/api/pos/products/${product}/channels`, 'PATCH'],
  ['/api/pos/product-images', 'POST'], ['/api/pos/storefront-videos', 'POST'],
];
for (const [path, method] of editorRoutes) {
  const extra = path.endsWith('/product-images') ? '&purpose=web' : '';
  assert.equal((await proxy.proxy(request(`${path}?brandSlug=magenta-preview${extra}`, method))).next, true, `${method} ${path}`);
  for (const tenant of ['', 'slug=magenta-preview', 'brandSlug=other', 'brandSlug=magenta-preview&brandSlug=magenta-preview', 'brandSlug=magenta-preview&brandSlug=other', 'brandSlug=magenta-preview&slug=other', 'brandSlug=magenta-preview&brand_slug=other']) {
    const result = await proxy.proxy(request(`${path}?${tenant}${extra}`, method));
    assert.equal(result.status, 503, `${method} ${path}?${tenant}`);
  }
}
for (const [path, method] of [
  ['/api/pos/product-images?brandSlug=magenta-preview', 'POST'],
  ['/api/pos/product-images?brandSlug=magenta-preview&purpose=pos', 'POST'],
  ['/api/pos/product-images?brandSlug=magenta-preview&purpose=web&purpose=web', 'POST'],
  ['/api/pos/product-images?brandSlug=magenta-preview&purpose=web', 'DELETE'],
  ['/api/pos/storefront-videos?brandSlug=magenta-preview', 'GET'],
  ['/api/pos/online-store/appearance?brandSlug=magenta-preview', 'DELETE'],
  ['/api/pos/retail-reports?brandSlug=magenta-preview', 'POST'],
  ['/api/pos/retail-reports?brandSlug=magenta-preview', 'HEAD'],
  ['/api/pos/products?brandSlug=magenta-preview', 'POST'],
  ['/api/pos/categories?brandSlug=magenta-preview', 'PATCH'],
  ['/api/pos/product-config?brandSlug=magenta-preview', 'PATCH'],
  [`/api/pos/products/${product}/web?brandSlug=magenta-preview`, 'POST'],
  [`/api/pos/products/${product}/channels?brandSlug=magenta-preview`, 'HEAD'],
  [`/api/pos/products/${product}/channels?brandSlug=magenta-preview`, 'POST'],
  [`/api/pos/products/${product}/channels?brandSlug=magenta-preview`, 'DELETE'],
  ['/api/pos/products/not-a-uuid/channels?brandSlug=magenta-preview', 'GET'],
  ['/api/pos/products/11111111-1111-4111-8111-11111111111x/channels?brandSlug=magenta-preview', 'PATCH'],
  [`/api/pos/products/${product}/channels/extra?brandSlug=magenta-preview`, 'GET'],
  ['/api/pos/products/not-a-uuid/web?brandSlug=magenta-preview', 'PATCH'],
  [`/api/pos/products/${product}/web/extra?brandSlug=magenta-preview`, 'PATCH'],
]) assert.equal((await proxy.proxy(request(path, method))).status, 503, `${method} ${path}`);
assert.equal(sideEffects, 0);
assert.ok(proxy.config.matcher.includes('/api/:path*'));
assert.equal(boundary.isAllowedMagentaPreviewPage('/login'), true);
assert.equal(boundary.isAllowedMagentaPreviewPage('/brand/magenta-preview/pos/online-store'), true);
assert.equal(boundary.isAllowedMagentaPreviewPage('/brand/magenta-preview/pos-malicious'), false);
for (const path of ['/', '/entry']) assert.equal((await proxy.proxy(request(path))).destination, 'https://fixture.invalid/brand/magenta-preview/pos/online-store');

// An invalid backend, wrong JWT roles/ref, missing Stripe test key or inherited
// live credential rejects even an otherwise permitted route, before any I/O.
for (const [name, invalid] of [
  ['NEXT_PUBLIC_SUPABASE_URL', 'https://production.invalid'],
  ['NEXT_PUBLIC_SUPABASE_ANON_KEY', jwt('other', 'anon')],
  ['SUPABASE_SERVICE_ROLE_KEY', jwt('ephmrsjnpkcgddulvckj', 'anon')],
  ['STOREFRONT_PAYMENTS_MODE', 'live'], ['STOREFRONT_LIVE_ENABLED', 'true'],
  ['STOREFRONT_STRIPE_TEST_SECRET_KEY', 'sk_live_fixture'], ['OPENAI_API_KEY', 'real-credential'],
  ['WHATSAPP_ACCESS_TOKEN', undefined], ['STRIPE_SECRET_KEY', 'sk_live_fixture'], ['SUPABASE_SERVICE_ROLE', 'other-credential'],
  ['STOREFRONT_LIVE_ONBOARDING_SECRET_KEY', 'sk_live_fixture'],
]) {
  const old = env[name]; env[name] = invalid;
  for (const [path, method] of [['/api/pos/bootstrap', 'GET'], ['/api/pos/staff', 'POST']]) {
    const blocked = await proxy.proxy(request(path, method));
    assert.equal(blocked.status, 503, `${name}: ${method} ${path}`);
    assert.equal(blocked.body.code, 'MAGENTA_PREVIEW_NOT_CONFIGURED', `${name}: ${method} ${path}`);
  }
  env[name] = old;
}
assert.equal(sideEffects, 0);

// The older branch remains restricted even in this candidate.
env.VERCEL_GIT_COMMIT_REF = 'fix/magenta-launch-preview'; env.MAGENTA_PREVIEW_ISOLATION_REQUIRED = undefined;
assert.equal((await proxy.proxy(request('/api/sales-ai/send-message', 'POST'))).status, 503);

// The explicit branch flag also protects runtime when Git metadata is absent.
env.VERCEL_GIT_COMMIT_REF = undefined; env.MAGENTA_PREVIEW_ISOLATION_REQUIRED = 'true';
assert.equal((await proxy.proxy(request('/api/sales-ai/send-message', 'POST'))).status, 503);
// Production and unrelated previews keep the pre-existing API path behavior.
for (const [mode, branch, flag] of [['production', 'fix/magenta-apertura-acotada-20261215', 'true'], ['preview', 'another-branch', undefined], [undefined, undefined, undefined]]) {
  env.VERCEL_ENV = mode; env.VERCEL_GIT_COMMIT_REF = branch; env.MAGENTA_PREVIEW_ISOLATION_REQUIRED = flag;
  assert.equal((await proxy.proxy(request('/api/sales-ai/send-message', 'POST'))).next, true);
}
assert.equal(sideEffects, 0);
console.log('PASS Magenta Preview API isolation: sensitive APIs blocked, POS read/session paths available, other environments unchanged');
