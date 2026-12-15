// Exercise the real route handlers with synthetic transports and no network or database.
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";

const env = {
  VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "fix/magenta-apertura-acotada-20261215",
  CRON_SECRET: "fixture-cron", SALES_AI_INTERNAL_SECRET: "fixture-internal",
  WHATSAPP_WEBHOOK_VERIFY_TOKEN: "fixture-verify", WHATSAPP_APP_SECRET: "fixture-app",
  NEXT_PUBLIC_SUPABASE_URL: "https://fixture.invalid", NEXT_PUBLIC_SUPABASE_ANON_KEY: "fixture-anon",
  SUPABASE_SERVICE_ROLE_KEY: "fixture-service", NODE_ENV: "production",
};
let fetches = 0, dbCalls = 0, headerReads = 0, bodyReads = 0, cookieReads = 0, queryReads = 0;
const json = (body, options) => ({ body, status: options?.status ?? 200 });
const supabase = { from() { dbCalls++; throw new Error("unexpected database access"); } };
const authClient = { auth: { async getUser() { return { data: { user: null }, error: null }; } } };
function load(path, dependencies = {}) {
  const source = fs.readFileSync(path, "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  vm.runInNewContext(compiled, {
    exports, process: { env }, Buffer, URL, URLSearchParams, Date, Error,
    console: { error() {}, warn() {}, log() {} },
    fetch: async () => { fetches++; throw new Error("unexpected network request"); },
    require: (name) => { assert.ok(name in dependencies, `Unexpected dependency: ${name}`); return dependencies[name]; },
  }, { filename: path });
  return exports;
}
const isolation = load("src/lib/comu/magenta-preview-isolation.ts");
const common = { "next/server": { NextResponse: { json } }, "@/lib/comu/magenta-preview-isolation": isolation };
const cron = load("src/app/api/cron/sales-ai-followups/route.ts", common);
const webhook = load("src/app/api/webhooks/whatsapp/route.ts", {
  ...common, crypto, "@supabase/supabase-js": { createClient: () => supabase },
  "@/lib/sales-ai-runtime-settings": {},
});
const followups = load("src/app/api/sales-ai/followups/run/route.ts", {
  ...common, crypto, "@supabase/supabase-js": { createClient: () => supabase },
  "@supabase/ssr": { createServerClient: () => authClient },
  "next/headers": { cookies: async () => { cookieReads++; return { getAll: () => [] }; } },
  "@/lib/sales-ai-runtime-settings": {},
});
const request = {
  headers: { get: () => { headerReads++; return null; } },
  text: async () => { bodyReads++; return "{}"; },
  json: async () => { bodyReads++; return {}; },
  get nextUrl() { queryReads++; return { searchParams: new URLSearchParams("hub.mode=subscribe&hub.verify_token=wrong") }; },
};

for (const [branch, flag] of [["fix/magenta-apertura-acotada-20261215", undefined], ["fix/magenta-launch-preview", undefined], [undefined, "true"]]) {
  env.VERCEL_GIT_COMMIT_REF = branch; env.MAGENTA_PREVIEW_ISOLATION_REQUIRED = flag;
  for (const action of [() => cron.GET(request), () => webhook.GET(request), () => webhook.POST(request), () => followups.POST(request)]) {
    assert.equal((await action()).status, 503);
  }
}
assert.deepEqual({ fetches, dbCalls, headerReads, bodyReads, cookieReads, queryReads }, { fetches: 0, dbCalls: 0, headerReads: 0, bodyReads: 0, cookieReads: 0, queryReads: 0 });

// Existing authorization and signature handling remain active outside this Preview.
for (const [environment, branch] of [["production", "fix/magenta-apertura-acotada-20261215"], ["preview", "another-branch"], [undefined, undefined]]) {
  env.VERCEL_ENV = environment; env.VERCEL_GIT_COMMIT_REF = branch;
  env.MAGENTA_PREVIEW_ISOLATION_REQUIRED = environment === "production" ? "true" : undefined;
  assert.equal((await cron.GET(request)).status, 401);
  assert.equal((await webhook.GET(request)).status, 403);
  assert.equal((await webhook.POST(request)).status, 403);
  assert.equal((await followups.POST(request)).status, 401);
}
assert.equal(fetches, 0);
assert.equal(dbCalls, 0);
assert.equal(bodyReads, 3);
assert.equal(cookieReads, 3);
assert.equal(queryReads, 3);
console.log("PASS Magenta Preview automation isolation: cron, WhatsApp webhook and followups blocked; other environments retain authorization checks");
