import {publicStore} from '../../../lib/public-store';
import {paymentAvailability} from '../../../lib/payment-availability';
import {carrierQuoteRequired} from '../../../lib/carrier-quote-guard';
export const dynamic='force-dynamic';
export async function GET(){const store=publicStore();if(!store)return Response.json({error:'Tienda no disponible'},{status:503});const [r,context]=await Promise.all([store.client.rpc('store_public_settings_m7',{p_brand:store.slug}),store.client.rpc('store_brand_context_m6',{p_brand:store.slug})]);if(r.error||context.error||!context.data?.brandId)return Response.json({error:'Configuración no disponible'},{status:503});const settings=r.data?{...r.data,payments:{...r.data.payments,whatsapp:false}}:null;return Response.json({settings,payment:await paymentAvailability(context.data.brandId),shippingQuoteRequired:carrierQuoteRequired()},{headers:{'Cache-Control':'no-store'}});}
