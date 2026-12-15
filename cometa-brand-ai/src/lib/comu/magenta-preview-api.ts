import {storeExplicitPurchaseHold} from "../../../packages/own-storefront/stripe-runtime";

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

function strictUtcSeconds(value: string | undefined): number | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(value)) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().replace(".000Z", "Z") === value ? timestamp : null;
}

function previewPaymentActivationWindow(env: Record<string, string | undefined>): boolean {
  const from = strictUtcSeconds(env.STOREFRONT_PREVIEW_TEST_ACTIVATION_FROM);
  const until = strictUtcSeconds(env.STOREFRONT_PREVIEW_TEST_ACTIVATION_UNTIL);
  const now = Date.now();
  return env.STOREFRONT_PREVIEW_TEST_ACTIVATION_ENABLED === "true" && from !== null && until !== null
    && from <= now && now < until && until > from && until - from <= 30 * 60 * 1000;
}

function previewTestProjectScope(env: Record<string, string | undefined>): boolean {
  return env.VERCEL_ENV === "preview" && env.VERCEL_PROJECT_ID === "prj_ecEVtItINKExbKMjTCfterMj1tJy"
    && env.VERCEL_GIT_COMMIT_REF === "fix/magenta-apertura-acotada-20261215" && isMagentaPreviewRuntimeConfigured(env);
}

function previewPaymentRestoreScope(env: Record<string, string | undefined>): boolean {
  return previewTestProjectScope(env) && storeExplicitPurchaseHold("magenta-preview", env);
}

export function isAllowedMagentaPreviewTestActivationBody(value: unknown, env: Record<string, string | undefined> = process.env): boolean {
  if (!previewPaymentRestoreScope(env) || !previewPaymentActivationWindow(env) || !value || typeof value !== "object" || Array.isArray(value)) return false;
  const body = value as Record<string, unknown>;
  return Object.keys(body).length === 1 && body.action === "activate";
}

export function isAllowedMagentaPreviewTestRestoreBody(value: unknown, env: Record<string, string | undefined> = process.env): boolean {
  if (!previewPaymentRestoreScope(env) || !value || typeof value !== "object" || Array.isArray(value)) return false;
  const body = value as Record<string, unknown>;
  return Object.keys(body).length === 1 && body.action === "restore";
}

// A separate, explicitly authorized setup surface; never enables shipping.
export function isAllowedMagentaPreviewCarrierContextBody(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const body = value as Record<string, unknown>;
  if (Object.keys(body).length !== 2 || !Object.hasOwn(body, "revision") || !Object.hasOwn(body, "context") || !Number.isSafeInteger(body.revision) || Number(body.revision) < 0 || Number(body.revision) >= 2147483647) return false;
  if (!body.context || typeof body.context !== "object" || Array.isArray(body.context)) return false;
  const context = body.context as Record<string, unknown>;
  return Object.keys(context).length === 4 && ["locationId", "origin", "profiles", "packingMode"].every(key => Object.hasOwn(context, key))
    && context.packingMode === "per-product" && typeof context.locationId === "string" && !!context.origin
    && typeof context.origin === "object" && !Array.isArray(context.origin) && Array.isArray(context.profiles)
    && context.profiles.length >= 1 && context.profiles.length <= 100;
}

// Enrolment uses the existing authenticated device handler; no client-provided
// role or permission is accepted at the Preview boundary.
export function isAllowedMagentaPreviewDeviceBody(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const body = value as Record<string, unknown>;
  return Object.keys(body).length === 3 && body.brandSlug === "magenta-preview"
    && typeof body.label === "string" && body.label.trim().length > 0 && body.label.trim().length <= 120
    && typeof body.locationId === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.locationId);
}

const previewOrderId = (env: Record<string, string | undefined>): string | null => {
  const id = env.MAGENTA_PREVIEW_TEST_ORDER_ID;
  const at = strictUtcSeconds(env.MAGENTA_PREVIEW_TEST_ORDER_ACTIONS_EXPIRES_AT), now = Date.now();
  if (at === null || at <= now || at - now > 24 * 60 * 60 * 1000) return null;
  return env.MAGENTA_PREVIEW_TEST_ORDER_ACTIONS_ENABLED === "true" && typeof id === "string"
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ? id.toLowerCase() : null;
};

