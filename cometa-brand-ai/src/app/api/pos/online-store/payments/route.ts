import Stripe from 'stripe';
import {requirePosMutationAccess} from '@/lib/pos/mutation-access';
import {requirePosOperationalAccess} from '@/lib/pos/access';
import {assertWebAdministrator} from '@/lib/pos/product-web';
import {getPosMode,requireRetailPermission} from '@/lib/pos/staff-server';
import {getBrandSlugFromUrl,handlePosError,PosApiError} from '@/lib/pos/server';
import {isMagentaLaunchPreview} from '@/lib/comu/magenta-preview-isolation';
import {storePaymentState,syncStorePayment,requireStoreStripeRuntime,requireStoreOnboardingRuntime,requireStoreOnboardingOrigin} from '@/lib/pos/store-payments';
import {assertStoreAccount,hasStoreConnectWebhook,storePurchasesBlocked,storeExplicitPurchaseHold,type StorePaymentAccount} from '../../../../../../packages/own-storefront/stripe-runtime';
export const dynamic='force-dynamic';
const reply=(data:unknown)=>Response.json(data,{headers:{'Cache-Control':'private, no-store'}});
async function context(request:Request,mutation=false){const c=mutation?await requirePosMutationAccess({brandSlug:getBrandSlugFromUrl(request),operation:'settings.manage'}):await requirePosOperationalAccess({brandSlug:getBrandSlugFromUrl(request),entitlement:'pos.access'});assertWebAdministrator(c);await requireRetailPermission(c,"SETTINGS");if(await getPosMode(c)!=='RETAIL')throw new PosApiError(409,'POS_WEB_RETAIL_ONLY','Disponible para Retail.');return c;}
export async function GET(request:Request){try{const c=await context(request),s=await storePaymentState(c);return reply({mode:s.mode,connected:!!s.binding?.stripe_account_id,active:s.ready,account:s.binding?.stripe_account_id??null,chargesEnabled:s.account?.charges_enabled??null,payoutsEnabled:s.account?.payouts_enabled??null,detailsSubmitted:s.account?.details_submitted??null,configurationReady:s.configurationReady,status:!s.binding?.stripe_account_id?'NOT_CONNECTED':s.ready?'ENABLED':'PENDING',onboardingSupported:s.onboardingSupported,activationSupported:s.activationSupported,onboardingIsolated:storeExplicitPurchaseHold(c.brand.slug)});}catch(e){return handlePosError(e);}}
export async function POST(request:Request){try{
 const c=await context(request,true);
 // The isolated Preview must also be safe when a handler is invoked directly.
 // Authenticate and authorize first; block every payment mutation before effects.
 if(isMagentaLaunchPreview())throw new PosApiError(503,'MAGENTA_PREVIEW_API_DISABLED','La conexión de pagos no está disponible en esta vista previa.');
 const text=await request.text();if(text.length>2000)throw new PosApiError(400,'POS_VALIDATION_ERROR','Solicitud inválida.');let body:unknown;try{body=JSON.parse(text);}catch{throw new PosApiError(400,'POS_VALIDATION_ERROR','Solicitud inválida.');}
 if(!body||typeof body!=='object'||Array.isArray(body))throw new PosApiError(400,'POS_VALIDATION_ERROR','Solicitud inválida.');const b=body as Record<string,unknown>;
 if(Object.keys(b).some(k=>!['action','country'].includes(k))||typeof b.action!=='string'||!['create','onboard','sync','activate'].includes(b.action))throw new PosApiError(400,'POS_VALIDATION_ERROR','Acción inválida.');
 if(b.action==='create'&&(typeof b.country!=='string'||!/^[A-Z]{2}$/.test(b.country)))throw new PosApiError(400,'POS_VALIDATION_ERROR','Indica el país legal de la cuenta con dos letras.');
 if(b.action==='activate'&&storePurchasesBlocked(c.brand.slug))throw new PosApiError(409,'POS_WEB_CONFLICT','La activación de compras aún no está autorizada para esta tienda.');
 // Validate the return origin before creating a Stripe account or mutating its binding.
 const origin=b.action==='create'||b.action==='onboard'?requireStoreOnboardingOrigin():null;
 // Account setup has its own gate. Activating a merchant for purchases still
 // requires the unchanged live-release runtime before any synchronization.
 const runtime=b.action==='activate'?requireStoreStripeRuntime():requireStoreOnboardingRuntime(c.brand.slug),stripe=new Stripe(runtime.key,{timeout:20000,maxNetworkRetries:2});
 if(b.action==='create'){
  const prepared=await c.admin.rpc('store_payment_prepare_m9',{p_brand:c.brand.slug,p_actor:c.user.userId,p_mode:runtime.mode,p_country:b.country});if(prepared.error)throw new PosApiError(409,'POS_WEB_CONFLICT','No se pudo preparar la cuenta. Revisa país y permisos.');const row=prepared.data as StorePaymentAccount;
  if(row.stripe_account_id)return reply({created:false,account:row.stripe_account_id});
  if(Date.now()-Date.parse(row.request_started_at)>23*3600000)throw new PosApiError(409,'POS_WEB_CONFLICT','La creación requiere conciliación antes de reintentar.');
  const account=await stripe.accounts.create({type:'standard',country:row.country,metadata:{store_brand_id:c.brand.id,store_mode:runtime.mode}},{idempotencyKey:'store-account:'+row.request_key});assertStoreAccount(account,c.brand.id,runtime.mode);
  const bound=await c.admin.rpc('store_payment_bind_m9',{p_brand:c.brand.slug,p_actor:c.user.userId,p_mode:runtime.mode,p_request:row.request_key,p_account:account.id});if(bound.error)throw new PosApiError(503,'POS_WEB_SAVE_FAILED','La cuenta se creó; reintenta para recuperar su vinculación sin crear otra.');return reply({created:true,account:account.id});
 }
 const state=await syncStorePayment(c);if(!state.binding?.stripe_account_id||!state.account)throw new PosApiError(409,'POS_WEB_SAVE_FAILED','Primero prepara la cuenta receptora.');
 if(b.action==='activate'){
  if(!hasStoreConnectWebhook(runtime.connectWebhook))throw new PosApiError(409,'POS_WEB_SAVE_FAILED','Falta configurar el webhook Connect del modo correspondiente.');
  const result=await c.admin.rpc('store_payment_activate_m9',{p_brand:c.brand.slug,p_actor:c.user.userId,p_mode:runtime.mode});if(result.error)throw new PosApiError(409,'POS_WEB_SAVE_FAILED','Completa la configuración y habilita cobros y depósitos antes de activar.');return reply({active:true,mode:runtime.mode});
 }
 if(b.action==='sync')return reply({chargesEnabled:state.account.charges_enabled,payoutsEnabled:state.account.payouts_enabled,detailsSubmitted:state.account.details_submitted});
 if(!origin)throw new PosApiError(503,'POS_WEB_CONFIGURATION_REQUIRED','Falta configurar el origen administrativo autorizado.');
 const returnPath='/brand/'+encodeURIComponent(c.brand.slug)+'/pos/online-store';
 const link=await stripe.accountLinks.create({account:state.account.id,type:'account_onboarding',return_url:origin.origin+returnPath+'?section=payments&connect=return',refresh_url:origin.origin+returnPath+'?section=payments&connect=refresh'});
 return reply({url:link.url,expiresAt:link.expires_at});
}catch(e){return handlePosError(e);}}
