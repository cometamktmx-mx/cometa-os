"use client";
import {qzPrintOptions,type TerminalPrintConfig} from "./thermal";
export type PrinterStage = "authorization" | "connection" | "enumeration";
export class PrinterError extends Error {
 constructor(public stage:PrinterStage, message:string){super(message);this.name="PrinterError";}
}
function bridgeDetail(error:unknown){return typeof error==="object"&&error!==null&&"message" in error&&typeof error.message==="string"?error.message:typeof error==="string"?error:"El puente no proporcionó detalle.";}
// A separate document avoids hidden modal/layout boxes consuming paper.
// Call only after server authorization of the confirmed document.
export async function printBrowserReceipt(html:string):Promise<void>{
 const frame=document.createElement("iframe");
 frame.title="Comprobante para imprimir";
 frame.style.cssText="position:fixed;left:0;bottom:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none";
 const loaded=new Promise<void>((resolve,reject)=>{frame.onload=()=>resolve();frame.onerror=()=>reject(new Error("No se pudo preparar el comprobante."));});
 frame.srcdoc=html;document.body.appendChild(frame);
 try{await loaded;const target=frame.contentWindow;if(!target)throw new Error("No se pudo abrir el diálogo de impresión.");await target.document.fonts.ready;target.addEventListener("afterprint",()=>frame.remove(),{once:true});target.focus();target.print();}
 catch(error){frame.remove();throw error;}
}
type Job={id:string;kind:string;payload:{printer:string;width:58|80;receiptMode?:TerminalPrintConfig["receiptMode"];data:unknown[]}};
type PrintResponse={ok:boolean;error?:string;code?:string;unavailable?:boolean;jobs?:Job[];diagnostic?:{ticket?:'NO_CONFIG'|'AUTO_DISABLED'|'SIGNING_UNAVAILABLE'|'CREATED'|'ALREADY_REGISTERED';jobId?:string;jobStatus?:string};config?:TerminalPrintConfig|null;certificate?:string;ready?:boolean;signing?:{ready:boolean;code:string;message:string;fingerprint?:string;validTo?:string;trustMode?:string};manualTestAvailable?:boolean;inspection?:{jobId:string;jobStatus:string;kind:string;actorId:string;sessionBinding:string};signature?:string;sessions?:{id:string;register?:{name:string}}[]};
export type PrintProgress={saleId:string;state:'queued'|'preparing'|'no_configuration'|'automatic_disabled'|'authorizing'|'connecting'|'sending'|'spooled'|'not_sent'|'uncertain';message:string;jobId?:string;code?:string;elapsedMs?:number;drawerMessage?:string};
type PrintObserver=(event:PrintProgress)=>void;
class TerminalRequestError extends Error {constructor(public status:number,public code:string,message:string){super(message);this.name='TerminalRequestError';}}
export function manualTestSelected(brand:string){return sessionStorage.getItem(`cometa:qz-manual-test:${brand}`)==="true";}
export function selectManualTest(brand:string,enabled:boolean){
 if(enabled)sessionStorage.setItem(`cometa:qz-manual-test:${brand}`,"true");
 else sessionStorage.removeItem(`cometa:qz-manual-test:${brand}`);
}
let connectionIdentity:string|null=null;
async function connectQz(settings:PrintResponse,manual:boolean,brand:string,scope?:string){
 const qz=(await import("qz-tray")).default;
 const certificate=manual?"":settings.certificate||"";
 const identity=JSON.stringify([brand,terminalId(brand),certificate,manual,scope??crypto.randomUUID()]);
 // Certificate is sent at connection time; never reuse another mode's trust.
 if(qz.websocket.isActive() && connectionIdentity!==identity)await qz.websocket.disconnect();
 qz.security.setCertificatePromise(resolve=>resolve(certificate));
 qz.security.setSignatureAlgorithm("SHA512");
 if(!qz.websocket.isActive())await qz.websocket.connect({host:"localhost",usingSecure:true,retries:1,delay:1});
 connectionIdentity=identity;
 return qz;
}
export function terminalId(brand:string) {
  const key=`cometa:print-terminal:${brand}`;
  let id=localStorage.getItem(key);if(!id){id=crypto.randomUUID();localStorage.setItem(key,id);}return id;
}
export async function terminalRequest(brand:string,body?:Record<string,unknown>,signal?:AbortSignal):Promise<PrintResponse> {
  const id=terminalId(brand),url=`/api/pos/terminal-print?brandSlug=${encodeURIComponent(brand)}`;
  const response=await fetch(body?url:`${url}&terminalId=${id}`,body?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...body,terminalId:id,manualTest:manualTestSelected(brand)}),signal}:{cache:"no-store",signal});
  if(response.status===401||response.redirected&&new URL(response.url).pathname==='/login')throw new TerminalRequestError(401,'POS_STAFF_SESSION_REQUIRED','La sesión venció.');
  const result=await response.json() as PrintResponse;
  if(!response.ok)throw new TerminalRequestError(response.status,typeof result.code==='string'?result.code:'',typeof result.error==='string'?result.error:'No se pudo comunicar con la terminal.');return result;
}
// The lock and marker deliberately cover the whole browser profile, not a brand:
// QZ callbacks are process-global within a page. They contain no receipt data.
const LOCK_NAME='cometa:thermal-qz:v1',HOLD_KEY='cometa:qz-uncertain:v1';
const ownerRecovery='Revisa la impresora y la cola. Si sigue bloqueado, cierra esta pestaña propietaria y consulta la terminal desde otra pestaña autorizada del mismo perfil. Cerrar la pestaña no cancela una orden ya entregada.';
type Hold={brand:string;terminalId:string;jobId:string};
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export class ThermalRecoveryError extends Error {
 constructor(public code:string,message:string){super(message);this.name='ThermalRecoveryError';}
}
let queue=Promise.resolve();
type Pending={visible:Promise<string>;observers:Set<PrintObserver>;last?:PrintProgress};
const pending=new Map<string,Pending>();
function locks(){if(typeof navigator==='undefined'||!navigator.locks)throw new Error('No se puede coordinar la impresora entre pestañas. Usa el comprobante en el navegador.');return navigator.locks;}
function checkHold(){try{if(localStorage.getItem(HOLD_KEY)!==null)throw new Error('Resultado incierto anterior. Revisa la impresora y su cola antes de continuar.');}catch(e){if(e instanceof Error&&e.message.startsWith('Resultado incierto'))throw e;throw new Error('No se puede guardar la protección de impresión. Usa el comprobante en el navegador.');}}
function readHold():Hold|null{
 const raw=localStorage.getItem(HOLD_KEY);if(raw===null)return null;
 let parsed:unknown;try{parsed=JSON.parse(raw);}catch{throw new ThermalRecoveryError('RECOVERY_MARKER_INVALID','La protección guardada está dañada. No se liberó; solicita soporte para esta terminal.');}
 if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw new ThermalRecoveryError('RECOVERY_MARKER_INVALID','La protección guardada está dañada. No se liberó; solicita soporte para esta terminal.');
 const value=parsed as Record<string,unknown>;
 if(Object.keys(value).sort().join(',')!=='brand,jobId,terminalId'||typeof value.brand!=='string'||typeof value.terminalId!=='string'||typeof value.jobId!=='string'||!value.brand||!UUID.test(value.terminalId)||!UUID.test(value.jobId))throw new ThermalRecoveryError('RECOVERY_MARKER_INVALID','La protección guardada está dañada. No se liberó; solicita soporte para esta terminal.');
 return {brand:value.brand,terminalId:value.terminalId,jobId:value.jobId};
}
/** A safe reference for the UI. Reading it never creates or replaces a terminal. */
export function thermalUncertaintyReference(brand:string):string|null{
 try{const hold=readHold();return hold&&hold.brand===brand&&localStorage.getItem(`cometa:print-terminal:${brand}`)===hold.terminalId?hold.jobId:null;}catch{return null;}
}
function setHold(brand:string,jobId:string):Hold{try{const value={brand,terminalId:terminalId(brand),jobId},serialized=JSON.stringify(value);localStorage.setItem(HOLD_KEY,serialized);if(localStorage.getItem(HOLD_KEY)!==serialized)throw new Error();return value;}catch{throw new Error('No se puede guardar la protección de impresión. Usa el comprobante en el navegador.');}}
function clearHold(expected:Hold){try{const current=readHold();if(!current||current.brand!==expected.brand||current.terminalId!==expected.terminalId||current.jobId!==expected.jobId)throw new ThermalRecoveryError('RECOVERY_MARKER_CHANGED','La protección cambió durante la revisión. Consulta nuevamente la referencia antes de confirmar.');localStorage.removeItem(HOLD_KEY);if(localStorage.getItem(HOLD_KEY)!==null)throw new Error();}catch(error){if(error instanceof ThermalRecoveryError)throw error;throw new ThermalRecoveryError('RECOVERY_STORAGE_FAILED','No se pudo actualizar la protección de impresión. Comprueba el almacenamiento del navegador y solicita soporte.');}}
/** Only call after the operator has explicitly reviewed the Windows queue and printer.
 * This does not cancel a previously submitted job or guarantee physical output. */
