import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { copySupabaseCookies, updateSession } from "./lib/supabase/middleware";
import { posReturnTo } from "./lib/pos/navigation";
import { requirePosPageAccess } from "./lib/pos/admin-access";
import { PosApiError } from "./lib/pos/server";
import { isPublicComuRoute } from "./lib/comu/public-routes";
import { comuLoginHref, isComuBuyerPrivatePath } from "./lib/comu/auth-navigation";
import { assertBetaBackend, betaPublicPath } from "./lib/pos/beta-policy";
import { isClosedComuPurchaseRequest } from "./lib/comu/purchase-access";
import { isMagentaLaunchPreview } from "./lib/comu/magenta-preview-isolation";
import { isAllowedMagentaPreviewApi, isAllowedMagentaPreviewPage, isAllowedMagentaPreviewTestActivationBody, isAllowedMagentaPreviewTestOrderBody, isAllowedMagentaPreviewTestRestoreBody, isAllowedMagentaPreviewCarrierContextBody, isAllowedMagentaPreviewCloseShippingBody, isAllowedMagentaPreviewSettingsReconciliationBody, isAllowedMagentaPreviewDeviceBody, isAllowedMagentaPreviewNoticeReadBody, isMagentaPreviewRuntimeConfigured } from "./lib/comu/magenta-preview-api";

// Inspect a clone without consuming the handler's body. Bound bytes while
// reading, including requests without a trustworthy Content-Length.
async function allowedPreviewMutationRequest(request: NextRequest, validate: (value: unknown) => boolean, maxBytes = 2048): Promise<boolean> {
  if (request.headers.get("origin") !== request.nextUrl.origin || !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get("content-type") ?? "")) return false;
  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > maxBytes)) return false;
  try {
    const body = request.clone().body;
    if (!body) return false;
    const reader = body.getReader(), chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) { void reader.cancel(); return false; }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return validate(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
  } catch { return false; }
}

const publicRoutes = [
  "/manifest.json",
  "/sw.js",
  "/",
  "/login",
  "/signup",
  "/confirm-signup",
  "/forgot-password",
  "/reset-password",
  "/auth/callback",
  "/auth/confirm",
];

const protectedAdminPages = [
  "/workspace/admin",
  "/workspace/brands",
  "/sales-ai/settings",
  "/sales-ai/admin",
];

const protectedAdminApis = [
  "/api/admin",
  "/api/sales-ai/settings",
];

function isPublicRoute(pathname: string) {
  return publicRoutes.includes(pathname) || isPublicComuRoute(pathname);
}

function isProtectedAdminPage(pathname: string) {
  return protectedAdminPages.some(
    (route) => pathname === route || pathname.startsWith(`${route}/`)
  );
}

function isProtectedAdminApi(pathname: string) {
  return protectedAdminApis.some(
    (route) => pathname === route || pathname.startsWith(`${route}/`)
  );
}

async function getProxyUser(request: NextRequest) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  let response = NextResponse.next({
    request,
  });

  if (!supabaseUrl || !supabaseAnonKey) {
    console.error(
      "PROXY AUTH ERROR: faltan NEXT_PUBLIC_SUPABASE_URL o NEXT_PUBLIC_SUPABASE_ANON_KEY"
    );

    return {
      user: null,
      response,
    };
  }

  const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },

      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => {
          request.cookies.set(name, value);
        });

        response = NextResponse.next({
          request,
        });

        cookiesToSet.forEach(({ name, value, options }) => {
          response.cookies.set(name, value, options);
        });
      },
    },
  });

  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error) {
    console.warn("PROXY AUTH WARNING:", error.message);
  }

  let isAdmin = false;
  if (user) {
    const { data: profile } = await supabase.from("user_profiles").select("role,status").eq("user_id", user.id).maybeSingle();
    isAdmin = profile?.role === "admin" && profile.status === "active";
  }
  return { user, isAdmin, response };
}

function copyCookies(source: NextResponse, target: NextResponse) {
  return copySupabaseCookies(source, target);
}

function redirectToLogin(
  request: NextRequest,
  authResponse: NextResponse
) {
  const loginUrl = request.nextUrl.clone();

  loginUrl.pathname = "/login";
  loginUrl.searchParams.set(
    "next",
    `${request.nextUrl.pathname}${request.nextUrl.search}`
  );

  const redirectResponse = NextResponse.redirect(loginUrl);

  return copyCookies(authResponse, redirectResponse);
}

function redirectToAccessDenied(
  request: NextRequest,
  authResponse: NextResponse
) {
  const url = request.nextUrl.clone();

  url.pathname = "/access-denied";
  url.searchParams.set("from", request.nextUrl.pathname);

  const redirectResponse = NextResponse.redirect(url);

  return copyCookies(authResponse, redirectResponse);
}

