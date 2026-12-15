import 'server-only';
import {parseOrderCarrierQuote} from '../../../packages/own-storefront/order-carrier';
import {summarizeRefunds, unknownRefundSummary} from '../../../packages/own-storefront/refund-summary';

// An RPC result is not an API response. Reconstruct the existing public
// contract explicitly, and never propagate the server-only envelope.
const orderKeys=['id','status','payment_method','delivery_method','preparation_status','delivery_status','tracking','refund_required','operation_revision','currency','total_cents','subtotal_cents','shipping_cents','created_at','contact','delivery_snapshot'] as const;
const itemKeys=['id','product_id','variant_id','quantity','unit_cents','snapshot'] as const;
const eventKeys=['id','order_id','kind','created_at','detail'] as const;
const rec=(v:unknown):Record<string,unknown>|null=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:null;
function project(value:unknown, keys:readonly string[]) {const r=rec(value);if(!r||keys.some(k=>!Object.hasOwn(r,k)))throw Error('SCOPED_ORDER_SHAPE');return Object.fromEntries(keys.map(k=>[k,r[k]]));}
const list=(value:unknown,keys:readonly string[],max:number)=>{if(!Array.isArray(value)||value.length>max)throw Error('SCOPED_ORDER_SHAPE');return value.map(row=>project(row,keys));};
export function projectScopedOrderResult(value:unknown,brandId:string,orderId:string|null,refunds:boolean){
 const root=rec(value);if(!root)throw Error('SCOPED_ORDER_SHAPE');
 const orders=list(root.orders,orderKeys,100);
 if(orderId){
  if(orders.length!==1||orders[0].id!==orderId)throw Error('SCOPED_ORDER_SHAPE');
  const items=list(root.items,itemKeys,1000),events=list(root.events,eventKeys,1000),internal=rec(root.__serverOnly);
  if(!internal)throw Error('SCOPED_ORDER_SHAPE');
  const order=orders[0],amount=order.total_cents,currency=order.currency;
  if(refunds){order.refundSummary=Number.isSafeInteger(amount)&&typeof currency==='string'?summarizeRefunds(internal.refunds,Number(amount),currency):unknownRefundSummary();}
  if(order.delivery_method==='SHIPPING'){
   const id=internal.quoteId,owner=internal.ownerHash;
   order.carrierSelection=typeof id==='string'&&typeof owner==='string'?parseOrderCarrierQuote(internal.carrierQuote,brandId,id,owner):null;
  }
  return {orders,items,events};
 }
 const page=rec(root.pagination);
 if(!page||!Number.isSafeInteger(page.page)||!Number.isSafeInteger(page.pageSize)||!Number.isSafeInteger(page.total)||Number(page.page)<1||page.pageSize!==25||Number(page.total)<0)throw Error('SCOPED_ORDER_SHAPE');
 return {orders,pagination:{page:page.page,pageSize:page.pageSize,total:page.total}};
}
