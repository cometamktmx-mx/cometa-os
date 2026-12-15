import "server-only";
import { checkoutStore } from "./checkout-server";

// The process opt-in and the database opt-in must agree. Lookup failures
// throw rather than falling back to a legacy order path.
export async function confirmedCheckoutEnabled():Promise<boolean>{
 if(process.env.STOREFRONT_CONFIRMED_CHECKOUT_ENABLED!=="true")return false;
 const {slug,db}=checkoutStore();
 const brand=await db.from("brands").select("id").eq("slug",slug).maybeSingle();
 if(brand.error||!brand.data?.id)throw Error("STORE_CONFIGURATION_REQUIRED");
 const settings=await db.from("store_settings").select("confirmed_checkout_required").eq("brand_id",brand.data.id).maybeSingle();
 if(settings.error||!settings.data||typeof settings.data.confirmed_checkout_required!=="boolean")throw Error("STORE_CONFIGURATION_REQUIRED");
 return settings.data.confirmed_checkout_required;
}
