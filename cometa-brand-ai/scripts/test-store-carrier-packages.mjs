import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";

function load(file,deps={}){const loaded={exports:{}};vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,"utf8"),{
 compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,
 {module:loaded,exports:loaded.exports,require:name=>{assert.ok(name in deps,name);return deps[name];}});return loaded.exports;}
const products=load("packages/own-storefront/product-contract.ts");
const {carrierPackages}=load("apps/magenta-storefront/lib/carrier-packages.ts",{
 "server-only":{},"../../../packages/own-storefront/product-contract":products,
});
const p1="11111111-1111-4111-8111-111111111111",p2="22222222-2222-4222-8222-222222222222";
const v1="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",v2="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",v3="cccccccc-cccc-4ccc-8ccc-cccccccccccc";
// Synthetic measures are fixtures only, never defaults or production data.
const profile={productId:p1,maxPieces:3,unitWeightGrams:250,packagingWeightGrams:100,lengthMm:300,widthMm:200,heightMm:100};
const context={packingMode:"per-product",origin:{countryCode:"MX",postalCode:"00000",state:"Estado",city:"Ciudad",district:"Colonia"},profiles:[profile,{...profile,productId:p2}]};
const lines=[{productId:p1,variantId:v1,quantity:2},{productId:p1,variantId:v2,quantity:2},{productId:p2,variantId:v3,quantity:1}];
const result=carrierPackages(context,lines);
assert.equal(result.parcels.length,3);
assert.deepEqual(JSON.parse(JSON.stringify(result.parcels)),[
 {weightKg:.85,lengthCm:30,widthCm:20,heightCm:10},
 {weightKg:.35,lengthCm:30,widthCm:20,heightCm:10},
 {weightKg:.35,lengthCm:30,widthCm:20,heightCm:10},
]);
assert.equal(result.origin.area_level3,"Colonia");
for(const bad of [
 {...context,packingMode:undefined},{...context,profiles:[]},
 {...context,profiles:[{...profile,unitWeightGrams:0}]},
 {...context,profiles:[profile,profile]},
 {...context,origin:{...context.origin,district:""}},
])assert.throws(()=>carrierPackages(bad,lines),/STORE_CARRIER_CONTEXT_UNAVAILABLE/);
assert.throws(()=>carrierPackages(context,[lines[0],lines[0]]),/STORE_CARRIER_CONTEXT_UNAVAILABLE/);
assert.throws(()=>carrierPackages(context,[{...lines[0],productId:"33333333-3333-4333-8333-333333333333"}]),/STORE_CARRIER_CONTEXT_UNAVAILABLE/);
console.log("PASS carrier packages: explicit approved profiles, per-product splitting, no guessed dimensions; synthetic only.");
