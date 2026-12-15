import 'server-only';
import type Stripe from 'stripe';
import {checkoutStore,stripePayments,storeStripeRuntime} from './checkout-server';

/** Server-only reconciliation building block. No route or scheduler invokes it.
 * The caller must authenticate/authorize its invocation and obtain the bound
 * order and account through brand- and location-scoped server reads. */
type Mode = 'test' | 'live';
type Order = {
 id:string; brand_id:string; location_id:string; status:string; payment_method:string;
 stripe_session_id:string|null; stripe_account_ref:string; total_cents:number; currency:string;
};
type Binding={brand_id:string; mode:Mode; stripe_account_id:string};
type Scope={brandId:string; locationId:string; orderId:string; mode:Mode};
type EventPage={data:Stripe.Event[];has_more:boolean};
type RpcArgs={p_order:string;p_action:'PAID';p_event:string;p_session:string;p_intent:string;p_amount:number;p_currency:string};
export type StripeReconcilePorts={
 // Both reads are trusted server operations, never values supplied by a buyer.
 loadOrder(scope:Scope):Promise<Order|null>;
 loadAccountBinding(scope:Scope):Promise<Binding|null>;
 currentAccount():Promise<string>;
 readSession(id:string,connectedAccount?:string):Promise<Stripe.Checkout.Session>;
 readIntent(id:string,connectedAccount?:string):Promise<Stripe.PaymentIntent>;
 readCharge(id:string,connectedAccount?:string):Promise<Stripe.Charge>;
 readRefunds(intentId:string,connectedAccount?:string):Promise<{data:Stripe.Refund[];has_more:boolean}>;
 readDisputes(intentId:string,connectedAccount?:string):Promise<{data:Stripe.Dispute[];has_more:boolean}>;
 listEvents(createdFrom:number,cursor:string|undefined,connectedAccount?:string):Promise<EventPage>;
 // The resolver must lock the order and deduplicate its exact event in the
 // same transaction as the inventory effect and any shipping job.
 resolve(args:RpcArgs):Promise<{data:unknown;error:unknown}>;
};
export type StripeReconcileResult='RECOVERED'|'PAYMENT_REVIEW'|'REVIEW_REQUIRED';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const accountId=/^acct_[A-Za-z0-9]+$/;
const eventId=/^evt_[A-Za-z0-9]+$/;
const ref=(v:string|{id:string}|null|undefined)=>typeof v==='string'?v:v?.id??null;
function matches(session:Stripe.Checkout.Session,order:Order,live:boolean):boolean{
 return session.object==='checkout.session'&&session.id===order.stripe_session_id&&session.livemode===live&&
  session.payment_status==='paid'&&session.client_reference_id===order.id&&
  session.metadata?.store_order_id===order.id&&session.metadata?.store_brand_id===order.brand_id&&
  session.amount_total===order.total_cents&&session.currency?.toUpperCase()===order.currency&&
  typeof ref(session.payment_intent)==='string'&&/^pi_[A-Za-z0-9]+$/.test(ref(session.payment_intent)??'');
}
/** The Stripe SDK reads use the original connected account, never a new charge. */
export function stripeReadPorts(stripe:Stripe):Pick<StripeReconcilePorts,'currentAccount'|'readSession'|'readIntent'|'readCharge'|'readRefunds'|'readDisputes'|'listEvents'>{
 return {
  currentAccount:async()=> (await stripe.accounts.retrieveCurrent()).id,
  readSession:async(id,connectedAccount)=>stripe.checkout.sessions.retrieve(id,{}, {stripeAccount:connectedAccount}),
  readIntent:async(id,connectedAccount)=>stripe.paymentIntents.retrieve(id,{}, {stripeAccount:connectedAccount}),
  readCharge:async(id,connectedAccount)=>stripe.charges.retrieve(id,{}, {stripeAccount:connectedAccount}),
  readRefunds:async(id,connectedAccount)=>stripe.refunds.list({payment_intent:id,limit:1},{stripeAccount:connectedAccount}),
  readDisputes:async(id,connectedAccount)=>stripe.disputes.list({payment_intent:id,limit:1},{stripeAccount:connectedAccount}),
  listEvents:async(createdFrom,cursor,connectedAccount)=>stripe.events.list({
   types:['checkout.session.completed','checkout.session.async_payment_succeeded'],limit:100,
   created:{gte:createdFrom},...(cursor?{starting_after:cursor}:{})
  },{stripeAccount:connectedAccount}),
 };
}
/** Uses only a provider-returned event ID. An incomplete/uncertain page scan,
 * absent event or uncertain resolver ACK never proves non-payment or reopens
 * a checkout. No send, charge, label, refund or reissue is performed. */
