import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';
import ts from 'typescript';
const js=ts.transpileModule(fs.readFileSync('src/lib/pos/thermal-client.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}};
const flush=async()=>{for(let i=0;i<40;i++)await new Promise(r=>setImmediate(r))};
const storage=()=>{const m=new Map();return {getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)}};
const localStorage=storage(),sessionStorage=storage();let lock=Promise.resolve();
const navigator={locks:{request:(_n,opts,fn)=>{const cb=typeof opts==='function'?opts:fn;const p=lock.then(()=>{if(opts?.signal?.aborted)throw Error('aborted');return cb()});lock=p.catch(()=>{});return p}}};
let timers=[];const setFake=(f,ms)=>{const t={f,ms,active:true};timers.push(t);return t},clearFake=t=>{t.active=false};
const fire=ms=>{const a=timers.filter(t=>t.active&&t.ms===ms);for(const t of a){t.active=false;t.f()}};
let mode='ok',actor='a',count=0,sign=0,job=0;const actions=[],jobs=new Map(),dedupe=new Map(),prepareGates=new Map(),requestSignals=[];let gate=deferred(),signatureGate=deferred(),settingsGate=null,callbacks=0,bothFailureAt=0;
const qz={websocket:{isActive:()=>false,connect:async()=>{if(mode==='offline')throw Error('offline');if(mode==='connect_hang')return gate.promise},disconnect:async()=>{}},security:{setCertificatePromise(){},setSignatureAlgorithm(){},setSignaturePromise(fn){sign=fn;callbacks++}},api:{setSha256Type(){}},configs:{create:()=>({})},printers:{find:async()=>mode==='find_hang'?gate.promise:['printer']},print:async()=>{count++;if(mode==='hang'||mode==='both_hang')return gate.promise;if(mode==='reject'||((mode==='both'||mode==='both_first_fails')&&count===bothFailureAt))throw Error('failure');if(mode==='sign'){return new Promise((resolve,reject)=>sign('digest')(resolve,reject))}if(mode==='sign_never_after_accept')sign('digest')(()=>{},()=>{});}};
const fetch=async(_url,options)=>{const body=options?.body?JSON.parse(options.body):{};actions.push(body);let value={ok:true};let status=200,created=false;
 if(options?.signal)requestSignals.push({body,signal:options.signal});
 if(!options?.body&&settingsGate){const wait=settingsGate;settingsGate=null;await wait.promise;}
 if(!options?.body)value={ok:true,ready:true,certificate:'public'};
 if(body.action==='automatic'&&mode==='no_config')value={ok:true,diagnostic:{ticket:'NO_CONFIG'},jobs:[]};
 if(body.action==='automatic'&&mode!=='no_config'){
  const known=dedupe.get(body.saleId);
  if(known)value={ok:true,diagnostic:{ticket:'ALREADY_REGISTERED',jobId:known,jobStatus:jobs.get(known).status},jobs:[]};
  else{created=true;const id=`job-${++job}`;dedupe.set(body.saleId,id);jobs.set(id,{owner:actor,status:'requested'});value={ok:true,diagnostic:{ticket:mode==='drawer'?'AUTO_DISABLED':'CREATED'},jobs:[{id,kind:mode==='drawer'?'drawer':'receipt',payload:{printer:'test',width:80,data:[]}},...((mode==='both'||mode==='both_first_fails'||mode==='both_hang')?[{id:(()=>{const d=`job-${++job}`;jobs.set(d,{owner:actor,status:'requested'});return d})(),kind:'drawer',payload:{printer:'test',width:80,data:[]}}]:[])]}}
 }
 if(created&&prepareGates.has(body.saleId))await prepareGates.get(body.saleId).promise;
 if(body.action==='sign'){if(mode==='sign'||mode==='sign_never_after_accept')await signatureGate.promise;if(actor!=='a'){status=403;value={code:'POS_STAFF_SESSION_REQUIRED',error:'denied'}}else value={signature:'sig'}}
 if(body.action==='result'){if(mode==='result_never'&&body.status==='spooled')await gate.promise;if(mode==='result_fail'&&body.status==='spooled'){status=500;value={error:'failed'}}else jobs.get(body.jobId).status=body.status}
 if(body.action==='inspect'){const j=jobs.get(body.jobId);if(!j||j.owner!==actor){status=403;value={error:'denied'}}else value={inspection:{jobId:body.jobId,jobStatus:mode==='invalid_inspection'?'invalid':j.status,kind:'receipt'}}}
 return {ok:status===200,status,json:async()=>value};};
function client(){const module={exports:{}};vm.runInNewContext(js,{module,exports:module.exports,require:n=>n==='qz-tray'?{default:qz}:{qzPrintOptions:()=>({})},navigator,localStorage,sessionStorage,crypto:crypto.webcrypto,TextEncoder,fetch,AbortController,setTimeout:setFake,clearTimeout:clearFake,Date,console});return module.exports}
const a=client(),b=client(),scope={userId:'u',operatorId:'a'};
async function run(c,id){const events=[];const promise=c.printSaleOperation('magenta',id,e=>events.push(e),scope);await flush();return {events,promise}}
let x=await run(a,'one');await x.promise;assert.equal(x.events.at(-1).state,'spooled');assert.equal(a.thermalUncertaintyPending(),false);
// A permanently stalled registration or settings fetch must not own the queue.
// These mock requests deliberately ignore abort; no resolution is supplied.
prepareGates.set('prepare-never',deferred());let startCount=count;
x=await run(a,'prepare-never');fire(12000);await flush();await x.promise;
assert.equal(x.events.at(-1).code,'REQUEST_TIMEOUT');assert.equal(requestSignals.find(r=>r.body.saleId==='prepare-never').signal.aborted,true);assert.equal(count,startCount);
const recordedJob=dedupe.get('prepare-never'),jobCount=jobs.size;
const retrySame=await run(a,'prepare-never');await retrySame.promise;assert.equal(retrySame.events.at(-1).code,'ALREADY_REGISTERED');assert.equal(retrySame.events.at(-1).jobId,recordedJob);assert.equal(jobs.size,jobCount);assert.equal(jobs.get(recordedJob).status,'requested');assert.equal(count,startCount,'retry of persisted request must not reach QZ');
let later=await run(b,'after-prepare-never');await later.promise;assert.equal(later.events.at(-1).state,'spooled');
settingsGate=deferred();startCount=count;x=await run(a,'settings-never');fire(12000);await flush();await x.promise;
assert.equal(x.events.at(-1).code,'SETTINGS_TIMEOUT');assert.equal(count,startCount);
later=await run(b,'after-settings-never');await later.promise;assert.equal(later.events.at(-1).state,'spooled');
// A late response after the deadline is ignored and cannot reach QZ.
const latePrepare=deferred();prepareGates.set('prepare-late',latePrepare);
x=await run(a,'prepare-late');fire(12000);await flush();await x.promise;
later=await run(b,'after-prepare-late');await later.promise;startCount=count;latePrepare.resolve();await flush();assert.equal(count,startCount);
const lateSettings=deferred();settingsGate=lateSettings;x=await run(a,'settings-late');fire(12000);await flush();await x.promise;
later=await run(b,'after-settings-late');await later.promise;startCount=count;lateSettings.resolve();await flush();assert.equal(count,startCount);
settingsGate=deferred();const discoveryNever=assert.rejects(a.discoverPrinters('magenta'),/tardó demasiado/);await flush();fire(20000);await discoveryNever;await flush();
later=await run(b,'after-discovery-never');await later.promise;assert.equal(later.events.at(-1).state,'spooled');
const discoveryLateGate=deferred();settingsGate=discoveryLateGate;const discoveryLate=assert.rejects(a.discoverPrinters('magenta'),/tardó demasiado/);await flush();fire(20000);await discoveryLate;await flush();
later=await run(b,'after-discovery-late');await later.promise;const callbacksAfterDiscovery=callbacks;startCount=count;discoveryLateGate.resolve();await flush();assert.equal(count,startCount);assert.equal(callbacks,callbacksAfterDiscovery);
mode='no_config';x=await run(a,'unconfigured');await x.promise;assert.equal(x.events.at(-1).state,'no_configuration');
mode='drawer';x=await run(a,'drawer');await x.promise;assert.equal(x.events.at(-1).state,'automatic_disabled');
mode='both';bothFailureAt=count+2;x=await run(a,'both');await x.promise;assert.equal(x.events.at(-1).state,'spooled');assert.match(x.events.at(-1).drawerMessage,/incierto/);await a.acknowledgeThermalUncertainty('magenta');
mode='both_first_fails';bothFailureAt=count+1;x=await run(a,'receipt-fails-before-drawer');await x.promise;await flush();assert.equal(x.events.at(-1).state,'uncertain');assert.match(x.events.at(-1).drawerMessage,/No se envió/);await a.acknowledgeThermalUncertainty('magenta');
mode='offline';x=await run(a,'offline');await x.promise;assert.equal(x.events.at(-1).state,'not_sent');
mode='result_fail';x=await run(a,'result');await x.promise;assert.equal(x.events.at(-1).state,'uncertain');assert(a.thermalUncertaintyPending());assert(!actions.some(v=>v.action==='result'&&v.jobId===x.events.at(-1).jobId&&v.status==='failed'));
actor='b';await assert.rejects(a.acknowledgeThermalUncertainty('magenta'));assert(a.thermalUncertaintyPending());actor='a';mode='invalid_inspection';await assert.rejects(a.acknowledgeThermalUncertainty('magenta'));assert(a.thermalUncertaintyPending());mode='ok';const inspected=await a.acknowledgeThermalUncertainty('magenta');assert.equal(inspected.jobStatus,'uncertain');assert.equal(inspected.kind,'receipt');assert(!a.thermalUncertaintyPending());
mode='hang';gate=deferred();const duplicateCount=actions.filter(v=>v.action==='automatic').length;const first=await run(a,'double');const duplicate=await run(a,'double');assert.equal(actions.filter(v=>v.action==='automatic').length,duplicateCount+1);gate.resolve();await flush();await first.promise;await duplicate.promise;assert.equal(duplicate.events.at(-1).state,'spooled');
mode='sign';signatureGate=deferred();x=await run(a,'signature');const callbackCount=callbacks,printCount=count;const waiting=await run(b,'waiting-signature');assert.equal(callbacks,callbackCount);assert.equal(count,printCount);actor='b';signatureGate.resolve();await flush();await x.promise;assert.equal(x.events.at(-1).state,'uncertain');assert.equal(x.events.at(-1).code,'POS_STAFF_SESSION_REQUIRED');assert.equal(count,printCount);await waiting.promise;assert.equal(waiting.events.at(-1).state,'not_sent');actor='a';await a.acknowledgeThermalUncertainty('magenta');
mode='both_hang';gate=deferred();x=await run(a,'ticket-timeout-before-drawer');fire(20000);await flush();await x.promise;assert.equal(x.events.at(-1).state,'uncertain');assert.match(x.events.at(-1).drawerMessage,/No se enviará/);gate.resolve();await flush();await a.acknowledgeThermalUncertainty('magenta');
mode='hang';gate=deferred();x=await run(a,'hanging');assert.equal(x.events.at(-1).state,'sending');const y=await run(b,'second');fire(15000);fire(20000);await flush();await x.promise;await y.promise;assert.equal(x.events.at(-1).state,'uncertain');assert.equal(y.events.at(-1).state,'not_sent');const before=count;gate.resolve();await flush();assert.equal(count,before);assert(a.thermalUncertaintyPending());await a.acknowledgeThermalUncertainty('magenta');
mode='reject';x=await run(a,'reject');await x.promise;assert.equal(x.events.at(-1).state,'uncertain');await a.acknowledgeThermalUncertainty('magenta');
// An explicit review cannot release the lock while the previous QZ call is
// still pending. When it eventually finishes, inspection must never reprint it.
mode='hang';gate=deferred();x=await run(a,'ack-while-print-active');fire(20000);await flush();await x.promise;
const qzBefore=count,requestsBefore=actions.filter(v=>v.action==='automatic').length,inspectionsBefore=actions.filter(v=>v.action==='inspect').length;
const refused=assert.rejects(b.acknowledgeThermalUncertainty('magenta'),/no se liberó/i);fire(10000);await refused;
assert(a.thermalUncertaintyPending());assert.equal(count,qzBefore);assert.equal(actions.filter(v=>v.action==='inspect').length,inspectionsBefore);
gate.resolve();await flush();assert(a.thermalUncertaintyPending());assert.equal(count,qzBefore);
await a.acknowledgeThermalUncertainty('magenta');await flush();
assert(!a.thermalUncertaintyPending());assert.equal(count,qzBefore);assert.equal(actions.filter(v=>v.action==='automatic').length,requestsBefore);
// A QZ call that never settles must keep its lock while its page lives. Model
// destruction of that page by releasing its synthetic Web Lock (the hung QZ
// promise is never resolved); a fresh authorized page may inspect the marker,
// but neither inspection nor acknowledgement sends a command to QZ.
mode='hang';gate=deferred();x=await run(a,'qz-never');fire(20000);await flush();await x.promise;
const neverCount=count,neverRequests=actions.filter(v=>v.action==='automatic').length;
const denied=assert.rejects(b.acknowledgeThermalUncertainty('magenta'),/no se liberó/i);fire(10000);await denied;
assert(a.thermalUncertaintyPending());assert.equal(count,neverCount);
lock=Promise.resolve(); // Simulates browser release of a destroyed owner's lock, not physical cancellation.
const replacement=client();await replacement.acknowledgeThermalUncertainty('magenta');
assert.equal(replacement.thermalUncertaintyPending(),false);assert.equal(count,neverCount);assert.equal(actions.filter(v=>v.action==='automatic').length,neverRequests);
// Connection has not submitted a print, but can still mutate the QZ bridge;
// keep the lock and a recoverable marker until owner disposal.
mode='connect_hang';gate=deferred();x=await run(replacement,'connect-never');assert.equal(x.events.at(-1).state,'connecting');assert(replacement.thermalUncertaintyPending());
fire(15000);await flush();await x.promise;assert.equal(x.events.at(-1).code,'CONNECTION_TIMEOUT');assert.equal(count,neverCount);
const deniedConnect=assert.rejects(b.acknowledgeThermalUncertainty('magenta'),/no se liberó/i);fire(10000);await deniedConnect;assert(replacement.thermalUncertaintyPending());
lock=Promise.resolve();const afterConnectionOwner=client();const connectInspection=await afterConnectionOwner.acknowledgeThermalUncertainty('magenta');assert.equal(connectInspection.jobStatus,'requested');assert.equal(count,neverCount);
mode='result_never';gate=deferred();x=await run(afterConnectionOwner,'result-never');fire(10000);await flush();await x.promise;assert.equal(x.events.at(-1).code,'RESULT_TIMEOUT');assert.match(x.events.at(-1).message,/pestaña propietaria/);const resultCount=count;
const deniedResult=assert.rejects(b.acknowledgeThermalUncertainty('magenta'),/no se liberó/i);fire(10000);await deniedResult;assert(afterConnectionOwner.thermalUncertaintyPending());
lock=Promise.resolve();const afterResultOwner=client();await afterResultOwner.acknowledgeThermalUncertainty('magenta');assert.equal(count,resultCount);
mode='sign_never_after_accept';signatureGate=deferred();x=await run(afterResultOwner,'sign-never-after-accept');fire(10000);await flush();await x.promise;assert.equal(x.events.at(-1).code,'SIGNATURE_TIMEOUT');assert.match(x.events.at(-1).message,/pestaña propietaria/);const signCount=count;
const deniedSign=assert.rejects(b.acknowledgeThermalUncertainty('magenta'),/no se liberó/i);fire(10000);await deniedSign;assert(afterResultOwner.thermalUncertaintyPending());
lock=Promise.resolve();const afterSignatureOwner=client();await afterSignatureOwner.acknowledgeThermalUncertainty('magenta');assert.equal(count,signCount);
for(const discoveryMode of ['connect_hang','find_hang']){
 mode=discoveryMode;gate=deferred();const owner=client(),other=client();
 const stalled=assert.rejects(owner.discoverPrinters('magenta'),/pestaña propietaria/);await flush();fire(20000);await stalled;
 const beforeDiscoveryPrint=count;const waitingTicket=await run(other,`waiting-${discoveryMode}`);fire(15000);await flush();await waitingTicket.promise;assert.equal(waitingTicket.events.at(-1).code,'QUEUE_TIMEOUT');assert.equal(count,beforeDiscoveryPrint);
 // No print was started and discovery has no job marker. Destroying its page
 // releases the browser lock; this simulation leaves its bridge promise pending.
 lock=Promise.resolve();mode='ok';const next=client(),nextTicket=await run(next,`recovered-${discoveryMode}`);await nextTicket.promise;assert.equal(nextTicket.events.at(-1).state,'spooled');
}
console.log('PASS: HTTP pre-QZ y descubrimiento con espera permanente/tardía; QZ, firma y registro permanentes; cierre simulado de propietario sin reenvío. Datos ficticios.');
