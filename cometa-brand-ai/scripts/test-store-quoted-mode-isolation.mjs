// Pure TypeScript capability check with synthetic identities; no network or SQL.
import fs from 'node:fs';import vm from 'node:vm';import ts from 'typescript';import assert from 'node:assert/strict';
const source=fs.readFileSync('src/lib/pos/quoted-shipping-capability.ts','utf8');
const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const m={exports:{}};vm.runInNewContext(code,{module:m,exports:m.exports});const {readShippingMode}=m.exports;
const preview={id:'e3e98412-4ece-4cea-bd92-377ebc68a4e7',slug:'magenta-preview'},production={id:'70880b54-b6fe-4775-bb39-c9ff19c47c39',slug:'magenta-fitwear'};
const noRead=()=>{throw Error('must not query');};
assert.equal(await readShippingMode({id:'11111111-1111-4111-8111-111111111111',slug:'otra-marca'},noRead),'LEGACY');
for(const brand of [preview,production]){
 assert.equal(await readShippingMode({...brand,slug:'renamed'},noRead),'UNAVAILABLE');
 assert.equal(await readShippingMode({...brand,id:'11111111-1111-4111-8111-111111111111'},()=>Promise.resolve({data:{shippingCapability:{brandId:'11111111-1111-4111-8111-111111111111',mode:'QUOTED'}},error:null})),'UNAVAILABLE');
 for(const result of [{data:null,error:null},{data:{},error:null},{data:{shippingCapability:{brandId:brand.id,mode:'LEGACY'}},error:null},{data:{shippingCapability:{brandId:'foreign',mode:'QUOTED'}},error:null},{data:{shippingCapability:{brandId:brand.id,mode:'QUOTED'}},error:{message:'unavailable'}}])assert.equal(await readShippingMode(brand,()=>Promise.resolve(result)),'UNAVAILABLE');
 assert.equal(await readShippingMode(brand,()=>Promise.reject(Error('unavailable'))),'UNAVAILABLE');
 assert.equal(await readShippingMode(brand,()=>Promise.resolve({data:{shippingCapability:{brandId:brand.id,mode:'QUOTED'}},error:null})),'QUOTED');
}
console.log('PASS quoted capability: exact brand identity, unavailable guard fails closed, unrelated brand retains legacy; synthetic RPC.');
