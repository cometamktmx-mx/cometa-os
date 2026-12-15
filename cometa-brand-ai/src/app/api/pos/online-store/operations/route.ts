import {storePaymentState} from '@/lib/pos/store-payments';
import {presentOrderItems} from '@/lib/pos/order-presentation';
import { requirePosOperationalAccess } from '@/lib/pos/access';
import { requirePosMutationAccess } from '@/lib/pos/mutation-access';
import { assertWebAdministrator } from '@/lib/pos/product-web';
import { getPosMode, requireRetailPermission } from '@/lib/pos/staff-server';
import { getBrandSlugFromUrl, handlePosError, PosApiError, uuidValue } from '@/lib/pos/server';
import { emptyStoreSettings, parseStoreSettings, StoreSettingsValidationError } from '../../../../../../packages/own-storefront/operations-contract';
import { summarizeRefunds, unknownRefundSummary, type RefundSummary } from '../../../../../../packages/own-storefront/refund-summary';
import { refundSummaryEnabled } from '../../../../../../packages/own-storefront/refund-summary-server';
import { carrierContextEnabled } from '@/lib/pos/carrier-context-access';
import { readOrderCarrierSelection } from '@/lib/pos/order-carrier';
import { projectScopedOrderResult } from '@/lib/pos/scoped-store-order';
import { readShippingMode } from '@/lib/pos/quoted-shipping-capability';
import { storeExplicitPurchaseHold } from '../../../../../../packages/own-storefront/stripe-runtime';
import { orderListFilters, parseOrderListSearch, type OrderListFilter } from '../../../../../../packages/own-storefront/order-presentation';
import { parseStoreBellInbox } from '../../../../../../packages/own-storefront/store-bell';
export const dynamic='force-dynamic';
const reply=(value:unknown)=>Response.json(value,{headers:{'Cache-Control':'private, no-store'}});
function failure(e:unknown){const r=handlePosError(e);r.headers.set('Cache-Control','private, no-store');return r;}
async function context(request:Request,mutation=false){
 const c=mutation?await requirePosMutationAccess({brandSlug:getBrandSlugFromUrl(request),operation:'settings.manage'}):await requirePosOperationalAccess({brandSlug:getBrandSlugFromUrl(request),entitlement:'pos.access'});
 assertWebAdministrator(c);
 const operator=await requireRetailPermission(c,'SETTINGS');
 if(await getPosMode(c)!=='RETAIL')throw new PosApiError(409,'POS_WEB_RETAIL_ONLY','Disponible para Retail.');
 return {...c,operator,scoped:c.brand.slug==='magenta-preview'||c.brand.slug==='magenta-fitwear'};
}
// Identifiers are obtained solely from the server-validated operator/device
// context. Database functions revalidate them while holding the relevant locks.
function scopedActor(c:Awaited<ReturnType<typeof context>>){
 if(!c.device)throw new PosApiError(403,'POS_DEVICE_REQUIRED','Registra esta terminal para una sucursal autorizada.');
 if(!c.operator)throw new PosApiError(401,'POS_STAFF_SESSION_REQUIRED','Selecciona un operador autorizado.');
 if(!c.user.authSessionId||!c.operator.staff.locationId||!c.operator.locationId||
  c.device.locationId!==c.operator.locationId||c.operator.staff.locationId!==c.operator.locationId)
  throw new PosApiError(403,'POS_STAFF_LOCATION_FORBIDDEN','El operador y la terminal deben tener la misma sucursal autorizada.');
 return {p_brand:c.brand.slug,p_host:c.user.userId,p_session:c.operator.id,p_device:c.device.id,p_auth_session:c.user.authSessionId};
}
function scopedFailure(error:{message?:string;code?:string}|null){
 if(error?.code==='42501'||/STORE_SCOPE_DENIED/.test(error?.message??''))throw new PosApiError(403,'POS_STAFF_LOCATION_FORBIDDEN','No se pudo acreditar la terminal y la sucursal. Vuelve a iniciar sesión.');
 if(error?.code==='P0002'||/STORE_SCOPE_NOT_FOUND/.test(error?.message??''))throw new PosApiError(404,'POS_NOT_FOUND','Pedido o aviso no disponible para esta sucursal.');
 if(error?.code==='22023')throw new PosApiError(400,'POS_VALIDATION_ERROR','Consulta inválida.');
 if(error?.code==='55P03'||error?.code==='57014')throw new PosApiError(503,'POS_WEB_LOOKUP_FAILED','La consulta está ocupada. Vuelve a intentarlo.');
 throw new PosApiError(503,'POS_WEB_LOOKUP_FAILED','No se pudo verificar el acceso a esta sucursal. Vuelve a consultar.');
}
function settingsActorOf(c:Awaited<ReturnType<typeof context>>){
 if(!c.scoped||!c.operator)return null;
 return {brand:c.brand.slug,host:c.user.userId,session:c.operator.id,staff:c.operator.staff.id,staffLocation:c.operator.staff.locationId??null,location:c.operator.locationId??null,device:c.device?.id??null};
}
function sameSettingsActor(value:unknown,expected:NonNullable<ReturnType<typeof settingsActorOf>>){
 if(!value||typeof value!=='object'||Array.isArray(value))return false;
 const a=value as Record<string,unknown>,keys=['brand','host','session','staff','staffLocation','location','device'] as const;
 return Object.keys(a).length===keys.length&&keys.every(key=>Object.hasOwn(a,key)&&a[key]===expected[key]);
}
async function shippingMode(c:Awaited<ReturnType<typeof context>>){return readShippingMode(c.brand,()=>c.admin.rpc('store_notification_list_m7',{p_brand:c.brand.slug,p_actor:c.user.userId}));}
async function stripeState(c:Awaited<ReturnType<typeof context>>){try{const s=await storePaymentState(c);return {mode:s.mode,model:'CONNECTED_DIRECT',merchantConnection:s.ready?'ENABLED':s.binding?.stripe_account_id?'PENDING':'NOT_CONNECTED',onboardingSupported:s.onboardingSupported,status:s.ready&&s.configurationReady?(s.mode==='live'?'LIVE_CONFIGURED':'TEST_CONFIGURED'):'NOT_CONFIGURED',account:s.ready?s.account?.id??null:null,chargesEnabled:s.account?.charges_enabled??null,payoutsEnabled:s.account?.payouts_enabled??null,detailsSubmitted:s.account?.details_submitted??null};}catch{return {status:'UNAVAILABLE',account:null};}}
const orderFields='id,status,payment_method,delivery_method,preparation_status,delivery_status,tracking,refund_required,operation_revision,currency,total_cents,subtotal_cents,shipping_cents,created_at,contact,delivery_snapshot';
async function orderRefundSummary(c:Awaited<ReturnType<typeof context>>,order:{id:string;total_cents:number;currency:string}):Promise<RefundSummary>{
 try{
  // This follows operator/brand authorization and returns only an aggregate.
  const r=await c.admin.from('store_orders').select('finance_refunds_v1').eq('brand_id',c.brand.id).eq('id',order.id).maybeSingle();
  return r.error||!r.data?unknownRefundSummary():summarizeRefunds(r.data.finance_refunds_v1,order.total_cents,order.currency);
 }catch{return unknownRefundSummary();}
}
export async function GET(request:Request){try{const c=await context(request),query=new URL(request.url).searchParams,view=query.get('view')??'settings';
 if(view==='orders'){
  const inputOrder=query.get('order');const id=inputOrder?uuidValue(inputOrder,'order')?.toLowerCase()??null:null;
  if(c.scoped){
   if(['page','filter','search','list','order'].some(key=>query.getAll(key).length>1))throw new PosApiError(400,'POS_VALIDATION_ERROR','Consulta de pedidos inválida.');
   const paged=!id&&query.get('list')==='1',rawPage=query.get('page')??'1',filter=query.get('filter')??'all',search=query.get('search')??'';
   if(!/^[1-9][0-9]{0,4}$/.test(rawPage)||!orderListFilters.includes(filter as OrderListFilter))throw new PosApiError(400,'POS_VALIDATION_ERROR','Consulta de pedidos inválida.');
   try{parseOrderListSearch(search);}catch(e){throw new PosApiError(400,'POS_VALIDATION_ERROR',e instanceof Error?e.message:'Búsqueda inválida.');}
   const result=await c.admin.rpc('store_location_order_read_v1',{...scopedActor(c),p_order:id,p_page:Number(rawPage),p_filter:filter,p_search:search,p_unpaged:!paged});
   if(result.error||!result.data)scopedFailure(result.error);
   let projected:ReturnType<typeof projectScopedOrderResult>;
   try{projected=projectScopedOrderResult(result.data,c.brand.id,id,refundSummaryEnabled(c.brand.slug,'admin'));}catch{throw new PosApiError(503,'POS_WEB_LOOKUP_FAILED','No se pudo validar el resultado de pedidos.');}
   if(id&&'items' in projected){
    // Catalog enrichment remains brand-scoped. It must not receive the RPC's
    // server-only finance/carrier envelope.
    const items=await presentOrderItems(c,projected.items as Parameters<typeof presentOrderItems>[1]);
    return reply({...projected,items});
   }
   if(!paged&&'pagination' in projected)return reply({orders:projected.orders});
   return reply(projected);
  }
  // The existing unpaged contract remains available to other consumers.
  // Filters and counts are applied by the database before slicing the list.
  if(!id&&query.get('list')==='1'){
   if(['page','filter','search','list'].some(key=>query.getAll(key).length>1))throw new PosApiError(400,'POS_VALIDATION_ERROR','Consulta de pedidos inválida.');
   const rawPage=query.get('page')??'1',filter=query.get('filter')??'all',rawSearch=query.get('search')??'';
   if(!/^[1-9][0-9]{0,4}$/.test(rawPage)||!orderListFilters.includes(filter as OrderListFilter))throw new PosApiError(400,'POS_VALIDATION_ERROR','Consulta de pedidos inválida.');
   let search:ReturnType<typeof parseOrderListSearch>;try{search=parseOrderListSearch(rawSearch);}catch(e){throw new PosApiError(400,'POS_VALIDATION_ERROR',e instanceof Error?e.message:'Búsqueda inválida.');}
   const page=Number(rawPage),pageSize=25;
   let list=c.admin.from('store_orders').select(orderFields,{count:'exact'}).eq('brand_id',c.brand.id);
   if(filter==='to_prepare')list=list.eq('status','PAID').in('preparation_status',['NEW','PREPARING']).eq('delivery_status','PENDING');
   if(filter==='ready')list=list.eq('status','PAID').eq('preparation_status','READY').eq('delivery_status','PENDING');
   if(filter==='in_transit')list=list.eq('delivery_status','SHIPPED');
   if(filter==='issues')list=list.eq('status','PAYMENT_REVIEW');
   if(search.kind==='folio')list=list.gte('id',search.lower).lte('id',search.upper);
   if(search.kind==='name')list=list.ilike('contact->>name',search.pattern);
   const result=await list.order('created_at',{ascending:false}).order('id',{ascending:true}).range((page-1)*pageSize,page*pageSize-1);
   if(result.error||!Number.isSafeInteger(result.count)||Number(result.count)<0)throw new PosApiError(503,'POS_WEB_LOOKUP_FAILED','No se pudieron consultar los pedidos.');
   return reply({orders:result.data??[],pagination:{page,pageSize,total:result.count}});
  }
  let q=c.admin.from('store_orders').select(orderFields).eq('brand_id',c.brand.id);
  if(id)q=q.eq('id',id);
  const orders=await q.order('created_at',{ascending:false}).order('id').limit(100);if(orders.error)throw new PosApiError(503,'POS_WEB_LOOKUP_FAILED','Pedidos no disponibles. Comprueba las migraciones.');
  if(!id)return reply({orders:orders.data??[]});if(!orders.data?.length)throw new PosApiError(404,'POS_NOT_FOUND','Pedido no disponible.');
  const [items,events,refundSummary,carrierSelection]=await Promise.all([c.admin.from('store_order_items').select('id,product_id,variant_id,quantity,unit_cents,snapshot').eq('order_id',id),c.admin.from('store_order_events').select('id,order_id,kind,created_at,detail').eq('brand_id',c.brand.id).eq('order_id',id).order('created_at').order('id'),refundSummaryEnabled(c.brand.slug,'admin')?orderRefundSummary(c,orders.data[0]):Promise.resolve(undefined),readOrderCarrierSelection(c,orders.data[0])]);if(items.error||events.error)throw new PosApiError(503,'POS_WEB_LOOKUP_FAILED','No se pudo recuperar el detalle.');return reply({orders:[{...orders.data[0],...(refundSummary?{refundSummary}:{}),...(orders.data[0].delivery_method==='SHIPPING'?{carrierSelection}:{})}],items:await presentOrderItems(c,items.data??[]),events:events.data});
 }
 if(view==='notifications'){
  if(c.scoped){
   const r=await c.admin.rpc('store_location_notifications_v1',{...scopedActor(c),p_history:query.get('includeRead')==='1'});
   if(r.error||!r.data)scopedFailure(r.error);
   const inbox=parseStoreBellInbox(r.data);if(!inbox)throw new PosApiError(503,'POS_WEB_LOOKUP_FAILED','No se pudo validar el estado de avisos.');
   return reply({count:inbox.count,historicalOmitted:inbox.historicalOmitted,notifications:inbox.notifications.map(n=>({event_id:n.event_id,read_at:n.read_at,store_order_events:{order_id:n.store_order_events.order_id,kind:n.store_order_events.kind,created_at:n.store_order_events.created_at}}))});
  }
  const r=await c.admin.rpc(query.get('includeRead')==='1'?'store_notification_history_m8':'store_notification_list_m7',{p_brand:c.brand.slug,p_actor:c.user.userId});
  if(r.error||!r.data)throw new PosApiError(503,'POS_WEB_LOOKUP_FAILED','Avisos no disponibles.');return reply(r.data);
 }
 if(view!=='settings')throw new PosApiError(400,'POS_VALIDATION_ERROR','Consulta inválida.');
 const [settings,locations,products,members,payment,shippingCapability]=await Promise.all([
 c.admin.from('store_settings').select('revision,document').eq('brand_id',c.brand.id).maybeSingle(),c.admin.from('pos_locations').select('id,name,currency').eq('brand_slug',c.brand.slug).eq('active',true),c.admin.from('pos_products').select('id,name').eq('brand_slug',c.brand.slug).order('name').limit(500),c.admin.from('user_brand_access').select('user_id,access_role').eq('brand_slug',c.brand.slug).eq('status','active').in('access_role',['owner','admin']),stripeState(c),shippingMode(c)]);
 if(settings.error||locations.error||products.error||members.error)throw new PosApiError(503,'POS_WEB_LOOKUP_FAILED','Configuración no disponible. Comprueba las migraciones.');
 let url:string|null=null;try{const mapping:unknown=JSON.parse(process.env.OWN_STOREFRONT_URLS??'{}');if(mapping&&typeof mapping==='object'){const v=(mapping as Record<string,unknown>)[c.brand.slug];if(typeof v==='string'){const u=new URL(v);if(u.protocol==='https:'&&!u.username&&!u.password)url=u.origin;}}}catch{/* no configured URL */}
 // Resolve only the actor and active administrators of the already-authorized brand.
 const recipients=[...new Set([c.user.userId,...(members.data??[]).map(m=>m.user_id)])];
 const profiles=await c.admin.from('user_profiles').select('user_id,email,full_name').in('user_id',recipients);
 if(profiles.error)throw new PosApiError(503,'POS_WEB_LOOKUP_FAILED','No se pudieron consultar los responsables de esta marca.');
 const recipientDetails=await Promise.all(recipients.map(async id=>{
  const profile=profiles.data?.find(p=>p.user_id===id);
  let name=typeof profile?.full_name==='string'?profile.full_name.trim():null,email=typeof profile?.email==='string'?profile.email.trim():null;
  if(!email){const result=await c.admin.auth.admin.getUserById(id);if(result.error||!result.data.user)throw new PosApiError(503,'POS_WEB_LOOKUP_FAILED','No se pudo consultar un responsable de esta marca.');email=result.data.user.email??null;const fullName:unknown=result.data.user.user_metadata?.full_name;if(!name&&typeof fullName==='string')name=fullName.trim();}
  return {id,name,email,role:members.data?.find(m=>m.user_id===id)?.access_role??'admin'};
 }));
 // Bind the settings document to the same server-validated actor that
 // authorized this response. A stale client context must not release a
 // different operator's in-memory draft after a successful GET.
 if(c.scoped&&!c.operator)throw new PosApiError(401,'POS_STAFF_SESSION_REQUIRED','Selecciona un operador autorizado.');
 const settingsActor=settingsActorOf(c);
 return reply({revision:settings.data?.revision??0,document:settings.data?.document??emptyStoreSettings(),locations:locations.data,products:products.data,recipients,recipientDetails,payment,shippingCapability,domain:{url,status:url?'CONFIGURED_NOT_VERIFIED':'NOT_CONFIGURED'},...(settingsActor?{settingsActor}:{}),...(carrierContextEnabled(c.brand.slug)?{carrierContextAvailable:true}:{})});
 }catch(e){return failure(e);}}
