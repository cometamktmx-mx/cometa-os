import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';

// Migration bytes were reviewed before the directory move; preserving their
// hashes also preserves the preflight and synthetic-test evidence.
const candidates={
 '20261208211000_preview_pos_quote_dependencies_v1.sql':'d30bc75c37aa9b3bf4c0e353850a0fbc3aaccc48b85cfe88ddc172534f21c90b',
 '20261208211500_store_pos_confirmed_quote_v1.sql':'f83101b89afb20af760effcc3bdb484830afc12aaed1542458f2084d8549d5c2',
 '20261208212000_store_carrier_quote_claim_v1.sql':'7707ca8fbde046cabca21c5e5b052101bcf185536310fbfd450ccc31d0decadc',
 '20261208213000_store_factory_product_info_v1.sql':'236214d8fb039da9a3c2b65e0da8e025cc03e5cde6d06318a79ccb3b2687fc60',
 '20261208223000_preview_test_activate_m9.sql':'2150bb1bd3f2eb1dadbd10c2723766380976906438df6be227e0f59ac76dfae8',
 '20261208224500_preview_test_cluster_guard_m9.sql':'14a6176de000860968c8bfe5b5e21a7295b953dc30005780f65b80da8c427120',
};
const applied={
 '20261208031500_store_carrier_quote_context_v1.sql':'97780eedc27240cc0aedf8747f77c86e10b4074a728d97a5c9023d00deab29b6',
 '20261208041219_store_online_finance_v1.sql':'71abc5c8b662579af19bd0d061790af12e261e373a024c9cb6d996f1a9ff4e40',
 '20261208042421_store_online_finance_dates_v1.sql':'094eee4bf8b4737c29b814ccc0384e7295178caa40407ad6d0ed17557eceb8d2',
};
const standard='supabase/migrations',preview='supabase/preview-only/migrations';
const regularEntries=new Set(readdirSync(standard));
const sha=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
for(const [name,digest] of Object.entries(candidates)){
 assert.ok(!regularEntries.has(name),`${name} must not be in the standard migration sequence`);
 assert.equal(sha(join(preview,name)),digest,`${name} bytes changed`);
}
for(const [name,digest] of Object.entries(applied)){
 assert.ok(regularEntries.has(name),`${name} must remain in its recorded location`);
 assert.equal(sha(join(standard,name)),digest,`${name} applied bytes changed`);
}
const confirmedTest=readFileSync('scripts/test-store-pos-confirmed-local.mjs','utf8');
assert.match(confirmedTest,/supabase\/preview-only\/migrations\/20261208211500_store_pos_confirmed_quote_v1\.sql/);
assert.match(confirmedTest,/supabase\/preview-only\/migrations\/20261208213000_store_factory_product_info_v1\.sql/);
const carrierTest=readFileSync('supabase/tests/store_carrier_quote_context_v1/run.sh','utf8');
assert.match(carrierTest,/supabase\/preview-only\/migrations\/20261208212000_store_carrier_quote_claim_v1\.sql/);
const setup=readFileSync('supabase/preview-only/fixtures/magenta_factory_rules_synthetic_setup.sql','utf8');
const cleanup=readFileSync('supabase/preview-only/fixtures/magenta_factory_rules_synthetic_cleanup.sql','utf8');
const expected=sql=>sql.match(/expected:=jsonb_build_object\([\s\S]*?\);/)?.[0];
assert.ok(expected(setup));assert.equal(expected(cleanup),expected(setup),'setup and cleanup must compare the identical full-row fixture');
for(const sql of [setup,cleanup]){
 assert.match(sql,/PREVIEW_TARGET_NOT_CONFIRMED/);assert.match(sql,/slug='magenta-preview'/);
 assert.match(sql,/FIXTURE SYNTHETIC MAGENTA PREVIEW - NOT A STORE POLICY/);
}
assert.match(setup,/FIXTURE_RULE_ALREADY_EXISTS/);assert.match(setup,/'per_piece_discount',10\.00/);
assert.match(cleanup,/FIXTURE_CHECKOUT_STILL_ENABLED/);assert.match(cleanup,/FIXTURE_PENDING_ORDER/);
assert.match(cleanup,/to_jsonb\(r\)=expected/);assert.match(cleanup,/FIXTURE_RULE_CHANGED_OR_ABSENT/);
console.log('PASS Preview migration packaging: six candidates isolated, reviewed bytes unchanged, applied migrations preserved and fixture preconditions/cleanup aligned. SQL fixture was not executed.');
