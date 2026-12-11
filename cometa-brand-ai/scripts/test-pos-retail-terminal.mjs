import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import crypto from 'node:crypto';
import qz from 'qz-tray';
import {testCertificate} from './qz-test-certificate.mjs';
const diagnosticLogs=[];
function load(file,deps={},globals={}){const module={exports:{}};vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{module,exports:module.exports,require:name=>{assert.ok(name in deps,name);return deps[name]},Request,Response,URL,Date,Intl,process,Buffer,setTimeout,clearTimeout,console:{info:(...args)=>diagnosticLogs.push(args),warn:()=>{},error:()=>{}},...globals});return module.exports;}
const thermal=load('src/lib/pos/thermal.ts'),permissions=load('src/lib/pos/retail-permissions.ts');
const conf={printer:'Fixture USB',width:80,profile:'escpos-pin2',autoPrint:true,autoDrawer:true};
const cash=[{payment_method:'cash',amount:100,tendered_amount:120,change_amount:20}],card=[{payment_method:'card',amount:100,tendered_amount:100,change_amount:0}];
assert.deepEqual([...thermal.automaticOperations(conf,cash)],['receipt','drawer']);
assert.deepEqual([...thermal.automaticOperations(conf,card)],['receipt']);
assert.deepEqual([...thermal.automaticOperations(conf,[{...card[0],payment_method:'transfer'}])],['receipt']);
assert.deepEqual([...thermal.automaticOperations(conf,[{...cash[0],amount:40},{...card[0],amount:60}])],['receipt','drawer']);
assert.deepEqual([...thermal.automaticOperations({...conf,profile:'driver'},cash)],['receipt']);
assert.throws(()=>thermal.drawerCommand('driver'));
assert.equal(thermal.drawerCommand('escpos-pin2'),'1B700019FA');
assert.equal(thermal.drawerCommand('escpos-pin5'),'1B700119FA');
const now=Date.now();for(const role of ['SALES','INVENTORY'])assert.equal(permissions.retailExpired(permissions.RETAIL_DEFAULTS[role],new Date(now-86400000).toISOString(),now),false);
assert.equal(permissions.retailExpired(permissions.RETAIL_DEFAULTS.ADMIN,new Date(now-179999).toISOString(),now),false);
assert.equal(permissions.retailExpired(permissions.RETAIL_DEFAULTS.ADMIN,new Date(now-180000).toISOString(),now),true);
assert.equal(permissions.retailExpired(['SETTINGS'],new Date(now-600000).toISOString(),now),true,'custom administrative privilege expires after suspension');
const membership={role:'owner',permissions:['pos.sale.create']};let allowed=new Set(Object.keys(permissions.RETAIL_PERMISSIONS));
class ApiError extends Error{constructor(status,code,message){super(message);this.status=status;this.code=code;}}
let staffSessionId=crypto.randomUUID();
const staff={id:crypto.randomUUID(),name:'Operador sintético',role:'CASHIER'},terminalId=crypto.randomUUID(),brand='fixture';
const sale={id:crypto.randomUUID(),brand_slug:brand,status:'completed',location_id:'location',cashier_staff_id:staff.id,cash_session_id:crypto.randomUUID(),sale_number:'FIXTURE',sold_at:new Date().toISOString(),subtotal:100,discount_total:0,tax_total:0,total:100,currency:'MXN',items:[{product_name:'<script>bad()</script>',variant_name:'M',sku:'0001',quantity:1,unit_price:100,line_total:100}],payments:cash};
const tables={pos_terminal_print_settings:[{id:terminalId,brand_slug:brand,host_user_id:'host',config:conf}],pos_terminal_print_jobs:[],pos_sales:[sale],pos_staff:[{...staff,brand_slug:brand}],pos_branding:[{brand_slug:brand,display_name:'Fixture'}]};
let simulateResultRace=false,sessionActive=true,cashAllowed=true,cashChecks=[],jobLookupError=false,posMode="RETAIL",foodAllowed=new Set(["SALE_CHARGE","CASH_OPERATE"]);
function from(table){assert.ok(table in tables,table);let filters=[],operation='read',value,projection='';const query={select(v){projection=v||'';return query},order(){return query},eq(k,v){filters.push(r=>r[k]===v);return query},maybeSingle(){return exec(false)},single(){return exec(true)},insert(v){operation='insert';value=v;return query},update(v){operation='update';value=v;return query},then(ok,fail){return exec(false,true).then(ok,fail)}};async function exec(single,many=false){if(jobLookupError&&table==='pos_terminal_print_jobs'&&operation==='read')return{data:null,error:{code:'fixture'}};if(simulateResultRace&&table==='pos_terminal_print_jobs'&&operation==='update'&&'completed_at'in value){const target=tables[table].find(r=>filters.every(f=>f(r)));if(target)target.status='spooled';simulateResultRace=false;}let rows=tables[table].filter(r=>filters.every(f=>f(r)));if(operation==='insert'){if(tables[table].some(r=>r.brand_slug===value.brand_slug&&r.dedupe_key===value.dedupe_key))return{error:{code:'23505'},data:null};rows=[{id:crypto.randomUUID(),created_at:new Date().toISOString(),status:'requested',...value}];tables[table].push(...rows);}if(operation==='update')rows.forEach(r=>Object.assign(r,value));if(projection.includes('cash_close:payload->>cashClose'))rows=rows.map(r=>({...r,cash_close:String(r.payload?.cashClose??''),cash_close_copy:String(r.payload?.cashCloseCopy??''),order_payment_id:r.payload?.orderPaymentId??null}));return{data:many?rows:rows[0]??null,error:single&&!rows.length?{code:'missing'}:null}}return query;}
const context={brand:{slug:brand},user:{userId:'host',isAdmin:true},membership,admin:{from}};
const server={requirePosContext:async()=>context,getBrandSlugFromUrl:()=>brand,readJsonBody:r=>r.json(),uuidValue:v=>v,PosApiError:ApiError,ok:value=>Response.json({ok:true,...value}),handlePosError:e=>Response.json({error:e.message,code:e.code},{status:e.status||500})};
const signing=load('src/lib/pos/qz-signing.ts',{'node:crypto':crypto});
const fixture=testCertificate();
const signerEnv={POS_QZ_CERTIFICATE:fixture.certificate,POS_QZ_PRIVATE_KEY:fixture.key,POS_QZ_TRUST_MODE:'managed-root',POS_QZ_MANAGED_BRAND:brand,POS_QZ_MANAGED_ORIGIN:'https://fixture.test'};
assert.equal(signing.qzSigningMaterial({}).health.code,'QZ_SIGNER_MISSING');
assert.equal(signing.qzSigningMaterial({...signerEnv,POS_QZ_CERTIFICATE:'invalid'}).health.code,'QZ_SIGNER_INVALID');
assert.equal(signing.qzSigningMaterial({...signerEnv,POS_QZ_TRUST_MODE:''}).health.code,'QZ_TRUST_MODE_REQUIRED');
assert.equal(signing.qzSigningMaterial(signerEnv,Date.now()+4*86400000).health.code,'QZ_CERT_EXPIRED');
assert.equal(signing.qzSigningMaterial(signerEnv,0).health.code,'QZ_CERT_NOT_YET_VALID');
assert.equal(signing.qzSigningMaterial({...signerEnv,POS_QZ_PRIVATE_KEY:crypto.generateKeyPairSync('rsa',{modulusLength:2048}).privateKey.export({type:'pkcs8',format:'pem'})}).health.code,'QZ_KEY_MISMATCH');
const signerScope={brand,origin:'https://fixture.test'};
assert.equal(signing.qzSigningMaterial(signerEnv,Date.now(),signerScope).health.ready,true);
assert.equal(signing.qzSigningMaterial(signerEnv).health.code,'QZ_MANAGED_SCOPE_REQUIRED');
assert.equal(signing.qzSigningMaterial(signerEnv,Date.now(),{...signerScope,brand:'other'}).health.ready,false);
assert.equal(signing.qzSigningMaterial(signerEnv,Date.now(),{...signerScope,origin:'https://other.test'}).health.ready,false);
assert.equal(signing.qzSigningMaterial({...signerEnv,POS_QZ_MANAGED_BRAND:''},Date.now(),signerScope).health.ready,false);
const raw=thermal.qzReceiptData('<html>á ñ</html>',{...conf,receiptMode:'epson-tm-t20ii'});
assert.equal(raw[0].data,'1B40');assert.equal(raw[1].options.pageWidth,560);assert.equal(raw[2].data,'1D564200');assert.equal(raw.length,3);
assert.equal(thermal.qzPrintOptions(80,'epson-tm-t20ii').density,8);
const route=load('src/app/api/pos/terminal-print/route.ts',{'node:crypto':crypto,'@/lib/pos/qz-signing':signing,'@/lib/pos/server':server,'@/lib/pos/access':{requirePosCommercialAccess:async()=>{}},'@/lib/pos/staff-shared':load('src/lib/pos/staff-shared.ts'),'@/lib/pos/staff-server':{getPosMode:async()=>posMode,getStaffSession:async()=>sessionActive?{id:staffSessionId,staff,locationId:null}:null,requireStaffSession:async(_,permission)=>{if(!sessionActive)throw new ApiError(401,'POS_STAFF_SESSION_REQUIRED','Selecciona un operador.');if(!foodAllowed.has(permission))throw new ApiError(403,'POS_STAFF_PERMISSION_REQUIRED','Sin permiso.');return{staff,locationId:null}},requireRetailPermission:async(_,permission)=>{if(!sessionActive||!allowed.has(permission))throw new ApiError(403,'denied','denied');return{staff,locationId:null}}},'@/lib/pos/thermal':thermal,'@/lib/pos/retail-orders':load('src/lib/pos/retail-orders.ts',{'./thermal':thermal}),'@/lib/pos/cash-close-server':{requireCashPrintAccess:async(_,id,copy)=>{cashChecks.push({id,copy});if(!cashAllowed)throw new ApiError(403,'denied','denied');return{operator:{staff}}},savedCashCloseReceipt:async()=>({})},'@/lib/pos/cash-close-receipt':{cashCloseReceiptHtml:()=>'<p>Fixture</p>'}});
const post=body=>route.POST(new Request('https://fixture.test/api/pos/terminal-print',{method:'POST',headers:{origin:'https://fixture.test','content-type':'application/json'},body:JSON.stringify({terminalId,...body})}));
const keys={privateKey:crypto.createPrivateKey(fixture.key),publicKey:crypto.createPublicKey(fixture.key)};Object.assign(process.env,signerEnv);
let response=await post({action:'automatic',saleId:sale.id});assert.equal(response.status,200);let first=await response.json();assert.equal(first.jobs.length,2);assert.equal(first.diagnostic.ticket,'CREATED');assert.equal(first.diagnostic.jobId,first.jobs.find(j=>j.kind==='receipt').id);
const inspect={action:'inspect',jobId:first.diagnostic.jobId};const jobsBeforeInspect=JSON.stringify(tables.pos_terminal_print_jobs);
response=await post(inspect);assert.equal(response.status,200);const view=(await response.json()).inspection;assert.deepEqual(Object.keys(view).sort(),['actorId','completedAt','createdAt','dispatchedAt','jobId','jobStatus','kind','sessionBinding']);assert.equal(view.sessionBinding,crypto.createHash('sha256').update(staffSessionId).digest('hex'));assert.equal(view.jobStatus,'requested');assert.equal(view.kind,'receipt');assert.equal(JSON.stringify(tables.pos_terminal_print_jobs),jobsBeforeInspect,'inspection does not mutate');
assert.equal((await post({...inspect,payload:'PRIVATE'})).status,400);sessionActive=false;assert.equal((await post(inspect)).status,401);sessionActive=true;
const inspectStaff=staff.id;staff.id=crypto.randomUUID();
let denied=await post(inspect);assert.equal(denied.status,403,'inspection denies other operator');assert.equal((await denied.json()).code,'POS_PRINT_RECOVERY_FORBIDDEN');
const supervisorId=staff.id;staff.role='MANAGER';response=await post(inspect);assert.equal(response.status,200);assert.equal((await response.json()).inspection.actorId,supervisorId);
assert.equal((await post({action:'acknowledge',jobId:inspect.jobId})).status,400,'explicit review required');
const expectedBinding=crypto.createHash('sha256').update(staffSessionId).digest('hex');
assert.equal((await post({action:'acknowledge',jobId:inspect.jobId,reviewConfirmed:true})).status,400,'session binding is mandatory');
const beforeChangedSessionLogs=diagnosticLogs.length,previousSession=staffSessionId;staffSessionId=crypto.randomUUID();
response=await post({action:'acknowledge',jobId:inspect.jobId,reviewConfirmed:true,sessionBinding:expectedBinding});assert.equal(response.status,409);assert.equal((await response.json()).code,'POS_PRINT_RECOVERY_SESSION_CHANGED');assert.equal(diagnosticLogs.length,beforeChangedSessionLogs,'changed session is never logged as acknowledgement');staffSessionId=previousSession;
const jobsBeforeAck=JSON.stringify(tables.pos_terminal_print_jobs);response=await post({action:'acknowledge',jobId:inspect.jobId,reviewConfirmed:true,sessionBinding:expectedBinding});assert.equal(response.status,200);const ackView=(await response.json()).inspection;assert.equal(ackView.actorId,supervisorId);assert.equal(ackView.sessionBinding,crypto.createHash('sha256').update(staffSessionId).digest('hex'));assert.equal(JSON.stringify(tables.pos_terminal_print_jobs),jobsBeforeAck,'acknowledgement never modifies or resends job');
const audit=diagnosticLogs.at(-1);assert.equal(audit[0],'POS_PRINT_RECOVERY');assert.equal(audit[1].actorStaffId,supervisorId);assert.equal(audit[1].ownerStaffId,inspectStaff);assert.equal(audit[1].jobId,inspect.jobId);assert.equal(audit[1].result,'REVIEW_ACKNOWLEDGED');
allowed.delete('SELL');assert.equal((await post({action:'acknowledge',jobId:inspect.jobId,reviewConfirmed:true,sessionBinding:expectedBinding})).status,403,'supervisor still requires job permission');allowed.add('SELL');
staff.id=inspectStaff;staff.role='CASHIER';
jobLookupError=true;response=await post(inspect);assert.equal(response.status,503);assert.equal((await response.json()).code,'POS_PRINT_JOB_LOOKUP_FAILED');jobLookupError=false;
response=await post({...inspect,jobId:crypto.randomUUID()});assert.equal(response.status,404);assert.equal((await response.json()).code,'POS_PRINT_JOB_UNAVAILABLE');
const setting=tables.pos_terminal_print_settings.pop();response=await post(inspect);assert.equal(response.status,404);assert.equal((await response.json()).code,'POS_PRINT_TERMINAL_UNAVAILABLE');tables.pos_terminal_print_settings.push(setting);