export async function POST(request:Request){try{const c=await context(request,true);const raw=await request.text();if(raw.length>65000)throw new PosApiError(400,'POS_VALIDATION_ERROR','Solicitud demasiado grande.');let value:unknown;try{value=JSON.parse(raw);}catch{throw new PosApiError(400,'POS_VALIDATION_ERROR','Solicitud inválida.');}if(!value||typeof value!=='object'||Array.isArray(value))throw new PosApiError(400,'POS_VALIDATION_ERROR','Solicitud inválida.');const b=value as Record<string,unknown>;let result,actionOrder:string|null=null;
 if(b.action==='reconcileSettings'){
  if(Object.keys(b).length!==3||!Object.hasOwn(b,'revision')||!Object.hasOwn(b,'actor')||!Number.isSafeInteger(b.revision)||Number(b.revision)<0||Number(b.revision)>=2147483647)throw new PosApiError(400,'POS_VALIDATION_ERROR','Revisión inválida.');
  if(c.brand.id!=='e3e98412-4ece-4cea-bd92-377ebc68a4e7'||c.brand.slug!=='magenta-preview'||process.env.NEXT_PUBLIC_SUPABASE_URL!=='https://ephmrsjnpkcgddulvckj.supabase.co'||process.env.VERCEL_ENV!=='preview'||process.env.VERCEL_PROJECT_ID!=='prj_ecEVtItINKExbKMjTCfterMj1tJy'||process.env.VERCEL_GIT_COMMIT_REF!=='fix/magenta-apertura-acotada-20261215'||!storeExplicitPurchaseHold('magenta-preview',process.env))throw new PosApiError(403,'POS_WEB_DENIED','No se puede conciliar desde este entorno.');
  const actor=settingsActorOf(c);
  // Client identity is only a restriction: authorization always comes from c.
  if(!actor||!c.device||!c.user.authSessionId||!actor.location||actor.staffLocation!==actor.location||c.device.locationId!==actor.location||!sameSettingsActor(b.actor,actor))throw new PosApiError(403,'POS_STAFF_LOCATION_FORBIDDEN','La sesión o sucursal cambió. Vuelve a iniciar sesión.');
  const r=await c.admin.rpc('store_settings_reconcile_fence_v1',{p_brand:c.brand.slug,p_host:c.user.userId,p_session:actor.session,p_device:c.device.id,p_auth_session:c.user.authSessionId,p_revision:b.revision});
  if(r.error||!r.data||typeof r.data!=='object'||Array.isArray(r.data))throw new PosApiError(503,'POS_WEB_SAVE_FAILED','No se pudo confirmar la conciliación. Tus cambios se conservan.');
  const x=r.data as Record<string,unknown>;if(!['FENCED','ADVANCED'].includes(String(x.outcome))||!Number.isSafeInteger(x.revision)||Number(x.revision)<=Number(b.revision))throw new PosApiError(503,'POS_WEB_SAVE_FAILED','No se pudo confirmar la conciliación. Tus cambios se conservan.');
  return reply({result:{outcome:x.outcome,revision:x.revision}});
 }else if(b.action==='closeShipping'){
  if(Object.keys(b).length!==2||!Object.hasOwn(b,'revision')||!Number.isSafeInteger(b.revision)||Number(b.revision)<0||Number(b.revision)>=2147483647)throw new PosApiError(400,'POS_VALIDATION_ERROR','Revisión inválida.');
  if(c.brand.id!=='e3e98412-4ece-4cea-bd92-377ebc68a4e7'||c.brand.slug!=='magenta-preview'
   ||process.env.NEXT_PUBLIC_SUPABASE_URL!=='https://ephmrsjnpkcgddulvckj.supabase.co'
   ||process.env.VERCEL_ENV!=='preview'||process.env.VERCEL_PROJECT_ID!=='prj_ecEVtItINKExbKMjTCfterMj1tJy'
   ||process.env.VERCEL_GIT_COMMIT_REF!=='fix/magenta-apertura-acotada-20261215'||!storeExplicitPurchaseHold('magenta-preview',process.env))
   throw new PosApiError(403,'POS_WEB_DENIED','No se puede cerrar el envío desde este entorno.');
  result=await c.admin.rpc('store_shipping_disable_preview_v1',{p_brand:c.brand.slug,p_actor:c.user.userId,p_revision:b.revision});
 }else if(b.action==='settings'){
  if(Object.keys(b).some(k=>!['action','revision','document'].includes(k))||!Number.isSafeInteger(b.revision)||Number(b.revision)<0||Number(b.revision)>=2147483647)throw new PosApiError(400,'POS_VALIDATION_ERROR','Revisión inválida.');const mode=await shippingMode(c);
  // Report the unavailable guard before asking for legacy fields that the UI
  // intentionally hides. This rejects the request; it never accepts the body.
  const rawDocument=b.document&&typeof b.document==='object'&&!Array.isArray(b.document)?b.document as Record<string,unknown>:null;
  const rawShipping=rawDocument?.shipping&&typeof rawDocument.shipping==='object'&&!Array.isArray(rawDocument.shipping)?rawDocument.shipping as Record<string,unknown>:null;
  if(mode==='UNAVAILABLE'&&rawShipping?.enabled===true)throw new PosApiError(409,'POS_WEB_SAVE_FAILED','No se puede verificar la protección de envíos cotizados. Mantén el envío desactivado y vuelve a consultar.');
  let document;try{document=parseStoreSettings(b.document,{quotedShipping:mode==='QUOTED'});}catch(e){const fields=e instanceof StoreSettingsValidationError?e.fields:{document:'Configuración inválida.'};console.info('STORE_SETTINGS_VALIDATION',{fields:Object.keys(fields)});throw new PosApiError(400,'POS_VALIDATION_ERROR',e instanceof Error?e.message:'Configuración inválida.',{fields});}
  if(mode==='UNAVAILABLE'&&document.shipping.enabled)throw new PosApiError(409,'POS_WEB_SAVE_FAILED','No se puede verificar la protección de envíos cotizados. Mantén el envío desactivado y vuelve a consultar.');
  if(mode!=='LEGACY'){
   // Keep hidden legacy coverage and prices as saved, including while protection cannot be verified.
   const previous=await c.admin.from('store_settings').select('revision,document').eq('brand_id',c.brand.id).maybeSingle();
   if(previous.error)throw new PosApiError(503,'POS_WEB_LOOKUP_FAILED','No se pudo verificar la configuración anterior.');
   const current=previous.data?.document??emptyStoreSettings();
   if(previous.data&&previous.data.revision!==b.revision)throw new PosApiError(409,'POS_WEB_CONFLICT','La configuración cambió. Recarga antes de guardar.');
   const a=document.shipping,old=current?.shipping;
   if(!old||(['country','postalPrefixes','feeCents','freeFromCents','minDays','maxDays'] as const).some(key=>JSON.stringify(a[key])!==JSON.stringify(old[key])))throw new PosApiError(409,'POS_WEB_CONFLICT','Los campos de tarifa fija se conservan sin cambios en el modo cotizado.');
  }
  if(['magenta-fitwear','magenta-preview'].includes(c.brand.slug)&&document.payments.whatsapp)throw new PosApiError(409,'POS_WEB_SAVE_FAILED','El pago por WhatsApp no está disponible para este lanzamiento; desactiva el ajuste anterior antes de guardar.');
  const payment=document.payments.stripe?await stripeState(c):null;if(payment&&!['TEST_CONFIGURED','LIVE_CONFIGURED'].includes(payment.status))throw new PosApiError(409,'POS_WEB_SAVE_FAILED','Faltan la cuenta receptora y el webhook del modo correspondiente.');
  result=await c.admin.rpc('store_settings_save_m7',{p_brand:c.brand.slug,p_actor:c.user.userId,p_revision:b.revision,p_document:document,p_stripe_account:payment?.account??null});
 }else if(b.action==='read'){
  if(Object.keys(b).some(k=>!['action','event'].includes(k)))throw new PosApiError(400,'POS_VALIDATION_ERROR','Solicitud inválida.');
  const p_event=uuidValue(b.event,'event');
  result=c.scoped?await c.admin.rpc('store_location_notification_read_v1',{...scopedActor(c),p_event}):await c.admin.rpc('store_notification_read_m7',{p_brand:c.brand.slug,p_actor:c.user.userId,p_event});
 }else{
  if(Object.keys(b).some(k=>!['action','order','revision','tracking'].includes(k))||!['PREPARE','READY','SHIP','DELIVER','CANCEL'].includes(String(b.action))||!Number.isSafeInteger(b.revision)||Number(b.revision)<0||typeof (b.tracking??'')!=='string'||String(b.tracking??'').length>200)throw new PosApiError(400,'POS_VALIDATION_ERROR','Acción inválida.');const parsedOrder=uuidValue(b.order,'order');if(!parsedOrder)throw new PosApiError(400,'POS_VALIDATION_ERROR','Pedido inválido.');actionOrder=parsedOrder.toLowerCase();
  result=c.scoped?await c.admin.rpc('store_location_order_action_v1',{...scopedActor(c),p_order:actionOrder,p_revision:b.revision,p_action:b.action,p_tracking:b.tracking??null}):await c.admin.rpc('store_order_action_m7',{p_brand:c.brand.slug,p_actor:c.user.userId,p_order:actionOrder,p_revision:b.revision,p_action:b.action,p_tracking:b.tracking??null});
 }
 if(result.error){
  if(c.scoped&&(b.action==='read'||actionOrder)&&(/STORE_SCOPE/.test(result.error.message??'')||['42501','P0002','55P03','57014','42883','PGRST202'].includes(result.error.code??'')))scopedFailure(result.error);
  if(/DENIED/.test(result.error.message))throw new PosApiError(403,'POS_WEB_DENIED','No tienes permiso.');
  if(b.action==='closeShipping'){
   if(/STORE_CONNECT_ACCOUNT_MISMATCH/.test(result.error.message))throw new PosApiError(409,'POS_WEB_CONFLICT','No se puede conservar la configuración de la cuenta de prueba. No se guardó el cambio.');
   if(/POS_VALIDATION_ERROR/.test(result.error.message))throw new PosApiError(400,'POS_VALIDATION_ERROR','La configuración existente no permite cerrar el envío. Revisa los ajustes antes de reintentar.');
   if(/POS_WEB_CONFLICT/.test(result.error.message))throw new PosApiError(409,'POS_WEB_CONFLICT','La configuración cambió. Recarga antes de guardar.');
   if(/STORE_PROTECTIVE_CLOSE_MISMATCH/.test(result.error.message))throw new PosApiError(503,'POS_WEB_SAVE_FAILED','No se pudo confirmar el cierre de envío. Recarga antes de reintentar.');
  }
  if(/CONFLICT|TRANSITION|PAYMENT_REQUIRED/.test(result.error.message))throw new PosApiError(409,'POS_WEB_CONFLICT','El pedido cambió o la transición no está permitida. Recarga para revisar pago y entrega.');
  throw new PosApiError(503,'POS_WEB_SAVE_FAILED','No se pudo confirmar el cambio. Recarga antes de reintentar.');
 }
 if(actionOrder&&(c.scoped||refundSummaryEnabled(c.brand.slug,'admin'))){
  // The RPC returns the entire database row, including owner and Stripe data.
  // Only return fields already available through the authorized order detail.
  const row:unknown=result.data;
  if(!row||typeof row!=='object'||Array.isArray(row))throw new PosApiError(503,'POS_WEB_SAVE_FAILED','No se pudo confirmar el cambio. Recarga antes de reintentar.');
  const record=row as Record<string,unknown>,fields=orderFields.split(',');
  if(record.id!==actionOrder||record.brand_id!==c.brand.id||!Number.isSafeInteger(record.operation_revision)||Number(record.operation_revision)<0||fields.some(key=>!Object.hasOwn(record,key)))throw new PosApiError(503,'POS_WEB_SAVE_FAILED','No se pudo confirmar el cambio. Recarga antes de reintentar.');
  return reply({result:Object.fromEntries(fields.map(key=>[key,record[key]]))});
 }
 if(actionOrder&&result.data&&typeof result.data==='object'&&!Array.isArray(result.data)){
  // The financial ledger is new and was never part of the legacy API contract.
  const legacy={...result.data};delete legacy.finance_refunds_v1;
  return reply({result:legacy});
 }
 return reply({result:result.data});
 }catch(e){return failure(e);}}
