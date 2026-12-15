// Exercise the real staff handlers with synthetic requests and no external I/O.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

let preview = true, active = [], mode = 'RETAIL', calls = [], saved;
class PosApiError extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code; } }
const context = { brand: { slug: 'magenta-preview' }, user: { userId: 'fixture' }, admin: {
  from() { calls.push('read'); return { select() { return { eq() { return { eq: async () => ({ data: active }), order: async () => ({ data: active }) }; } }; } }; },
  async rpc(name, args) { calls.push(name); saved = args; return { data: { id: 'fixture', name: 'Test', role: 'ADMIN', active: true } }; },
} };
const deps = {
  '@/lib/pos/server': {
    getBrandSlugFromUrl: req => new URL(req.url).searchParams.get('brandSlug'),
    handlePosError: error => ({ status: error.status || 500, code: error.code }),
    ok: (body, status = 200) => ({ status, body }), PosApiError,
    readJsonBody: req => req.json(), requiredText: v => v, uuidValue: v => v || null,
    requirePosContext: async () => { calls.push('context'); return context; },
  },
  '@/lib/pos/staff-server': {
    canManagePosStaff: () => true, getStaffSession: async () => ({ id: 'fixture', staff: { role: 'ADMIN' } }),
    getPosMode: async () => mode, hashStaffPin: async () => { calls.push('hash'); return 'fixture-hash'; },
  },
  '@/lib/pos/retail-permissions': { retailPermissions: () => ['STAFF'], RETAIL_DEFAULTS: { ADMIN: ['SELL', 'STAFF', 'SETTINGS'] }, RETAIL_PERMISSIONS: { SELL: '', STAFF: '', SETTINGS: '' } },
  '@/lib/pos/staff-shared': { isPosStaffRole: role => role === 'ADMIN', staffHasRole: (staff, role) => staff.role === role },
  '@/lib/pos/access': { requirePosCommercialAccess: async () => {} },
  '@/lib/comu/magenta-preview-isolation': { isMagentaLaunchPreview: () => preview },
};
const exports = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/app/api/pos/staff/route.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
  { exports, require: name => { assert.ok(Object.hasOwn(deps, name), name); return deps[name]; } });
const post = brandSlug => exports.POST(new Request('https://fixture.invalid/api/pos/staff', { method: 'POST', body: JSON.stringify({ brandSlug, name: 'Test', role: 'ADMIN', retailRole: 'ADMIN', pin: '1234', pinConfirm: '1234', permissions: ['SELL', 'STAFF', 'SETTINGS'] }) }));
const get = brandSlug => exports.GET(new Request(`https://fixture.invalid/api/pos/staff?brandSlug=${brandSlug}`));

for (const action of [() => post('other'), () => get('other')]) {
  calls = []; const result = await action(); assert.equal(result.code, 'MAGENTA_PREVIEW_BRAND_FORBIDDEN'); assert.equal(calls.length, 0);
}
active = []; calls = []; saved = undefined;
assert.equal((await post('magenta-preview')).status, 201);
assert.equal(saved.p_brand, 'magenta-preview');
assert.deepEqual(Array.from(saved.p_fields.retail_permissions), ['STAFF', 'SETTINGS']);
assert.equal(saved.p_fields.pin_hash, 'fixture-hash');
for (const row of [{ role: 'ADMIN', retail_permissions: ['STAFF', 'SETTINGS'] }, { role: 'CASHIER', retail_permissions: ['SELL'] }]) {
  active = [row]; calls = []; saved = undefined;
  const result = await post('magenta-preview'); assert.equal(result.code, 'MAGENTA_PREVIEW_BOOTSTRAP_ONLY');
  assert.ok(!calls.includes('hash')); assert.equal(saved, undefined);
}
active = []; mode = 'RESTAURANT'; calls = [];
assert.equal((await post('magenta-preview')).code, 'MAGENTA_PREVIEW_RETAIL_REQUIRED');
assert.ok(!calls.includes('hash'));
preview = false; mode = 'RETAIL'; active = [{ role: 'ADMIN', retail_permissions: ['STAFF', 'SETTINGS'] }]; saved = undefined;
assert.equal((await post('other')).status, 201);
assert.deepEqual(Array.from(saved.p_fields.retail_permissions), ['SELL', 'STAFF', 'SETTINGS']);
console.log('PASS Preview staff bootstrap: test brand only, first operator only, least privilege, other environments unchanged');
