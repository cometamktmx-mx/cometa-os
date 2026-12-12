// Real route code with synthetic authentication/DB; no real credentials, cookies or I/O.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

let user={id:'user-fixture'},authError=null,hasStaffToken=true,dbError=null,signoutError=null;
let cleared=0,signouts=[],queries=[];
const fakeHash='fixture-hash-only';
const admin={from:table=>({update:payload=>({eq:(field,value)=>({eq:async(field2,value2)=>{
 queries.push({table,payload,filters:[[field,value],[field2,value2]]});return {error:dbError};
}})})})};
class PosApiError extends Error {constructor(status,code,message){super(message);this.status=status;this.code=code;}}
const dependencies={
 '@/lib/supabase/server':{createClient:async()=>({auth:{getUser:async()=>({data:{user},error:authError}),signOut:async options=>{signouts.push(options);return {error:signoutError};}}})},
 '@/lib/pos/device-server':{clearPosSessionCookies:async()=>{cleared++;}},
 '@/lib/pos/server':{getAdminClient:()=>admin,ok:value=>({ok:true,value}),PosApiError,handlePosError:error=>({ok:false,status:error.status,code:error.code})},
 'next/headers':{cookies:async()=>({get:()=>hasStaffToken?{value:'synthetic-only'}:undefined})},
 'node:crypto':{createHash:()=>({update:()=>({digest:()=>fakeHash})})},
};
const module={exports:{}};
const js=ts.transpileModule(fs.readFileSync('src/app/api/pos/session/route.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
vm.runInNewContext(js,{module,exports:module.exports,Date,Error,require:name=>{assert.ok(name in dependencies,name);return dependencies[name];}});
const route=module.exports;
// No valid host identity: no privileged database write or provider sign-out.
user=null;assert.equal((await route.DELETE()).ok,true);assert.equal(cleared,1);assert.equal(queries.length,0);assert.equal(signouts.length,0);
// An authenticated user can revoke only the matching host user + token hash.
user={id:'user-fixture'};assert.equal((await route.DELETE()).ok,true);assert.equal(cleared,2);assert.equal(queries.length,1);
assert.equal(queries[0].table,'pos_staff_sessions');assert.equal(queries[0].filters[0][0],'host_user_id');assert.equal(queries[0].filters[0][1],'user-fixture');
assert.equal(queries[0].filters[1][0],'token_hash');assert.equal(queries[0].filters[1][1],fakeHash);assert.equal(signouts[0].scope,'local');
// No staff token still permits the current account's local sign-out.
hasStaffToken=false;assert.equal((await route.DELETE()).ok,true);assert.equal(queries.length,1);assert.equal(signouts.length,2);
// Failure to revoke the staff session is not reported as successful logout.
hasStaffToken=true;dbError={code:'fixture'};const result=await route.DELETE();assert.equal(result.ok,false);assert.equal(result.code,'POS_STAFF_SESSION_REVOKE_FAILED');assert.equal(signouts.length,2);
console.log('PASS Preview logout handler: own user/hash scoping, unauthenticated and failure states; synthetic dependencies only.');