allowed.delete('SELL');assert.equal((await post(inspect)).status,403,'inspection requires job permission');allowed.add('SELL');
const inspectJob=tables.pos_terminal_print_jobs.find(j=>j.id===inspect.jobId);const inspectPayload=inspectJob.payload;inspectJob.payload={cashClose:true,cashCloseCopy:true};inspectJob.cash_session_id=crypto.randomUUID();cashAllowed=false;assert.equal((await post(inspect)).status,403,'cash close uses canonical access');cashAllowed=true;assert.equal((await post(inspect)).status,200);assert.equal(cashChecks.at(-1).copy,true);inspectJob.payload=inspectPayload;inspectJob.cash_session_id=sale.cash_session_id;
const inspectSnapshot={kind:inspectJob.kind,sale_id:inspectJob.sale_id,brand_slug:inspectJob.brand_slug,host_user_id:inspectJob.host_user_id,terminal_id:inspectJob.terminal_id,payload:inspectJob.payload};
for(const field of ['brand_slug','host_user_id','terminal_id']){inspectJob[field]=crypto.randomUUID();assert.equal((await post(inspect)).status,404,`inspection denies another ${field}`);inspectJob[field]=inspectSnapshot[field]}
for(const [kind,saleId,payload,permission] of [['test',null,{},'SETTINGS'],['reprint',sale.id,{},'REPRINT'],['drawer',null,{},'DRAWER'],['drawer',null,{orderPaymentId:crypto.randomUUID()},'SELL']]){Object.assign(inspectJob,{kind,sale_id:saleId,payload});allowed.delete(permission);assert.equal((await post(inspect)).status,403,`inspection requires ${permission} for ${kind}`);allowed.add(permission);assert.equal((await post(inspect)).status,200)}Object.assign(inspectJob,inspectSnapshot);
// FOOD preserves the existing own-job contract, but other operators' jobs
// additionally require supervisor role and the canonical permission by kind.
posMode='RESTAURANT';foodAllowed.delete('SALE_CHARGE');assert.equal((await post(inspect)).status,200,'FOOD own receipt retains active-operator contract');
Object.assign(inspectJob,{kind:'drawer',sale_id:null,payload:{}});foodAllowed.delete('CASH_OPERATE');assert.equal((await post(inspect)).status,200,'FOOD own drawer retains active-operator contract');
Object.assign(inspectJob,{kind:'test',sale_id:null,payload:{}});assert.equal((await post(inspect)).status,200,'FOOD own test retains active-operator contract');
Object.assign(inspectJob,{kind:'receipt',sale_id:sale.id,payload:{cashClose:true},cash_session_id:sale.cash_session_id});cashAllowed=false;assert.equal((await post(inspect)).status,403,'FOOD own cash-close still requires canonical access');cashAllowed=true;
Object.assign(inspectJob,inspectSnapshot);const foodOwner=inspectJob.staff_id;inspectJob.staff_id=crypto.randomUUID();
assert.equal((await post(inspect)).status,403,'FOOD cashier cannot inspect other operator');staff.role='MANAGER';
assert.equal((await post(inspect)).status,403,'FOOD supervisor still needs SALE_CHARGE');foodAllowed.add('SALE_CHARGE');assert.equal((await post(inspect)).status,200);
Object.assign(inspectJob,{kind:'drawer',sale_id:null,payload:{}});assert.equal((await post(inspect)).status,403,'FOOD supervisor needs CASH_OPERATE for drawer');foodAllowed.add('CASH_OPERATE');assert.equal((await post(inspect)).status,200);
Object.assign(inspectJob,{kind:'test',sale_id:null,payload:{}});assert.equal((await post(inspect)).status,200,'FOOD supervisor may inspect other test');
Object.assign(inspectJob,inspectSnapshot,{staff_id:foodOwner});staff.role='CASHIER';posMode='RETAIL';
const ownership=inspectJob.staff_id;inspectJob.staff_id=crypto.randomUUID();assert.equal((await post({action:'acknowledge',jobId:inspect.jobId,reviewConfirmed:true,sessionBinding:expectedBinding})).status,403,'cashier cannot acknowledge another actor');inspectJob.staff_id=ownership;
assert.equal((await post({action:'acknowledge',jobId:inspect.jobId,reviewConfirmed:false})).status,400,'confirmation cannot be omitted or false');
assert.equal((await post({action:'acknowledge',jobId:inspect.jobId,reviewConfirmed:true,sessionBinding:expectedBinding,supervisor:true})).status,400,'client cannot grant supervisor authority');
const event={action:'diagnostic',jobId:first.diagnostic.jobId,stage:'connection',code:'TIMEOUT',elapsedMs:1234};
const originalEventCount=diagnosticLogs.length, originalJobs=JSON.stringify(tables.pos_terminal_print_jobs);
response=await post(event);assert.equal(response.status,200);assert.equal(JSON.stringify(tables.pos_terminal_print_jobs),originalJobs,'diagnostic is read-only');
assert.equal(diagnosticLogs.length,originalEventCount+1);const eventLog=diagnosticLogs.at(-1);assert.equal(eventLog[0],'POS_PRINT_DIAGNOSTIC');assert.deepEqual(Object.keys(eventLog[1]).sort(),['code','elapsedMs','jobId','source','stage']);assert.equal(eventLog[1].stage,'connection');assert.equal(eventLog[1].code,'TIMEOUT');assert.equal(eventLog[1].elapsedMs,1234);assert.equal(eventLog[1].source,'client');
for(const bad of [{...event,payload:'PRIVATE'},{...event,manualTest:{}},{...event,stage:'PRIVATE'},{...event,code:'PRIVATE'},{...event,elapsedMs:300001},{...event,elapsedMs:-1}])assert.equal((await post(bad)).status,400,'diagnostic fields must be bounded and whitelisted');
sessionActive=false;assert.equal((await post(event)).status,403);sessionActive=true;const oldStaff=staff.id;staff.id=crypto.randomUUID();assert.equal((await post(event)).status,404,'another operator cannot report the job');staff.id=oldStaff;assert.equal(diagnosticLogs.length,originalEventCount+1,'rejected events are never logged');
const duplicated=await Promise.all([post({action:'automatic',saleId:sale.id}),post({action:'automatic',saleId:sale.id})]);for(const result of duplicated){const d=(await result.json()).diagnostic;assert.equal(d.ticket,'ALREADY_REGISTERED');assert.equal(d.jobStatus,'requested');assert.equal(d.jobId,first.diagnostic.jobId);assert.equal('payload' in d,false)}assert.equal(tables.pos_terminal_print_jobs.length,2,'double click/concurrent retry produces no new jobs');
const savedSettings=tables.pos_terminal_print_settings.pop();response=await post({action:'automatic',saleId:sale.id});assert.equal((await response.json()).diagnostic.ticket,'NO_CONFIG');sessionActive=false;assert.equal((await post({action:'automatic',saleId:sale.id})).status,403,'missing config is not disclosed without an operator');sessionActive=true;tables.pos_terminal_print_settings.push(savedSettings);
const secondSale={...sale,id:crypto.randomUUID(),sale_number:'FIXTURE-2'};tables.pos_sales.push(secondSale);savedSettings.config={...conf,autoPrint:false};response=await post({action:'automatic',saleId:secondSale.id});let off=await response.json();assert.equal(off.diagnostic.ticket,'AUTO_DISABLED');assert.deepEqual(off.jobs.map(j=>j.kind),['drawer'],'drawer alone is not a receipt');savedSettings.config=conf;tables.pos_terminal_print_jobs=tables.pos_terminal_print_jobs.filter(j=>j.sale_id!==secondSale.id);tables.pos_sales.pop();
const otherTerminal=crypto.randomUUID();tables.pos_terminal_print_settings.push({id:otherTerminal,brand_slug:brand,host_user_id:'host-2',config:conf});context.user.userId='host-2';response=await post({action:'automatic',saleId:sale.id,terminalId:otherTerminal});const other=(await response.json()).diagnostic;assert.equal(other.ticket,'ALREADY_REGISTERED');assert.equal('jobId'in other,false,'duplicate belonging to another host is not disclosed');context.user.userId='host';tables.pos_terminal_print_settings.pop();
const key=crypto.randomUUID();response=await post({action:'reprint',saleId:sale.id,requestKey:key});assert.equal(response.status,200);const reprint=(await response.json()).jobs[0];assert.equal(reprint.kind,'reprint');assert.equal(reprint.payload.data[0].type,'pixel');assert.ok(reprint.payload.data[0].data.includes('&lt;script&gt;'));
await post({action:'reprint',saleId:sale.id,requestKey:key});assert.equal(tables.pos_terminal_print_jobs.length,3);
allowed=new Set(['PRODUCTS_READ']);assert.equal((await post({action:'reprint',saleId:sale.id,requestKey:crypto.randomUUID()})).status,403);allowed=new Set(Object.keys(permissions.RETAIL_PERMISSIONS));

