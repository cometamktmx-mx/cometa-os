// Preserve the deployed production guard. Preview is restricted to the existing
// isolated Magenta test project and may never receive live payment credentials.
function hasExplicitPreviewHold(value) {
  if (typeof value !== 'string') return false;
  const brands = value.split(',').map(brand => brand.trim());
  const isValidSlug = brand => brand.length <= 80 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(brand);
  return brands.length <= 32 && brands.every(isValidSlug) && brands.includes('magenta-preview');
}

if (process.env.VERCEL_ENV !== undefined || process.env.VERCEL === '1') {
  if (process.env.VERCEL_ENV === 'preview') {
    const liveCredentials = [
      process.env.STOREFRONT_STRIPE_LIVE_SECRET_KEY,
      process.env.STOREFRONT_STRIPE_LIVE_WEBHOOK_SECRET,
      process.env.STOREFRONT_STRIPE_LIVE_CONNECT_WEBHOOK_SECRET,
      process.env.STOREFRONT_LIVE_ONBOARDING_SECRET_KEY,
    ];
    if (process.env.VERCEL_PROJECT_ID !== 'prj_AQCDL5mf9IFd1zOflLSxaFyNY5Ge' ||
        process.env.VERCEL_GIT_COMMIT_REF !== 'fix/magenta-apertura-acotada-20261215' ||
        process.env.STOREFRONT_SUPABASE_URL !== 'https://ephmrsjnpkcgddulvckj.supabase.co' ||
        process.env.STOREFRONT_BRAND_SLUG !== 'magenta-preview' ||
        process.env.STOREFRONT_PAYMENTS_MODE !== 'test' ||
        process.env.STOREFRONT_LIVE_ENABLED !== 'false' ||
        (process.env.STOREFRONT_STRIPE_TEST_SECRET_KEY &&
          process.env.STOREFRONT_STRIPE_TEST_SECRET_KEY !== 'PREVIEW_DISABLED' &&
          !process.env.STOREFRONT_STRIPE_TEST_SECRET_KEY.startsWith('sk_test_')) ||
        liveCredentials.some(value => value && value !== 'PREVIEW_DISABLED')) {
      throw Error('ISOLATED_PREVIEW_TARGET_REQUIRED');
    }
    // Mirror the runtime hold grammar and require an explicit test-brand entry.
    // Invalid configuration must not count as an explicitly configured hold.
    if (!hasExplicitPreviewHold(process.env.STOREFRONT_PURCHASE_BLOCKED_BRANDS)) {
      throw Error('ISOLATED_PREVIEW_HOLD_REQUIRED');
    }
    console.log('Isolated Preview backend and test-mode isolation verified');
  } else {
    if (process.env.VERCEL_ENV !== 'production' ||
        process.env.STOREFRONT_SUPABASE_URL !== 'https://zhtagqrzyovsrmsicaot.supabase.co' ||
        process.env.STOREFRONT_PAYMENTS_MODE !== 'live') {
      throw Error('CONFIRMED_PRODUCTION_TARGET_REQUIRED');
    }
    console.log('Production backend and live-mode isolation verified');
  }
} else {
  const url = new URL(process.env.STOREFRONT_SUPABASE_URL || 'http://invalid');
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
      process.env.STOREFRONT_PAYMENTS_MODE !== 'test') {
    throw Error('ISOLATED_LOCAL_BUILD_REQUIRED');
  }
  console.log('Isolated local build target verified');
}
