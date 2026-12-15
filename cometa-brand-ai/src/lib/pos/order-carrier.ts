import type { PosRequestContext } from './server';
import type { OrderCarrierSelection } from '../../../packages/own-storefront/operations-contract';
import {parseOrderCarrierQuote} from '../../../packages/own-storefront/order-carrier';
export {parseOrderCarrierQuote} from '../../../packages/own-storefront/order-carrier';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Read only the historical service of an already-authorized brand/order. */
export async function readOrderCarrierSelection(context:PosRequestContext,order:{id:string;delivery_method:string}):Promise<OrderCarrierSelection|null>{
 if(order.delivery_method!=='SHIPPING'||!uuid.test(order.id))return null;
 try{
  const record=await context.admin.from('store_orders').select('shipping_quote_id,owner_hash').eq('brand_id',context.brand.id).eq('id',order.id).maybeSingle();
  const id=record.data?.shipping_quote_id,owner=record.data?.owner_hash;
  if(record.error||typeof id!=='string'||!uuid.test(id)||typeof owner!=='string'||!/^[0-9a-f]{64}$/.test(owner))return null;
  const result=await context.admin.from('store_shipping_quotes').select('id,brand_id,owner_hash,provider,quote_metadata').eq('brand_id',context.brand.id).eq('owner_hash',owner).eq('id',id).maybeSingle();
  return result.error?null:parseOrderCarrierQuote(result.data,context.brand.id,id,owner);
 }catch{return null;}
}
