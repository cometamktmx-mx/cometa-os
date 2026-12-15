import { publicStore } from './public-store';
import { carrierQuoteRequired } from './carrier-quote-guard';
import type { StoreSettings } from '../../../packages/own-storefront/operations-contract';
export async function StoreInformation(){const store=publicStore();if(!store)return null;const r=await store.client.rpc('store_public_settings_m7',{p_brand:store.slug});if(r.error||!r.data)return null;const s=r.data as StoreSettings;
 const shippingUnavailable=carrierQuoteRequired();
 return <section aria-label="Información de la tienda" className="store-information">{s.status==='CLOSED'&&<p role="status">La tienda está cerrada para nuevos pedidos.</p>}<p>Contacto: {s.name}</p><p>{s.address}</p><p>{s.email} {s.phone&&' · '+s.phone}</p>{s.shipping.enabled&&(shippingUnavailable?<p role="status">El envío no está disponible temporalmente.</p>:<p>Envíos a {s.shipping.country}, códigos postales que comienzan con {s.shipping.postalPrefixes.join(', ')}. Plazo: {s.shipping.minDays}–{s.shipping.maxDays} días. El costo final se confirma en checkout.</p>)}{s.pickup.enabled&&<p>Recolección: {s.pickup.address} · {s.pickup.hours} · {s.pickup.instructions}</p>}{Object.entries(s.policies).map(([key,value])=>value&&<details key={key}><summary>{{privacy:'Privacidad',returns:'Devoluciones',terms:'Términos'}[key]}</summary><p style={{whiteSpace:'pre-wrap'}}>{value}</p></details>)}</section>;
}
