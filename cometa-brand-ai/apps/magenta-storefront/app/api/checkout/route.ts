import { cookies } from "next/headers";
import { randomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { checkoutContact, checkoutLines, purchaseEvent } from "../../../../../packages/own-storefront/checkout-contract";
import { uuidPattern } from "../../../../../packages/own-storefront/product-contract";
import { storePurchasesBlocked } from "../../../../../packages/own-storefront/stripe-runtime";
import { carrierIntegrationEnabled,carrierQuoteRequired } from "../../../lib/carrier-quote-guard";
import { confirmedCheckoutEnabled } from "../../../lib/confirmed-checkout";
import { paymentAvailability } from "../../../lib/payment-availability";
import { summarizeRefunds, unknownRefundSummary, type RefundSummary } from "../../../../../packages/own-storefront/refund-summary";
import { refundSummaryEnabled } from "../../../../../packages/own-storefront/refund-summary-server";
import { checkoutOrigin, checkoutStore, ownedOrder, ownerHash, continueOrder, operationQuote, safeOrder, shippingRequestHash, readCustomerOrderCarrierSelection } from "../../../lib/checkout-server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const cookieName = "store_checkout_owner";
const reply = (data: unknown, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
async function orderRefundSummary(order:{id:string;brand_id:string;owner_hash:string;total_cents:number;currency:string}):Promise<RefundSummary>{
  try {
    // The order was already scoped to this browser owner; keep that scope on
    // the separate financial lookup and never return refund identifiers.
    const r=await checkoutStore().db.from('store_orders').select('finance_refunds_v1')
      .eq('id',order.id).eq('brand_id',order.brand_id).eq('owner_hash',order.owner_hash).maybeSingle();
    return r.error||!r.data?unknownRefundSummary():summarizeRefunds(r.data.finance_refunds_v1,order.total_cents,order.currency);
  } catch { return unknownRefundSummary(); }
}
export async function GET(request: Request) {
  try {
    const token = (await cookies()).get(cookieName)?.value;
    if (!token || !/^[0-9a-f]{64}$/.test(token)) return reply({ order: null });
    const id = new URL(request.url).searchParams.get("order");
    if(new URL(request.url).searchParams.get('list')==='1'){
      const {slug,db}=checkoutStore(),b=await db.from('brands').select('id').eq('slug',slug).maybeSingle();if(b.error||!b.data)throw Error();
      const r=await db.from('store_orders').select('id,status,currency,total_cents,subtotal_cents,shipping_cents,expires_at,payment_method,delivery_method,preparation_status,delivery_status,tracking,refund_required').eq('brand_id',b.data.id).eq('owner_hash',ownerHash(token)).order('created_at',{ascending:false}).limit(100);if(r.error)throw Error();return reply({orders:r.data});
    }
    if (id && !uuidPattern.test(id)) return reply({ error: "Pedido no disponible" }, 404);
    const order = await ownedOrder(ownerHash(token), id ?? undefined);
    const items=order?await checkoutStore().db.from('store_order_items').select('product_id,variant_id,quantity,unit_cents,snapshot').eq('order_id',order.id):null;
    if(items?.error)throw Error('STORE_ORDER_UNAVAILABLE');
    const refundSummary=order&&refundSummaryEnabled(checkoutStore().slug,'storefront')?await orderRefundSummary(order):undefined;
    const carrierSelection=order?.delivery_method==='SHIPPING'?await readCustomerOrderCarrierSelection(order):undefined;
    return reply({ order: order ? {...safeOrder(order),items:items?.data??[],...(refundSummary?{refundSummary}:{}),...(order.delivery_method==='SHIPPING'?{carrierSelection}: {})} : null, event: order ? purchaseEvent(order) : null });
  } catch { return reply({ error: "No se pudo recuperar el pedido." }, 503); }
}
export async function POST(request: Request) {
  try {
    // Next normalizes loopback request URLs; use the server's canonical public origin.
    if (request.headers.get("origin") !== checkoutOrigin()) return reply({ error: "Origen no autorizado" }, 403);
    const text = await request.text(); if (text.length > 40000) return reply({ error: "Solicitud inválida" }, 400);
    const body: unknown = JSON.parse(text);
    if (!body || typeof body !== "object" || Array.isArray(body)) return reply({ error: "Solicitud inválida" }, 400);
    const b = body as Record<string, unknown>;
    if (Object.keys(b).some(k => !["action", "lines", "contact", "attempt", "order","delivery","method","quoteId","fingerprint"].includes(k))) return reply({ error: "Solicitud inválida" }, 400);
    const delivery=b.delivery??'SHIPPING',method=b.method??'STRIPE';if(typeof delivery!=='string'||typeof method!=='string'||!['SHIPPING','PICKUP'].includes(delivery)||!['STRIPE','WHATSAPP'].includes(method))return reply({error:'Entrega o pago inválidos.'},400);
    // This storefront does not yet have a verified manual-payment workflow. Preserve recovery and cancellation of existing orders.
    if (method === 'WHATSAPP' && b.action === 'quote') return reply({error:'El pago por WhatsApp no está disponible.'},409);
    const jar = await cookies();let token = jar.get(cookieName)?.value;
    if (!token || !/^[0-9a-f]{64}$/.test(token)) { token = randomBytes(32).toString("hex");jar.set(cookieName, token, { httpOnly: true, sameSite: "lax", secure: new URL(request.url).protocol === "https:", path: "/", maxAge: 60 * 60 * 24 * 30 }); }
    const owner = ownerHash(token);
    const operational=checkoutStore();const expired=await operational.db.rpc('store_orders_expire_m6',{p_brand:operational.slug});if(expired.error)throw Error('STORE_EXPIRATION_UNAVAILABLE');
    if (b.action === "session") return reply({ ready: true });
    if (b.action === "resume" || b.action === "cancel") {
      if (typeof b.order !== "string" || !uuidPattern.test(b.order)) return reply({ error: "Pedido no disponible" }, 404);
      const order = await ownedOrder(owner, b.order);if (!order) return reply({ error: "Pedido no disponible" }, 404);
      if (b.action === "resume") return reply(await continueOrder(order));
      if(order.status!=='PENDING')return reply({error:'Solo puedes cancelar un intento pendiente.'},409);
      // Cancelling locally can race a card payment: the webhook then enters PAYMENT_REVIEW, never refunds implicitly.
      const result = await checkoutStore().db.rpc("store_order_resolve_m6", { p_order: order.id, p_action: "CANCELLED" });
      if (result.error) throw Error("STORE_CANCEL_FAILED");return reply({ order: safeOrder(result.data) });
    }
    const lines = checkoutLines(b.lines), contact = b.contact === undefined ? undefined : checkoutContact(b.contact, delivery as 'SHIPPING' | 'PICKUP');
    if (b.action === "quote") {
      const confirmed=await confirmedCheckoutEnabled();
      if(confirmed){
        if(!contact){
          const cart=await operational.db.rpc('store_cart_pos_v1',{p_brand:operational.slug,p_lines:lines});
          if(cart.error||!cart.data)return reply({error:'No se pudo revisar la bolsa. Comprueba disponibilidad y precio.'},409);
          return reply({...cart.data,shippingCents:null,totalCents:null,quoteId:null,fingerprint:null,ready:false,blockers:['Completa tus datos y revisa la entrega.']});
        }
        const requestHash=await operational.db.rpc('store_request_hash_v1',{p_lines:lines,p_contact:contact,p_delivery:delivery,p_method:method});
        if(requestHash.error||typeof requestHash.data!=='string'||!/^[0-9a-f]{64}$/.test(requestHash.data))throw Error('STORE_REQUEST_HASH_UNAVAILABLE');
        const hash=requestHash.data;
        let quoteId=b.quoteId;
        if(delivery==='PICKUP'){
          const pickup=await operational.db.rpc('store_shipping_quote_register_v1',{p_brand:operational.slug,p_owner:owner,p_hash:hash,p_delivery:'PICKUP',p_context_fingerprint:null,p_options:null});
          if(pickup.error||!Array.isArray(pickup.data)||!pickup.data[0]?.id)return reply({error:'No se pudo revisar la recolección.'},409);
          quoteId=pickup.data[0].id;
        }else if(!carrierIntegrationEnabled())return reply({code:'STORE_CARRIER_QUOTE_UNAVAILABLE',error:'El envío aún no está disponible. Intenta más tarde o elige recolección.'},409);
        if(typeof quoteId!=='string'||!uuidPattern.test(quoteId))return reply({code:'STORE_CARRIER_QUOTE_REQUIRED',error:'Selecciona una opción de envío vigente.'},409);
        const q=await operational.db.rpc('store_quote_confirm_v1',{p_brand:operational.slug,p_owner:owner,p_lines:lines,p_contact:contact,p_delivery:delivery,p_method:method,p_hash:hash,p_quote:quoteId});
        if(q.error||!q.data)return reply({code:'STORE_QUOTE_CHANGED',error:'La cotización cambió o venció. Vuelve a consultar la entrega.'},409);
        if(typeof q.data.brandId!=='string'||!uuidPattern.test(q.data.brandId))throw Error('STORE_CONFIGURATION_REQUIRED');
        const payment=await paymentAvailability(q.data.brandId);
        return reply(payment.ready?q.data:{...q.data,ready:false,blockers:[...(Array.isArray(q.data.blockers)?q.data.blockers:[]),payment.message]});
      }
      if (contact && delivery==='SHIPPING' && carrierQuoteRequired()) return reply({code:'STORE_CARRIER_QUOTE_UNAVAILABLE',error:'El envío aún no está disponible. Intenta más tarde o elige recolección.'},409);
      return reply(await operationQuote(lines, owner, contact,String(delivery),String(method)));
    }
    if (b.action !== "pay" || !contact || typeof b.attempt !== "string" || !uuidPattern.test(b.attempt)) return reply({ error: "Revisa los datos de compra." }, 400);
    // Recovery precedes stock re-evaluation: an existing order owns its reserve and immutable totals.
    const replay = await ownedOrder(owner, undefined, b.attempt);
    if (replay) {
      if (!isDeepStrictEqual(replay.request.lines, lines) || !isDeepStrictEqual(replay.request.contact, contact)||replay.delivery_method!==delivery||replay.payment_method!==method) return reply({ error: "El intento corresponde a otra compra. Recupera el pedido original." }, 409);
      return reply(await continueOrder(replay));
    }
    const existing = await ownedOrder(owner);
    if (existing) return reply({ order: safeOrder(existing), url: null, recover: true });
    const confirmed=await confirmedCheckoutEnabled();
    if (delivery==='SHIPPING' && carrierQuoteRequired() && !(confirmed&&carrierIntegrationEnabled())) return reply({code:'STORE_CARRIER_QUOTE_UNAVAILABLE',error:'El envío aún no está disponible. Intenta más tarde o elige recolección.'},409);
    if (method === 'WHATSAPP') return reply({error:'El pago por WhatsApp no está disponible.'},409);
    // This holds only new orders, regardless of payment method. Previously
    // created attempts above and explicit resume/cancel stay recoverable.
    if (storePurchasesBlocked(operational.slug)) return reply({ error: "La tienda aún no está disponible para nuevos pedidos." }, 409);
    if(confirmed){
      if(typeof b.quoteId!=='string'||!uuidPattern.test(b.quoteId)||typeof b.fingerprint!=='string'||!/^[0-9a-f]{64}$/.test(b.fingerprint))
        return reply({code:'STORE_QUOTE_CHANGED',error:'Revisa de nuevo el precio y la entrega antes de continuar.'},409);
      // Do not reserve inventory for a new attempt when the recipient account
      // or webhook is unavailable. Existing attempts are recovered above.
      const brand=await operational.db.from('brands').select('id').eq('slug',operational.slug).maybeSingle();
      if(brand.error||!brand.data?.id||!uuidPattern.test(brand.data.id))throw Error('STORE_CONFIGURATION_REQUIRED');
      const payment=await paymentAvailability(brand.data.id);
      if(!payment.ready)return reply({code:'STORE_PAYMENT_UNAVAILABLE',error:payment.message},409);
      const requestHash=await operational.db.rpc('store_request_hash_v1',{p_lines:lines,p_contact:contact,p_delivery:delivery,p_method:method});
      if(requestHash.error||typeof requestHash.data!=='string'||!/^[0-9a-f]{64}$/.test(requestHash.data))throw Error('STORE_REQUEST_HASH_UNAVAILABLE');
      const result=await operational.db.rpc('store_order_create_confirmed_v1',{p_brand:operational.slug,p_owner:owner,p_attempt:b.attempt,p_lines:lines,p_contact:contact,p_delivery:delivery,p_method:method,p_hash:requestHash.data,p_quote:b.quoteId,p_expected_fingerprint:b.fingerprint});
      if(result.error||!result.data)return reply({code:'STORE_QUOTE_CHANGED',error:'El precio, la entrega o la disponibilidad cambiaron. Revisa de nuevo tu compra.'},409);
      return reply(await continueOrder(result.data));
    }
    const quote = await operationQuote(lines, owner, contact,String(delivery),String(method));
    if (!quote.ready || !quote.quoteId) return reply({ error: quote.blockers.join(" "), quote }, 409);
    const { slug, db } = checkoutStore();
    const result = await db.rpc("store_order_create_m7", { p_brand: slug, p_owner: owner, p_attempt: b.attempt, p_lines: lines, p_contact: contact,p_delivery:delivery,p_method:method,p_hash:shippingRequestHash(lines, contact) });
    if (result.error || !result.data) return reply({ error: "No se pudo reservar tu selección. Revisa disponibilidad o recupera el pedido pendiente." }, 409);
    return reply(await continueOrder(result.data));
  } catch { return reply({ error: "No se pudo completar la solicitud. Tu bolsa se conserva; recupera el intento antes de crear otro." }, 503); }
}
