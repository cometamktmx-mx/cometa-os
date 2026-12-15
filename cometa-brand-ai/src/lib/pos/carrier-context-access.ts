import {isMagentaLaunchPreview} from '../comu/magenta-preview-isolation';

// Deliberate per-brand opt-in outside the dedicated test Preview. This
// controls only access to logistics configuration, never shipment purchase.
export function carrierContextEnabled(slug:string,env:Record<string,string|undefined>=process.env,preview=isMagentaLaunchPreview()):boolean{
 if(preview)return slug==='magenta-preview';
 const raw=env.STOREFRONT_CARRIER_CONFIG_BRANDS;if(!raw)return false;
 const names=raw.split(',').map(value=>value.trim());
 return names.length<=32&&names.every(value=>value.length<=80&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value))&&new Set(names).size===names.length&&names.includes(slug);
}