const job=tables.pos_terminal_print_jobs.find(j=>j.kind==='drawer');const options=qz.configs.create(conf.printer,{copies:1,units:'mm',size:{width:80,height:null},margins:0,scaleContent:false}).config;
assert.equal(job.payload.data[0].type,'raw');assert.equal(job.payload.data[0].flavor,'hex');assert.deepEqual([...Buffer.from(job.payload.data[0].data,'hex')],[27,112,0,25,250]);
const message=JSON.stringify({call:'print',params:{printer:{name:conf.printer},options,data:job.payload.data},timestamp:Date.now()});const digest=crypto.createHash('sha256').update(message).digest('hex');
response=await post({action:'sign',jobId:job.id,message,digest});assert.equal(response.status,200);const signature=(await response.json()).signature;assert.ok(crypto.verify('SHA512',Buffer.from(digest),keys.publicKey,Buffer.from(signature,'base64')),'QZ digest signature is valid');
assert.equal((await post({action:'sign',jobId:job.id,message,digest})).status,409,'dispatch is one shot');
assert.equal((await post({action:'result',jobId:job.id,status:'failed'})).status,200);assert.equal(job.status,'uncertain');
const receiptJob=tables.pos_terminal_print_jobs.find(j=>j.id===first.diagnostic.jobId),receiptMessage=JSON.stringify({call:'print',params:{printer:{name:conf.printer},options,data:receiptJob.payload.data},timestamp:Date.now()});
assert.equal((await post({action:'sign',jobId:receiptJob.id,message:receiptMessage,digest:crypto.createHash('sha256').update(receiptMessage).digest('hex')})).status,200);assert.equal((await post({action:'result',jobId:receiptJob.id,status:'failed'})).status,200);assert.equal(receiptJob.status,'uncertain','a dispatched ticket cannot be marked definitely failed');
response=await post({action:'reprint',saleId:sale.id,requestKey:crypto.randomUUID()});const raceJob=(await response.json()).jobs[0];simulateResultRace=true;assert.equal((await post({action:'result',jobId:raceJob.id,status:'failed'})).status,409,'a lost status compare-and-set is never reported as recorded');assert.equal(tables.pos_terminal_print_jobs.find(j=>j.id===raceJob.id).status,'spooled');
assert.equal((await post({action:'automatic',saleId:sale.id})).status,200);assert.equal(tables.pos_terminal_print_jobs.filter(j=>j.kind==='drawer').length,1,'uncertain drawer not resent');
assert.equal(sale.status,'completed');assert.equal(tables.pos_sales.length,1,'printing failure cannot create or modify a sale');
const bad=JSON.stringify({call:'file.write',params:{},timestamp:Date.now()});assert.equal((await post({action:'sign',jobId:reprint.id,message:bad,digest:crypto.createHash('sha256').update(bad).digest('hex')})).status,403,'no arbitrary bridge operations');
assert.equal((await post({action:'result',jobId:reprint.id,status:'spooled'})).status,409,'not dispatched cannot claim spooled');
assert.equal((await post({action:'result',jobId:reprint.id,status:'failed'})).status,200);assert.equal(tables.pos_terminal_print_jobs.find(j=>j.id===reprint.id).status,'failed','disconnected bridge recorded without dispatch');
assert.equal((await post({action:'sign',jobId:reprint.id,message,digest})).status,403);

