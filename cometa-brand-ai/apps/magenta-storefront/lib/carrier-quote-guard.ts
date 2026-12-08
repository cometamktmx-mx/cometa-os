// Opt-in for this storefront deployment. Until a verified carrier quote is
// integrated, do not fall back to M7's fixed merchant shipping amount.
export function carrierQuoteRequired(env:Record<string,string|undefined>=process.env):boolean{
 const value=env.STOREFRONT_REQUIRE_CARRIER_QUOTE;
 return value!==undefined&&value!=='false';
}
