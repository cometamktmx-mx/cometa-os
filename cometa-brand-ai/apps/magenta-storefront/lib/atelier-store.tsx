import type {ReactNode} from 'react';
import {atelierContent} from './atelier-content';
import {MovementHome} from '../../../packages/own-storefront/movement-home';
import {type HomeData} from '../../../packages/own-storefront/contract';
import {type CatalogResult} from '../../../packages/own-storefront/catalog-contract';
import type {StoreSettings} from '../../../packages/own-storefront/operations-contract';
import {publicStore} from './public-store';
import {addGeneralImages} from '../../../src/lib/pos/storefront-general-images';

export async function AtelierStore(props:HomeData&{children?:ReactNode;footerContent?:ReactNode}){
 const store=publicStore();if(!store)return <p>Esta tienda no está disponible.</p>;
 const content=atelierContent(props.appearance,props.mediaBase,store.slug);
 const featuredIds=props.appearance.sections.filter(section=>section.enabled&&(section.kind==='featured'||section.kind==='look')).flatMap(section=>section.entries.map(entry=>entry.productId).filter(Boolean).slice(0,4));
 const [context,settings,catalog]=await Promise.all([
  store.client.rpc('store_brand_context_m6',{p_brand:store.slug}),
  store.client.rpc('store_public_settings_m7',{p_brand:store.slug}),
  !props.children&&featuredIds.length?store.client.rpc('brand_storefront_catalog_m4',{p_brand_slug:store.slug,p_query:{page:1,perPage:48,sort:'newest'}}):Promise.resolve(null),
 ]);
 if(context.error||!context.data?.brandId)throw Error('No se pudo consultar la tienda.');
 const s:StoreSettings|null=settings.error?null:settings.data;
 const publicProducts:CatalogResult['products']=catalog?.error?[]:catalog?.data?.products??[];
 // Optional editorial imagery must not prevent the published store shell from
 // rendering; on lookup failure retain only cards from the public projection.
 const catalogProducts=await addGeneralImages(publicProducts,store.slug,ids=>store.client.rpc('brand_storefront_general_images_v1',{p_brand_slug:store.slug,p_ids:ids,p_media_base:props.mediaBase})).catch(()=>publicProducts.map(product=>({...product,generalImage:null})));
 return <MovementHome {...props} slug={store.slug} brandId={context.data.brandId} settings={s} catalogProducts={catalogProducts} testPreview={content.testPreview}/>;
}
