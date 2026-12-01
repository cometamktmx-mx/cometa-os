import 'server-only';
import Stripe from 'stripe';
import {PosApiError,type PosRequestContext} from './server';
import {storeStripeRuntime,assertStoreAccount,hasStoreConnectWebhook,type StorePaymentAccount} from '../../../packages/own-storefront/stripe-runtime';

const configurationErrors=new Set(['STORE_PAYMENT_MODE_INVALID','STORE_LIVE_RELEASE_NOT_APPROVED','STORE_PAYMENT_KEY_MODE_MISMATCH']);
export function requireStoreStripeRuntime(){
 try{return storeStripeRuntime();}catch(error){
  if(error instanceof Error&&configurationErrors.has(error.message))throw new PosApiError(503,'POS_WEB_CONFIGURATION_REQUIRED','Falta completar la configuración de pagos de este entorno. Contacta al administrador técnico.');
  throw error;
 }
}
export async function storePaymentState(c:PosRequestContext){
 const mode=process.env.STOREFRONT_PAYMENTS_MODE??'test';
 if(mode!=='test'&&mode!=='live')throw new PosApiError(503,'POS_WEB_CONFIGURATION_REQUIRED','La configuración de pagos de este entorno no es válida. Contacta al administrador técnico.');
 const saved=await c.admin.from('store_payment_accounts').select('*').eq('brand_id',c.brand.id).eq('mode',mode).maybeSingle();
 if(saved.error)throw new PosApiError(503,'POS_WEB_LOOKUP_FAILED','No se pudo comprobar la cuenta receptora.');
 const binding=saved.data as StorePaymentAccount|null;
 let runtime:ReturnType<typeof storeStripeRuntime>;
 try{runtime=storeStripeRuntime();}catch(error){
  if(error instanceof Error&&configurationErrors.has(error.message))return {mode,runtime:null,binding,account:null,ready:false,configurationReady:false};
  throw error;
 }
 const configurationReady=hasStoreConnectWebhook(runtime.connectWebhook);
 // An absent binding is not an instruction to use the platform account.
 if(!binding?.stripe_account_id)return {mode,runtime,binding,account:null,ready:false,configurationReady};
 let account:Stripe.Account;
 try{
  account=await new Stripe(runtime.key,{timeout:10000,maxNetworkRetries:1}).accounts.retrieve(binding.stripe_account_id);
  assertStoreAccount(account,c.brand.id,runtime.mode);
 }catch{
  throw new PosApiError(503,'POS_WEB_LOOKUP_FAILED','No se pudo consultar la cuenta receptora en Stripe. Inténtalo de nuevo o contacta al administrador técnico.');
 }
 const ready=!!binding.active&&account.charges_enabled&&account.payouts_enabled&&account.details_submitted;
 return {mode,runtime,binding,account,ready,configurationReady};
}
export async function syncStorePayment(c:PosRequestContext){
 const state=await storePaymentState(c);
 if(!state.runtime)throw new PosApiError(503,'POS_WEB_CONFIGURATION_REQUIRED','Falta completar la configuración de pagos de este entorno. Contacta al administrador técnico.');
 if(state.binding?.stripe_account_id&&state.account){const a=state.account,r=await c.admin.rpc('store_payment_sync_m9',{p_brand:c.brand.id,p_mode:state.mode,p_account:a.id,p_charges:a.charges_enabled,p_payouts:a.payouts_enabled,p_details:a.details_submitted});if(r.error)throw new PosApiError(503,'POS_WEB_SAVE_FAILED','No se pudieron actualizar las capacidades de la cuenta.');}
 return state;
}
