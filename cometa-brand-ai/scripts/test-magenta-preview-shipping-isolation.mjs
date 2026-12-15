// Run the real shipping provider and webhook route with synthetic transports only.
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";

const env = { VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "fix/magenta-apertura-acotada-20261215", SKYDROPX_ENV: "sandbox", SKYDROPX_CLIENT_ID: "fixture", SKYDROPX_CLIENT_SECRET: "fixture", SKYDROPX_WEBHOOK_SECRET: "fixture" };
let fetches = 0, dbCalls = 0, bodiesRead = 0;
function load(path, dependencies = {}) {
  const source = fs.readFileSync(path, "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  vm.runInNewContext(compiled, { exports, process: { env }, URLSearchParams, Date, Error,
    fetch: async () => { fetches++; throw new Error("SYNTHETIC_FETCH"); },
    require: (name) => { assert.ok(name in dependencies, `Unexpected dependency: ${name}`); return dependencies[name]; },
  }, { filename: path });
  return exports;
}
const isolation = load("src/lib/comu/magenta-preview-isolation.ts");
const { SkydropxShippingProvider } = load("src/lib/comu/shipping-provider.ts", { "./magenta-preview-isolation": isolation });
const { POST } = load("src/app/api/comu/shipping/skydropx/webhook/route.ts", {
  "next/server": { NextResponse: { json: (body, options) => ({ body, status: options?.status ?? 200 }) } },
  "@/lib/pos/server": { getAdminClient: () => ({ rpc: async () => { dbCalls++; return { data: { result: "fixture" }, error: null }; } }) },
  "@/lib/comu/skydropx-webhook": { parseSkydropxWebhook: () => ({ providerEventId: "event", providerShipmentId: "shipment", normalizedStatus: "DELIVERED", trackingNumber: "test" }), verifySkydropxWebhookSignature: () => true },
  "@/lib/comu/magenta-preview-isolation": isolation,
});
const request = { headers: { get: () => "fixture" }, text: async () => { bodiesRead++; return "{}"; } };
const provider = new SkydropxShippingProvider();
const shipment = { orderId: "test", destination: null, package: { weightKg: 1, lengthCm: 1, widthCm: 1, heightCm: 1 } };
// Exercise the cached-token path as well: branch isolation must always run first.
provider.token = { value: "fixture", expiresAt: Date.now() + 100000 };
for (const action of [() => provider.quote({ orderId: "test", destination: null, packages: [] }), () => provider.createShipment(shipment), () => provider.getTracking("test")]) {
  await assert.rejects(action, /SKYDROPX_DISABLED_IN_MAGENTA_PREVIEW/);
}
const blocked = await POST(request);
assert.equal(blocked.status, 503);
assert.equal(blocked.body.code, "SKYDROPX_DISABLED_IN_MAGENTA_PREVIEW");
assert.equal(fetches, 0);
assert.equal(bodiesRead, 0);
assert.equal(dbCalls, 0);

// The older branch remains restricted even in this candidate.
env.VERCEL_GIT_COMMIT_REF = "fix/magenta-launch-preview";
await assert.rejects(() => provider.getTracking("test"), /SKYDROPX_DISABLED_IN_MAGENTA_PREVIEW/);
assert.equal((await POST(request)).status, 503);

// A branch-scoped flag keeps the same guard active if runtime Git metadata is absent.
env.VERCEL_GIT_COMMIT_REF = undefined;
env.MAGENTA_PREVIEW_ISOLATION_REQUIRED = "true";
await assert.rejects(() => provider.getTracking("test"), /SKYDROPX_DISABLED_IN_MAGENTA_PREVIEW/);
assert.equal((await POST(request)).status, 503);
assert.equal(fetches, 0);
assert.equal(bodiesRead, 0);
assert.equal(dbCalls, 0);

// Production, another preview branch, and local development keep existing behavior.
for (const [environment, branch] of [["production", "fix/magenta-apertura-acotada-20261215"], ["preview", "another-branch"], [undefined, undefined]]) {
  env.VERCEL_ENV = environment; env.VERCEL_GIT_COMMIT_REF = branch;
  env.MAGENTA_PREVIEW_ISOLATION_REQUIRED = environment === "production" ? "true" : undefined;
  const next = new SkydropxShippingProvider();
  await assert.rejects(() => next.getTracking("test"), /SYNTHETIC_FETCH/);
  const accepted = await POST(request);
  assert.equal(accepted.status, 200);
}
assert.equal(fetches, 3);
assert.equal(bodiesRead, 3);
assert.equal(dbCalls, 3);
console.log("PASS Magenta Preview Skydropx isolation: all outbound operations and inbound webhook blocked; other environments preserved (synthetic transports)");
