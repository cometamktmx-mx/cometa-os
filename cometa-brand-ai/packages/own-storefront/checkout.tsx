"use client";
import { useEffect, useRef, useState } from "react";
import { readBag, editBag, emptyBag, beginBagCheckout, bindBagCheckoutOrder, boundBagCheckoutOrder, finishPaidBag, finishClosedBagAttempt, type BagLine } from "./bag";
import { emptyContact, money, type CartQuote, type Contact } from "./checkout-contract";
import type { Appearance } from "./contract";
import {type StoreSettings} from './operations-contract';
import {ShippingOptions,type ShippingOption} from "./shipping-options";
import { variantAttributesLabel } from "./product-contract";
import { OrderSummary, OrderPhoto, type CustomerOrder, type OrderMedia } from './order-summary';
import { MovementArrow } from './movement-arrow';
type Order = CustomerOrder;
class CheckoutApiError extends Error { constructor(message:string,readonly code:unknown){super(message);} }
function bagVariantLabel(variant:{options:Record<string,string>;colorName?:string}|undefined,fallback:string){
  const label=variantAttributesLabel(variant?.options,fallback),color=variant?.colorName?.trim();
  return color&&!label.split(' · ').some(part=>part.trim().toLocaleLowerCase()===color.toLocaleLowerCase())?[color,label].filter(Boolean).join(' · '):label;
}
async function post(body: unknown, signal?: AbortSignal, shipping=false) {
  const r = await fetch(shipping?"/api/checkout/shipping-quotes":"/api/checkout", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store", signal });
  const data = await r.json();if (!r.ok) throw new CheckoutApiError(data.error || "No se pudo consultar tu compra.",data.code);return data;
}
async function reconcilePaidBag(brand: string, order: string, notify: (message: string) => void) {
  const cleared = await finishPaidBag(brand, order).catch(() => false);
  if (!cleared && readBag(brand).length) notify("Tu bolsa actual se conservó. Puedes revisarla o vaciarla desde Mi bolsa.");
}
export function Checkout({ brandId, orderId = "", bagOnly = false, presentation, preview = false }: { brandId: string; orderId?: string; bagOnly?: boolean; presentation?: Appearance["bag"]; preview?: boolean }) {
  const [lines, setLines] = useState<BagLine[]>([]), [quote, setQuote] = useState<CartQuote | null>(null), [contact, setContact] = useState(emptyContact), [order, setOrder] = useState<Order | null>(null);
  const [loading, setLoading] = useState(!preview), [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const sequence = useRef(0), busyRef = useRef(false);
  const [payment,setPayment]=useState<{mode:string;ready:boolean;message:string}>({mode:'',ready:false,message:'Comprobando disponibilidad de tarjeta.'});
  const [settings,setSettings]=useState<StoreSettings|null>(null),[delivery,setDelivery]=useState('SHIPPING'),[method,setMethod]=useState('STRIPE');
  const [shippingQuoteRequired,setShippingQuoteRequired]=useState(false);
  const [carrierAvailable,setCarrierAvailable]=useState(false),[confirmedCheckout,setConfirmedCheckout]=useState(false);
  const [shippingOptions,setShippingOptions]=useState<(ShippingOption&{expiresAt:string})[]>([]),[selectedShipping,setSelectedShipping]=useState<string|null>(null);
  const [shippingStatus,setShippingStatus]=useState<"idle"|"loading"|"ready"|"error">("idle");
  const [confirmEmpty,setConfirmEmpty]=useState(false);
  const [media,setMedia]=useState<OrderMedia>({});
  const [variantDetails,setVariantDetails]=useState<Record<string,{options:Record<string,string>;colorName?:string}>>({});
  const mediaLines = JSON.stringify(order?.items?.length ? order.items.map(item=>({productId:item.product_id,variantId:item.variant_id})) : lines.map(line=>({productId:line.productId,variantId:line.variantId})));
  const clearQuote=()=>{setQuote(null);setShippingOptions([]);setSelectedShipping(null);setShippingStatus("idle");};
  useEffect(() => {
    if (preview) return;
    const abort = new AbortController();
    const init = async () => {
      try {
        await post({ action: "session" }, abort.signal);
        // If the buyer left the confirmation before the webhook arrived,
        // reconcile the bound attempt on their next visit to the bag. A
        // failed/unauthorized lookup always leaves their current bag alone.
        const bound = !orderId ? boundBagCheckoutOrder(brandId) : undefined;
        if (bound) try {
          const priorResponse = await fetch("/api/checkout?order=" + encodeURIComponent(bound), { cache: "no-store", signal: abort.signal });
          const prior = await priorResponse.json();
          if (priorResponse.ok && prior.order?.id === bound && prior.order.status === "PAID") await reconcilePaidBag(brandId, bound, setNotice);
          if (priorResponse.ok && prior.order?.id === bound && ["CANCELLED", "EXPIRED"].includes(prior.order.status)) await finishClosedBagAttempt(brandId, bound);
        } catch { /* Keep the bag until the owner-scoped order can be verified. */ }
        const saved = readBag(brandId);setLines(saved);
        const response = await fetch("/api/checkout" + (orderId ? "?order=" + encodeURIComponent(orderId) : ""), { cache: "no-store", signal: abort.signal });
        const data = await response.json();if (!response.ok) throw Error(data.error);
        if (orderId && (!data.order || data.order.id !== orderId)) throw Error("No se puede acceder a este pedido desde esta sesión.");
        setOrder(data.order);
        if (orderId && data.order?.status === "PAID") await reconcilePaidBag(brandId, orderId, setNotice);
        if (orderId && data.order && ["CANCELLED", "EXPIRED"].includes(data.order.status)) await finishClosedBagAttempt(brandId, orderId).catch(() => undefined);
        const configuration=await fetch('/api/store-settings',{cache:'no-store',signal:abort.signal});const config=await configuration.json();if(configuration.ok&&config.settings){const requiresQuote=config.shippingQuoteRequired===true,carrier=config.carrierIntegrationEnabled===true;setShippingQuoteRequired(requiresQuote);setCarrierAvailable(carrier);setConfirmedCheckout(config.confirmedCheckoutEnabled===true);setSettings(config.settings);setPayment(config.payment??{mode:"",ready:false,message:"Pago con tarjeta no disponible."});setDelivery(config.settings.shipping.enabled&&(!requiresQuote||carrier||!config.settings.pickup.enabled)?'SHIPPING':'PICKUP');setMethod('STRIPE');}
        if (!orderId && saved.length) setQuote(await post({ action: "quote", lines: saved }, abort.signal));
      } catch (e) { if (!abort.signal.aborted) setError(e instanceof Error ? e.message : "No se pudo recuperar tu compra."); }
      finally { if (!abort.signal.aborted) setLoading(false); }
    };void init();return () => abort.abort();
  }, [brandId, orderId, preview]);
  useEffect(()=>{
    if(preview || mediaLines === '[]') { setMedia({}); setVariantDetails({}); return; }
    const abort = new AbortController();
    void fetch('/api/bolsa/media',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({lines:JSON.parse(mediaLines)}),signal:abort.signal,cache:'no-store'})
      .then(r=>r.ok?r.json():null).then(data=>{if(!abort.signal.aborted){setMedia(data?.images ?? {});setVariantDetails(data?.variants ?? {});}}).catch(()=>{if(!abort.signal.aborted){setMedia({});setVariantDetails({});}});
    return()=>abort.abort();
  },[mediaLines,preview]);
  const change = async (variant: string, quantity: number) => {
    const version = ++sequence.current;clearQuote();setError("");
    try { const next = await editBag(brandId, variant, quantity);if (version !== sequence.current) return;setLines(next);if (!next.length) return;const q = await post({ action: "quote", lines: next });if (version === sequence.current) setQuote(q); }
    catch (e) { if (version === sequence.current) setError(e instanceof Error ? e.message : "No se pudo actualizar la bolsa."); }
  };
  const action = async (kind: "quote" | "pay" | "resume" | "cancel") => {
    if (busyRef.current) return;busyRef.current = true;setBusy(true);setError("");setNotice("");
    const version = ++sequence.current;
    try {
      let attempt: string | undefined;
      if(kind==="quote"&&delivery==="SHIPPING"&&carrierAvailable&&!selectedShipping){
        setQuote(null);setShippingStatus("loading");
        const result=await post({lines,contact},undefined,true);
        if(version!==sequence.current)return;
        if(!Array.isArray(result.options)||result.options.some((o:unknown)=>!o||typeof o!=="object"||typeof (o as {expiresAt?:unknown}).expiresAt!=="string"||!Number.isFinite(Date.parse((o as {expiresAt:string}).expiresAt))||Date.parse((o as {expiresAt:string}).expiresAt)<=Date.now()))throw Error("No hay opciones de envío vigentes.");
        setShippingOptions(result.options);setShippingStatus("ready");setNotice("Selecciona una opción y vuelve a revisar el total.");return;
      }
      if(kind==="quote"&&delivery==="SHIPPING"&&carrierAvailable&&selectedShipping){
        const selected=shippingOptions.find(option=>option.id===selectedShipping);
        if(!selected||Date.parse(selected.expiresAt)<=Date.now()){clearQuote();throw Error("La opción de envío venció. Vuelve a consultarla.");}
      }
      if (kind === "pay") {
        const attemptData={lines,contact,delivery,method,...(confirmedCheckout?{quoteId:quote?.quoteId,fingerprint:quote?.fingerprint}:{})};
        const digest=[...new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(attemptData))))].map(x=>x.toString(16).padStart(2,"0")).join("");
        attempt = await beginBagCheckout(brandId, lines, digest);
      }
      const result = await post(kind === "resume" || kind === "cancel" ? { action: kind, order: order?.id } : { action: kind, lines, contact,delivery,method, ...(attempt ? { attempt } : {}),...(confirmedCheckout&&kind==="quote"&&delivery==="SHIPPING"&&selectedShipping?{quoteId:selectedShipping}:{}),...(confirmedCheckout&&kind==="pay"?{quoteId:quote?.quoteId,fingerprint:quote?.fingerprint}: {}) });
      if (version !== sequence.current) return;
      if (kind === "quote") setQuote(result);
      if (result.order) setOrder(result.order);
      if (attempt && result.order?.id && !result.recover) await bindBagCheckoutOrder(brandId, attempt, result.order.id).catch(() => undefined);
      if (result.order?.status === "PAID") await reconcilePaidBag(brandId, result.order.id, setNotice);
      if (result.order && ["CANCELLED", "EXPIRED"].includes(result.order.status)) await finishClosedBagAttempt(brandId, result.order.id).catch(() => undefined);
      if (result.notice) setNotice(result.notice);
      if (result.url) { const url = new URL(result.url);if (url.protocol !== "https:" || !['checkout.stripe.com','wa.me'].includes(url.hostname)) throw Error("No se pudo abrir el destino seguro.");window.location.assign(url.href); }
      else if (result.order?.status === "PAID") window.location.assign("/pedido/" + result.order.id);
      else if (result.recover) setNotice("Ya existe un intento pendiente. Reanúdalo o cancélalo antes de crear otro.");
    } catch (e) { if(kind==="quote"&&carrierAvailable)setShippingStatus("error");if(e instanceof CheckoutApiError&&['STORE_CARRIER_QUOTE_UNAVAILABLE','STORE_QUOTE_CHANGED','STORE_CARRIER_QUOTE_REQUIRED'].includes(String(e.code)))clearQuote();setError(e instanceof Error ? e.message : "No se pudo completar la acción. Tu bolsa se conserva."); }
    finally { busyRef.current = false;setBusy(false); }
  };
  const refresh = async () => {
    if (!order) return;setBusy(true);
    try { const r = await fetch("/api/checkout?order=" + order.id, { cache: "no-store" });const d = await r.json();if (!r.ok || !d.order || d.order.id !== order.id) throw Error("No se pudo actualizar el pedido.");setOrder(d.order);if(d.order.status === "PAID") await reconcilePaidBag(brandId, order.id, setNotice);if (["CANCELLED", "EXPIRED"].includes(d.order.status)) await finishClosedBagAttempt(brandId, order.id).catch(() => undefined); }
    catch (e) { setError(e instanceof Error ? e.message : "Intenta nuevamente."); }finally { setBusy(false); }
  };
  const labels: Record<keyof Contact, string> = { name: "Nombre completo", email: "Correo electrónico", phone: "Teléfono", line1: "Calle y número", line2: "Departamento / referencias (opional)", district:"Colonia", city: "Ciudad", state: "Estado", postalCode: "Código postal", country: "País" };
  const price = (n: number | null | undefined) => n == null ? "Por determinar" : money(n, quote?.currency ?? order?.currency ?? "MXN");
  return <section className="m6-checkout"><nav><a href="/catalogo"><MovementArrow direction="left"/> Seguir explorando</a>{!orderId && <ol className="m6-checkout-steps" aria-label="Etapas de compra"><li aria-current={bagOnly ? 'step' : undefined}>Bolsa</li><li aria-current={!bagOnly ? 'step' : undefined}>Entrega</li><li>Pago</li></ol>}</nav>
    {!orderId && <header><small>TU SELECCIÓN</small><h1>{bagOnly ? (presentation?.title || "Mi bolsa") : "Ya casi es tuyo"}</h1><p>{presentation?.description || "Revisa tu selección y elige cómo recibirla."}</p></header>}
    {loading && <p role="status">Recuperando tu selección…</p>}{error && <div className="m6-message" role="alert">{error}</div>}{notice && <p role="status">{notice}</p>}
    {order && <OrderSummary order={order} media={media} busy={busy} onRefresh={refresh} onResume={()=>void action('resume')} onCancel={()=>void action('cancel')}/>}
    {!loading && !orderId && (!lines.length ? <section className="m6-empty"><h2>{presentation?.emptyText || "Tu bolsa está esperando una nueva historia."}</h2><a href="/catalogo">Explorar la colección <MovementArrow/></a></section> : <div className="m6-columns"><div>
      <section className="m6-card"><h2>Tu selección</h2>{lines.map(l => { const item = quote?.items.find(i => i.variantId === l.variantId), image=media[l.variantId];return <article className="m6-line" key={l.variantId}><span className="m6-line-media"><OrderPhoto key={image?.url} image={image}/></span><div><a href={"/productos/" + l.productId + "?variant=" + l.variantId}>{item?.name ?? "Producto por revisar"}</a><small>{item ? bagVariantLabel(variantDetails[l.variantId],item.variantName) : "Validando variante"}</small>{item && quote && <span>{money(item.unitCents, quote.currency)} por unidad</span>}{item && item.available !== true && <small>{item.available === null ? "Disponibilidad por confirmar" : "Sin existencias suficientes"}</small>}</div><label>Cantidad<input aria-label={"Cantidad " + (item?.name ?? "producto")} type="number" min="1" max="99" value={l.quantity} disabled={busy} onChange={e => { const n = Number(e.target.value);if (Number.isInteger(n) && n >= 1 && n <= 99) void change(l.variantId, n); }} /></label><button disabled={busy} className="m6-remove" aria-label={"Eliminar " + (item?.name ?? "producto")} onClick={() => change(l.variantId, 0)}>Eliminar</button></article>;})}
        {!confirmEmpty ? <button className="m6-secondary" type="button" disabled={busy} onClick={() => setConfirmEmpty(true)}>Vaciar bolsa</button> : <div role="group" aria-label="Confirmar vaciado de bolsa"><p>¿Quieres quitar todos los productos de tu bolsa? Esto no cancela pedidos ni pagos en curso.</p><button type="button" disabled={busy} onClick={() => {if(busyRef.current)return;busyRef.current=true;const version = ++sequence.current;setBusy(true);void emptyBag(brandId).then(result => {if(version!==sequence.current)return;setLines([]);clearQuote();setConfirmEmpty(false);setNotice(result.persisted ? "Tu bolsa está vacía." : "Tu bolsa está vacía solo en esta pestaña.");}).catch(() => setError("No se pudo vaciar la bolsa.")).finally(() => {busyRef.current=false;setBusy(false);});}}>Sí, vaciar bolsa</button><button className="m6-secondary" type="button" disabled={busy} onClick={() => setConfirmEmpty(false)}>Conservar bolsa</button></div>}
      </section>
      {!bagOnly && <form className="m6-card" onSubmit={e => { e.preventDefault();void action("quote"); }}>
        <h2>Entrega</h2>
        <label>Tipo de entrega<select value={delivery} disabled={busy} onChange={e=>{++sequence.current;clearQuote();setDelivery(e.target.value);if(e.target.value==="PICKUP")setContact({...emptyContact(),name:contact.name,email:contact.email,phone:contact.phone});}}>
          {settings?.shipping.enabled&&<option value="SHIPPING" disabled={shippingQuoteRequired&&!carrierAvailable}>{carrierAvailable?"Envío · consultar opciones":shippingQuoteRequired?"Envío · no disponible":`Envío · ${settings.shipping.minDays}–${settings.shipping.maxDays} días`}</option>}
          {settings?.pickup.enabled&&<option value="PICKUP">Recolección</option>}
        </select></label>
        {delivery==='PICKUP'&&settings&&<p>{settings.pickup.address} · {settings.pickup.hours}<br/>{settings.pickup.instructions}</p>}
        <label>Método<select value={method} disabled={busy} onChange={e=>{++sequence.current;clearQuote();setMethod(e.target.value);}}>{settings?.payments.stripe&&<option value="STRIPE" disabled={!payment.ready}>Tarjeta{payment.mode==='test'?' · Stripe test':''}</option>}</select></label>
        {settings?.payments.stripe&&!payment.ready&&<p role="status">{payment.message}</p>}
        <h2>Tus datos</h2><p>{delivery==='PICKUP' ? 'Necesitamos estos datos para tu pedido.' : 'Completa tus datos de contacto y dirección de entrega.'}</p>
        <div className="m6-fields">{(Object.keys(labels) as (keyof Contact)[]).filter(k=>delivery==='PICKUP' ? ['name','email','phone'].includes(k) : k!=="district"||carrierAvailable).map(k => <label key={k}>{labels[k]}{k==='country' ? <select required value={contact.country} disabled={busy} onChange={e=>{++sequence.current;clearQuote();setContact({...contact,country:e.target.value});}}><option value="">Selecciona país</option>{settings?.shipping.country && <option value={settings.shipping.country}>{new Intl.DisplayNames(['es'],{type:'region'}).of(settings.shipping.country) || settings.shipping.country}</option>}</select> : <input required={k !== "line2"} maxLength={k==="district"?160:200} type={k === "email" ? "email" : k === "phone" ? "tel" : "text"} value={contact[k]??""} disabled={busy} onChange={e => { ++sequence.current;clearQuote();setContact({ ...contact, [k]: e.target.value }); }} />}</label>)}</div>
        {carrierAvailable&&delivery==="SHIPPING"&&<ShippingOptions status={shippingStatus} options={shippingOptions} selectedId={selectedShipping} onSelect={id=>{++sequence.current;setQuote(null);setSelectedShipping(id);}}/>}
        <button disabled={busy}>{busy ? "Consultando…" : "Revisar precios y entrega"}</button>
      </form>}
    </div><aside className="m6-card m6-summary"><small>EL RESUMEN</small><h2>{presentation?.summaryTitle || "Tu próxima selección"}</h2><dl><div><dt>Productos{quote && quote.discountCents === null ? ' (precio final)' : ''}</dt><dd>{price(quote ? quote.subtotalCents + (quote.discountCents ?? 0) : null)}</dd></div><div><dt>Descuentos</dt><dd>{price(quote?.discountCents)}</dd></div><div><dt>{delivery==='PICKUP'&&!bagOnly?'Recolección':'Entrega'}</dt><dd>{price(quote?.shippingCents)}</dd></div><div className="m6-total"><dt>Total</dt><dd>{price(quote?.totalCents)}</dd></div></dl>
      {quote?.blockers.map(b => <p className="m6-blocker" key={b}>{b}</p>)}
      {bagOnly ? <a className="m6-button" href="/checkout">{presentation?.continueText || <>Continuar con entrega <MovementArrow/></>}</a> : <button disabled={busy || (method==='STRIPE'&&!payment.ready) || !quote?.ready || (confirmedCheckout&&!quote?.fingerprint) || !!order && order.status === "PENDING"} onClick={() => action("pay")}>{busy ? "Preparando…" : payment.mode==='test'?'Ir al pago de prueba':'Ir al pago seguro'}{!busy && <> <MovementArrow/></>}</button>}
      <p className="m6-fine">El precio y la entrega se confirman antes de continuar al pago seguro.</p>
    </aside></div>)}
  </section>;
}
