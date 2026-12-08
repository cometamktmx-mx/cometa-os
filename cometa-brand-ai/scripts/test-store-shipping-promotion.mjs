import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const compiledModule={exports:{}};
const source=fs.readFileSync('packages/own-storefront/shipping-promotion.ts','utf8');
vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{module:compiledModule,exports:compiledModule.exports,Error,Set});
const {evaluateShippingPromotion:evaluate}=compiledModule.exports;
// All amounts and package data here are synthetic fixtures, not Magenta policy.
const rule={version:'fixture-v1',enabled:true,currency:'MXN',minimumSubtotalCents:10000,maximumSubtotalCents:13000,eligibleServiceCodes:null,packageLimits:null};
const box={weightGrams:500,lengthMm:300,widthMm:250,heightMm:80};
const quote={currency:'MXN',merchandiseBeforeDiscountCents:11000,discountCents:1000,providerTotalCents:2399,serviceCode:'standard-fixture',packages:[box]};
const result=evaluate(rule,quote);
assert.deepEqual(JSON.parse(JSON.stringify(result)),{ruleVersion:'fixture-v1',subtotalAfterDiscountCents:10000,providerTotalCents:2399,buyerShippingCents:0,merchantShippingSubsidyCents:2399,eligible:true});
const eligible=overrides=>evaluate(rule,{...quote,...overrides}).eligible;
assert.equal(eligible({merchandiseBeforeDiscountCents:10999}),false); // one cent below minimum after discount
assert.equal(eligible({merchandiseBeforeDiscountCents:14000}),true); // exact inclusive maximum after discount
assert.equal(eligible({merchandiseBeforeDiscountCents:14001}),false);
assert.equal(eligible({merchandiseBeforeDiscountCents:13000,discountCents:3001}),false); // evaluate after discount
assert.equal(evaluate({...rule,enabled:false},quote).eligible,false);
assert.equal(evaluate({...rule,eligibleServiceCodes:['other-fixture']},quote).eligible,false);
assert.equal(evaluate({...rule,eligibleServiceCodes:['standard-fixture']},quote).eligible,true);
const limits={maxPackages:1,maxWeightGrams:500,maxLengthMm:300,maxWidthMm:250,maxHeightMm:80};
assert.equal(evaluate({...rule,packageLimits:limits},quote).eligible,true);
for(const change of [{weightGrams:501},{lengthMm:301},{widthMm:251},{heightMm:81}])assert.equal(evaluate({...rule,packageLimits:limits},{...quote,packages:[{...box,...change}]}).eligible,false);
assert.equal(evaluate({...rule,packageLimits:limits},{...quote,packages:[box,box]}).eligible,false);
assert.equal(evaluate({...rule,packageLimits:{maxPackages:null,maxWeightGrams:null,maxLengthMm:null,maxWidthMm:null,maxHeightMm:null}},quote).eligible,true);
const noPromotion=evaluate(rule,{...quote,merchandiseBeforeDiscountCents:1000,discountCents:0});assert.equal(noPromotion.providerTotalCents,2399);assert.equal(noPromotion.buyerShippingCents,2399);assert.equal(noPromotion.merchantShippingSubsidyCents,0);
for(const currency of ['USD','EUR'])assert.equal(evaluate({...rule,currency},{...quote,currency}).eligible,true);
const largest=evaluate({...rule,maximumSubtotalCents:Number.MAX_SAFE_INTEGER},{...quote,merchandiseBeforeDiscountCents:Number.MAX_SAFE_INTEGER,discountCents:0,providerTotalCents:Number.MAX_SAFE_INTEGER});assert.equal(largest.merchantShippingSubsidyCents,Number.MAX_SAFE_INTEGER);
const invalidCases=[
 [{...rule,version:''},quote],[{...rule,version:'bad\u202eversion'},quote],[{...rule,enabled:'true'},quote],[{...rule,currency:'mxn'},quote],
 [{...rule,minimumSubtotalCents:-1},quote],[{...rule,maximumSubtotalCents:9999},quote],[{...rule,maximumSubtotalCents:1.2},quote],
 [{...rule,eligibleServiceCodes:[]},quote],[{...rule,eligibleServiceCodes:['a','a']},quote],
 [{...rule,packageLimits:{...limits,maxPackages:0}},quote],[{...rule,packageLimits:{maxPackages:1}},quote],
 [{...rule,unknown:true},quote],[rule,{...quote,currency:'USD'}],[rule,{...quote,discountCents:11001}],
 [{...rule,currency:'JPY'},{...quote,currency:'JPY'}],[{...rule,currency:'ZZZ'},{...quote,currency:'ZZZ'}],
 [rule,{...quote,providerTotalCents:undefined}],[rule,{...quote,providerTotalCents:0}],[rule,{...quote,providerTotalCents:-1}],[rule,{...quote,providerTotalCents:NaN}],
 [rule,{...quote,providerTotalCents:Number.MAX_SAFE_INTEGER+1}],[rule,{...quote,serviceCode:''}],
 [rule,{...quote,packages:[]}],[rule,{...quote,packages:[{...box,weightGrams:0}]}],[rule,{...quote,packages:[{...box,lengthMm:1.5}]}],
 [rule,{...quote,packages:[{...box,heightMm:undefined}]}],[rule,{...quote,extra:true}],
 [null,quote],[rule,null],
];
for(const [badRule,badQuote] of invalidCases)assert.throws(()=>evaluate(badRule,badQuote),/STORE_SHIPPING_PROMOTION_INVALID/);
assert.throws(()=>evaluate({...rule,enabled:false},{...quote,providerTotalCents:undefined}),/STORE_SHIPPING_PROMOTION_INVALID/);
console.log('PASS pure shipping promotion: inclusive after-discount range, explicit optional service/package limits, cents conservation, fail-closed inputs; synthetic fixtures, not connected or activated.');
