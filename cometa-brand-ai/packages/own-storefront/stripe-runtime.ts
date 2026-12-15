// Server-only callers. Live mode requires explicit release gates; Preview can never use it.
export function storeStripeRuntime(env:Record<string,string|undefined>=process.env){
 const mode=env.STOREFRONT_PAYMENTS_MODE??'test';
 if(!['test','live'].includes(mode))throw Error('STORE_PAYMENT_MODE_INVALID');
 const live=mode==='live';
 if(live&&(env.VERCEL_ENV!=='production'||env.STOREFRONT_LIVE_ENABLED!=='true'))throw Error('STORE_LIVE_RELEASE_NOT_APPROVED');
 const key=live?env.STOREFRONT_STRIPE_LIVE_SECRET_KEY:env.STOREFRONT_STRIPE_TEST_SECRET_KEY;
 if(!key?.startsWith(live?'sk_live_':'sk_test_'))throw Error('STORE_PAYMENT_KEY_MODE_MISMATCH');
 return {mode:live?'live' as const:'test' as const,live,key,webhook:live?env.STOREFRONT_STRIPE_LIVE_WEBHOOK_SECRET:env.STOREFRONT_STRIPE_TEST_WEBHOOK_SECRET,connectWebhook:live?env.STOREFRONT_STRIPE_LIVE_CONNECT_WEBHOOK_SECRET:env.STOREFRONT_STRIPE_TEST_CONNECT_WEBHOOK_SECRET};
}
export function hasStoreConnectWebhook(value:string|undefined){return typeof value==='string'&&/^whsec_\S+$/.test(value);}
// Operational hold for new purchases and merchant activation. This is not a
// webhook gate: events and previously created orders must remain recoverable.
function purchaseHoldBrands(brandSlug:string,env:Record<string,string|undefined>):string[]|null|false{
 const configured=env.STOREFRONT_PURCHASE_BLOCKED_BRANDS;
 if(configured===undefined)return null;
 const valid=(slug:string)=>slug.length<=80&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug);
 const brands=configured.split(',').map(value=>value.trim());
 if(!valid(brandSlug)||brands.length>32||brands.some(value=>!valid(value)))return false;
 return brands;
}
export function storePurchasesBlocked(brandSlug:string,env:Record<string,string|undefined>=process.env){
 const brands=purchaseHoldBrands(brandSlug,env);
 // This test storefront must remain held even when its explicit hold is missing.
 // Do not change the configured-hold semantics for production or other brands.
 return brands===false||
  (env.VERCEL_ENV==='preview'&&brandSlug==='magenta-preview'&&!brands?.includes(brandSlug))||
  !!brands?.includes(brandSlug);
}
export function storeExplicitPurchaseHold(brandSlug:string,env:Record<string,string|undefined>=process.env){
 const brands=purchaseHoldBrands(brandSlug,env);
 return !!brands&&brands.includes(brandSlug);
}
export type StorePaymentAccount={brand_id:string;mode:'test'|'live';country:string;stripe_account_id:string|null;request_key:string;request_started_at:string;charges_enabled:boolean;payouts_enabled:boolean;details_submitted:boolean;active:boolean};
export function assertStoreAccount(account:{id:string;metadata?:Record<string,string>|null},brandId:string,mode:string){if(account.metadata?.store_brand_id!==brandId||account.metadata?.store_mode!==mode)throw Error('STORE_CONNECT_ACCOUNT_MISMATCH');}
