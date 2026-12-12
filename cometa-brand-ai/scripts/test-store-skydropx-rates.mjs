// Pure contract checks with synthetic provider responses. No network.
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";

const source = fs.readFileSync("packages/own-storefront/skydropx-rates.ts", "utf8");
const loaded = { exports: {} };
vm.runInNewContext(ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { module: loaded, exports: loaded.exports });
const parse = loaded.exports.verifiedSkydropxRates;
const parseQuotation = loaded.exports.verifiedSkydropxQuotation;
const valid = { id: "rate_fixture", success: true, provider_service_code: "STANDARD",
  provider_service_name: "Estándar", provider_display_name: "Proveedor de prueba",
  currency_code: "MXN", total: "125.50", days: 3, requires_origin_verification: false };
let rates = parse([valid], "MXN");
assert.equal(rates.length, 1);
assert.equal(rates[0].costCents, 12550);
assert.equal(rates[0].etaDays, 3);
assert.equal(rates[0].originVerificationRequired, false);
assert.equal(rates[0].providerExpiresAt, null);
assert.equal(parse([{ ...valid, expires_at: "2030-01-01T00:00:00Z" }], "MXN")[0].providerExpiresAt, "2030-01-01T00:00:00Z");
assert.equal(parse([{ ...valid, expires_at: "not-a-date" }], "MXN")[0].providerExpiresAt, null);
assert.equal(parse([{ ...valid, requires_origin_verification: true }], "MXN")[0].originVerificationRequired, true);
assert.equal(parse([{ ...valid, requires_origin_verification: undefined }], "MXN")[0].originVerificationRequired, null);
assert.equal(parse([valid, valid], "MXN").length, 0);
assert.equal(parse([{ ...valid, success: false }, valid], "MXN").length, 0);
for (const broken of [
  { total: undefined }, { total: "" }, { total: "0" }, { total: "-1" },
  { total: "1.001" }, { total: "Infinity" }, { total: true },
  { success: undefined }, { success: false }, { success: "true" },
  { currency_code: undefined }, { currency_code: "USD" },
  { id: undefined }, { provider_service_code: undefined },
  { id: 'bad\nrate' }, { provider_service_code: 'bad\u202ecode' },
  { provider_service_name: undefined }, { provider_display_name: undefined },
  { days: undefined }, { days: -1 }, { days: 1.5 }, { days: "" },
]) assert.equal(parse([{ ...valid, ...broken }], "MXN").length, 0);
assert.equal(parse([valid], "mxn").length, 0);
assert.equal(parse([{...valid,currency_code:'JPY'}], 'JPY').length, 0);
assert.equal(parse([{...valid,currency_code:'ZZZ'}], 'ZZZ').length, 0);
for(const currency of ['USD','EUR'])assert.equal(parse([{...valid,currency_code:currency}],currency).length,1);
assert.equal(parse([{...valid,total:'90071992547409.91'}],'MXN')[0].costCents,Number.MAX_SAFE_INTEGER);
assert.equal(parse([{...valid,total:'90071992547409.92'}],'MXN').length,0);
assert.equal(parse([valid], {toString:()=>"MXN"}).length, 0);
assert.equal(parse(null, "MXN").length, 0);
assert.equal(parse([{ ...valid, total: undefined, amount: "1.20" }], "MXN").length, 0);
assert.equal(parse([{ ...valid, total: "1.20", days: "0" }], "MXN")[0].costCents, 120);
const quotation = { id: "quotation_fixture", is_completed: true, rates: [valid] };
assert.equal(parseQuotation(quotation, "MXN", "quotation_fixture").options.length, 1);
assert.equal(parseQuotation(quotation, "MXN", "other_quotation"), null);
assert.equal(parseQuotation({ ...quotation, is_completed: false }, "MXN", "quotation_fixture"), null);
assert.equal(parseQuotation({ ...quotation, is_completed: undefined }, "MXN", "quotation_fixture"), null);
assert.equal(parseQuotation({ ...quotation, id: undefined }, "MXN", "quotation_fixture"), null);
assert.equal(parseQuotation({ ...quotation, rates: null }, "MXN", "quotation_fixture"), null);
assert.equal(parseQuotation({ data: { id: "fixture", attributes: { status: "completed" } }, included: [valid] }, "MXN", "fixture"), null);
console.log("PASS Skydropx option validation: explicit positive price, currency, rate, carrier and timing; synthetic responses only.");
