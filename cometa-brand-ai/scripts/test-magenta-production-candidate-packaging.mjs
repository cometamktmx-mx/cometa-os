// Offline: verifies review-only candidates remain outside automatic migrations
// and carry exactly the already-reviewed feature bodies, plus fail-closed
// preconditions. This does not contact or validate production.
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join} from 'node:path';

const root='supabase/production-candidates',preview='supabase/preview-only/migrations';
const pairs=[
 ['20261210010000_store_pos_confirmed_quote_candidate.sql','20261208211500_store_pos_confirmed_quote_v1.sql','f83101b89afb20af760effcc3bdb484830afc12aaed1542458f2084d8549d5c2'],
 ['20261210011000_store_carrier_quote_claim_candidate.sql','20261208212000_store_carrier_quote_claim_v1.sql','7707ca8fbde046cabca21c5e5b052101bcf185536310fbfd450ccc31d0decadc'],
 ['20261210012000_store_factory_product_info_candidate.sql','20261208213000_store_factory_product_info_v1.sql','236214d8fb039da9a3c2b65e0da8e025cc03e5cde6d06318a79ccb3b2687fc60']
];
const files=new Set(readdirSync('supabase/migrations'));
for(const [candidate,source,digest] of pairs){
 const original=readFileSync(join(preview,source),'utf8'),sql=readFileSync(join(root,candidate),'utf8');
 assert.equal(createHash('sha256').update(original).digest('hex'),digest,`${source} changed`);
 const body=original.replace(/^begin;\s*/i,'').replace(/\s*commit;\s*$/i,'\n');
 assert.ok(sql.endsWith(body+'commit;\n'),`${candidate} payload differs from the reviewed Preview body`);
 assert.ok(!files.has(candidate),`${candidate} is in the automatic migration sequence`);
 assert.ok(sql.indexOf('PRODUCTION_TARGET_NOT_CONFIRMED')<sql.indexOf('lock table'),`${candidate} must reject a wrong target before taking table locks`);
 assert.ok(sql.indexOf('PRODUCTION_CANDIDATE_NOT_RELEASED')>0 && sql.indexOf('PRODUCTION_CANDIDATE_NOT_RELEASED')<sql.indexOf('lock table'),`${candidate} must remain blocked before any table locks`);
 assert.match(sql,/set local lock_timeout='3s'/);
 assert.match(sql,/PRODUCTION_DEPENDENCY_CHANGED/);
 assert.match(sql,/revoke all on function/i);assert.match(sql,/grant execute on function/i);
}
for(const file of readdirSync(join(root,'rollback'))){
 const sql=readFileSync(join(root,'rollback',file),'utf8');
 assert.ok(!files.has(file));assert.ok(sql.indexOf('PRODUCTION_TARGET_NOT_CONFIRMED')<sql.indexOf('lock table'));
 assert.ok(sql.indexOf('PRODUCTION_CANDIDATE_NOT_RELEASED')>0 && sql.indexOf('PRODUCTION_CANDIDATE_NOT_RELEASED')<sql.indexOf('lock table'));
 assert.doesNotMatch(sql,/\bcascade\b/i);assert.doesNotMatch(sql,/\bdelete\s+from\b/i);
 assert.match(sql,/set local lock_timeout='3s'/);
}
console.log('PASS review-only production candidates: location, immutable Preview bodies, target guards and rollback packaging. No database was contacted.');
