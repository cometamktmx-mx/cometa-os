// Exercise the real checkout page with simulated rendering; no network or database.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const missing = () => { throw new Error('not-found'); };
const contract = { exports: {} };
vm.runInNewContext(ts.transpileModule(fs.readFileSync('packages/own-storefront/product-contract.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { module: contract, exports: contract.exports, URLSearchParams });
const loaded = { exports: {} };
const code = ts.transpileModule(fs.readFileSync('apps/magenta-storefront/app/checkout/page.tsx', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const CheckoutPage = () => null;
const deps = {
  '../../lib/checkout-page': { CheckoutPage },
  'next/navigation': { notFound: missing },
  '../../../../packages/own-storefront/product-contract': contract.exports,
};
vm.runInNewContext(code, { module: loaded, exports: loaded.exports, require: name => deps[name] ?? require(name) });
const render = searchParams => loaded.exports.default({ searchParams: Promise.resolve(searchParams) });
const order = '12345678-1234-4abc-8def-123456789abc';
const normal = await render({});
assert.equal(normal.type, CheckoutPage);
assert.equal(normal.props.orderId, '');
const returned = await render({ order });
assert.equal(returned.type, CheckoutPage);
assert.equal(returned.props.orderId, order);
for (const invalid of ['', 'bad', order + '/other', [order, order]]) {
  await assert.rejects(() => render({ order: invalid }), /not-found/);
}
console.log('PASS checkout return: no order remains normal, valid UUID reaches recovery, invalid or repeated order is rejected.');