const discovery=JSON.stringify({call:'printers.find',params:{},timestamp:Date.now()});
const discoveryBody={action:'discover-sign',message:discovery,digest:crypto.createHash('sha256').update(discovery).digest('hex')};
response=await post(discoveryBody);assert.equal(response.status,200);
assert.ok(crypto.verify('SHA512',Buffer.from(discoveryBody.digest),keys.publicKey,Buffer.from((await response.json()).signature,'base64')));
allowed=new Set(['PRODUCTS_READ']);assert.equal((await post(discoveryBody)).status,403);
allowed=new Set(Object.keys(permissions.RETAIL_PERMISSIONS));
for(const candidate of [{call:'print',params:{}},{call:'file.write',params:{}},{call:'printers.find',params:{query:'other'}},{call:'printers.find',params:{},timestamp:Date.now()-60000}]){
 const message=JSON.stringify({timestamp:Date.now(),...candidate});
 assert.equal((await post({action:'discover-sign',message,digest:crypto.createHash('sha256').update(message).digest('hex')})).status,403);
}
assert.equal((await post({...discoveryBody,message:'{'})).status,400);
assert.equal((await post({...discoveryBody,digest:'wrong'})).status,403);
delete process.env.POS_QZ_PRIVATE_KEY;delete process.env.POS_QZ_CERTIFICATE;
response=await post({action:'automatic',saleId:sale.id});assert.equal(response.status,200);const noSigner=await response.json();assert.equal(noSigner.unavailable,true);assert.equal(noSigner.diagnostic.ticket,'SIGNING_UNAVAILABLE');assert.equal(noSigner.diagnostic.signingCode,'QZ_SIGNER_MISSING');
assert.equal((await post({action:'configure',config:conf})).status,400,'cannot enable automatic printing without a trusted signer');
process.env.POS_QZ_MANUAL_TEST='true';process.env.POS_QZ_MANUAL_BRAND=brand;process.env.POS_QZ_MANUAL_TERMINAL=terminalId;
for(const environment of ['production','development','']){
 process.env.VERCEL_ENV=environment;
 assert.equal((await post({...discoveryBody,manualTest:true})).status,403,'manual mode denied outside Preview');
}
process.env.VERCEL_ENV='preview';
process.env.POS_QZ_MANUAL_TERMINAL='another';assert.equal((await post({...discoveryBody,manualTest:true})).status,403);process.env.POS_QZ_MANUAL_TERMINAL=terminalId;
process.env.POS_QZ_MANUAL_BRAND='another';assert.equal((await post({...discoveryBody,manualTest:true})).status,403);process.env.POS_QZ_MANUAL_BRAND=brand;
assert.equal((await post(discoveryBody)).status,503,'no silent unsigned fallback without opt-in');
response=await post({...discoveryBody,manualTest:true});assert.equal(response.status,200);
assert.equal((await response.json()).signature,'','manual approval sends no claimed identity/signature');
allowed=new Set(['PRODUCTS_READ']);assert.equal((await post({...discoveryBody,manualTest:true})).status,403);
allowed=new Set(Object.keys(permissions.RETAIL_PERMISSIONS));
response=await post({action:'test',requestKey:crypto.randomUUID(),manualTest:true});assert.equal(response.status,200);
const manualJob=(await response.json()).jobs[0];
const manualMessage=JSON.stringify({call:'print',params:{printer:{name:conf.printer},options,data:manualJob.payload.data},timestamp:Date.now()});
const manualBody={action:'sign',jobId:manualJob.id,message:manualMessage,digest:crypto.createHash('sha256').update(manualMessage).digest('hex'),manualTest:true};
assert.equal((await post({...manualBody,message:bad,digest:crypto.createHash('sha256').update(bad).digest('hex')})).status,403,'manual mode does not allow arbitrary commands');
response=await post(manualBody);assert.equal(response.status,200);assert.equal((await response.json()).signature,'');
assert.equal((await post(manualBody)).status,409,'manual approval still dispatches once');
assert.equal((await post({action:'result',jobId:manualJob.id,status:'failed',manualTest:true})).status,200);
assert.equal(sale.status,'completed');assert.equal(tables.pos_sales.length,1);

