import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';
import ts from 'typescript';

const env = { VERCEL_ENV: 'preview', STOREFRONT_PAYMENTS_MODE: 'test', STOREFRONT_LIVE_ENABLED: 'false', STOREFRONT_BRAND_SLUG: 'magenta-preview', STOREFRONT_SUPABASE_URL: 'https://ephmrsjnpkcgddulvckj.supabase.co', STOREFRONT_SUPABASE_SERVICE_ROLE_KEY: 'synthetic-key' };
function load(file, deps = {}) {
  const module = { exports: {} };
  const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(source, { module, exports: module.exports, URL, Request, Response, TextDecoder, Uint8Array, process: { env }, require: name => { if (!(name in deps)) throw Error(name); return deps[name]; } });
  return module.exports;
}
const contract = load('apps/magenta-storefront/lib/newsletter-contract.ts');
assert.match(fs.readFileSync('apps/magenta-storefront/app/page.tsx', 'utf8'), /content\.image\(newsletter\.image\)/);
assert.match(fs.readFileSync('apps/magenta-storefront/app/page.tsx', 'utf8'), /movementImageLayout\(newsletter\.image,newsletter\.mediaLayout\?\?appearance\.mediaLayout,content\.image\)/);
assert.ok(fs.readFileSync('docs/magenta-sql-revision-no-instalar-20261215/instalacion/20261203174500_store_newsletter_m11.sql', 'utf8').includes(contract.newsletterConsentText));
assert.equal(contract.newsletterTestPreview(env), true);
for (const [key, value] of [['VERCEL_ENV','production'], ['STOREFRONT_PAYMENTS_MODE','live'], ['STOREFRONT_LIVE_ENABLED','true'], ['STOREFRONT_BRAND_SLUG','other'], ['STOREFRONT_SUPABASE_URL','https://ephmrsjnpkcgddulvckj.supabase.co/extra']]) {
  assert.equal(contract.newsletterTestPreview({ ...env, [key]: value }), false);
}
const policy = 'Aviso sintético de privacidad';
const hash = crypto.createHash('sha256').update(policy).update('\0').update(contract.newsletterConsentText).digest('hex');
const body = { email: 'Prueba@Example.test', consent: true, policyHash: hash };
assert.equal(contract.newsletterInput(body).email, 'prueba@example.test');
assert.equal(contract.newsletterInput({ ...body, email: 'real@example.com' }), null);
assert.equal(contract.newsletterInput({ ...body, consent: false }), null);
assert.equal(contract.newsletterInput({ ...body, another: true }), null);
let result = 'saved', received = null, available = true;
const db = { rpc: async (name, args) => { if (name === 'store_newsletter_available_m11') return { data: available, error: null }; received = args; return { data: result, error: null }; } };
const route = load('apps/magenta-storefront/app/api/newsletter/route.ts', {
  'node:crypto': crypto,
  '../../../lib/checkout-server': { checkoutOrigin: () => 'https://preview.example.test', checkoutStore: () => ({ slug: 'magenta-preview', db }) },
  '../../../lib/newsletter-contract': contract,
  '../../../lib/public-store': { publicStore: () => ({ slug: 'magenta-preview', client: { rpc: async () => ({ data: { policies: { privacy: policy } }, error: null }) } }) },
});
const request = (data, origin = 'https://preview.example.test') => new Request('https://preview.example.test/api/newsletter', { method: 'POST', headers: { origin, 'content-type': 'application/json', 'x-vercel-forwarded-for': '192.0.2.1' }, body: JSON.stringify(data) });
assert.equal((await route.GET()).status, 200);
assert.equal((await route.POST(request(body))).status, 200);
assert.equal(received.p_brand, 'magenta-preview');
assert.equal(received.p_email, 'prueba@example.test');
assert.equal(received.p_policy, policy);
assert.equal(received.p_consent_text, contract.newsletterConsentText);
assert.match(received.p_subject_hash, /^[a-f0-9]{64}$/);
assert.equal((await route.POST(request(body, 'https://elsewhere.example.test'))).status, 403);
assert.equal((await route.POST(request({ ...body, email: 'real@example.com' }))).status, 400);
assert.equal((await route.POST(request({ ...body, policyHash: '0'.repeat(64) }))).status, 409);
assert.equal((await route.POST(request({ ...body, email: 'a'.repeat(5000) }))).status, 413);
result = 'rate_limited'; assert.equal((await route.POST(request(body))).status, 429);
result = 'saved'; env.VERCEL_ENV = 'production'; assert.equal((await route.POST(request(body))).status, 404); env.VERCEL_ENV = 'preview';
available = false; assert.equal((await (await route.GET()).json()).available, false);
console.log('PASS newsletter: aislamiento Preview, consentimiento, origen, aviso vigente, límites y respuestas reales con dependencias sintéticas.');