export async function reconcileStripePaidOrder(scope:Scope,ports:StripeReconcilePorts):Promise<StripeReconcileResult>{
 if(!scope||![scope.brandId,scope.locationId,scope.orderId].every(v=>typeof v==='string'&&uuid.test(v))||!['test','live'].includes(scope.mode))return 'REVIEW_REQUIRED';
 try{
  const [order,binding]=await Promise.all([ports.loadOrder(scope),ports.loadAccountBinding(scope)]);
  if(!order||!binding||order.id!==scope.orderId||order.brand_id!==scope.brandId||order.location_id!==scope.locationId||
   order.payment_method!=='STRIPE'||!['PENDING','CANCELLED','EXPIRED','PAID','PAYMENT_REVIEW'].includes(order.status)||
   !order.stripe_session_id||!/^cs_(test|live)_[A-Za-z0-9]+$/.test(order.stripe_session_id)||
   !order.stripe_session_id.startsWith('cs_'+scope.mode+'_')||!accountId.test(order.stripe_account_ref)||
   !Number.isSafeInteger(order.total_cents)||order.total_cents<=0||!/^[A-Z]{3}$/.test(order.currency)||
   binding.brand_id!==scope.brandId||binding.mode!==scope.mode||binding.stripe_account_id!==order.stripe_account_ref)return 'REVIEW_REQUIRED';
  const current=await ports.currentAccount();if(!accountId.test(current))return 'REVIEW_REQUIRED';
  // The existing checkout rejects platform-account LIVE purchases. Preserve
  // that boundary; test fixtures may use the platform's test account.
  if(current===order.stripe_account_ref&&scope.mode==='live')return 'REVIEW_REQUIRED';
  const connected=current===order.stripe_account_ref?undefined:order.stripe_account_ref;
  const session=await ports.readSession(order.stripe_session_id,connected),live=scope.mode==='live';
  if(!matches(session,order,live)||!Number.isSafeInteger(session.created)||session.created<=0)return 'REVIEW_REQUIRED';
  const intentId=ref(session.payment_intent);if(!intentId)return 'REVIEW_REQUIRED';
  const payment=await ports.readIntent(intentId,connected),chargeId=ref(payment.latest_charge);
  if(payment.object!=='payment_intent'||payment.id!==intentId||payment.livemode!==live||payment.status!=='succeeded'||
   payment.amount!==order.total_cents||payment.amount_received!==order.total_cents||payment.currency?.toUpperCase()!==order.currency||
   !chargeId||!/^ch_[A-Za-z0-9]+$/.test(chargeId))return 'REVIEW_REQUIRED';
  const [charge,refunds,disputes]=await Promise.all([ports.readCharge(chargeId,connected),ports.readRefunds(intentId,connected),ports.readDisputes(intentId,connected)]);
  if(!charge||charge.object!=='charge'||charge.id!==chargeId||charge.livemode!==live||charge.status!=='succeeded'||
   charge.paid!==true||charge.captured!==true||charge.amount!==order.total_cents||charge.amount_captured!==order.total_cents||
   charge.currency?.toUpperCase()!==order.currency||ref(charge.payment_intent)!==intentId||
   charge.refunded!==false||charge.amount_refunded!==0||charge.disputed!==false||
   !refunds||!Array.isArray(refunds.data)||refunds.data.length!==0||refunds.has_more!==false||
   !disputes||!Array.isArray(disputes.data)||disputes.data.length!==0||disputes.has_more!==false)return 'REVIEW_REQUIRED';
  let cursor:string|undefined;const candidates:Stripe.Event[]=[];const seen=new Set<string>();let complete=false;
  for(let page=0;page<10;page++){
   const result=await ports.listEvents(session.created,cursor,connected);
   if(!result||!Array.isArray(result.data)||result.data.length>100||typeof result.has_more!=='boolean')return 'REVIEW_REQUIRED';
   for(const event of result.data){
    if(!event||!eventId.test(event.id)||seen.has(event.id)||!Number.isSafeInteger(event.created)||event.created<session.created)return 'REVIEW_REQUIRED';
    seen.add(event.id);
    // An omitted account is interpreted only in the context of the Stripe
    // API request above, which was made for the bound account. A different
    // account in the event is never accepted.
    if(event.livemode!==live||(event.account!==undefined&&event.account!==null&&event.account!==order.stripe_account_ref)||
      !['checkout.session.completed','checkout.session.async_payment_succeeded'].includes(event.type))continue;
    const snapshot=event.data?.object as Stripe.Checkout.Session|undefined;
    if(snapshot&&matches(snapshot,order,live)&&ref(snapshot.payment_intent)===ref(session.payment_intent))candidates.push(event);
   }
   if(!result.has_more){complete=true;break;}
   if(result.data.length===0)return 'REVIEW_REQUIRED';
   cursor=result.data[result.data.length-1].id;
  }
  if(!complete||!candidates.length)return 'REVIEW_REQUIRED';
  candidates.sort((a,b)=>a.created-b.created||a.id.localeCompare(b.id));
  const args:RpcArgs={p_order:order.id,p_action:'PAID',p_event:candidates[0].id,p_session:session.id,
   p_intent:intentId,p_amount:order.total_cents,p_currency:order.currency.toLowerCase()};
  const result=await ports.resolve(Object.freeze(args));
  if(result.error||!result.data||typeof result.data!=='object'||Array.isArray(result.data))return 'REVIEW_REQUIRED';
  const state=result.data as Record<string,unknown>;
  if(state.id!==order.id)return 'REVIEW_REQUIRED';
  return state.status==='PAID'?'RECOVERED':state.status==='PAYMENT_REVIEW'?'PAYMENT_REVIEW':'REVIEW_REQUIRED';
 }catch{return 'REVIEW_REQUIRED';}
}