// Execute the actual client against the route. QZ UI/hardware is simulated here.
const storage=new Map();const browserStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
let lockQueue=Promise.resolve();const navigator={locks:{request:(_name,options,callback)=>{const invoke=typeof options==='function'?options:callback;const current=lockQueue.then(()=>invoke());lockQueue=current.catch(()=>{});return current;}}};
browserStorage.setItem('cometa:print-terminal:'+brand,terminalId);
let certificateCallback,signatureCallback,hashCallback,bridgeConnected=false,certificateSeen=null,wireCalls=0;
const bridgeCall=async(call,params)=>{
 const message=JSON.stringify({call,params,timestamp:Date.now()});
 const digest=await hashCallback(message);
 const signature=await new Promise(signatureCallback(digest));
 assert.equal(signature,'');wireCalls++;
};
const mockQz={
 security:{setCertificatePromise:fn=>{certificateCallback=fn},setSignatureAlgorithm:()=>{},setSignaturePromise:fn=>{signatureCallback=fn}},
 api:{setSha256Type:fn=>{hashCallback=fn}},
 websocket:{isActive:()=>bridgeConnected,disconnect:async()=>{bridgeConnected=false},connect:async opts=>{assert.equal(opts.usingSecure,true);assert.equal(opts.host,'localhost');certificateSeen=await new Promise(certificateCallback);bridgeConnected=true;}},
 printers:{find:async()=>{await bridgeCall('printers.find',{});return ['Fixture USB']}},
 configs:{create:(printer,options)=>({printer,options:qz.configs.create(printer,options).config})},
 print:async(config,data)=>{await bridgeCall('print',{printer:{name:config.printer},options:config.options,data})}
};
const client=load('src/lib/pos/thermal-client.ts',{'./thermal':thermal,'qz-tray':{default:mockQz}},{sessionStorage:browserStorage,localStorage:browserStorage,navigator,AbortController,crypto:crypto.webcrypto,TextEncoder,fetch:async(url,options)=>{
 const request=new Request('https://fixture.test'+url,options?{...options,headers:{...options.headers,origin:'https://fixture.test'}}:undefined);
 return options?.method==='POST'?route.POST(request):route.GET(request);
}});
await assert.rejects(client.discoverPrinters(brand),/firma/);
client.selectManualTest(brand,true);
assert.deepEqual([...await client.discoverPrinters(brand)],['Fixture USB']);assert.equal(certificateSeen,'');
const realFind=mockQz.printers.find;
mockQz.printers.find=async()=>[];
await assert.rejects(client.discoverPrinters(brand),e=>e.stage==='enumeration'&&/cero impresoras/.test(e.message));
mockQz.printers.find=async()=>{throw Error('Request blocked by user');};
await assert.rejects(client.discoverPrinters(brand),e=>e.stage==='enumeration'&&/Request blocked by user/.test(e.message));
mockQz.printers.find=realFind;
const realConnect=mockQz.websocket.connect;bridgeConnected=false;
mockQz.websocket.connect=async()=>{throw Error('Connection refused');};
await assert.rejects(client.discoverPrinters(brand),e=>e.stage==='connection'&&/Connection refused/.test(e.message));
mockQz.websocket.connect=realConnect;
const jobsBefore=tables.pos_terminal_print_jobs.length;
await client.printOperation(brand,{action:'reprint',saleId:sale.id,requestKey:crypto.randomUUID()});
assert.equal(tables.pos_terminal_print_jobs.length,jobsBefore+1);assert.equal(tables.pos_terminal_print_jobs.at(-1).status,'spooled');
assert.equal(wireCalls,2);client.selectManualTest(brand,false);

