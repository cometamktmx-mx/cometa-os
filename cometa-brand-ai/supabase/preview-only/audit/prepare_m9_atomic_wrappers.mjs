// Prepare reviewed Preview-only SQL wrappers. Never run them against production.
// Usage: node supabase/preview-only/audit/prepare_m9_atomic_wrappers.mjs /private/tmp/empty-dir
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'../../..');
const output=process.argv[2];
if(!output || !isAbsolute(output) || !(output.startsWith('/private/tmp/') || output.startsWith('/tmp/'))) throw Error('EXPECTED_PRIVATE_TEMP_DIR');
const specs=[
 ['supabase/preview-only/migrations/20261208223000_preview_test_activate_m9.sql','2150bb1bd3f2eb1dadbd10c2723766380976906438df6be227e0f59ac76dfae8','20261208223000','preview_test_activate_m9','magenta_m9_apply_atomic.sql'],
 ['supabase/preview-only/rollback/20261208223100_preview_test_activate_m9_revert.sql','05acb1091bd4d11584a7eb67412a6c410246c545bd1952367cad8309cdf0b505','20261208223100','preview_test_activate_m9_revert','magenta_m9_revert_atomic.sql'],
];
for(const [relative,expected,version,name,filename] of specs){
 const source=readFileSync(join(root,relative),'utf8');
 if(createHash('sha256').update(source).digest('hex')!==expected)throw Error('UNEXPECTED_SOURCE_HASH');
 if(source.includes('$magenta_migration_source$'))throw Error('DELIMITER_COLLISION');
 if(!/\bcommit;\s*$/i.test(source)||!/\bbegin;/i.test(source))throw Error('UNEXPECTED_TRANSACTION');
 const entry=`\ninsert into supabase_migrations.schema_migrations(version, statements, name, created_by) values ('${version}', array[$magenta_migration_source$${source}$magenta_migration_source$], '${name}', 'magenta-preview-test');\n`;
 // A string replacement interprets $$ in the SQL as a single dollar sign.
 // Use a callback so the ledger stores the exact reviewed migration bytes.
 const wrapped=source.replace(/\bcommit;\s*$/i,()=>entry+'commit;\n');
 writeFileSync(join(output,filename),wrapped,{mode:0o600,flag:'wx'});
 console.log(version+' SHA256='+createHash('sha256').update(wrapped).digest('hex'));
}
