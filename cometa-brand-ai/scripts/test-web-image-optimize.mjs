import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import sharp from 'sharp';

const module = { exports: {} };
const source = ts.transpileModule(fs.readFileSync('src/lib/pos/web-image-optimize.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText;
vm.runInNewContext(source, { module, exports: module.exports, require: name => {
  if (name !== 'sharp') throw Error(name);
  return sharp;
} });
const { optimizeWebImage } = module.exports;
const input = await sharp({ create: { width: 2000, height: 1000, channels: 3, background: { r: 187, g: 21, b: 88 } } }).png().toBuffer();
const savedCopy = Buffer.from(input);
const optimized = await optimizeWebImage(input);
assert.ok(optimized && optimized.length < input.length);
assert.deepEqual(input, savedCopy, 'el archivo original se conserva intacto');
const image = sharp(optimized);
const meta = await image.metadata();
assert.equal(meta.format, 'webp');
assert.equal(meta.width, 1600);
assert.equal(meta.height, 800);
const pixel = await image.extract({ left: 0, top: 0, width: 1, height: 1 }).raw().toBuffer();
assert.deepEqual([...pixel], [187, 21, 88]);
await assert.rejects(() => optimizeWebImage(Buffer.from('not-an-image')));
const tiny = await sharp({ create: { width: 1, height: 1, channels: 3, background: 'red' } }).jpeg().toBuffer();
const result = await optimizeWebImage(tiny);
assert.ok(result === null || result.length < tiny.length);
console.log('PASS copia web acotada, original intacto, píxeles y rechazo de archivo inválido.');

class PosApiError extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code; } }
const routeModule = { exports: {} };
const route = ts.transpileModule(fs.readFileSync('src/app/api/pos/product-images/route.ts', 'utf8') + '\nexport { boundedWebForm };', {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
vm.runInNewContext(route, { module: routeModule, exports: routeModule.exports, Uint8Array, Request, File, process, require: name => {
  if (name === '@/lib/pos/server') return { PosApiError };
  if (name === 'node:crypto') return { randomUUID: () => 'unused' };
  return {};
} });
const form = new FormData();
form.set('file', new File([input], 'original.png', { type: 'image/png' }));
const parsed = await routeModule.exports.boundedWebForm(new Request('https://local.invalid', { method: 'POST', body: form }));
assert.equal(parsed.get('file').size, input.length);
await assert.rejects(() => routeModule.exports.boundedWebForm(new Request('https://local.invalid', {
  method: 'POST', headers: { 'content-type': 'multipart/form-data; boundary=x' }, body: Buffer.alloc(5 * 1024 * 1024 + 65537),
})), error => error.status === 413);
console.log('PASS límite de formulario web incluso sin Content-Length.');