function unauthorizedJson(authResponse: NextResponse) {
  const response = NextResponse.json(
    {
      ok: false,
      error: "No autorizado. Inicia sesión.",
    },
    {
      status: 401,
    }
  );

  return copyCookies(authResponse, response);
}

function forbiddenJson(authResponse: NextResponse) {
  const response = NextResponse.json(
    {
      ok: false,
      error: "Forbidden. Esta ruta es solo para administradores de Cometa.",
    },
    {
      status: 403,
    }
  );

  return copyCookies(authResponse, response);
}

export async function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  const isApiRequest = pathname === "/api" || pathname.startsWith("/api/");
  const isReadRequest = request.method === "GET" || request.method === "HEAD";
  if (isMagentaLaunchPreview()) {
    if (!isMagentaPreviewRuntimeConfigured()) return NextResponse.json({ ok: false, code: "MAGENTA_PREVIEW_NOT_CONFIGURED" }, { status: 503, headers: { "Cache-Control": "no-store" } });
    if (isApiRequest ? !isAllowedMagentaPreviewApi(pathname, request.method, request.nextUrl.searchParams) : !isReadRequest || !isAllowedMagentaPreviewPage(pathname)) {
      return NextResponse.json({ ok: false, code: "MAGENTA_PREVIEW_API_DISABLED" }, { status: 503, headers: { "Cache-Control": "no-store" } });
    }
    if (pathname.replace(/\/+$/, "") === "/api/pos/online-store/operations" && request.method === "POST" && !(await allowedPreviewMutationRequest(request, value => isAllowedMagentaPreviewTestOrderBody(value) || isAllowedMagentaPreviewCloseShippingBody(value) || isAllowedMagentaPreviewSettingsReconciliationBody(value) || isAllowedMagentaPreviewNoticeReadBody(value)))) {
      return NextResponse.json({ ok: false, code: "MAGENTA_PREVIEW_ORDER_DENIED" }, { status: 403, headers: { "Cache-Control": "no-store" } });
    }
    if (pathname.replace(/\/+$/, "") === "/api/pos/online-store/payments" && request.method === "POST" && !(await allowedPreviewMutationRequest(request, value => isAllowedMagentaPreviewTestActivationBody(value) || isAllowedMagentaPreviewTestRestoreBody(value)))) {
      return NextResponse.json({ ok: false, code: "MAGENTA_PREVIEW_PAYMENT_DENIED" }, { status: 403, headers: { "Cache-Control": "no-store" } });
    }
    if (pathname.replace(/\/+$/, "") === "/api/pos/online-store/carrier-context" && request.method === "PUT" && !(await allowedPreviewMutationRequest(request, isAllowedMagentaPreviewCarrierContextBody, 65000))) {
      return NextResponse.json({ ok: false, code: "MAGENTA_PREVIEW_CARRIER_CONTEXT_DENIED" }, { status: 403, headers: { "Cache-Control": "no-store" } });
    }
    if (pathname.replace(/\/+$/, "") === "/api/pos/online-store/administrative-device" && request.method === "POST" && !(await allowedPreviewMutationRequest(request, isAllowedMagentaPreviewDeviceBody))) {
      return NextResponse.json({ ok: false, code: "MAGENTA_PREVIEW_DEVICE_DENIED" }, { status: 403, headers: { "Cache-Control": "no-store" } });
    }
    // Logout requires the same origin before reaching the existing
    // own-session handler; other deployments retain their behavior.
    if (pathname.replace(/\/+$/, "") === "/api/pos/session" && request.method === "DELETE" && request.headers.get("origin") !== request.nextUrl.origin) {
      return NextResponse.json({ ok: false, code: "MAGENTA_PREVIEW_ORIGIN_DENIED" }, { status: 403, headers: { "Cache-Control": "no-store" } });
    }
    if (pathname === "/" || pathname === "/entry") return NextResponse.redirect(new URL("/brand/magenta-preview/pos/online-store", request.url));
  }
  if (isClosedComuPurchaseRequest(request.nextUrl.pathname, request.method)) {
    if (request.nextUrl.pathname.startsWith("/api/")) return NextResponse.json({ ok: false, code: "COMU_PURCHASES_CLOSED", error: "Las compras públicas todavía no están habilitadas. El acceso para vendedores sigue disponible." }, { status: 503, headers: { "Cache-Control": "private, no-store" } });
    return new NextResponse('<!doctype html><html lang="es"><meta name="viewport" content="width=device-width,initial-scale=1"><title>COMU · Compras próximamente</title><body style="background:#f8f5f0;color:#173e35;font-family:system-ui;padding:8vw"><h1>Estamos preparando las compras en COMU.</h1><p>El ingreso y la operación de vendedores siguen disponibles.</p><a href="/comu/sell">Vende en COMU</a> · <a href="/comu">Volver a COMU</a></body></html>', { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store" } });
  }
  if (process.env.COMETA_RUNTIME_ENV === "beta" || process.env.POS_MOBILE_ENV === "beta") {
    try { assertBetaBackend(process.env); }
    catch { return NextResponse.json({ error: "Beta no configurada" }, { status: 503, headers: { "Cache-Control": "no-store" } }); }
    if (!betaPublicPath(pathname, request.method)) return new NextResponse(null, { status: 404, headers: { "Cache-Control": "no-store" } });
    // Dedicated Beta exposes only the mobile API and public distribution/link pages.
    return NextResponse.next();
  }
  if (isComuBuyerPrivatePath(pathname)) {
    const { user, response } = await getProxyUser(request);
    if (!user) return copySupabaseCookies(response, NextResponse.redirect(new URL(comuLoginHref(pathname + request.nextUrl.search), request.url)));
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }

  console.log("PROXY ACTIVO:", pathname);

  /**
   * APIs administrativas.
   *
   * Protege:
   * /api/admin/access
   * /api/admin/whatsapp-connections
   * cualquier futura ruta dentro de /api/admin
   */
  if (isProtectedAdminApi(pathname)) {
    const { user, isAdmin, response } = await getProxyUser(request);

    if (!user) {
      return unauthorizedJson(response);
    }

    if (!isAdmin) {
      return forbiddenJson(response);
    }

    return response;
  }

  /**
   * El resto de APIs continúa hacia su propia validación interna.
   *
   * Ejemplos:
   * /api/webhooks/whatsapp
   * /api/sales-ai/agent-run
   * /api/mercury/...
   */
  if (pathname.startsWith("/api/")) {
    return NextResponse.next();
  }

  const posPage = pathname.match(/^\/brand\/([^/]+)\/pos(?:\/|$)/);
  if (posPage) {
    const response = await updateSession(request);
    if (response.headers.has("location")) return response;
    try {
      await requirePosPageAccess(decodeURIComponent(posPage[1]), pathname, request.cookies);
      // Operator-protected RSC responses must not be cached across sessions.
      response.headers.set("Cache-Control", "private, no-store");
      return response;
    } catch (error) {
      if (error instanceof PosApiError && [401, 403].includes(error.status)) {
        const url = request.nextUrl.clone();
        url.pathname = `/brand/${posPage[1]}/pos`;
        url.search = "";
        if (pathname.replace(/\/$/, "") !== url.pathname) return copyCookies(response, NextResponse.redirect(url));
      }
      // The root's bootstrap owns the retry UI; never render a protected child on failure.
      if (pathname.replace(/\/$/, "") === `/brand/${posPage[1]}/pos`) return response;
      const url = request.nextUrl.clone();
      url.pathname = `/brand/${posPage[1]}/pos`; url.search = "";
      return copyCookies(response, NextResponse.redirect(url));
    }
  }

  /**
   * Landing y login públicos.
   */
  if (isPublicRoute(pathname)) {
    // Public does not mean "skip session maintenance": let the SSR client
    // rotate valid cookies or remove an invalid/stale refresh token, while
    // keeping the route accessible when there is no authenticated user.
    if (pathname === "/login") return await updateSession(request);
    const { user, response } = await getProxyUser(request);

    if (pathname === "/" && user) {
      const requestedNext = posReturnTo(request.nextUrl.searchParams.get("next"), request.nextUrl.searchParams.get("returnTo")) || "/entry";
      const destination = requestedNext === "/" ? "/entry" : requestedNext;
      const target = new URL(destination, request.url);
      const redirectUrl = request.nextUrl.clone();
      redirectUrl.pathname = target.pathname;
      redirectUrl.search = target.search;
      redirectUrl.hash = target.hash;
      return copySupabaseCookies(response, NextResponse.redirect(redirectUrl));
    }

    return response;
  }

  /**
   * Páginas administrativas exclusivas de Cometa.
   *
   * /workspace/admin
   * /workspace/admin/whatsapp-connections
   * /sales-ai/settings
   * /sales-ai/admin
   */
  if (isProtectedAdminPage(pathname)) {
    const { user, isAdmin, response } = await getProxyUser(request);

    if (!user) {
      return redirectToLogin(request, response);
    }

    if (!isAdmin) {
      return redirectToAccessDenied(request, response);
    }

    return response;
  }

  /**
   * Todo lo demás pasa por Supabase Auth.
   *
   * /workspace
   * /brand
   * /sales-ai
   * /cometa-os
   * /new-analysis
   * /generate-strategy
   * /nova
   * /mercury
   */
  return await updateSession(request);
}

export const config = {
  matcher: [
    "/api/:path*",
    "/((?!_next/static|_next/image|favicon.ico|logo.png|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
