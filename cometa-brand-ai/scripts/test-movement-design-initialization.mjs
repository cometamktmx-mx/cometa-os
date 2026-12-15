// Synthetic editor checks: no network, browser session or stored documents.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import ts from 'typescript';

const require=createRequire(import.meta.url), React=require('react'), {renderToStaticMarkup}=require('react-dom/server');
const compile=file=>ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
function load(file,mocks={}) { const module={exports:{}};vm.runInNewContext(compile(file),{module,exports:module.exports,URL,require:name=>name in mocks?mocks[name]:require(name)});return module.exports; }
const design=load('packages/own-storefront/design-contract.ts');
const registry=load('packages/own-storefront/section-registry.ts');
const controls=load('src/app/brand/[brandSlug]/pos/online-store/appearance/design-controls.tsx',{
  '../../../../../../../packages/own-storefront/design-contract':design,
  '../../../../../../../packages/own-storefront/section-registry':registry,
});
const section={kind:'hero',enabled:true,title:'Conservar título',text:'Conservar texto',image:'',url:'',entries:[]};
const original={name:'Fixture',paper:'#fff9f5',accent:'#740a32',sections:[section]};
let changes=0;
const unchanged=JSON.stringify(original);
const initial=renderToStaticMarkup(React.createElement(controls.DesignControls,{value:original,target:'hero',movement:true,onChange:()=>changes++}));
assert.match(initial,/conserva su diseño adaptable de Movimiento/);
assert.match(initial,/personalización aislada está pendiente/);
assert.doesNotMatch(initial,/<input|<select|<button/);
assert.equal(JSON.stringify(original),unchanged);
assert.equal(changes,0);

const legacy=renderToStaticMarkup(React.createElement(controls.DesignControls,{value:original,target:'hero',movement:false,onChange:()=>changes++}));
assert.match(legacy,/<input/);assert.match(legacy,/Restaurar diseño del bloque/);

function walk(element,out=[]) {if(Array.isArray(element)){element.forEach(e=>walk(e,out));return out;}if(element&&typeof element==='object'){out.push(element);walk(element.props?.children,out);}return out;}
const existing={...design.defaultElementDesign(),titleSize:79,mobileTitleSize:50,padding:63,mobilePadding:31,columns:3,color:'#123456'};
for(const mode of ['section','inherited']) {
  const doc={...original,sections:[mode==='section'?{...section,design:existing}:{...section}],...(mode==='inherited'?{design:{hero:existing}}:{})};
  const before=JSON.stringify(doc);let changed;
  const element=controls.DesignControls({value:doc,target:'hero',movement:true,onChange:next=>{changed=next;}});
  const inputs=walk(element).filter(node=>node.type==='input'&&node.props.type==='color');
  assert.equal(inputs.length,4,mode);
  inputs[0].props.onChange({target:{value:'#abcdef'}});
  assert.ok(changed,mode);
  assert.equal(changed.sections[0].design.background,'#abcdef');
  for(const [key,value] of Object.entries(existing)) if(key!=='background') assert.equal(changed.sections[0].design[key],value,`${mode}: ${key}`);
  assert.equal(JSON.stringify(doc),before,mode+' original intacto');
  if(mode==='inherited') assert.equal(changed.design.hero,existing);
}
console.log('PASS Movimiento design initialization: no accidental defaults, other tenants and existing section/inherited designs preserved.');
