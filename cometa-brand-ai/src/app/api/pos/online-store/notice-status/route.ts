import {requirePosOperationalAccess} from '@/lib/pos/access';
import {assertWebAdministrator} from '@/lib/pos/product-web';
import {getPosMode,requireRetailPermission} from '@/lib/pos/staff-server';
import {getBrandSlugFromUrl,handlePosError,PosApiError,uuidValue} from '@/lib/pos/server';
import {projectNoticeObservations} from '@/lib/pos/order-email-reconcile';
import {createHash} from 'node:crypto';
import {isMagentaPreviewRuntimeConfigured} from '@/lib/comu/magenta-preview-api';
import {storeExplicitPurchaseHold} from '../../../../../../packages/own-storefront/stripe-runtime';

export const dynamic='force-dynamic';
const reply=(value:unknown)=>Response.json(value,{headers:{'Cache-Control':'private, no-store'}});
const fail=(error:unknown)=>{const response=handlePosError(error);response.headers.set('Cache-Control','private, no-store');return response;};

// Read-only Preview candidate. No action endpoint, replay, message material,
// provider identifiers, or caller-supplied actor / location is accepted.
export async function GET(request:Request){
 try{
  if(process.env.VERCEL_ENV!=='preview'||process.env.VERCEL_PROJECT_ID!=='prj_ecEVtItINKExbKMjTCfterMj1tJy'||
   process.env.VERCEL_GIT_COMMIT_REF!=='fix/magenta-apertura-acotada-20261215'||!isMagentaPreviewRuntimeConfigured(process.env)||
   !storeExplicitPurchaseHold('magenta-preview',process.env))
   throw new PosApiError(503,'POS_WEB_LOOKUP_FAILED','La consulta de avisos no está disponible en este entorno.');
  const query=new URL(request.url).searchParams;
  if(query.getAll('brandSlug').length!==1||query.get('brandSlug')!=='magenta-preview'||query.getAll('order').length!==1||
   [...query.keys()].some(key=>key!=='brandSlug'&&key!=='order'))
   throw new PosApiError(400,'POS_VALIDATION_ERROR','Consulta inválida.');
  const order=uuidValue(query.get('order'),'order');
  if(!order)throw new PosApiError(400,'POS_VALIDATION_ERROR','Consulta inválida.');
  const c=await requirePosOperationalAccess({brandSlug:getBrandSlugFromUrl(request),entitlement:'pos.access'});
  assertWebAdministrator(c);
  const operator=await requireRetailPermission(c,'SETTINGS');
  if(await getPosMode(c)!=='RETAIL')throw new PosApiError(409,'POS_WEB_RETAIL_ONLY','Disponible para Retail.');
  if(c.brand.slug!=='magenta-preview'||c.brand.id!=='e3e98412-4ece-4cea-bd92-377ebc68a4e7')
   throw new PosApiError(403,'POS_ACCOUNT_ACCESS_DENIED','No se pudo acreditar la marca.');
  if(!c.device||!operator||!c.user.authSessionId||!operator.staff.locationId||!operator.locationId||
   c.device.locationId!==operator.locationId||operator.staff.locationId!==operator.locationId)
   throw new PosApiError(403,'POS_STAFF_LOCATION_FORBIDDEN','No se pudo acreditar la terminal y sucursal. Vuelve a iniciar sesión.');
  // This digest only detects a stale UI actor; it grants no authority. All
  // values here come from the authenticated server context, then the RPC
  // independently revalidates the same context transactionally.
  const expected=createHash('sha256').update(JSON.stringify(['notice-status-v2',c.user.userId,c.user.authSessionId,operator.id,c.device.id,operator.staff.id,operator.locationId])).digest('hex');
  if(request.headers.get('x-cometa-notice-scope')!==expected)
   throw new PosApiError(409,'POS_SESSION_CHANGED','La sesión cambió. Recarga e inicia sesión de nuevo.');
  const result=await c.admin.rpc('store_magenta_notice_inspect_v1',{p_brand:c.brand.slug,p_host:c.user.userId,
   p_session:operator.id,p_device:c.device.id,p_auth_session:c.user.authSessionId,p_order:order});
  if(result.error||!result.data){
   if(result.error?.code==='42501')throw new PosApiError(403,'POS_STAFF_LOCATION_FORBIDDEN','No se pudo acreditar la terminal y sucursal. Vuelve a iniciar sesión.');
   if(result.error?.code==='P0002')throw new PosApiError(404,'POS_NOT_FOUND','Pedido no disponible para esta sucursal.');
   throw new PosApiError(503,'POS_WEB_LOOKUP_FAILED','No se pudo consultar el estado de los avisos. Vuelve a consultar.');
  }
  let observations:ReturnType<typeof projectNoticeObservations>;
  try{observations=projectNoticeObservations(result.data);}catch{throw new PosApiError(503,'POS_WEB_LOOKUP_FAILED','No se pudo validar el estado de los avisos.');}
  return reply(observations);
 }catch(error){return fail(error);}
}
