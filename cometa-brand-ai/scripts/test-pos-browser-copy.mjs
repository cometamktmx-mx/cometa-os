import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

// Execute the actual callback from the page with only browser and API edges mocked.
const source=fs.readFileSync('src/app/brand/[brandSlug]/pos/sales/page.tsx','utf8');
const ast=ts.createSourceFile('sales.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
let initializer;
function visit(node){if(ts.isVariableDeclaration(node)&&node.name.getText(ast)==='printBrowserCopy')initializer=node.initializer?.getText(ast);ts.forEachChild(node,visit);}
visit(ast);assert.ok(initializer,'browser copy callback must exist');
const code=ts.transpileModule(`export function make(deps: any) { const {useCallback,window,browserPrintingRef,printingRef,setBrowserPrinting,setError,apiRequest,printBrowserReceipt,brand}=deps; return ${initializer}; }`,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const module={exports:{}};vm.runInNewContext(code,{module,exports:module.exports,URLSearchParams});
const sale={id:'11111111-1111-4111-8111-111111111111'},calls=[],errors=[];
let confirm=false,response={sales:[sale],receiptHtml:'<p>Fixture</p>'},pending;
const deps={useCallback:f=>f,window:{confirm:()=>confirm},browserPrintingRef:{current:false},printingRef:{current:false},setBrowserPrinting:()=>{},setError:e=>errors.push(e),brand:{slug:'fixture'},apiRequest:async url=>{calls.push(['GET',url]);if(pending)await pending;return response;},printBrowserReceipt:async html=>{calls.push(['BROWSER',html]);}};
const copy=module.exports.make(deps);
await copy(sale);assert.equal(calls.length,0,'cancelled review must not request or print');
deps.printingRef.current=true;confirm=true;await copy(sale);assert.equal(calls.length,0,'QZ copy in progress blocks parallel browser copy');deps.printingRef.current=false;
confirm=true;await copy(sale);
assert.deepEqual(calls.map(c=>c[0]),['GET','BROWSER']);
assert.equal(calls[0][1],`/api/pos/sales?brandSlug=fixture&saleId=${sale.id}&print=1`);
assert.equal(calls[1][1],'<p>Fixture</p>');
calls.length=0;response={sales:[],receiptHtml:'<p>Fixture</p>'};await copy(sale);
assert.deepEqual(calls.map(c=>c[0]),['GET'],'a sale not authorized by the server must not print');
assert.ok(errors.some(e=>typeof e==='string'&&e.includes('autorizar')));
calls.length=0;response={sales:[sale]};await copy(sale);assert.deepEqual(calls.map(c=>c[0]),['GET'],'missing saved receipt must not print');
calls.length=0;response={sales:[sale],receiptHtml:'<p>Fixture</p>'};let release;pending=new Promise(resolve=>{release=resolve;});
const first=copy(sale),second=copy(sale);await second;assert.equal(calls.length,1,'double click must not create a second request');release();await first;
assert.deepEqual(calls.map(c=>c[0]),['GET','BROWSER']);
assert.match(source,/Imprimir desde navegador/);assert.match(source,/onBrowserPrint=\{\(\) => void printBrowserCopy\(selectedSale\)\}/);
console.log('PASS saved-sale browser copy: explicit review, scoped authorization, no drawer or sale write, and duplicate click guard. Synthetic transport.');
