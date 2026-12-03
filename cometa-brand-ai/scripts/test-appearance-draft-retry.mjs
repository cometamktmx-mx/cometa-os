// Exercise the actual hook with a deterministic hook runner and fake transport.
// No browser, listener, account, network or real data is used.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source = ts.transpileModule(fs.readFileSync('src/app/brand/[brandSlug]/pos/online-store/appearance/use-appearance-draft.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const response = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const fixture = { ok: true, revision: 1, draft: { name: 'Fixture', sections: [] }, publishedRevision: 1, products: [], service: 'enabled', mediaBase: '/' };

function mount(responses) {
  const slots = [], calls = []; let cursor = 0, effects = [], view;
  const same = (a, b) => a && b && a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
  const hooks = {
    useState(initial) { const i = cursor++; if (!slots[i]) slots[i] = { value: initial }; return [slots[i].value, value => { slots[i].value = typeof value === 'function' ? value(slots[i].value) : value; }]; },
    useRef(initial) { const i = cursor++; if (!slots[i]) slots[i] = { current: initial }; return slots[i]; },
    useCallback(fn, deps) { const i = cursor++; if (!slots[i] || !same(slots[i].deps, deps)) slots[i] = { deps, fn }; return slots[i].fn; },
    useEffect(fn, deps) { const i = cursor++, old = slots[i]; if (!old || !same(old.deps, deps)) { slots[i] = { deps }; effects.push(() => { old?.cleanup?.(); slots[i].cleanup = fn(); }); } },
  };
  const transport = async (url, init) => { calls.push({ url, method: init?.method ?? 'GET' }); const next = responses.shift(); assert.ok(next, 'unexpected request'); return next; };
  const module = { exports: {} };
  vm.runInNewContext(source, { module, exports: module.exports, setTimeout: () => 1, clearTimeout: () => {}, window: { addEventListener() {}, removeEventListener() {} }, require: name => {
    if (name === 'react') return hooks;
    if (name === '@/lib/pos/client-transport') return { usePosFetch: () => transport };
    if (name.endsWith('/config-version')) return { upgradeAppearance: value => value };
    throw Error(`unexpected import ${name}`);
  } });
  return {
    render() { cursor = 0; effects = []; view = module.exports.useAppearanceDraft('magenta-preview'); for (const effect of effects) effect(); return view; },
    get calls() { return calls; },
  };
}
const flush = () => new Promise(resolve => setImmediate(resolve));

const first = mount([response(503, { ok: false, code: 'POS_WEB_LOOKUP_FAILED', error: 'PRIVATE DETAIL MUST NOT APPEAR' }), response(200, fixture)]);
first.render(); await flush();
let view = first.render();
assert.equal(view.record, null);
assert.match(view.error, /No se pudo consultar Apariencia/);
assert.doesNotMatch(view.error, /PRIVATE DETAIL/);
await view.recover(); view = first.render();
assert.equal(view.record?.draft.name, 'Fixture');
assert.equal(view.error, '');
assert.equal(view.status, 'Borrador guardado');
assert.equal(view.pending, false);
assert.deepEqual(first.calls.map(call => call.method), ['GET', 'GET']);

const conflict = mount([response(200, fixture), response(200, { ...fixture, revision: 2, draft: { ...fixture.draft, name: 'Servidor' } })]);
conflict.render(); await flush(); view = conflict.render();
view.change({ ...view.record.draft, name: 'Edición local' }); view = conflict.render();
await view.recover(); view = conflict.render();
assert.equal(view.record.draft.name, 'Edición local');
assert.equal(view.conflict?.revision, 2);
view.resolve(true); view = conflict.render();
assert.equal(view.record.draft.name, 'Edición local');
assert.equal(view.record.revision, 2);
assert.equal(view.pending, true);
assert.deepEqual(conflict.calls.map(call => call.method), ['GET', 'GET']);

for (const [status, code, expected] of [
  [401, 'POS_STAFF_SESSION_REQUIRED', /operador.*PIN/], [401, 'POS_UNAUTHORIZED', /Inicia sesión/],
  [403, 'POS_WEB_DENIED', /administradora/], [403, 'POS_STAFF_PERMISSION_REQUIRED', /operador.*permiso/],
  [503, 'MAGENTA_PREVIEW_NOT_CONFIGURED', /aislamiento/], [503, 'MAGENTA_PREVIEW_API_DISABLED', /bloqueó/],
]) {
  const instance = mount([response(status, { ok: false, code, error: 'PRIVATE DETAIL MUST NOT APPEAR' })]);
  instance.render(); await flush(); const state = instance.render();
  assert.match(state.error, expected); assert.doesNotMatch(state.error, /PRIVATE DETAIL/);
}
console.log('PASS Appearance hook: first GET failure then successful retry installs the draft, preserves concurrent edits and reports safe actionable errors.');
