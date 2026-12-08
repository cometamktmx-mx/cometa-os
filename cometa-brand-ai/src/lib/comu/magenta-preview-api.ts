// This preview is for the online-store review only. Keep every other API
// closed by default so inherited production integrations cannot be invoked.
const readPaths = new Set([
  "/api/pos/bootstrap",
  "/api/pos/operator-session",
  "/api/pos/staff",
  "/api/pos/online-store/operations",
  "/api/pos/online-store/payments",
  "/api/pos/customers",
  "/api/pos/locations",
  "/api/pos/retail-orders",
  "/api/pos/branding",
  "/api/pos/devices",
]);

export function isAllowedMagentaPreviewApi(pathname: string, method: string, query: URLSearchParams): boolean {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  // New editor permissions are bound to one unambiguous query tenant. The
  // handlers still independently authenticate, authorize and validate writes.
  const exactBrand = query.getAll("brandSlug").length === 1 && query.get("brandSlug") === "magenta-preview"
    && !query.has("slug") && !query.has("brand_slug");
  const read = method === "GET" || method === "HEAD";
  // Logout only affects the current authenticated user's terminal session.
  // The proxy additionally requires a same-origin request for this mutation.
  if (path === "/api/pos/session") return method === "DELETE" && [...query].length === 0;
  if (path === "/api/pos/online-store/appearance") return exactBrand && (read || method === "POST" || method === "PATCH");
  // Read-only reports retain their own session, operator, permission and
  // location checks. The preview boundary must not enable report mutations.
  if (path === "/api/pos/retail-reports") return exactBrand && method === "GET";
  if (path === "/api/pos/categories" || path === "/api/pos/product-config" || path === "/api/pos/products") return exactBrand && read;
  if (/^\/api\/pos\/products\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/web$/i.test(path)) return exactBrand && (read || method === "PATCH");
  if (/^\/api\/pos\/products\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/channels$/i.test(path)) return exactBrand && (method === "GET" || method === "PATCH");
  if (path === "/api/pos/product-images") return exactBrand && method === "POST" && query.getAll("purpose").length === 1 && query.get("purpose") === "web";
  if (path === "/api/pos/storefront-videos") return exactBrand && method === "POST";
  if (method === "GET" || method === "HEAD") return readPaths.has(path);
  // The normal, authenticated first-operator flow accepts the PIN from the
  // user and hashes it server-side. PATCH and all other mutations stay closed.
  return method === "POST" && (path === "/api/pos/operator-session" || path === "/api/pos/staff");
}

export function isAllowedMagentaPreviewPage(pathname: string): boolean {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return ["/", "/entry", "/login", "/access-denied", "/auth/callback", "/auth/confirm"].includes(path)
    || path === "/brand/magenta-preview/pos"
    || path.startsWith("/brand/magenta-preview/pos/")
    || path.startsWith("/_next/");
}

// These are deliberately non-secret identifiers. Supabase verifies token
// signatures itself; checking claims here only prevents obvious wrong-targets.
const testRef = "ephmrsjnpkcgddulvckj";
const disabledSharedVariables = [
  "CRON_SECRET", "SALES_AI_INTERNAL_SECRET", "OPENAI_API_KEY",
  "WHATSAPP_ACCESS_TOKEN", "WHATSAPP_TOKEN_ENCRYPTION_KEY", "WHATSAPP_WEBHOOK_VERIFY_TOKEN",
  "SKYDROPX_CLIENT_ID", "SKYDROPX_CLIENT_SECRET", "SKYDROPX_WEBHOOK_SECRET",
  "WHATSAPP_WABA_ID", "WHATSAPP_PHONE_NUMBER_ID",
];
const disallowedFallbackVariables = [
  "WHATSAPP_SYSTEM_USER_ACCESS_TOKEN", "META_SYSTEM_USER_ACCESS_TOKEN", "META_WHATSAPP_TOKEN",
  "META_APP_SECRET", "FACEBOOK_APP_SECRET", "WHATSAPP_APP_SECRET", "COMETA_ENCRYPTION_KEY",
  "WHATSAPP_VERIFY_TOKEN", "META_WHATSAPP_VERIFY_TOKEN", "MERCURY_INTERNAL_SECRET",
  "RESEND_API_KEY", "SUPABASE_SERVICE_ROLE", "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET",
  "COMU_STRIPE_SECRET_KEY", "COMU_STRIPE_WEBHOOK_SECRET", "COMU_STRIPE_CONNECT_WEBHOOK_SECRET",
  "STOREFRONT_STRIPE_LIVE_SECRET_KEY", "STOREFRONT_STRIPE_LIVE_WEBHOOK_SECRET", "STOREFRONT_STRIPE_LIVE_CONNECT_WEBHOOK_SECRET",
  "STOREFRONT_LIVE_ONBOARDING_SECRET_KEY",
];
function hasTestJwtRole(token: string | undefined, role: string): boolean {
  try {
    if (!token || token.split(".").length !== 3) return false;
    const encoded = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const payload: unknown = JSON.parse(atob(encoded.padEnd(Math.ceil(encoded.length / 4) * 4, "=")));
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
    const claims = payload as Record<string, unknown>;
    return claims.ref === testRef && claims.role === role;
  } catch { return false; }
}

export function isMagentaPreviewRuntimeConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return env.NEXT_PUBLIC_SUPABASE_URL === `https://${testRef}.supabase.co`
    && hasTestJwtRole(env.NEXT_PUBLIC_SUPABASE_ANON_KEY, "anon")
    && hasTestJwtRole(env.SUPABASE_SERVICE_ROLE_KEY, "service_role")
    && env.STOREFRONT_PAYMENTS_MODE === "test"
    && env.STOREFRONT_LIVE_ENABLED === "false"
    && disabledSharedVariables.every(name => env[name] === "PREVIEW_DISABLED")
    && disallowedFallbackVariables.every(name => !env[name] || env[name] === "PREVIEW_DISABLED")
    && !!env.STOREFRONT_STRIPE_TEST_SECRET_KEY?.startsWith("sk_test_");
}
