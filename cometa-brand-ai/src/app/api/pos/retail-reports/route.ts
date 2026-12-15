import {requirePosOperationalAccess} from "@/lib/pos/access";
import {getPosMode,requireRetailPermission} from "@/lib/pos/staff-server";
import {requirePosPermission} from "@/lib/pos/rbac";
import {getBrandSlugFromUrl,uuidValue,PosApiError,ok,handlePosError,readJsonBody} from "@/lib/pos/server";
export const dynamic="force-dynamic";
export const runtime="nodejs";
// Fail closed for Magenta until its RPC explicitly separates incomplete
// historical coverage from individual provider-confirmed observations.
function magentaRefundCoverageSafe(value:unknown):boolean{
 if(!value||typeof value!=='object'||Array.isArray(value))return false;
 const report=value as Record<string,unknown>;
 if(report.refundCoverage!=='UNKNOWN'||report.confirmedRefunds!==null||!Array.isArray(report.observedConfirmedRefunds)||!Array.isArray(report.orders))return false;
 return report.orders.every(raw=>{
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return false;
  const row=raw as Record<string,unknown>;
  const unavailable=['confirmedRefundCents','pendingRefundCents','reviewRefundCents','failedRefundCents','refundDueCents','netCents'];
  const observed=['observedConfirmedRefundCents','observedPendingRefundCents','observedReviewRefundCents','observedFailedRefundCents'];
  return row.refundCoverage==='UNKNOWN'&&unavailable.every(key=>row[key]===null)&&observed.every(key=>row[key]===null||(typeof row[key]==='number'&&Number.isSafeInteger(row[key])&&Number(row[key])>0));
 });
}
function projectScopedReportMetadata(value:unknown,locationId:string){
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('INVALID_METADATA');
 const root=value as Record<string,unknown>;
 function rows(key:string,fields:readonly string[]){
  const input=root[key];if(!Array.isArray(input)||input.length>10000)throw Error('INVALID_METADATA');
  return input.map(raw=>{
   if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('INVALID_METADATA');
   const row=raw as Record<string,unknown>;
   if(fields.some(field=>!Object.hasOwn(row,field)))throw Error('INVALID_METADATA');
   return Object.fromEntries(fields.map(field=>[field,row[field]]));
  });
 }
 const locations=rows('locations',['id','name','timezone','currency']),staff=rows('staff',['id','name']),registers=rows('registers',['id','name']),openSessions=rows('openSessions',['id','register_id','opened_at','status']);
 const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
 const name=(v:unknown):v is string=>typeof v==='string'&&v.length<=500;
 const unique=(values:Record<string,unknown>[])=>new Set(values.map(row=>String(row.id).toLowerCase())).size===values.length;
 const registerIds=new Set(registers.map(row=>typeof row.id==='string'?row.id.toLowerCase():''));
 if(locations.length!==1||locations.some(row=>!uuid(row.id)||row.id.toLowerCase()!==locationId.toLowerCase()||!name(row.name)||!(row.timezone===null||name(row.timezone))||!(row.currency===null||name(row.currency)))||
  [...staff,...registers].some(row=>!uuid(row.id)||!name(row.name))||!unique(staff)||!unique(registers)||!unique(openSessions)||
  openSessions.some(row=>!uuid(row.id)||!uuid(row.register_id)||typeof row.opened_at!=='string'||!Number.isFinite(Date.parse(row.opened_at))||row.status!=='open'||!registerIds.has(row.register_id.toLowerCase())))throw Error('INVALID_METADATA');
 return {locations,staff,registers,openSessions};
}
async function context(request:Request){
 const c=await requirePosOperationalAccess({brandSlug:getBrandSlugFromUrl(request),entitlement:"pos.reports"});
 if(await getPosMode(c)!=="RETAIL")throw new PosApiError(403,"POS_PERMISSION_REQUIRED","Disponible únicamente en Retail.");
 if(!c.user.isAdmin)requirePosPermission(c,"pos.reports.view");
 const operator=await requireRetailPermission(c,"REPORTS");
 if(!operator)throw new PosApiError(403,"POS_PERMISSION_REQUIRED","Selecciona un operador autorizado.");
 return {c,operator};
}
export async function GET(request:Request){try{
 const {c,operator}=await context(request),u=new URL(request.url);
 if(u.searchParams.get('meta')==='1'){
  const onlineMeta=u.searchParams.get('online')==='1';
  if(onlineMeta){
   const allowed=(process.env.STOREFRONT_ONLINE_FINANCE_BRANDS||'').split(',').map(x=>x.trim()).filter(Boolean);
   if(!allowed.includes(c.brand.slug))return ok({enabled:false});
   if(!['magenta-preview','magenta-fitwear'].includes(c.brand.slug))throw new PosApiError(400,'POS_VALIDATION_ERROR','Filtros online no disponibles para esta marca.');
  }
  if(['magenta-preview','magenta-fitwear'].includes(c.brand.slug)){
   if(!c.device?.id||!c.device.locationId||!c.user.authSessionId||!operator.id||!operator.locationId||!operator.staff.locationId||c.device.locationId!==operator.locationId||operator.staff.locationId!==operator.locationId)throw new PosApiError(403,'POS_PERMISSION_REQUIRED','Registra una terminal y selecciona un operador autorizado de la misma sucursal.');
   const requestedLocation=uuidValue(u.searchParams.get('location'),'location',false);
   if(requestedLocation&&requestedLocation!==operator.locationId)throw new PosApiError(403,'POS_PERMISSION_REQUIRED','Sucursal no autorizada.');
   if(onlineMeta){
   // The scoped RPC revalidates actor and branch and reads one snapshot.
   const result=await c.admin.rpc('store_online_finance_scoped_meta_v1',{p_brand:c.brand.slug,p_host:c.user.userId,p_session:operator.id,p_device:c.device.id,p_auth_session:c.user.authSessionId});
   if(result.error||!result.data){
    if(result.error?.code==='42501'||result.error?.message?.includes('STORE_SCOPE_DENIED'))throw new PosApiError(403,'POS_PERMISSION_REQUIRED','No se pudo acreditar el operador y la terminal para esta sucursal.');
    throw new PosApiError(503,'POS_WEB_LOOKUP_FAILED','Los filtros del reporte no están disponibles para esta terminal. Vuelve a intentarlo más tarde.');
   }
   try{return ok(projectScopedReportMetadata(result.data,operator.locationId));}catch{throw new PosApiError(503,'POS_WEB_LOOKUP_FAILED','No se pudieron validar los filtros del reporte.');}
   }
  }
  const scope=c.device?.locationId||operator.locationId;
  let l=c.admin.from('pos_locations').select('id,name,timezone,currency').eq('brand_slug',c.brand.slug),s=c.admin.from('pos_staff').select('id,name').eq('brand_slug',c.brand.slug),r=c.admin.from('pos_registers').select('id,name').eq('brand_slug',c.brand.slug);
  if(scope){l=l.eq('id',scope);s=s.or(`location_id.is.null,location_id.eq.${scope}`);r=r.eq('location_id',scope);}
  let sessions=c.admin.from('pos_cash_sessions').select('id,register_id,opened_at,status').eq('brand_slug',c.brand.slug).eq('status','open');if(scope)sessions=sessions.eq('location_id',scope);
  const [locations,staff,registers,openSessions]=await Promise.all([l,s,r,sessions]);if(locations.error||staff.error||registers.error||openSessions.error)throw new PosApiError(503,'POS_WEB_LOOKUP_FAILED','No se pudieron cargar los filtros.');
  return ok({locations:locations.data,staff:staff.data,registers:registers.data,openSessions:openSessions.data});
 }
 const from=u.searchParams.get("from"),to=u.searchParams.get("to");
 if(!from||!to||!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to))throw new PosApiError(400,"POS_VALIDATION_ERROR","Selecciona un periodo válido.");
 const location=uuidValue(u.searchParams.get("location"),"location",false),scope=c.device?.locationId||operator.locationId;
 if(scope&&location&&scope!==location)throw new PosApiError(403,"POS_PERMISSION_REQUIRED","Sucursal no autorizada.");
 const method=u.searchParams.get("method")||null;
 if(method&&!['cash','card','transfer','wallet','other'].includes(method))throw new PosApiError(400,"POS_VALIDATION_ERROR","Método inválido.");
 const staff=uuidValue(u.searchParams.get("staff"),"staff",false),register=uuidValue(u.searchParams.get("register"),"register",false),session=uuidValue(u.searchParams.get("session"),"session",false);
 const online=u.searchParams.get("online")==="1";
 if(online){
  // This report is deliberately opt-in per brand. The shared POS report and
  // cash summaries stay unchanged for every other brand.
  const allowed=(process.env.STOREFRONT_ONLINE_FINANCE_BRANDS||"").split(",").map(x=>x.trim()).filter(Boolean);
  if(!allowed.includes(c.brand.slug))return ok({enabled:false});
  const magenta=['magenta-preview','magenta-fitwear'].includes(c.brand.slug);
  if(magenta&&(!c.device?.id||!c.device.locationId||!c.user.authSessionId||!operator.id||!operator.locationId||!operator.staff.locationId||c.device.locationId!==operator.locationId||operator.staff.locationId!==operator.locationId))throw new PosApiError(403,'POS_PERMISSION_REQUIRED','Registra una terminal y selecciona un operador autorizado de la misma sucursal.');
  if(c.device?.locationId&&operator.locationId&&c.device.locationId!==operator.locationId)throw new PosApiError(403,"POS_PERMISSION_REQUIRED","Sucursal no autorizada.");
  if(staff||register||session||method)return ok({enabled:true,unsupportedFilters:true});
  // The Magenta RPC resolves and rechecks operator, terminal, commercial
  // access and branch inside the same transaction as the report.
  const result=magenta?await c.admin.rpc('store_online_finance_scoped_dates_v1',{p_brand:c.brand.slug,p_host:c.user.userId,p_session:operator.id,p_device:c.device?.id,p_auth_session:c.user.authSessionId,p_from:from,p_to:to}):await c.admin.rpc("store_online_finance_dates_v1",{p_brand:c.brand.slug,p_from:from,p_to:to,p_location:scope||location});
  if(result.error||!result.data){
   const message=result.error?.message||"";
   if(magenta&&(result.error?.code==='42501'||message.includes('STORE_SCOPE_DENIED')))throw new PosApiError(403,'POS_PERMISSION_REQUIRED','No se pudo acreditar el operador y la terminal para esta sucursal.');
   if(message.includes("POS_REPORTS_SELECT_LOCATION_TIMEZONE"))throw new PosApiError(409,"POS_WEB_CONFLICT","Selecciona una sucursal: existen distintas zonas horarias o monedas.");
   if(message.includes("POS_REPORTS_INVALID_RANGE"))throw new PosApiError(409,"POS_WEB_CONFLICT","Reduce o revisa el periodo solicitado.");
   throw new PosApiError(503,"POS_WEB_LOOKUP_FAILED","No se pudo consultar el reporte online. No se muestran datos parciales.");
  }
  if(magenta&&!magentaRefundCoverageSafe(result.data))throw new PosApiError(503,'POS_WEB_LOOKUP_FAILED','El historial de reembolsos requiere conciliación. No se pueden mostrar totales completos.');
  return ok({enabled:true,data:result.data});
 }
 const r=await c.admin.rpc("pos_retail_report_v1",{p_brand:c.brand.slug,p_from:from,p_to:to,p_location:scope||location,p_staff:staff,p_register:register,p_session:session,p_method:method});
 if(r.error)throw new PosApiError(409,"POS_WEB_CONFLICT",r.error.message.includes("TIMEZONE")?"Selecciona una sucursal: existen distintas zonas horarias.":r.error.message.includes("RANGE")?"Reduce o revisa el periodo solicitado.":"No se pudo consultar el reporte. No se muestran totales parciales.");
 return ok({data:r.data});
}catch(e){return handlePosError(e);}}
export async function POST(request:Request){try{
 if(request.headers.get("origin")!==new URL(request.url).origin)throw new PosApiError(403,"POS_PERMISSION_REQUIRED","Origen no autorizado.");
 const {c,operator}=await context(request);await requireRetailPermission(c,"CASH");
 const b=await readJsonBody<Record<string,unknown>>(request);
 if(b.action==='reverse'){
  await requireRetailPermission(c,'SETTINGS');
  const id=uuidValue(b.movement_id,'movement_id'),target=uuidValue(b.target_session,'target_session');
  const row=await c.admin.from('pos_retail_money_v1').select('location_id').eq('brand_slug',c.brand.slug).eq('source','movement').eq('id',id).maybeSingle();
  if(row.error||!row.data)throw new PosApiError(404,'POS_NOT_FOUND','Movimiento no disponible.');
  if(c.device&&c.device.locationId!==row.data.location_id||operator.locationId&&operator.locationId!==row.data.location_id)throw new PosApiError(403,'POS_PERMISSION_REQUIRED','Sucursal no autorizada.');
  if(typeof b.reason!=='string'||b.reason.trim().length<3||b.reason.length>500)throw new PosApiError(400,'POS_VALIDATION_ERROR','Indica el motivo del reverso.');
  const result=await c.admin.rpc('pos_retail_reverse_cash_v1',{p_brand:c.brand.slug,p_actor:c.user.userId,p_staff_session:operator.id,p_movement:id,p_target_session:target,p_reason:b.reason.trim(),p_request:uuidValue(b.request_key,'request_key')});
  if(result.error)throw new PosApiError(409,'POS_WEB_CONFLICT','No se pudo revertir. Revisa si ya fue corregido y selecciona un turno abierto de la misma caja física.');
  return ok({movement:result.data});
 }
 if(!['sale','order'].includes(String(b.source))||typeof b.verified!=="boolean"||typeof b.reference!=="string"||!b.reference.trim()||b.reference.length>200||typeof b.reason!=="string"||b.reason.trim().length<3||b.reason.length>1000)throw new PosApiError(400,"POS_VALIDATION_ERROR","Indica referencia y motivo de la verificación manual.");
 const payment=uuidValue(b.payment_id,"payment_id");
 const source=await c.admin.from("pos_retail_money_v1").select("location_id").eq("brand_slug",c.brand.slug).eq("source",b.source).eq("id",payment).maybeSingle();
 if(source.error||!source.data)throw new PosApiError(404,"POS_NOT_FOUND","Movimiento no disponible.");
 if(c.device&&c.device.locationId!==source.data.location_id||operator.locationId&&operator.locationId!==source.data.location_id)throw new PosApiError(403,"POS_PERMISSION_REQUIRED","Sucursal no autorizada.");
 const r=await c.admin.rpc("pos_retail_verify_transfer_v1",{p_brand:c.brand.slug,p_actor:c.user.userId,p_staff:operator.staff.id,p_source:b.source,p_payment:payment,p_verified:b.verified,p_reference:b.reference.trim(),p_reason:b.reason.trim(),p_request:uuidValue(b.request_key,"request_key")});
 if(r.error)throw new PosApiError(409,"POS_WEB_CONFLICT","No se pudo registrar la verificación. Consulta el movimiento antes de reintentar.");
 return ok({verification:r.data});
}catch(e){return handlePosError(e);}}