export type ThermalInspection={jobStatus:'requested'|'dispatched'|'spooled'|'failed'|'uncertain';kind:'receipt'|'drawer'|'test'|'reprint'};
function recoveryRequestError(error:unknown):ThermalRecoveryError{
 if(error instanceof ThermalRecoveryError)return error;
 if(error instanceof TerminalRequestError){
  if(error.code==='POS_STAFF_SESSION_REQUIRED'||error.status===401)return new ThermalRecoveryError('RECOVERY_SESSION','La sesión del operador venció. Inicia sesión de nuevo y vuelve a revisar el trabajo.');
  if(error.code==='POS_PRINT_RECOVERY_SESSION_CHANGED')return new ThermalRecoveryError('RECOVERY_SESSION_CHANGED','Cambió la sesión del operador durante la revisión. La protección sigue activa; vuelve a iniciar la revisión.');
  if(error.code==='POS_PRINT_RECOVERY_FORBIDDEN')return new ThermalRecoveryError('RECOVERY_PERMISSION','Este trabajo pertenece a otro operador. Solicita a un administrador o supervisor autorizado que lo revise.');
  if(error.code==='POS_STAFF_PERMISSION_REQUIRED'||error.status===403)return new ThermalRecoveryError('RECOVERY_PERMISSION','Tu operador no tiene permiso para revisar este trabajo. Solicita a un supervisor autorizado.');
  if(error.code==='POS_PRINT_JOB_UNAVAILABLE')return new ThermalRecoveryError('RECOVERY_JOB_UNAVAILABLE','El trabajo no está disponible para esta marca y terminal. No se liberó la protección; solicita soporte.');
  if(error.code==='POS_PRINT_TERMINAL_UNAVAILABLE')return new ThermalRecoveryError('RECOVERY_TERMINAL_UNAVAILABLE','No se encontró la configuración autorizada de esta terminal. No se liberó la protección; solicita soporte.');
  if(error.code==='POS_PRINT_JOB_LOOKUP_FAILED'||error.code==='POS_SCHEMA_NOT_READY')return new ThermalRecoveryError('RECOVERY_LOOKUP_FAILED','No se pudo consultar el trabajo o la terminal. La protección sigue activa; inténtalo nuevamente.');
 }
 return new ThermalRecoveryError('RECOVERY_NETWORK','No se pudo consultar el trabajo. La protección sigue activa; comprueba la conexión e inténtalo nuevamente.');
}
export type ThermalPreparedReview={jobId:string;sessionBinding:string};
async function reviewThermalUncertainty(brand:string,expected:ThermalPreparedReview|null):Promise<ThermalInspection&ThermalPreparedReview>{
 let coordinator:LockManager;try{coordinator=locks();}catch{throw new ThermalRecoveryError('RECOVERY_COORDINATION','No se puede coordinar la impresora entre pestañas. La protección sigue activa; usa el comprobante en el navegador.');}
 const controller=new AbortController();let expired=false,rejectVisible:(error:Error)=>void=()=>{};
 const timeout=new Promise<never>((_,reject)=>{rejectVisible=reject;});
 let stage:'lock'|'request'='lock';
 const timer=setTimeout(()=>{expired=true;controller.abort();rejectVisible(new ThermalRecoveryError(stage==='lock'?'RECOVERY_BUSY':'RECOVERY_TIMEOUT',stage==='lock'?'Otra pestaña sigue ocupando la impresora; no se liberó la protección. Cierra solo la pestaña propietaria si no responde y vuelve a revisar.':'La consulta tardó demasiado; no se liberó la protección. Inténtalo nuevamente.'));},10000);
 const task=coordinator.request(LOCK_NAME,{mode:'exclusive',signal:controller.signal},async()=>{
  stage='request';
  const hold=readHold();
  if(!hold)throw new ThermalRecoveryError('RECOVERY_NO_MARKER','Ya no hay una protección pendiente. Actualiza la pantalla antes de continuar.');
  if(hold.brand!==brand||localStorage.getItem(`cometa:print-terminal:${brand}`)!==hold.terminalId)throw new ThermalRecoveryError('RECOVERY_SCOPE_MISMATCH','La protección pertenece a otra marca o terminal. No se liberó; solicita soporte.');
  if(expected&&hold.jobId!==expected.jobId)throw new ThermalRecoveryError('RECOVERY_MARKER_CHANGED','La protección cambió después de tu revisión. Consulta nuevamente la referencia antes de confirmar.');
  const inspect=async(action:'inspect'|'acknowledge',sessionBinding?:string)=>{
   const result=await Promise.race([terminalRequest(brand,{action,jobId:hold.jobId,...(action==='acknowledge'?{reviewConfirmed:true,sessionBinding}:{})},controller.signal),timeout]);
   const value=result.inspection;
   if(!value||value.jobId!==hold.jobId||!UUID.test(value.actorId)||!/^[a-f0-9]{64}$/.test(value.sessionBinding)||!['requested','dispatched','spooled','failed','uncertain'].includes(value.jobStatus)||!['receipt','drawer','test','reprint'].includes(value.kind))throw new ThermalRecoveryError('RECOVERY_RESPONSE_INVALID','No se pudo verificar el trabajo pendiente. La protección sigue activa; solicita soporte.');
   return value;
  };
  const inspected=await inspect('inspect');
  if(expired)throw new ThermalRecoveryError('RECOVERY_TIMEOUT','La consulta tardó demasiado; no se liberó la protección.');
  const current=readHold();
  if(!current||current.brand!==hold.brand||current.terminalId!==hold.terminalId||current.jobId!==hold.jobId)throw new ThermalRecoveryError('RECOVERY_MARKER_CHANGED','La protección cambió durante la revisión. Consulta nuevamente la referencia antes de confirmar.');
  if(localStorage.getItem(`cometa:print-terminal:${brand}`)!==hold.terminalId)throw new ThermalRecoveryError('RECOVERY_SCOPE_MISMATCH','Cambió la terminal durante la revisión. La protección sigue activa; solicita soporte.');
  if(!expected)return {jobId:hold.jobId,sessionBinding:inspected.sessionBinding,jobStatus:inspected.jobStatus,kind:inspected.kind} as ThermalInspection&ThermalPreparedReview;
  if(expected.sessionBinding!==inspected.sessionBinding)throw new ThermalRecoveryError('RECOVERY_SESSION_CHANGED','Cambió la sesión del operador durante la revisión. La protección sigue activa; vuelve a iniciar la revisión.');
  const result=await inspect('acknowledge',inspected.sessionBinding);
  if(expired)throw new ThermalRecoveryError('RECOVERY_TIMEOUT','La consulta tardó demasiado; no se liberó la protección.');
  if(inspected.actorId!==result.actorId||inspected.sessionBinding!==result.sessionBinding||inspected.kind!==result.kind)throw new ThermalRecoveryError('RECOVERY_SESSION_CHANGED','Cambió la sesión del operador durante la revisión. La protección sigue activa; vuelve a iniciar la revisión.');
  if(localStorage.getItem(`cometa:print-terminal:${brand}`)!==hold.terminalId)throw new ThermalRecoveryError('RECOVERY_SCOPE_MISMATCH','Cambió la terminal durante la revisión. La protección sigue activa; solicita soporte.');
  clearHold(hold);
  return {jobId:hold.jobId,sessionBinding:result.sessionBinding,jobStatus:result.jobStatus,kind:result.kind} as ThermalInspection&ThermalPreparedReview;
 });
 try{return await Promise.race([task,timeout]);}catch(error){throw recoveryRequestError(error);}finally{clearTimeout(timer);}
}
/** Inspects only. The operator must confirm this exact job after reviewing the physical queue. */
export async function prepareThermalReview(brand:string):Promise<ThermalPreparedReview>{
 const result=await reviewThermalUncertainty(brand,null);return {jobId:result.jobId,sessionBinding:result.sessionBinding};
}
/** The prior inspection binds explicit physical confirmation to the same job and operator session. */
export async function acknowledgeThermalUncertainty(brand:string,expectedJobId:string,expectedSessionBinding:string):Promise<ThermalInspection>{
 if(!UUID.test(expectedJobId)||!/^[a-f0-9]{64}$/.test(expectedSessionBinding))throw new ThermalRecoveryError('RECOVERY_RESPONSE_INVALID','No se pudo verificar la revisión. La protección sigue activa; vuelve a iniciar la revisión.');
 const result=await reviewThermalUncertainty(brand,{jobId:expectedJobId,sessionBinding:expectedSessionBinding});return {jobStatus:result.jobStatus,kind:result.kind};
}
/** True also means protection is unavailable: callers must fail closed. */
export function thermalUncertaintyPending():boolean{try{return typeof navigator==='undefined'||!navigator.locks||localStorage.getItem(HOLD_KEY)!==null;}catch{return true;}}

