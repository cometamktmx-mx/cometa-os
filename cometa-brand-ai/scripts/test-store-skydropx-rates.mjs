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
const valid = { id: "rate_fixture", success: true, provider_service_code: "STANDARD",
  provider_service_name: "Estándar", provider_display_name: "Proveedor de prueba",
  currency_code: "MXN", total: "125.50", days: 3 };
let rates = parse([valid], "MXN");
assert.equal(rates.length, 1);
assert.equal(rates[0].costCents, 12550);
assert.equal(rates[0].etaDays, 3);
assert.equal(parse([valid, valid], "MXN").length, 1);
for (const broken of [
  { total: undefined }, { total: "" }, { total: "0" }, { total: "-1" },
  { total: "1.001" }, { total: "Infinity" }, { total: true },
  { success: undefined }, { success: false }, { success: "true" },
  { currency_code: undefined }, { currency_code: "USD" },
  { id: undefined }, { provider_service_code: undefined },
  { provider_service_name: undefined }, { provider_display_name: undefined },
  { days: undefined }, { days: -1 }, { days: 1.5 }, { days: "" },
]) assert.equal(parse([{ ...valid, ...broken }], "MXN").length, 0);
assert.equal(parse([valid], "mxn").length, 0);
assert.equal(parse(null, "MXN").length, 0);
assert.equal(parse([{ ...valid, total: undefined, amount: "1.20" }], "MXN").length, 0);
assert.equal(parse([{ ...valid, total: "1.20", days: "0" }], "MXN")[0].costCents, 120);
console.log("PASS Skydropx option validation: explicit positive price, currency, rate, carrier and timing; synthetic responses only.");
