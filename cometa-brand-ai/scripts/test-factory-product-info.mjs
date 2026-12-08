import assert from 'node:assert/strict';
import {factoryProductInfo} from '../packages/own-storefront/factory-info.ts';
const id='30000000-0000-4000-8000-000000000001';
const ok={available:true,minimumPieces:50,currency:'MXN',variants:{[id]:{regularCents:7500,unitCents:6500}}};
assert.deepEqual(factoryProductInfo(ok),ok);
for(const value of [null,{}, {...ok,minimumPieces:0},{...ok,currency:'MX'}, {...ok,variants:{}},{...ok,variants:{[id]:{regularCents:7500,unitCents:0}}},{...ok,variants:{[id]:{regularCents:7500,unitCents:8000}}}]) {
 assert.deepEqual(factoryProductInfo(value),{available:false});
}
console.log('PASS factory information presentation boundary');
