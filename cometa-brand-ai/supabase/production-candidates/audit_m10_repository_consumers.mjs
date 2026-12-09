// Read-only source inventory for the M10 review. It does not connect to a DB,
// inspect environment files, follow symlinks, modify files or assert safety.
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve, relative, extname, sep } from 'node:path';

const root = process.cwd();
const roots = ['supabase/migrations', 'supabase/preview-only/migrations', 'supabase/functions', 'apps/magenta-storefront', 'src', 'packages'];
const extensions = new Set(['.sql','.ts','.tsx','.js','.mjs','.cjs']);
const skipped = new Set(['node_modules','.next','.git','.vercel','dist','build','coverage']);
const targets = /\b(store_settings|store_web_location_m10|store_cart_m6|brand_storefront_cards_m3|brand_storefront_catalog_m4|brand_storefront_product_m5|brand_storefront_bag_validate_m5)\b/ig;
const dynamicSql = /\bexecute\s+(?!on\b|function\b|procedure\b)/ig;
const dynamicRpc = /\.rpc\s*\((?!\s*['"`])\s*\S/ig;
const findings = [], dynamicSqlFiles = [], dynamicRpcFiles = [], failures = [];

function walk(relativePath) {
  const path = resolve(root, relativePath);
  let stat;
  try { stat=lstatSync(path); } catch (e) { if(e?.code==='ENOENT' && relativePath==='supabase/functions') return; failures.push(relativePath); return; }
  if (stat.isSymbolicLink()) return;
  if (stat.isDirectory()) {
    if (skipped.has(relativePath.split(sep).at(-1))) return;
    for (const name of readdirSync(path).sort()) walk(relativePath+'/'+name);
    return;
  }
  if (!stat.isFile() || !extensions.has(extname(path).toLowerCase())) return;
  if (stat.size>3_000_000) { failures.push(relativePath); return; }
  const content=readFileSync(path,'utf8'), lines=content.split('\n'), hits=[];
  for(let index=0;index<lines.length;index++){
    const names=[...new Set([...lines[index].matchAll(targets)].map(match=>match[0].toLowerCase()))];
    if(names.length) hits.push({line:index+1,names});
  }
  if(hits.length) findings.push({path:relative(root,path).split(sep).join('/'),sha256:createHash('sha256').update(content).digest('hex'),hits});
  if(extname(path).toLowerCase()==='.sql' && dynamicSql.test(content)) dynamicSqlFiles.push(relativePath);
  dynamicSql.lastIndex=0;
  if(extname(path).toLowerCase()!=='.sql' && dynamicRpc.test(content)) dynamicRpcFiles.push(relativePath);
  dynamicRpc.lastIndex=0;
}
for(const path of roots) walk(path);
const report={roots,referenceFiles:findings.length,dynamicSqlFiles,dynamicRpcFiles,failures,findings,
  limitations:['Static lexical matches only: comments, grants and old migrations can match.',
    'String construction, indirect calls, functions outside scanned roots, database objects, views, role inheritance and runtime callers are not resolved.',
    'No production data or schema is accessed; an empty result cannot prove absence of dependencies.']};
console.log(JSON.stringify(report,null,2));
if(failures.length) process.exitCode=1;
