const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const guard = path.resolve(__dirname, '../apps/magenta-storefront/verify-build-target.cjs');
const production = {
  VERCEL: '1', VERCEL_ENV: 'production',
  STOREFRONT_SUPABASE_URL: 'https://zhtagqrzyovsrmsicaot.supabase.co',
  STOREFRONT_PAYMENTS_MODE: 'live',
};
const preview = {
  VERCEL: '1', VERCEL_ENV: 'preview',
  VERCEL_PROJECT_ID: 'prj_AQCDL5mf9IFd1zOflLSxaFyNY5Ge',
  VERCEL_GIT_COMMIT_REF: 'fix/magenta-apertura-acotada-20261215',
  STOREFRONT_SUPABASE_URL: 'https://ephmrsjnpkcgddulvckj.supabase.co',
  STOREFRONT_BRAND_SLUG: 'magenta-preview',
  STOREFRONT_PAYMENTS_MODE: 'test', STOREFRONT_LIVE_ENABLED: 'false',
  STOREFRONT_PURCHASE_BLOCKED_BRANDS: 'magenta-preview',
};
function run(env) {
  return spawnSync(process.execPath, [guard], { env, encoding: 'utf8' });
}
function accepts(env) { assert.equal(run(env).status, 0); }
function rejects(env, code) {
  const result = run(env);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, new RegExp(code));
}

test('production keeps the original exact backend and live mode checks', () => {
  accepts(production);
  accepts({ ...production, STOREFRONT_PURCHASE_BLOCKED_BRANDS: 'invalid_value,' });
  rejects({ ...production, STOREFRONT_SUPABASE_URL: preview.STOREFRONT_SUPABASE_URL }, 'CONFIRMED_PRODUCTION_TARGET_REQUIRED');
  rejects({ ...production, STOREFRONT_PAYMENTS_MODE: 'test' }, 'CONFIRMED_PRODUCTION_TARGET_REQUIRED');
  rejects({ ...production, VERCEL_ENV: 'development' }, 'CONFIRMED_PRODUCTION_TARGET_REQUIRED');
  rejects({ ...production, VERCEL_ENV: '' }, 'CONFIRMED_PRODUCTION_TARGET_REQUIRED');
});

test('Preview requires the isolated backend, test brand, and explicit test-only mode', () => {
  accepts(preview);
  accepts({ ...preview, STOREFRONT_STRIPE_LIVE_SECRET_KEY: 'PREVIEW_DISABLED' });
  accepts({ ...preview, STOREFRONT_STRIPE_TEST_SECRET_KEY: 'sk_test_example' });
  rejects({ ...preview, VERCEL_PROJECT_ID: 'wrong' }, 'ISOLATED_PREVIEW_TARGET_REQUIRED');
  rejects({ ...preview, VERCEL_PROJECT_ID: undefined }, 'ISOLATED_PREVIEW_TARGET_REQUIRED');
  rejects({ ...preview, VERCEL_GIT_COMMIT_REF: 'fix/magenta-launch-preview' }, 'ISOLATED_PREVIEW_TARGET_REQUIRED');
  rejects({ ...preview, VERCEL_GIT_COMMIT_REF: undefined }, 'ISOLATED_PREVIEW_TARGET_REQUIRED');
  rejects({ ...preview, STOREFRONT_SUPABASE_URL: production.STOREFRONT_SUPABASE_URL }, 'ISOLATED_PREVIEW_TARGET_REQUIRED');
  rejects({ ...preview, STOREFRONT_SUPABASE_URL: `${preview.STOREFRONT_SUPABASE_URL}.invalid` }, 'ISOLATED_PREVIEW_TARGET_REQUIRED');
  rejects({ ...preview, STOREFRONT_BRAND_SLUG: 'magenta-fitwear' }, 'ISOLATED_PREVIEW_TARGET_REQUIRED');
  rejects({ ...preview, STOREFRONT_BRAND_SLUG: '' }, 'ISOLATED_PREVIEW_TARGET_REQUIRED');
  rejects({ ...preview, STOREFRONT_PAYMENTS_MODE: 'live' }, 'ISOLATED_PREVIEW_TARGET_REQUIRED');
  rejects({ ...preview, STOREFRONT_LIVE_ENABLED: 'true' }, 'ISOLATED_PREVIEW_TARGET_REQUIRED');
  rejects({ ...preview, STOREFRONT_LIVE_ENABLED: '' }, 'ISOLATED_PREVIEW_TARGET_REQUIRED');
  rejects({ ...preview, STOREFRONT_STRIPE_TEST_SECRET_KEY: 'not-a-test-key' }, 'ISOLATED_PREVIEW_TARGET_REQUIRED');
  for (const key of ['STOREFRONT_STRIPE_LIVE_SECRET_KEY', 'STOREFRONT_STRIPE_LIVE_WEBHOOK_SECRET', 'STOREFRONT_STRIPE_LIVE_CONNECT_WEBHOOK_SECRET', 'STOREFRONT_LIVE_ONBOARDING_SECRET_KEY']) {
    rejects({ ...preview, [key]: 'not-disabled' }, 'ISOLATED_PREVIEW_TARGET_REQUIRED');
  }
});

test('Preview requires a valid explicit hold for the test brand', () => {
  accepts({ ...preview, STOREFRONT_PURCHASE_BLOCKED_BRANDS: 'otra-marca, magenta-preview' });
  accepts({ ...preview, STOREFRONT_PURCHASE_BLOCKED_BRANDS: Array(32).fill('magenta-preview').join(',') });
  for (const value of [undefined, '', 'otra-marca', 'MAGENTA-PREVIEW', 'magenta-preview,',
    'magenta-preview,otra_marca', `magenta-preview,${'x'.repeat(81)}`,
    Array(33).fill('magenta-preview').join(',')]) {
    rejects({ ...preview, STOREFRONT_PURCHASE_BLOCKED_BRANDS: value }, 'ISOLATED_PREVIEW_HOLD_REQUIRED');
  }
});

test('local builds remain loopback and test-only', () => {
  accepts({ STOREFRONT_SUPABASE_URL: 'http://127.0.0.1:54321', STOREFRONT_PAYMENTS_MODE: 'test' });
  accepts({ STOREFRONT_SUPABASE_URL: 'http://localhost:54321', STOREFRONT_PAYMENTS_MODE: 'test' });
  rejects({ STOREFRONT_SUPABASE_URL: preview.STOREFRONT_SUPABASE_URL, STOREFRONT_PAYMENTS_MODE: 'test' }, 'ISOLATED_LOCAL_BUILD_REQUIRED');
  rejects({ STOREFRONT_SUPABASE_URL: 'http://localhost:54321', STOREFRONT_PAYMENTS_MODE: 'live' }, 'ISOLATED_LOCAL_BUILD_REQUIRED');
});
