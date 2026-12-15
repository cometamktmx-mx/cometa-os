import {checkoutStore,stripePayments,storeStripeRuntime} from './checkout-server';
import {assertStoreAccount} from '../../../packages/own-storefront/stripe-runtime';
import type Stripe from 'stripe';

type PaidResolutionArgs = Readonly<{
 p_order:string;p_action:'PAID';p_event:string;p_session:string;p_intent:string|null;p_amount:number|null;p_currency:string|null;
}>;
type ResolutionReply={data:unknown;error:{code?:string}|null;status?:number};
/** The resolver must deduplicate this immutable event under its order lock.
 * Reissue at most once after a transport-level uncertainty, never after a
 * domain rejection. A later Stripe redelivery uses this same event ID. */
async function resolvePaidEventWithBoundedReplay(rpc:(args:PaidResolutionArgs)=>PromiseLike<ResolutionReply>,input:PaidResolutionArgs):Promise<boolean>{
 const args=Object.freeze({...input});
 for(let attempt=0;attempt<2;attempt++){
  try{
   const reply=await rpc(args);
   if(!reply||typeof reply!=='object')return false;
   if(!reply.error&&reply.data&&typeof reply.data==='object'&&!Array.isArray(reply.data)){
    const value=reply.data as Record<string,unknown>;
    return value.id===args.p_order&&(value.status==='PAID'||value.status==='PAYMENT_REVIEW');
   }
   if(!reply.error||reply.status!==0||(reply.error.code!==undefined&&reply.error.code!==''))return false;
  }catch(error){
   // Only a fetch-style transport exception can be replayed here. Other
   // exceptions, including thrown domain failures, remain retryable via 503.
   if(!(error instanceof TypeError)||('code' in error&&error.code)||!['fetch failed','Failed to fetch'].includes(error.message))return false;
  }
 }
 return false;
}
export async function paymentWebhook(request:Request,connect=false){
 let event:Stripe.Event;let stripe:Stripe;let mode:'test'|'live';
 try{const config=storeStripeRuntime();mode=config.mode;stripe=stripePayments();const secret=connect?config.connectWebhook:config.webhook,signature=request.headers.get('stripe-signature');if(!secret||!signature)throw Error();const raw=await request.text();if(raw.length>1000000)throw Error();event=stripe.webhooks.constructEvent(raw,signature,secret);if(event.livemode!==config.live||connect!==!!event.account)throw Error();}catch{return new Response('Invalid signature or mode',{status:400});}
 const types=['checkout.session.completed','checkout.session.async_payment_succeeded','checkout.session.async_payment_failed','checkout.session.expired','refund.created','refund.updated','refund.failed'];
 if(event.type!=='account.updated'&&!types.includes(event.type))return Response.json({received:true});
 try{
  const {slug,db}=checkoutStore(),brand=await db.from('brands').select('id').eq('slug',slug).maybeSingle();if(brand.error||!brand.data)throw Error();
  if(event.type==='account.updated'){
   if(!connect||!event.account)throw Error();const binding=await db.from('store_payment_accounts').select('stripe_account_id').eq('brand_id',brand.data.id).eq('mode',mode).eq('stripe_account_id',event.account).maybeSingle();if(binding.error)throw Error();if(!binding.data)return Response.json({received:true});
   const account=await stripe.accounts.retrieve(event.account);assertStoreAccount(account,brand.data.id,mode);const result=await db.rpc('store_payment_sync_m9',{p_brand:brand.data.id,p_mode:mode,p_account:account.id,p_charges:account.charges_enabled,p_payouts:account.payouts_enabled,p_details:account.details_submitted});if(result.error)throw Error();return Response.json({received:true});
  }
  if(event.type==='refund.created'||event.type==='refund.updated'||event.type==='refund.failed'){
   // Signature/mode were checked above. Re-read the refund in its original
   // Stripe account and locate its Checkout session; never infer a brand from
   // refund metadata or create/refund any payment here.
   const snapshot=event.data.object as Stripe.Refund;
   if(snapshot.object!=='refund'||!/^re_[A-Za-z0-9]+$/.test(snapshot.id)||!Number.isSafeInteger(event.created)||event.created<=0)throw Error();
   const sourceAccount=connect?event.account:(await stripe.accounts.retrieveCurrent()).id;
   if(!sourceAccount)throw Error();
   // Connect endpoints may receive events for many merchants. Ignore an
   // unrelated account only after confirming this brand has no order using it.
   const history=await db.from('store_orders').select('id').eq('brand_id',brand.data.id).eq('stripe_account_ref',sourceAccount).limit(1);
   if(history.error)throw Error();
   if(!history.data?.length)return Response.json({received:true});
   const stripeAccount=connect?sourceAccount:undefined;
   const latest=await stripe.refunds.retrieve(snapshot.id,{}, {stripeAccount});
   const reference=(value:string|{id:string}|null|undefined)=>typeof value==='string'?value:value?.id??null;
   let intent=reference(latest.payment_intent);
   const snapshotIntent=reference(snapshot.payment_intent);
   const chargeId=reference(latest.charge),snapshotChargeId=reference(snapshot.charge);
   if(!intent&&chargeId){
    const charge=await stripe.charges.retrieve(chargeId,{}, {stripeAccount});
    intent=reference(charge.payment_intent);
   }
   if(!intent||!/^pi_[A-Za-z0-9]+$/.test(intent)||
     (snapshotIntent!==null&&snapshotIntent!==intent)||
     (snapshotIntent===null&&(!chargeId||snapshotChargeId!==chargeId))||
     latest.id!==snapshot.id||latest.amount!==snapshot.amount||latest.currency!==snapshot.currency||
     !Number.isSafeInteger(snapshot.amount)||snapshot.amount<=0||
     !snapshot.status||!['pending','requires_action','succeeded','failed','canceled'].includes(snapshot.status))throw Error();
   const sessions=await stripe.checkout.sessions.list({payment_intent:intent,limit:2},{stripeAccount});
   if(sessions.has_more||sessions.data.length!==1)throw Error();
   const brandId=brand.data.id;
   const relevant=sessions.data.filter(session=>session.metadata?.store_brand_id===brandId);
   if(!relevant.length)return Response.json({received:true});
   if(relevant.length!==1)throw Error();
   const session=relevant[0],orderId=session.metadata?.store_order_id;
   if(!orderId||session.client_reference_id!==orderId||session.livemode!==(mode==='live')||
     reference(session.payment_intent)!==intent)throw Error();
   const result=await db.from('store_orders').select('id,status,currency,total_cents,stripe_session_id,stripe_account_ref,payment_intent_id,finance_refunds_v1').eq('id',orderId).eq('brand_id',brand.data.id).maybeSingle();
   if(result.error||!result.data)throw Error();
   const order=result.data;
   if(order.stripe_account_ref!==sourceAccount||order.stripe_session_id!==session.id||
     order.payment_intent_id!==intent||!['PAID','PAYMENT_REVIEW'].includes(order.status)||
     session.amount_total!==order.total_cents||session.currency?.toUpperCase()!==order.currency||
     snapshot.currency.toUpperCase()!==order.currency||snapshot.amount>order.total_cents)throw Error();
   if(latest.status!==snapshot.status){
    // A newer provider state may arrive before the associated webhook. Retry
    // until that state is recorded; older events can then be safely deduped.
    const previous=order.finance_refunds_v1?.[snapshot.id];
    if(!previous||!Number.isSafeInteger(previous.eventCreated)||previous.eventCreated<event.created)throw Error();
   }
   const recorded=await db.rpc('store_record_stripe_refund_v1',{p_brand:slug,p_order:order.id,p_event:event.id,p_event_created:event.created,p_account:sourceAccount,p_intent:intent,p_refund:snapshot.id,p_status:snapshot.status,p_amount:snapshot.amount,p_currency:snapshot.currency});
   if(recorded.error)throw Error();
   return Response.json({received:true});
  }
  const session=event.data.object as Stripe.Checkout.Session;
  if(session.livemode!==(mode==='live'))throw Error();
  if(connect&&session.metadata?.store_brand_id!==brand.data.id)return Response.json({received:true});
  if(['checkout.session.completed','checkout.session.async_payment_succeeded'].includes(event.type)&&session.payment_status!=='paid')return Response.json({received:true});
  const result=await db.from('store_orders').select('id,stripe_session_id,stripe_account_ref').eq('id',session.metadata?.store_order_id??'').eq('brand_id',brand.data.id).maybeSingle();
  if(result.error||!result.data||session.metadata?.store_brand_id!==brand.data.id||session.client_reference_id!==result.data.id||session.id!==result.data.stripe_session_id)throw Error();
  const sourceAccount=connect?event.account:(await stripe.accounts.retrieveCurrent()).id;if(result.data.stripe_account_ref!==sourceAccount)throw Error();
  const action=event.type==='checkout.session.expired'?'EXPIRED':event.type==='checkout.session.async_payment_failed'?'FAILED':'PAID';
  const args={p_order:result.data.id,p_event:event.id,p_session:session.id,p_intent:typeof session.payment_intent==='string'?session.payment_intent:session.payment_intent?.id??null,p_amount:session.amount_total,p_currency:session.currency};
  if(action==='PAID'&&['magenta-preview','magenta-fitwear'].includes(slug)){
   const applied=await resolvePaidEventWithBoundedReplay(a=>db.rpc('store_order_resolve_m6',a),{...args,p_action:'PAID'});
   if(!applied)throw Error();
  }else{
   const applied=await db.rpc('store_order_resolve_m6',{...args,p_action:action});if(applied.error)throw Error();
  }
  return Response.json({received:true});
 }catch{return new Response('Retry required',{status:503});}
}
