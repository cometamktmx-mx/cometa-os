import 'server-only';
import Stripe from 'stripe';
import {PosApiError,type PosRequestContext} from './server';
import {isMagentaLaunchPreview} from '../comu/magenta-preview-isolation';
import {isMagentaPreviewRuntimeConfigured} from '../comu/magenta-preview-api';
import {storeStripeRuntime,storePurchasesBlocked,storeExplicitPurchaseHold,assertStoreAccount,hasStoreConnectWebhook,type StorePaymentAccount} from '../../../packages/own-storefront/stripe-runtime';

const configurationErrors=new Set(['STORE_PAYMENT_MODE_INVALID','STORE_LIVE_RELEASE_NOT_APPROVED','STORE_LIVE_ONBOARDING_NOT_APPROVED','STORE_PAYMENT_KEY_MODE_MISMATCH']);

// Capability reported to the UI and enforced again by POST. The list is
// server-owned; a held brand in it may use only the single-claim path.
export function storeSingleAttemptCreationPolicy(brandSlug:string,mode:string,env:Record<string,string|undefined>=process.env):'legacy'|'single'|'blocked'{
 const brands=(env.STOREFRONT_ONBOARDING_SINGLE_ATTEMPT_BRANDS??'').split(',').map(value=>value.trim()).filter(Boolean);
 if(!brands.includes(brandSlug))return brandSlug==='magenta-fitwear'&&mode==='live'?'blocked':'legacy';
 if(brands.length>32||new Set(brands).size!==brands.length||brands.some(value=>value.length>80||!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value))||!storeExplicitPurchaseHold(brandSlug,env))return 'blocked';
 return 'single';
}

// Temporary, closed-by-default activation of the existing TEST account only.
// This does not remove the purchase hold or authorize account creation.
export function previewTestBindingVisible(brandSlug:string):boolean{
 const env=process.env;
 return isMagentaLaunchPreview()&&env.VERCEL_GIT_COMMIT_REF==='fix/magenta-apertura-acotada-20261215'&&env.VERCEL_PROJECT_ID==='prj_ecEVtItINKExbKMjTCfterMj1tJy'&&
  brandSlug==='magenta-preview'&&isMagentaPreviewRuntimeConfigured(env)&&storeExplicitPurchaseHold(brandSlug,env);
}
export function previewTestActivationWindow(brandSlug:string,now=Date.now()):boolean{
 const env=process.env,from=env.STOREFRONT_PREVIEW_TEST_ACTIVATION_FROM,until=env.STOREFRONT_PREVIEW_TEST_ACTIVATION_UNTIL;
 const utc=(value:string|undefined)=>{
  if(!value||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(value))return NaN;
  const parsed=Date.parse(value);
  return Number.isFinite(parsed)&&new Date(parsed).toISOString().replace('.000Z','Z')===value?parsed:NaN;
 };
 const start=utc(from),end=utc(until);
 return previewTestBindingVisible(brandSlug)&&env.STOREFRONT_PREVIEW_TEST_ACTIVATION_ENABLED==='true'&&Number.isFinite(now)&&
  Number.isFinite(start)&&Number.isFinite(end)&&end>start&&end-start<=30*60*1000&&start<=now&&now<end;
}

export function storeOnboardingOrigin(env:Record<string,string|undefined>=process.env):URL|null{
 try{
  const u=new URL(env.STOREFRONT_ADMIN_ORIGIN??'');
  return u.protocol==='https:'&&!u.username&&!u.password&&!u.search&&!u.hash&&u.pathname==='/'?u:null;
 }catch{return null;}
}
export function requireStoreOnboardingOrigin():URL{
 const origin=storeOnboardingOrigin();
 if(!origin)throw new PosApiError(503,'POS_WEB_CONFIGURATION_REQUIRED','Falta configurar el origen administrativo autorizado.');
 return origin;
}

