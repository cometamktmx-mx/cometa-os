import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import assert from 'node:assert/strict';

let existing = null, lookupError = null, rpcError = null, allowed = true;
let calls = 0, lastDocument, copyCount = 0, nextId = 0;
let product = { image_url: null, configuration: {}, description: '' };
let variants = [{ id: '11111111-1111-1111-1111-111111111111', name: 'unica', attributes: {}, image_url: null }];
const query = { select() { return this; }, eq() { return this; }, async maybeSingle() { return { data: existing, error: lookupError }; } };
const context = {
  brand: { id: 'brand', slug: 'fixture' }, user: { userId: 'actor' },
  admin: {
    from: table => table === 'pos_product_web_content' ? query : {
      select() { return this; }, eq() { return this; },
      single: async () => ({ data: product, error: null }),
      order: async () => ({ data: variants, error: null }),
    },
    storage: { from: () => ({
      getPublicUrl: () => ({ data: { publicUrl: 'https://assets.test/' } }),
      copy: async () => { copyCount++; return { error: null }; },
    }) },
    rpc: async (name, args) => {
      assert.equal(name, 'pos_save_product_web_m2');
      assert.equal(args.p_revision, 0); assert.equal(args.p_publish, true); assert.equal(args.p_brand_slug, 'fixture');
      lastDocument = args.p_document; calls++; return { error: rpcError };
    },
  },
};
const module = { exports: {} };
const source = fs.readFileSync(new URL('../src/lib/pos/product-initial-web.ts', import.meta.url), 'utf8');
const contract = { exports: {} };
const contractSource = fs.readFileSync(new URL('../src/lib/pos/product-web-contract.ts', import.meta.url), 'utf8');
vm.runInNewContext(ts.transpileModule(contractSource, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { module: contract, exports: contract.exports });
vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
  module, exports: module.exports,
  require: n => n === 'server-only' ? {} : n === './product-web' ? { assertWebAdministrator: () => { if (!allowed) throw Error('DENIED'); } } : n === './product-web-contract' ? contract.exports : n === 'node:crypto' ? { randomUUID: () => `22222222-2222-4222-8222-${String(++nextId).padStart(12, '0')}` } : null,
});
const run = () => module.exports.publishInitialProductWeb(context, '66666666-6666-4666-8666-666666666666');
const photo = n => `https://assets.test/fixture/web/33333333-3333-3333-3333-333333333333/${String(n).padStart(8, '0')}-5555-4555-8555-555555555555.png`;
const path = url => url.replace('https://assets.test/', '');
const data = value => JSON.parse(JSON.stringify(value));
const idA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const idB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const idC = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

await run(); assert.equal(calls, 1);
existing = { revision: 2 }; await run(); assert.equal(calls, 1);
existing = null; rpcError = { message: 'POS_WEB_CONFLICT' }; await run(); assert.equal(calls, 2);
rpcError = { message: 'POS_WEB_SERVICE_DISABLED' }; await assert.rejects(run);
rpcError = null; lookupError = {}; await assert.rejects(run); lookupError = null; allowed = false;
const before = calls; await assert.rejects(run); assert.equal(calls, before);
console.log('PASS initial publication: authorization, revision zero, conflict and errors.');

allowed = true;
product = { image_url: 'https://assets.test/fixture/33333333-3333-3333-3333-333333333333/44444444-4444-4444-4444-444444444444.png', configuration: { initialWebPhotos: [photo(5), 'https://foreign.test/photo.jpg'] }, description: 'Real description' };
await run(); assert.equal(copyCount, 1); assert.equal(lastDocument.colors[0].photos.length, 2); assert.equal(lastDocument.colors[0].name, ''); assert.equal(lastDocument.colors[0].variantIds.length, 1); assert.equal(lastDocument.details[0].content, 'Real description');
product.image_url = 'https://assets.test/foreign/33333333-3333-3333-3333-333333333333/44444444-4444-4444-4444-444444444444.png'; product.configuration = {};
await run(); assert.equal(lastDocument.colors[0].photos.length, 0); assert.equal(copyCount, 1);
product.image_url = 'https://assets.test/fixture/%ZZ'; await run(); assert.equal(lastDocument.colors[0].photos.length, 0);
console.log('PASS own media, frozen legacy photo, foreign or malformed media rejected.');

product = { image_url: photo(1), configuration: { initialWebPhotos: [photo(2)] }, description: '' };
variants = [
  { id: idA, name: 'Baby Gum S', attributes: { Color: 'Baby Gum', size: 'S' }, image_url: photo(3) },
  { id: idB, name: 'Baby Gum M', attributes: { color: 'Baby Gum', size: 'M' }, image_url: photo(3) },
  { id: idC, name: 'Petróleo S', attributes: { colour: 'Petróleo', size: 'S' }, image_url: photo(4) },
];
await run();
assert.equal(lastDocument.colors.length, 2);
const baby = lastDocument.colors.find(c => c.name === 'Baby Gum');
const petrol = lastDocument.colors.find(c => c.name === 'Petróleo');
assert.deepEqual(data(baby.variantIds), [idA, idB]); assert.deepEqual(data(petrol.variantIds), [idC]);
assert.deepEqual(data(baby.photos), [{ path: path(photo(3)), alt: '' }]);
assert.deepEqual(data(petrol.photos), [{ path: path(photo(4)), alt: '' }]);
assert.equal(baby.hex, ''); assert.equal(petrol.hex, ''); assert.equal(baby.swatchPath, '');
assert.notEqual(baby.id, petrol.id);

variants[2].image_url = photo(3); await run();
assert.equal(lastDocument.colors[0].photos.length, 0); assert.equal(lastDocument.colors[1].photos.length, 0);
assert.deepEqual(data(lastDocument.colors.map(c => c.variantIds)), [[idA, idB], [idC]]);

// Ambiguous, unnamed variants keep all IDs but do not inherit unrelated photos.
variants = [
  { id: idA, name: 'S', attributes: { size: 'S' }, image_url: photo(3) },
  { id: idB, name: 'M', attributes: { size: 'M' }, image_url: photo(4) },
];
await run(); assert.equal(lastDocument.colors.length, 1); assert.deepEqual(data(lastDocument.colors[0].variantIds), [idA, idB]); assert.equal(lastDocument.colors[0].photos.length, 0);
variants[1].image_url = photo(3); await run(); assert.deepEqual(data(lastDocument.colors[0].photos), [{ path: path(photo(3)), alt: '' }]);

// A contradictory pair of color attributes cannot silently select either value.
variants = [{ id: idA, name: 'unica', attributes: { color: 'Baby Gum', Colour: 'Petróleo' }, image_url: null }];
await run(); assert.equal(lastDocument.colors[0].name, ''); assert.equal(lastDocument.colors[0].hex, '');
console.log('PASS separate color groups, size IDs, ambiguous/shared photos, unknown tone and conflicting attributes.');
