// Generate explicit Preview-only, ledger-atomic installation and retirement.
// No database connection. Do not edit already-applied migration files.
// Usage: node <this-script> /private/tmp/empty-directory
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {dirname,isAbsolute,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'../../..');
const output=process.argv[2];
if(!output||!isAbsolute(output)||!(output.startsWith('/private/tmp/')||output.startsWith('/tmp/')))throw Error('EXPECTED_PRIVATE_TEMP_DIR');
const specs=[
 ['supabase/preview-only/migrations/20261208224500_preview_test_cluster_guard_m9.sql','14a6176de000860968c8bfe5b5e21a7295b953dc30005780f65b80da8c427120','20261208224500','preview_test_cluster_guard_m9','cluster_guard_apply_atomic.sql'],
 ['supabase/preview-only/rollback/20261208224600_preview_test_activate_m9_revert.sql','05acb1091bd4d11584a7eb67412a6c410246c545bd1952367cad8309cdf0b505','20261208224600','preview_test_activate_m9_revert','cluster_guard_retire_atomic.sql'],
];
for(const [relative,expected,version,name,filename] of specs){
 const source=readFileSync(join(root,relative),'utf8');
 if(createHash('sha256').update(source).digest('hex')!==expected)throw Error('UNEXPECTED_SOURCE_HASH');
 if(source.includes('$magenta_migration_source$')||!/\bbegin;/i.test(source)||!/\bcommit;\s*$/i.test(source))throw Error('UNEXPECTED_SOURCE_SHAPE');
 const entry=`\ninsert into supabase_migrations.schema_migrations(version, statements, name, created_by) values ('${version}', array[$magenta_migration_source$${source}$magenta_migration_source$], '${name}', 'magenta-preview-test');\n`;
 // A replacement string interprets $$ / $& / $' in the SQL source. Use a
 // callback so the ledger contains the exact reviewed bytes, including $$.
 const wrapped=source.replace(/\bcommit;\s*$/i,()=>entry+'commit;\n');
 writeFileSync(join(output,filename),wrapped,{mode:0o600,flag:'wx'});
 console.log(`${version} SHA256=${createHash('sha256').update(wrapped).digest('hex')}`);
}