// The dedicated key is only for onboarding an explicitly held brand. It is
// never used by checkout, activation or webhook processing.
export function storeOnboardingRuntime(brandSlug:string,env:Record<string,string|undefined>=process.env):ReturnType<typeof storeStripeRuntime>{
 const liveCredentials=[env.STOREFRONT_STRIPE_LIVE_SECRET_KEY,env.STOREFRONT_STRIPE_LIVE_WEBHOOK_SECRET,env.STOREFRONT_STRIPE_LIVE_CONNECT_WEBHOOK_SECRET,env.STOREFRONT_LIVE_ONBOARDING_SECRET_KEY];
 if(env.VERCEL_ENV==='preview'&&liveCredentials.some(value=>value&&value!=='PREVIEW_DISABLED'))throw Error('STORE_LIVE_ONBOARDING_NOT_APPROVED');
 if(env.STOREFRONT_PAYMENTS_MODE==='live'&&storePurchasesBlocked(brandSlug,env)){
  const brands=(env.STOREFRONT_LIVE_ONBOARDING_BRANDS??'').split(',').map(value=>value.trim());
  const validSlug=(value:string)=>value.length<=80&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
  if(!storeExplicitPurchaseHold(brandSlug,env)||env.VERCEL_ENV!=='production'||env.STOREFRONT_LIVE_ENABLED!=='true'||env.STOREFRONT_LIVE_ONBOARDING_ENABLED!=='true'||brands.length>32||brands.some(value=>!validSlug(value))||new Set(brands).size!==brands.length||!brands.includes(brandSlug))throw Error('STORE_LIVE_ONBOARDING_NOT_APPROVED');
  const key=env.STOREFRONT_LIVE_ONBOARDING_SECRET_KEY;
  if(!key||!/^sk_live_\S+$/.test(key))throw Error('STORE_PAYMENT_KEY_MODE_MISMATCH');
  return {mode:'live',live:true,key,webhook:undefined,connectWebhook:undefined};
 }
 if(env.STOREFRONT_PAYMENTS_MODE==='live'&&env.STOREFRONT_LIVE_ENABLED!=='true'){
  if(env.VERCEL_ENV!=='production'||env.STOREFRONT_LIVE_ONBOARDING_ENABLED!=='true')throw Error('STORE_LIVE_ONBOARDING_NOT_APPROVED');
  const brands=(env.STOREFRONT_LIVE_ONBOARDING_BRANDS??'').split(',').map(value=>value.trim());
  const validSlug=(value:string)=>typeof value==='string'&&value.length<=80&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
  if(!validSlug(brandSlug)||brands.length>32||brands.some(value=>!validSlug(value))||!brands.includes(brandSlug))throw Error('STORE_LIVE_ONBOARDING_NOT_APPROVED');
  const key=env.STOREFRONT_STRIPE_LIVE_SECRET_KEY;
  if(!key?.startsWith('sk_live_'))throw Error('STORE_PAYMENT_KEY_MODE_MISMATCH');
  return {mode:'live',live:true,key,webhook:env.STOREFRONT_STRIPE_LIVE_WEBHOOK_SECRET,connectWebhook:env.STOREFRONT_STRIPE_LIVE_CONNECT_WEBHOOK_SECRET};
 }
 return storeStripeRuntime(env);
}
export function requireStoreStripeRuntime(){
 try{return storeStripeRuntime();}catch(error){
  if(error instanceof Error&&configurationErrors.has(error.message))throw new PosApiError(503,'POS_WEB_CONFIGURATION_REQUIRED','Falta completar la configuración de pagos de este entorno. Contacta al administrador técnico.');
  throw error;
 }
}
export function requireStoreOnboardingRuntime(brandSlug:string){
 try{
  return storeOnboardingRuntime(brandSlug);
 }catch(error){
  if(error instanceof Error&&configurationErrors.has(error.message))throw new PosApiError(503,'POS_WEB_CONFIGURATION_REQUIRED','Falta completar la configuración de pagos de este entorno. Contacta al administrador técnico.');
  throw error;
 }
}
export async function storePaymentState(c:PosRequestContext){
 const mode=process.env.STOREFRONT_PAYMENTS_MODE??'test';
 if(mode!=='test'&&mode!=='live')throw new PosApiError(503,'POS_WEB_CONFIGURATION_REQUIRED','La configuración de pagos de este entorno no es válida. Contacta al administrador técnico.');
 const saved=await c.admin.from('store_payment_accounts').select('*').eq('brand_id',c.brand.id).eq('mode',mode).maybeSingle();
 if(saved.error)throw new PosApiError(503,'POS_WEB_LOOKUP_FAILED','No se pudo comprobar la cuenta receptora.');
 const binding=saved.data as (StorePaymentAccount & {updated_at:string;preview_test_activation_snapshot?:unknown})|null;
 let runtime:ReturnType<typeof storeStripeRuntime>|null=null, paymentRuntime:ReturnType<typeof storeStripeRuntime>|null=null;
 try{paymentRuntime=storeStripeRuntime();}catch(error){if(!(error instanceof Error&&configurationErrors.has(error.message)))throw error;}
 try{runtime=storeOnboardingRuntime(c.brand.slug);}catch(error){if(!(error instanceof Error&&configurationErrors.has(error.message)))throw error;}
 const previewMutationsBlocked=isMagentaLaunchPreview();
 const configurationReady=!!paymentRuntime&&hasStoreConnectWebhook(paymentRuntime.connectWebhook);
 const purchaseBlocked=storePurchasesBlocked(c.brand.slug);
 const activationSupported=configurationReady&&((!previewMutationsBlocked&&!purchaseBlocked)||previewTestActivationWindow(c.brand.slug));
 const onboardingOnly=mode==='live'&&process.env.STOREFRONT_LIVE_ENABLED!=='true';
 // An existing account can continue onboarding even when creating a new one
 // is held. This configuration check does not establish that the RPC exists.
 const creationPolicy=storeSingleAttemptCreationPolicy(c.brand.slug,mode);
 const onboardingReconciliationRequired=!!binding&&!binding.stripe_account_id&&(creationPolicy==='single'||c.brand.slug==='magenta-fitwear'&&mode==='live');
 const canCreate=creationPolicy!=='blocked'&&!onboardingReconciliationRequired;
 const onboardingSupported=!previewMutationsBlocked&&!!runtime&&!!storeOnboardingOrigin()&&(configurationReady||onboardingOnly||storeExplicitPurchaseHold(c.brand.slug))&&(!!binding?.stripe_account_id||canCreate);
 if(!runtime)return {mode,runtime:null,binding,account:null,ready:false,configurationReady,onboardingSupported,activationSupported,onboardingReconciliationRequired};
 // An absent binding is not an instruction to use the platform account.
 if(!binding?.stripe_account_id)return {mode,runtime,binding,account:null,ready:false,configurationReady,onboardingSupported,activationSupported,onboardingReconciliationRequired};
 let account:Stripe.Account;
 try{
  account=await new Stripe(runtime.key,{timeout:10000,maxNetworkRetries:1}).accounts.retrieve(binding.stripe_account_id);
  assertStoreAccount(account,c.brand.id,runtime.mode);
 }catch{
  throw new PosApiError(503,'POS_WEB_LOOKUP_FAILED','No se pudo consultar la cuenta receptora en Stripe. Inténtalo de nuevo o contacta al administrador técnico.');
 }
 const ready=!purchaseBlocked&&!!paymentRuntime&&!!binding.active&&account.charges_enabled&&account.payouts_enabled&&account.details_submitted;
 return {mode,runtime,binding,account,ready,configurationReady,onboardingSupported,activationSupported,onboardingReconciliationRequired};
}
export async function syncStorePayment(c:PosRequestContext){
 const state=await storePaymentState(c);
 if(!state.runtime)throw new PosApiError(503,'POS_WEB_CONFIGURATION_REQUIRED','Falta completar la configuración de pagos de este entorno. Contacta al administrador técnico.');
 if(state.binding?.stripe_account_id&&state.account){const a=state.account,r=await c.admin.rpc('store_payment_sync_m9',{p_brand:c.brand.id,p_mode:state.mode,p_account:a.id,p_charges:a.charges_enabled,p_payouts:a.payouts_enabled,p_details:a.details_submitted});if(r.error)throw new PosApiError(503,'POS_WEB_SAVE_FAILED','No se pudieron actualizar las capacidades de la cuenta.');}
 return state;
}