// Integration of the real browser client and real handler over the in-memory
// transport above. A legacy profile marker belongs to A. B cannot recover it;
// a separately authenticated supervisor can acknowledge only that work. No QZ
// call, sale, drawer or mutation of the original job occurs during recovery.
const operatorA=staff.id,originalRole=staff.role,originalSession=staffSessionId;
const fixtureB=crypto.randomUUID(),fixtureSupervisor=crypto.randomUUID();
const legacyJob=tables.pos_terminal_print_jobs.find(j=>j.id===first.diagnostic.jobId);
assert.equal(legacyJob.staff_id,operatorA);assert.equal(legacyJob.status,'uncertain');
const originalJob=JSON.stringify(legacyJob),originalSale=JSON.stringify(sale);
const originalWireCalls=wireCalls,originalJobCount=tables.pos_terminal_print_jobs.length;
const holdKey='cometa:qz-uncertain:v1';
browserStorage.setItem(holdKey,JSON.stringify({brand,terminalId,jobId:legacyJob.id}));
staff.id=fixtureB;staff.role='CASHIER';staffSessionId=crypto.randomUUID();
await assert.rejects(client.prepareThermalReview(brand),e=>e.code==='RECOVERY_PERMISSION');
assert.equal(client.thermalUncertaintyReference(brand),legacyJob.id);
staff.id=fixtureSupervisor;staff.role='MANAGER';staffSessionId=crypto.randomUUID();
const preparedReview=await client.prepareThermalReview(brand);
assert.equal(preparedReview.jobId,legacyJob.id);assert.equal(client.thermalUncertaintyReference(brand),legacyJob.id);
const acknowledged=await client.acknowledgeThermalUncertainty(brand,preparedReview.jobId,preparedReview.sessionBinding);
assert.equal(acknowledged.jobStatus,'uncertain');assert.equal(browserStorage.getItem(holdKey),null);
assert.equal(JSON.stringify(legacyJob),originalJob);assert.equal(JSON.stringify(sale),originalSale);
assert.equal(wireCalls,originalWireCalls);assert.equal(tables.pos_terminal_print_jobs.length,originalJobCount);
// After explicit review, B can deliberately prepare a fresh copy of the
// existing synthetic sale. Preparing a job does not dispatch it or open cash.
staff.id=fixtureB;staff.role='CASHIER';staffSessionId=crypto.randomUUID();
response=await post({action:'reprint',saleId:sale.id,requestKey:crypto.randomUUID()});
assert.equal(response.status,200);const nextJob=(await response.json()).jobs;
assert.equal(nextJob.length,1);assert.equal(nextJob[0].kind,'reprint');assert.notEqual(nextJob[0].id,legacyJob.id);
assert.equal(tables.pos_terminal_print_jobs.find(j=>j.id===nextJob[0].id).status,'requested');
assert.equal(JSON.stringify(legacyJob),originalJob);assert.equal(JSON.stringify(sale),originalSale);assert.equal(wireCalls,originalWireCalls);
tables.pos_terminal_print_jobs=tables.pos_terminal_print_jobs.filter(j=>j.id!==nextJob[0].id);
staff.id=operatorA;staff.role=originalRole;staffSessionId=originalSession;
assert.equal(tables.pos_terminal_print_jobs.length,originalJobCount);
console.log('PASS integración cliente + handler: marcador legado de A, B denegado, supervisor autorizado, B prepara copia sin despacho; sin QZ, venta ni cajón. Base en memoria.');

