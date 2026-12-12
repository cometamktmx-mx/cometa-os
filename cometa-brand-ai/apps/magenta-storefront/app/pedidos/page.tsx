import { AtelierStore as StoreHome } from '../../lib/atelier-store';
import { publicStore } from '../../lib/public-store';
import { StoreInformation } from '../../lib/store-information';
import { emptyAppearance, parseAppearance } from '../../../../packages/own-storefront/contract';
import { OrdersClient } from './orders-client';

export const dynamic = 'force-dynamic';
export default async function OrdersPage() {
  const store=publicStore();
  const result=store ? await store.client.rpc('store_brand_context_m6',{p_brand:store.slug}) : null;
  const appearance=result?.data && store ? parseAppearance(result.data.appearance,store.slug) : {...emptyAppearance(),name:'Tu tienda',entrance:false};
  return <StoreHome footerContent={<StoreInformation/>} appearance={appearance} products={[]} mediaBase={store?.mediaBase ?? ''}><OrdersClient/></StoreHome>;
}
