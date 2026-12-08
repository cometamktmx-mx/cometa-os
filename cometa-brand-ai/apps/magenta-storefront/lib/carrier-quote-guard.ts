// Opt-in for this storefront deployment. Until a verified carrier quote is
// integrated, do not fall back to M7's fixed merchant shipping amount.
export function carrierQuoteRequired(env:Record<string,string|undefined>=process.env):boolean{
 const value=env.STOREFRONT_REQUIRE_CARRIER_QUOTE;
 return value!==undefined&&value!=='false';
}
// Explicit, separately controlled rollout. The old fixed-rate fallback stays
// closed whenever a carrier quote is required but the integration is absent.
export function carrierIntegrationEnabled(env:Record<string,string|undefined>=process.env):boolean{
 return carrierQuoteRequired(env)&&env.STOREFRONT_CARRIER_INTEGRATION_ENABLED==='true';
}