await assert.rejects(client.discoverPrinters(brand),/firma/);
delete process.env.POS_QZ_MANUAL_TEST;delete process.env.VERCEL_ENV;
console.log('PASS manual Preview opt-in: production denied, no silent fallback, permission and payload checks, one-shot dispatch, failure preserves sale. QZ dialogs/hardware not tested.');

console.log('PASS software only: cash/card/transfer/mixed, one-shot jobs, reprint isolation, uncertain drawer, safe HTML, signature validation, server permission denial, admin expiry and non-admin inactivity. No hardware or real sales.');

// Reuse the existing browser receipt, with a server permission check per request.
let browserAllowed=true,printLocation='location';
const rows=[sale,{...sale,id:crypto.randomUUID(),brand_slug:'other'},{...sale,id:crypto.randomUUID(),location_id:'other-location'}];
const receiptContext={...context,admin:{from:table=>{
 if(table==='pos_branding'||table==='pos_staff')return from(table);
 assert.equal(table,'pos_sales');let filtered=rows;
 const query={select:()=>query,order:()=>query,range:()=>query,eq:(k,v)=>{filtered=filtered.filter(r=>r[k]===v);return query},in:(k,v)=>{filtered=filtered.filter(r=>v.includes(r[k]));return query},then:resolve=>Promise.resolve({data:filtered,error:null,count:filtered.length}).then(resolve)};return query;
}}};
const receiptRoute=load('src/app/api/pos/sales/route.ts',{
 '@/lib/pos/thermal':thermal,
 '@/lib/pos/mutation-access':{},
 '@/lib/pos/server':{...server,getPagination:()=>({page:1,pageSize:100,from:0,to:99}),assertDatabaseResult:e=>{if(e)throw Error('db')}},
 '@/lib/pos/access':{requirePosOperationalAccess:async()=>receiptContext},
 '@/lib/pos/staff-server':{requireRetailPermission:async(_,permission)=>{assert.equal(permission,'REPRINT');if(!browserAllowed)throw new ApiError(403,'denied','denied');return{staff,locationId:printLocation}}}
});
const browserReceipt=id=>receiptRoute.GET(new Request('https://fixture.test/api/pos/sales?brandSlug=fixture&print=1'+(id?'&saleId='+id:'')));
response=await browserReceipt(sale.id);assert.equal(response.status,200);const printed=await response.json();assert.equal(printed.sales.length,1);assert.match(printed.receiptHtml,/COPIA \/ REIMPRESIÓN/);assert.match(printed.receiptHtml,/Operador: Operador sintético/);
browserAllowed=false;assert.equal((await browserReceipt(sale.id)).status,403);browserAllowed=true;
assert.equal((await browserReceipt()).status,400);
for(const row of rows.slice(1)){response=await browserReceipt(row.id);assert.equal(response.status,200);assert.equal((await response.json()).sales.length,0);}
assert.equal(sale.status,'completed');console.log('PASS native receipt authorization, confirmed sale and brand/location isolation. No print or drawer command executed.');

