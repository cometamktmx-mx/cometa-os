import {requirePosOperationalAccess} from '@/lib/pos/access';
import {requirePosMutationAccess} from '@/lib/pos/mutation-access';
import {assertWebAdministrator} from '@/lib/pos/product-web';
import {getPosMode,requireRetailPermission} from '@/lib/pos/staff-server';
import {getBrandSlugFromUrl,handlePosError,PosApiError} from '@/lib/pos/server';
import {carrierContextEnabled} from '@/lib/pos/carrier-context-access';
import {parseCarrierContext,parseSavedCarrierContext} from '../../../../../../packages/own-storefront/carrier-context-contract';
import {uuidPattern} from '../../../../../../packages/own-storefront/product-contract';

export const dynamic='force-dynamic';
const reply=(body:unknown)=>Response.json(body,{headers:{'Cache-Control':'private, no-store'}});
function failure(error:unknown){const r=handlePosError(error);r.headers.set('Cache-Control','private, no-store');return r;}
async function context(request:Request,mutation=false){
 const query=new URL(request.url).searchParams,supplied=query.getAll('brandSlug');
 if(supplied.length!==1||[...query].length!==1||supplied[0].length>80||!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(supplied[0]))throw new PosApiError(400,'POS_VALIDATION_ERROR','Marca inválida.');
 const brandSlug=getBrandSlugFromUrl(request);if(brandSlug!==supplied[0])throw new PosApiError(400,'POS_VALIDATION_ERROR','Marca inválida.');
 const c=mutation?await requirePosMutationAccess({brandSlug,operation:'settings.manage'}):await requirePosOperationalAccess({brandSlug,entitlement:'pos.access'});
 assertWebAdministrator(c);await requireRetailPermission(c,'SETTINGS');
 if(await getPosMode(c)!=='RETAIL')throw new PosApiError(409,'POS_WEB_RETAIL_ONLY','Disponible para Retail.');
 if(!carrierContextEnabled(c.brand.slug))throw new PosApiError(503,'POS_WEB_CONFIGURATION_REQUIRED','La configuración de cotización no está disponible.');
 return c;
}
async function readBody(request:Request):Promise<unknown>{
 if(request.headers.get('origin')!==new URL(request.url).origin||!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('content-type')??''))throw new PosApiError(403,'POS_WEB_DENIED','Solicitud no autorizada.');
 const size=request.headers.get('content-length');if(size!==null&&(!/^\d+$/.test(size)||Number(size)>65000))throw new PosApiError(400,'POS_VALIDATION_ERROR','Solicitud demasiado grande.');
 if(!request.body)throw new PosApiError(400,'POS_VALIDATION_ERROR','Solicitud inválida.');
 const reader=request.body.getReader(),chunks:Uint8Array[]=[];let total=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>65000){void reader.cancel();throw new PosApiError(400,'POS_VALIDATION_ERROR','Solicitud demasiado grande.');}chunks.push(value);}}
 catch(error){if(error instanceof PosApiError)throw error;throw new PosApiError(400,'POS_VALIDATION_ERROR','Solicitud inválida.');}
 const bytes=new Uint8Array(total);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
 try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{throw new PosApiError(400,'POS_VALIDATION_ERROR','Solicitud inválida.');}
}
export async function GET(request:Request){try{
 const c=await context(request);
 const [settings,locations,products]=await Promise.all([
  c.admin.from('store_settings').select('carrier_context,document').eq('brand_id',c.brand.id).maybeSingle(),
  c.admin.from('pos_locations').select('id,name,country').eq('brand_slug',c.brand.slug).eq('brand_id',c.brand.id).eq('active',true),
  c.admin.from('pos_products').select('id,name').eq('brand_slug',c.brand.slug).eq('brand_id',c.brand.id).order('name').limit(500),
 ]);
 if(settings.error||locations.error||products.error||!settings.data)throw new PosApiError(503,'POS_WEB_LOOKUP_FAILED','No se pudieron cargar los datos de envío.');
 let saved;try{saved=parseSavedCarrierContext(settings.data.carrier_context);}catch{throw new PosApiError(503,'POS_WEB_LOOKUP_FAILED','Los datos de envío guardados no se pueden leer; no se han modificado.');}
 const document=settings.data.document as unknown,locationId=document&&typeof document==='object'&&!Array.isArray(document)&&typeof (document as Record<string,unknown>).locationId==='string'?(document as Record<string,string>).locationId:null;
 const location=locationId&&uuidPattern.test(locationId)?(locations.data??[]).find(row=>row.id===locationId)??null:null;
 return reply({context:saved,location,products:products.data??[]});
 }catch(error){return failure(error);}}
export async function PUT(request:Request){try{
 const c=await context(request,true),raw=await readBody(request);
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new PosApiError(400,'POS_VALIDATION_ERROR','Solicitud inválida.');
 const input=raw as Record<string,unknown>;
 if(Object.keys(input).length!==2||!Object.hasOwn(input,'revision')||!Object.hasOwn(input,'context')||!Number.isSafeInteger(input.revision)||Number(input.revision)<0||Number(input.revision)>=2147483647)throw new PosApiError(400,'POS_VALIDATION_ERROR','Revisión inválida.');
 let parsed;try{parsed=parseCarrierContext(input.context);}catch{throw new PosApiError(400,'POS_VALIDATION_ERROR','Revisa el origen y los perfiles de empaque.');}
 const r=await c.admin.rpc('store_carrier_context_save_v1',{p_brand:c.brand.slug,p_actor:c.user.userId,p_revision:input.revision,p_context:parsed});
 if(r.error){if(/DENIED/.test(r.error.message))throw new PosApiError(403,'POS_WEB_DENIED','No tienes permiso.');if(/CONFLICT/.test(r.error.message))throw new PosApiError(409,'POS_WEB_CONFLICT','Los datos de envío cambiaron. Recarga antes de volver a guardar.');throw new PosApiError(503,'POS_WEB_SAVE_FAILED','No se pudieron guardar los datos de envío.');}
 let saved;try{saved=parseSavedCarrierContext(r.data?.context);}catch{throw new PosApiError(503,'POS_WEB_SAVE_FAILED','No se pudo confirmar el guardado. Recarga antes de reintentar.');}
 if(!saved||saved.revision!==Number(input.revision)+1||r.data?.revision!==saved.revision)throw new PosApiError(503,'POS_WEB_SAVE_FAILED','No se pudo confirmar el guardado. Recarga antes de reintentar.');
 return reply({context:saved});
 }catch(error){return failure(error);}}