/** Server-internal entry point, not an HTTP handler. The caller must be a
 * trusted background recovery process; never pass buyer-supplied scope here.
 * No such scheduler or caller is configured by this module. */
export async function reconcileMagentaStripeOrder(scope:Omit<Scope,'mode'>):Promise<StripeReconcileResult>{
 try{
  const {slug,db}=checkoutStore();
  if(!['magenta-preview','magenta-fitwear'].includes(slug))return 'REVIEW_REQUIRED';
  const brand=await db.from('brands').select('id').eq('slug',slug).maybeSingle();
  if(brand.error||!brand.data||brand.data.id!==scope.brandId)return 'REVIEW_REQUIRED';
  const mode=storeStripeRuntime().mode,client=stripePayments(),reads=stripeReadPorts(client);
  return await reconcileStripePaidOrder({...scope,mode},{...reads,
   loadOrder:async value=>{
    const row=await db.from('store_orders').select('id,brand_id,location_id,status,payment_method,stripe_session_id,stripe_account_ref,total_cents,currency')
     .eq('id',value.orderId).eq('brand_id',value.brandId).eq('location_id',value.locationId).maybeSingle();
    return row.error||!row.data?null:row.data;
   },
   loadAccountBinding:async value=>{
    const row=await db.from('store_payment_accounts').select('brand_id,mode,stripe_account_id')
     .eq('brand_id',value.brandId).eq('mode',value.mode).maybeSingle();
    return row.error||!row.data?null:row.data;
   },
   resolve:async args=>db.rpc('store_order_resolve_m6',args),
  });
 }catch{return 'REVIEW_REQUIRED';}
}