Object.assign(process.env,signerEnv);
const orderId=crypto.randomUUID(),paymentId=crypto.randomUUID(),paymentKey=crypto.randomUUID();
tables.pos_retail_order_payments=[{id:paymentId,order_id:orderId,request_key:paymentKey,brand_slug:brand,staff_id:staff.id,host_user_id:'host',cash_session_id:sale.cash_session_id,created_at:new Date().toISOString(),method:'cash',amount:500,tendered:500,change:0}];
tables.pos_retail_order_events=[{order_id:orderId,brand_slug:brand,request_key:paymentKey,result:{order:{id:orderId,folio:'A-FIXTURE',state:'active',location_id:'location',contact:'SYNTHETIC',quote:sale,total:1000,paid:500,created_at:new Date().toISOString()}}}];
response=await post({action:'order-payment',orderId,paymentId});assert.equal(response.status,200);const abono=(await response.json()).jobs;assert.deepEqual(abono.map(j=>j.kind),['receipt','drawer']);
response=await post({action:'order-payment',orderId,paymentId});assert.equal((await response.json()).jobs.length,0);
for(const method of ['card','transfer']){const p={...tables.pos_retail_order_payments[0],id:crypto.randomUUID(),request_key:crypto.randomUUID(),method};tables.pos_retail_order_payments.push(p);tables.pos_retail_order_events.push({...tables.pos_retail_order_events[0],request_key:p.request_key});response=await post({action:'order-payment',orderId,paymentId:p.id});assert.equal(response.status,200);assert.deepEqual((await response.json()).jobs.map(j=>j.kind),['receipt']);}
tables.pos_retail_order_payments[0].created_at=new Date(Date.now()-600000).toISOString();assert.equal((await post({action:'order-payment',orderId,paymentId})).status,409);
assert.equal(tables.pos_sales.length,1);console.log('PASS order payments: confirmed cash opens once, card/transfer never open, stale payment cannot trigger drawer, no new sale');

// Direct QZ order copies are authorized, snapshot based, and never open cash drawers.
tables.pos_retail_orders=[{...tables.pos_retail_order_events[0].result.order,id:orderId,brand_slug:brand,customer_id:'fixture-customer'}];
tables.pos_customers=[{id:'fixture-customer',brand_slug:brand,first_name:'Cliente',last_name:'Sintético'}];
tables.pos_terminal_print_settings[0].config={...conf,receiptMode:'epson-tm-t20ii'};
const copyKey=crypto.randomUUID(),orderCopyJobsBefore=tables.pos_terminal_print_jobs.length;
response=await post({action:'order-reprint',orderId,requestKey:copyKey});assert.equal(response.status,200);
const orderCopy=(await response.json()).jobs[0];assert.equal(orderCopy.kind,'reprint');assert.equal(orderCopy.payload.data[0].data,'1B40');assert.match(orderCopy.payload.data[1].data,/COPIA/);assert.equal(orderCopy.payload.data[2].data,'1D564200');assert.equal(tables.pos_terminal_print_jobs.length,orderCopyJobsBefore+1);
response=await post({action:'order-reprint',orderId,requestKey:copyKey});assert.equal((await response.json()).jobs.length,0);
const copyMessage=JSON.stringify({call:'print',params:{printer:{name:conf.printer},options:thermal.qzPrintOptions(80,'epson-tm-t20ii'),data:orderCopy.payload.data},timestamp:Date.now()});
assert.equal((await post({action:'sign',jobId:orderCopy.id,message:copyMessage,digest:crypto.createHash('sha256').update(copyMessage).digest('hex')})).status,200);
allowed.delete('REPRINT');assert.equal((await post({action:'order-reprint',orderId,requestKey:crypto.randomUUID()})).status,403);allowed.add('REPRINT');
context.device={locationId:'foreign'};assert.equal((await post({action:'order-reprint',orderId,requestKey:crypto.randomUUID()})).status,403);delete context.device;
console.log('PASS QZ raw order copy: exact signed payload, scoped permission/location, deduplication, no drawer');

// Long QZ test is a bounded synthetic receipt, not a POS sale or a drawer job.
const salesBeforeTest=JSON.stringify(tables.pos_sales),jobsBeforeLong=tables.pos_terminal_print_jobs.length;
response=await post({action:'test',testLength:'long',requestKey:crypto.randomUUID()});assert.equal(response.status,200);
const longJobs=(await response.json()).jobs;assert.equal(longJobs.length,1);assert.equal(longJobs[0].kind,'test');
assert.match(longJobs[0].payload.data[1].data,/PRUEBA LARGA/);assert.match(longJobs[0].payload.data[1].data,/Prueba ficticia 20/);
assert.equal(JSON.stringify(tables.pos_sales),salesBeforeTest);assert.equal(tables.pos_terminal_print_jobs.length,jobsBeforeLong+1);assert.equal(tables.pos_terminal_print_jobs.at(-1).kind,'test');
response=await post({action:'test',testLength:'short',requestKey:crypto.randomUUID()});assert.equal(response.status,200);const shortJobs=(await response.json()).jobs;assert.equal(shortJobs.length,1);assert.equal(shortJobs[0].kind,'test');assert.doesNotMatch(shortJobs[0].payload.data[1].data,/Prueba ficticia 20/);assert.equal(JSON.stringify(tables.pos_sales),salesBeforeTest);
for(const invalid of ['huge', ['long'], null])assert.equal((await post({action:'test',testLength:invalid,requestKey:crypto.randomUUID()})).status,400);
assert.equal((await post({action:'reprint',saleId:sale.id,testLength:'long',requestKey:crypto.randomUUID()})).status,400);
allowed.delete('SETTINGS');assert.equal((await post({action:'test',testLength:'long',requestKey:crypto.randomUUID()})).status,403);allowed.add('SETTINGS');
console.log('PASS bounded long QZ test: synthetic job only, no sale or drawer, permissions and invalid lengths rejected. No physical printer.');