// Applies only after the proxy has checked Preview runtime, exact tenant and
// origin. The fixed ID is provisioned externally for one synthetic order.
export function isAllowedMagentaPreviewTestOrderBody(value: unknown, env: Record<string, string | undefined> = process.env): boolean {
  // The short-lived TEST window belongs to this explicit Preview deployment.
  // No purchase hold is required: an existing order must remain recoverable.
  if (!previewTestProjectScope(env)) return false;
  const id = previewOrderId(env);
  if (!id || !value || typeof value !== "object" || Array.isArray(value)) return false;
  const b = value as Record<string, unknown>;
  return Object.keys(b).length === 3 && Object.keys(b).every(k => ["action", "order", "revision"].includes(k))
    && typeof b.order === "string" && b.order.toLowerCase() === id
    && typeof b.action === "string" && ["PREPARE", "READY", "CANCEL"].includes(b.action)
    && Number.isSafeInteger(b.revision) && Number(b.revision) >= 0 && Number(b.revision) < 2147483647;
}

// One protective action only. The database obtains current settings and the
// account reference itself after authenticating the operator and revision.
export function isAllowedMagentaPreviewCloseShippingBody(value: unknown, env: Record<string, string | undefined> = process.env): boolean {
  if (!previewPaymentRestoreScope(env) || !value || typeof value !== "object" || Array.isArray(value)) return false;
  const b = value as Record<string, unknown>;
  return Object.keys(b).length === 2 && b.action === "closeShipping" && Object.hasOwn(b, "revision")
    && Number.isSafeInteger(b.revision) && Number(b.revision) >= 0 && Number(b.revision) < 2147483647;
}

// Explicit reconciliation only; the handler resolves authorization again
// and treats these client fields exclusively as a narrowing comparison.
export function isAllowedMagentaPreviewSettingsReconciliationBody(value: unknown, env: Record<string, string | undefined> = process.env): boolean {
  if (!previewPaymentRestoreScope(env) || !value || typeof value !== "object" || Array.isArray(value)) return false;
  const body = value as Record<string, unknown>;
  if (Object.keys(body).length !== 3 || body.action !== "reconcileSettings" || !Number.isSafeInteger(body.revision) || Number(body.revision) < 0 || Number(body.revision) >= 2147483647 || !body.actor || typeof body.actor !== "object" || Array.isArray(body.actor)) return false;
  const actor = body.actor as Record<string, unknown>, keys = ["brand", "host", "session", "staff", "staffLocation", "location", "device"];
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return Object.keys(actor).length === keys.length && keys.every(key => Object.hasOwn(actor, key)) && actor.brand === "magenta-preview" && [actor.host, actor.session, actor.staff, actor.staffLocation, actor.location, actor.device].every(value => typeof value === "string" && uuid.test(value));
}

// ONLY publish together with the scoped notification handler and RPC. The
// historical read RPC does not establish an operator's branch on its own.
export function isAllowedMagentaPreviewNoticeReadBody(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const body = value as Record<string, unknown>;
  return Object.keys(body).length === 2 && body.action === 'read' && typeof body.event === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.event);
}

export function isAllowedMagentaPreviewApi(pathname: string, method: string, query: URLSearchParams, env: Record<string, string | undefined> = process.env): boolean {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  // Dedicated TEST delivery only. The handler verifies its dedicated bearer;
  // shared cron and provider integrations stay disabled at this boundary.
  if (path === "/api/cron/magenta-notices") return method === "GET" && [...query].length === 0
    && env.MAGENTA_NOTICE_PREVIEW_WORKER_ENABLED === "true" && previewPaymentRestoreScope(env);
  // Signed provider callbacks must remain receivable while new sends are held.
  // The handler verifies raw bytes, signature and recipient before any DB call.
  if (path === "/api/webhooks/magenta-resend") return method === "POST" && [...query].length === 0
    && env.MAGENTA_NOTICE_RESEND_WEBHOOK_ENABLED === "true" && previewTestProjectScope(env);
  // New editor permissions are bound to one unambiguous query tenant. The
  // handlers still independently authenticate, authorize and validate writes.
  const exactBrand = query.getAll("brandSlug").length === 1 && query.get("brandSlug") === "magenta-preview"
    && !query.has("slug") && !query.has("brand_slug");
  const read = method === "GET" || method === "HEAD";
  if (path === "/api/pos/online-store/notice-status") return exactBrand && method === "GET"
    && [...query].length === 2 && query.getAll("order").length === 1
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(query.get("order") ?? "");
  if (path === "/api/pos/online-store/administrative-device" && method === "POST") return exactBrand && [...query].length === 1;
  if (path === "/api/pos/online-store/carrier-context") return exactBrand && [...query].length === 1 && (read || method === "PUT");
  if (path === "/api/pos/online-store/operations" && method === "POST") {
    // The proxy separately validates the entire bounded body and same origin;
    // opening the path never authorizes a generic settings or order mutation.
    return exactBrand && [...query].length === 1;
  }
  if (path === "/api/pos/online-store/payments" && method === "POST") {
    return exactBrand && [...query].length === 1 && previewPaymentRestoreScope(env);
  }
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
