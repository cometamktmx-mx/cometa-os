// The appearance GET and PATCH both use the same parser. Editing an unrelated
// field must not strip whitespace or newlines from saved user content.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url), cache = new Map();
function load(name) {
  if (cache.has(name)) return cache.get(name);
  const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(`packages/own-storefront/${name}.ts`, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(code, { module, exports: module.exports, URL, URLSearchParams,
    require: path => path.startsWith('./') ? load(path.slice(2)) : require(path) });
  cache.set(name, module.exports);
  return module.exports;
}
const { emptyAppearance, emptyEntry, parseAppearance } = load('contract');
const { defaultCatalog } = load('catalog-contract');
const { defaultProduct } = load('product-contract');
const { defaultFooterDesign } = load('design-contract');
const text = '  Primera línea\nSegunda línea  \n';
const original = {
  ...emptyAppearance(), name: text, announcement: text, footer: text,
  entranceText: ' Entra ', navigation: [{ title: text, url: '/catalogo' }],
  bag: { title: text, description: text, emptyText: text, continueText: text, summaryTitle: text },
  buttonLabels: { hero: text },
  catalog: { ...defaultCatalog(), title: text, description: text },
  product: { ...defaultProduct(), buyText: text, guideText: text, relatedText: text },
  footerDesign: { ...defaultFooterDesign(), wordmarkText: text, contact: text,
    columns: [{ title: text, links: [{ title: text, url: '/catalogo' }] }], social: [{ title: text, url: 'https://example.test' }] },
  sections: emptyAppearance().sections.map(section => section.kind === 'hero'
    ? { ...section, title: text, text, buttonLabel: text, entries: [{ ...emptyEntry(), title: text, text }] }
    : section),
};
const fromGet = parseAppearance(original, 'brand');
// This represents a separate user's ordinary edit before PATCH validation.
const fromPatch = parseAppearance({ ...fromGet, motion: !fromGet.motion }, 'brand');
const expected = { ...original, motion: !original.motion };
assert.deepEqual(JSON.parse(JSON.stringify(fromPatch)), JSON.parse(JSON.stringify(expected)));
assert.throws(() => parseAppearance({ ...original, footer: 'x'.repeat(2001) }, 'brand'));
assert.throws(() => parseAppearance({ ...original, product: { ...original.product, buyText: '  \n ' } }, 'brand'));
assert.throws(() => parseAppearance({ ...original, navigation: [{ title: text, url: 'javascript:alert(1)' }] }, 'brand'));
assert.throws(() => parseAppearance({ ...original, sections: original.sections.map(s => s.kind === 'hero' ? { ...s, image: 'other/web/private.jpg' } : s) }, 'brand'));
assert.throws(() => parseAppearance({ ...original, catalog: { ...original.catalog, banner: 'other/web/private.jpg' } }, 'brand'));
assert.throws(() => parseAppearance({ ...original, footerDesign: { ...original.footerDesign, social: [{ title: text, url: 'https://name:password@example.test' }] } }, 'brand'));
console.log('PASS appearance GET/PATCH roundtrip preserves unrelated user text; bounds and URL/media isolation stay enforced.');