function startOperation(brand:string,body:Record<string,unknown>,observer?:PrintObserver,scope?:{userId:string;operatorId:string}):Promise<string>{
 const key=JSON.stringify([brand,body.action,body.saleId,body.cashSessionId,body.orderId,body.paymentId,scope?.userId,scope?.operatorId]);
 const existing=pending.get(key);
 if(existing){if(observer){existing.observers.add(observer);if(existing.last)observer(existing.last);}return existing.visible;}
 const started=Date.now(),saleId=typeof body.saleId==='string'?body.saleId:'',observers=new Set<PrintObserver>();if(observer)observers.add(observer);
 let reportVisible:(value:string)=>void=()=>{},rejectVisible:(error:Error)=>void=()=>{},reported=false,cancelled=false,settled=false,failed=false;
 let phase:PrintProgress['state']='queued';
 const visible=new Promise<string>((resolve,reject)=>{reportVisible=resolve;rejectVisible=reject;});
 const record:Pending={visible,observers};pending.set(key,record);
 const emit=(state:PrintProgress['state'],message:string,jobId?:string,code?:string)=>{
  phase=state;if(state==='uncertain'||state==='not_sent')failed=true;
  if(saleId){const p:PrintProgress={saleId,state,message,elapsedMs:Math.max(0,Date.now()-started),...(jobId?{jobId}:{}),...(code?{code}:{}),...(record.last?.drawerMessage?{drawerMessage:record.last.drawerMessage}:{})};record.last=p;for(const listener of observers){try{listener(p);}catch{/* a UI observer must not affect printing */}}}
 };
 const drawerWarning=(message:string)=>{if(record.last){const p={...record.last,drawerMessage:message};record.last=p;for(const listener of observers){try{listener(p);}catch{}}}};
 const finishVisible=(message:string,isFailure=failed)=>{if(!reported){reported=true;if(isFailure)rejectVisible(new Error(message));else reportVisible(message);}};
 emit('queued','Esperando turno de impresión.');
 // QZ stages keep the lock even after reporting a timeout: late bridge work
 // must not overlap another job or another signature callback.
 const stage=async<T>(promise:Promise<T>,ms:number,onTimeout:()=>void):Promise<{value:T;timedOut:boolean}>=>{
  let timedOut=false;const timer=setTimeout(()=>{timedOut=true;cancelled=true;onTimeout();},ms);
  try{return {value:await promise,timedOut};}finally{clearTimeout(timer);}
 };
 // HTTP before QZ has no bridge callback or print side effect. Stop waiting at
 // the deadline and prevent even a late successful response from continuing.
 // Aborting fetch does NOT imply the server did not persist a requested job.
 const httpStage=<T>(start:(signal:AbortSignal)=>Promise<T>,ms:number,onTimeout:()=>void):Promise<{value:T}|null>=>new Promise((resolve,reject)=>{
  const controller=new AbortController();let finished=false;
  const timer=setTimeout(()=>{if(finished)return;finished=true;controller.abort();onTimeout();resolve(null);},ms);
  Promise.resolve().then(()=>start(controller.signal)).then(value=>{if(finished)return;finished=true;clearTimeout(timer);resolve({value});},error=>{if(finished)return;finished=true;clearTimeout(timer);reject(error);});
 });
 const work:Promise<string>=queue.then(async()=>await locks().request(LOCK_NAME,{mode:'exclusive'},async()=>{
  if(cancelled)return 'No se envió el ticket. La venta está guardada.';
  checkHold();
  emit('preparing','Preparando la solicitud de impresión.');
  const preparedStage=await httpStage(signal=>terminalRequest(brand,body,signal),12000,()=>{const m='La solicitud tardó demasiado. No se inició el envío a QZ. El servidor pudo registrar el trabajo: revisa la venta antes de pedir otra copia.';emit('not_sent',m,undefined,'REQUEST_TIMEOUT');finishVisible(m,true);});
  if(!preparedStage)return 'No se inició el envío a QZ. El servidor pudo registrar el trabajo; revisa la venta.';
  const prepared=preparedStage.value;if(cancelled)return 'No se inició el envío a QZ. La venta está guardada.';
  const diagnostic=prepared.diagnostic?.ticket;
  if(diagnostic==='NO_CONFIG')emit('no_configuration','No hay impresora configurada para este navegador y usuario.');
  else if(diagnostic==='AUTO_DISABLED')emit('automatic_disabled','La impresión automática de tickets está desactivada.');
  else if(diagnostic==='SIGNING_UNAVAILABLE'||prepared.unavailable)emit('not_sent','No se envió: la firma de impresión no está disponible.',undefined,'SIGNING_UNAVAILABLE');
  else if(diagnostic==='ALREADY_REGISTERED'){
   const id=prepared.diagnostic?.jobId,status=prepared.diagnostic?.jobStatus;
   if(status==='spooled')emit('spooled','Ticket enviado a la cola anteriormente. La salida física no está confirmada.',id);
   else emit('uncertain','Ya existe una solicitud para esta venta. Comprueba la impresora y su cola antes de pedir una copia.',id,'ALREADY_REGISTERED');
  }
  if(prepared.unavailable)return 'La firma de impresión no está disponible; la venta está guardada.';
  if(!prepared.jobs?.length){if(diagnostic==='NO_CONFIG')return 'No hay impresora configurada para este navegador y usuario.';if(diagnostic==='AUTO_DISABLED')return 'La impresión automática de tickets está desactivada.';if(!diagnostic)emit('uncertain','No se obtuvo una orden nueva. Revisa la impresora antes de pedir una copia.',undefined,'NO_NEW_JOB');return 'No se obtuvo una orden nueva. Revisa la impresora antes de pedir una copia.';}
  const hasTicket=prepared.jobs.some(job=>job.kind!=='drawer');
  const telemetry=(job:Job,stageName:'authorization'|'connection'|'dispatch'|'result',code:'START'|'OK'|'FAILED'|'TIMEOUT'|'UNCERTAIN')=>{
   if(body.action!=='automatic')return;
   void terminalRequest(brand,{action:'diagnostic',jobId:job.id,stage:stageName,code,elapsedMs:Math.min(300000,Math.max(0,Date.now()-started))}).catch(()=>undefined);
  };
  const failUnsent=async(jobs:Job[])=>{if(jobs.some(job=>job.kind==='drawer'))drawerWarning('No se envió la orden pendiente del cajón.');for(const job of jobs){try{await httpStage(signal=>terminalRequest(brand,{action:'result',jobId:job.id,status:'failed'},signal),10000,()=>{});}catch{/* Requested jobs expire; never relabel a potentially dispatched job here. */}}};
  if(hasTicket)emit('authorizing','Comprobando la firma y la configuración.');for(const job of prepared.jobs)telemetry(job,'authorization','START');
  const settingsStage=await httpStage(signal=>terminalRequest(brand,undefined,signal),12000,()=>{const m='No se pudo completar la comprobación de firma. No se inició el envío a QZ; revisa la venta antes de pedir otra copia.';if(hasTicket)emit('not_sent',m,undefined,'SETTINGS_TIMEOUT');else drawerWarning('No se pudo comprobar la firma para el cajón.');finishVisible(m,true);});
  if(!settingsStage){void failUnsent(prepared.jobs);return 'No se inició el envío a QZ. La venta está guardada.';}
  const settings=settingsStage.value;if(cancelled){await failUnsent(prepared.jobs);return 'No se inició el envío a QZ. La venta está guardada.';}
  const manual=settings.manualTestAvailable===true && manualTestSelected(brand);
  if(!manual&&(!settings.ready||!settings.certificate)){for(const job of prepared.jobs)telemetry(job,'authorization','FAILED');await failUnsent(prepared.jobs);const m='No se envió: la firma confiable de COMETA no está disponible.';failed=true;if(hasTicket)emit('not_sent',m,undefined,settings.signing?.code??'SIGNING_UNAVAILABLE');else drawerWarning('No se envió la orden del cajón: firma no disponible.');return m;}
  for(const job of prepared.jobs){telemetry(job,'authorization','OK');telemetry(job,'connection','START');}
  if(hasTicket)emit('connecting','Conectando con QZ de forma segura.');
  let qz:Awaited<ReturnType<typeof connectQz>>;const connectionHold=setHold(brand,prepared.jobs[0].id);
  try{const connected=await stage(connectQz(settings,manual,brand,scope?JSON.stringify(scope):undefined),15000,()=>{const m='QZ no respondió. No se inició el envío. Si sigue bloqueado, revisa la impresora y cierra esta pestaña; después consulta la terminal desde otra pestaña autorizada.';if(hasTicket)emit('not_sent',m,undefined,'CONNECTION_TIMEOUT');else drawerWarning('No se envió la orden del cajón: QZ no respondió.');finishVisible(m,true);});qz=connected.value;}
  catch{clearHold(connectionHold);for(const job of prepared.jobs)telemetry(job,'connection','FAILED');await failUnsent(prepared.jobs);const m='No se envió: no fue posible conectar con QZ. Comprueba que esté abierto y permite la conexión local.';failed=true;if(hasTicket)emit('not_sent',m,undefined,'QZ_CONNECTION');else drawerWarning('No se envió la orden del cajón: QZ no está conectado.');return m;}
  clearHold(connectionHold);
  if(cancelled){void failUnsent(prepared.jobs);return 'No se inició el envío a QZ. La venta está guardada.';}
  for(const job of prepared.jobs)telemetry(job,'connection','OK');
  let signedMessage='';
  qz.api.setSha256Type(async(message:string)=>{signedMessage=message;const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(message));return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');});
  const sent:string[]=[];
  for(let i=0;i<prepared.jobs.length;i++){
   const job=prepared.jobs[i],isTicket=job.kind!=='drawer',inflight=new Set<Promise<void>>();const warnPendingDrawer=()=>{if(prepared.jobs!.slice(i+1).some(next=>next.kind==='drawer'))drawerWarning('No se enviará la orden pendiente del cajón.');};let invoked=false,accepted=false,jobClosed=false,hold:Hold|null=null,signCode='';
   if(cancelled){await failUnsent(prepared.jobs.slice(i));break;}
   qz.security.setSignaturePromise((digest:string)=>(resolve:(signature:string)=>void,reject:(error:unknown)=>void)=>{
    if(jobClosed||cancelled){reject(new Error('Solicitud de firma detenida.'));return;}
    const call=terminalRequest(brand,{action:'sign',jobId:job.id,message:signedMessage,digest}).then(result=>{if(jobClosed||cancelled)reject(new Error('Resultado de firma tardío.'));else resolve(result.signature||'');},error=>{if(error instanceof TerminalRequestError&&/^POS_[A-Z0-9_]+$/.test(error.code))signCode=error.code;reject(new Error('No se pudo confirmar la firma.'));}).then(()=>undefined);
    inflight.add(call);void call.finally(()=>inflight.delete(call));
   });
   try{
    const config=qz.configs.create(job.payload.printer,qzPrintOptions(job.payload.width,job.payload.receiptMode));
    hold=setHold(brand,job.id);invoked=true;telemetry(job,'dispatch','START');if(isTicket)emit('sending','Enviando ticket a QZ.',job.id);
    await stage(qz.print(config,job.payload.data),20000,()=>{telemetry(job,'dispatch','TIMEOUT');warnPendingDrawer();const m=`Resultado incierto. ${ownerRecovery}`;if(isTicket)emit('uncertain',m,job.id,'QZ_TIMEOUT');else drawerWarning(`Resultado incierto del cajón. ${ownerRecovery}`);finishVisible(m,true);});
    accepted=true;jobClosed=true;
    if(cancelled)throw new Error('Resultado tardío: requiere revisión.');
    await stage(Promise.allSettled([...inflight]),10000,()=>{telemetry(job,'authorization','TIMEOUT');warnPendingDrawer();const m=`QZ aceptó la orden, pero sigue pendiente una confirmación. ${ownerRecovery}`;if(isTicket)emit('uncertain',m,job.id,'SIGNATURE_TIMEOUT');else drawerWarning(`Confirmación del cajón pendiente. ${ownerRecovery}`);finishVisible(m,true);});
    telemetry(job,'dispatch','OK');telemetry(job,'result','START');
    await stage(terminalRequest(brand,{action:'result',jobId:job.id,status:'spooled'}),10000,()=>{telemetry(job,'result','TIMEOUT');warnPendingDrawer();const m=`QZ aceptó la orden, pero no se confirmó su registro. ${ownerRecovery}`;if(isTicket)emit('uncertain',m,job.id,'RESULT_TIMEOUT');else drawerWarning(`Registro del cajón pendiente. ${ownerRecovery}`);finishVisible(m,true);});
    if(cancelled)throw new Error('Resultado tardío: requiere revisión.');
    clearHold(hold);
    telemetry(job,'result','OK');
    const m=isTicket?'Ticket enviado a la cola. La salida física no está confirmada.':'Cajón: orden enviada; apertura física no confirmada.';sent.push(m);if(isTicket)emit('spooled',m,job.id);
   }catch(error){
    jobClosed=true;
    failed=true;
    if(invoked){warnPendingDrawer();const m=accepted?`QZ aceptó la orden, pero falló la confirmación del registro. ${ownerRecovery}`:signCode?`No se pudo autorizar la firma. Resultado incierto. ${ownerRecovery}`:`Resultado incierto. ${ownerRecovery}`;if(isTicket)emit('uncertain',m,job.id,accepted?'RESULT_UNCONFIRMED':signCode||'QZ_UNCERTAIN');else drawerWarning(`Resultado incierto del cajón. ${ownerRecovery}`);finishVisible(m,true);
     await Promise.allSettled([...inflight]);telemetry(job,'result','UNCERTAIN');try{await stage(terminalRequest(brand,{action:'result',jobId:job.id,status:'uncertain'}),10000,()=>{finishVisible('Resultado incierto: comprueba la impresora y su cola.',true);});}catch{/* keep persistent quarantine */}
     await failUnsent(prepared.jobs.slice(i+1));return m;
    }
    const m='No se envió: no se pudo preparar la impresora. La venta está guardada.';if(isTicket)emit('not_sent',m,job.id,'CONFIGURATION_FAILED');else drawerWarning('No se pudo preparar la orden del cajón.');await failUnsent(prepared.jobs.slice(i));return m;
   }
  }
  if(!sent.length&&diagnostic==='NO_CONFIG')return 'No hay impresora configurada para este navegador y usuario.';
  if(!sent.length&&diagnostic==='AUTO_DISABLED')return 'La impresión automática de tickets está desactivada.';
  return sent.join(' ')||'No se inició el envío a QZ. La venta está guardada.';
 }));
 // Timeout while waiting for an earlier tab/job: no new QZ work starts later.
 const waitTimer=setTimeout(()=>{if(!settled&&phase==='queued'){cancelled=true;const m='La impresora sigue ocupada; este ticket no se ha enviado. La venta está guardada.';emit('not_sent',m,undefined,'QUEUE_TIMEOUT');finishVisible(m);}},15000);
 queue=work.then(()=>undefined,()=>undefined);
 void work.then(message=>finishVisible(message),error=>{
  const e=error instanceof TerminalRequestError?error:null;
  const m=e?.status===401||e?.status===403?'No se envió el ticket. Revisa la sesión y los permisos de la terminal.':error instanceof Error&&error.message.startsWith('Resultado incierto')?error.message:'No se pudo preparar la impresión. La venta está guardada; revisa la terminal.';
  emit('not_sent',m,undefined,e?.code||'PRINT_UNAVAILABLE');finishVisible(m);
 }).finally(()=>{settled=true;clearTimeout(waitTimer);pending.delete(key);});
 return visible;
}
export function printOperation(brand:string,body:Record<string,unknown>):Promise<string>{return startOperation(brand,body);}
export async function printSaleOperation(brand:string,saleId:string,onUpdate:PrintObserver,scope:{userId:string;operatorId:string}):Promise<void>{if(!scope?.userId||!scope.operatorId){onUpdate({saleId,state:'not_sent',message:'No se puede verificar la identidad del operador; la venta está guardada.',code:'ACTOR_UNAVAILABLE'});return;}try{await startOperation(brand,{action:'automatic',saleId},onUpdate,scope);}catch{/* Observer receives the terminal state; the sale stays separate. */}}

// Discovery shares the print queue to preserve each job's signing callback.
export function discoverPrinters(brand:string,onStage?:(stage:PrinterStage)=>void):Promise<string[]> {
 let expired=false,rejectVisible:(error:PrinterError)=>void=()=>{},currentStage:PrinterStage='authorization';
 const controller=new AbortController();
 const visibleTimeout=new Promise<never>((_,reject)=>{rejectVisible=reject;});
 const timer=setTimeout(()=>{expired=true;controller.abort();rejectVisible(new PrinterError(currentStage,currentStage==='authorization'?'La consulta de impresoras tardó demasiado. No se inició ningún ticket.':`La consulta de impresoras sigue bloqueada. No se inició ningún ticket. ${ownerRecovery}`));},20000);
 const task:Promise<string[]>=queue.then(async()=>await locks().request(LOCK_NAME,{mode:'exclusive'},async()=>{
  if(expired)throw new PrinterError('authorization','Consulta de impresoras vencida.');
  onStage?.("authorization");
  // Settings are HTTP-only. A late reply must not enter QZ or keep the lock.
  const settings=await Promise.race([terminalRequest(brand,undefined,controller.signal),visibleTimeout]);
  if(expired)throw new PrinterError('authorization','Consulta de impresoras vencida.');
  const manual=settings.manualTestAvailable===true && manualTestSelected(brand);
  if(!manual && (!settings.ready||!settings.certificate))throw new PrinterError("authorization",`Autorización/firma: ${settings.signing?.message||"Falta la firma central de COMETA."} Conexión QZ y enumeración no comprobadas.`);
  const qz=(await Promise.race([import("qz-tray"),visibleTimeout])).default;
  if(expired)throw new PrinterError('authorization','Consulta de impresoras vencida.');

  let message="";const inflight=new Set<Promise<void>>();
  qz.api.setSha256Type(async value=>{
   message=value;
   const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
   return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
  });
  qz.security.setSignaturePromise(digest=>(resolve,reject)=>{
   if(expired){reject(new PrinterError('authorization','Consulta de impresoras vencida.'));return;}
   const call=terminalRequest(brand,{action:"discover-sign",message,digest}).then(r=>{if(expired)reject(new PrinterError('authorization','Consulta de impresoras vencida.'));else resolve(r.signature||"");},()=>reject(new PrinterError('authorization','No se pudo confirmar la firma de la consulta.'))).then(()=>undefined);
   inflight.add(call);void call.finally(()=>inflight.delete(call));
  });
  try {
  currentStage='connection';onStage?.("connection");
  try {await connectQz(settings,manual,brand);}catch(e){throw new PrinterError("connection",`Conexión QZ: ${bridgeDetail(e)}. Abre QZ Tray y permite el acceso local de este sitio. No omitas alertas TLS. Enumeración aún no realizada.`);}
  if(expired)throw new PrinterError('connection','Consulta de impresoras vencida.');
  currentStage='enumeration';onStage?.("enumeration");
  try {
   const printers=await qz.printers.find();
   if(expired)throw new PrinterError('enumeration','Consulta de impresoras vencida.');
   if(!Array.isArray(printers)||printers.some(p=>typeof p!=="string"))throw new Error("Respuesta de impresoras inválida.");
   if(!printers.length)throw new Error("QZ devolvió cero impresoras. Comprueba que QZ se ejecute con el usuario Windows que tiene instalada la impresora y reinicia QZ después de instalar el controlador.");
   return [...new Set(printers)].sort();
  } catch(e) {
   if(e instanceof PrinterError)throw e;
   throw new PrinterError("enumeration",`Enumeración: conexión QZ establecida, pero la consulta no se completó. ${bridgeDetail(e)}. Revisa el aviso de autorización QZ y vuelve a buscar. Puedes usar impresión por navegador.`);
  }
  } finally {await Promise.allSettled([...inflight]);}
 }));
 queue=task.then(()=>undefined,()=>undefined);
 return Promise.race([task,visibleTimeout]).finally(()=>clearTimeout(timer));
}
