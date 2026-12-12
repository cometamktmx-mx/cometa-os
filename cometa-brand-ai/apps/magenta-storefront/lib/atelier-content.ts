import {mediaUrl, safeLink, type Appearance, type Entry} from '../../../packages/own-storefront/contract';

type VideoEntry = Entry & {videoPath?:string; socialUrl?:string};

// Shopping and wholesale links must not turn the disabled WhatsApp ordering
// path into an alternate purchase flow. Contact links elsewhere are unchanged.
export function commerceDestination(value:string):boolean {
 if(!value||!safeLink(value))return false;
 try {
  const host=new URL(value).hostname.toLowerCase().replace(/\.$/,'');
  return host!=='wa.me'&&!host.endsWith('.wa.me')&&host!=='whatsapp.com'&&!host.endsWith('.whatsapp.com');
 } catch { return value.startsWith('/')||value.startsWith('#'); }
}

// Only a tenant-owned public Storage object can be used as an original video.
// A link to a social post or to another tenant is not a media file.
export function ownedVideo(value:string, mediaBase:string, slug:string):boolean {
 try {
  if (/%(?:2e|2f|5c)/i.test(value)) return false;
  const base = new URL(mediaBase), url = new URL(value);
  const prefix = base.pathname.replace(/\/?$/, '/') + slug + '/web/';
  const rest = url.pathname.slice(prefix.length);
  return base.protocol === 'https:' && url.protocol === 'https:' && url.origin === base.origin &&
   !url.username && !url.password && !url.search && !url.hash && url.pathname.startsWith(prefix) &&
   /^[a-zA-Z0-9/_-]+\.(mp4|webm)$/i.test(rest) && !rest.includes('//');
 } catch { return false; }
}

// Only published media belonging to this brand is used, in every environment.
// Preview identifies the environment; it does not replace real media with demos.
export function atelierContent(appearance:Appearance,mediaBase:string,slug:string,env:Record<string,string|undefined>=process.env){
 const testPreview=env.VERCEL_ENV==='preview'&&(env.STOREFRONT_PAYMENTS_MODE??'test')==='test';
 const section=(kind:string)=>appearance.sections.find(s=>s.kind===kind&&s.enabled);
 const image=(path:string|undefined)=>path?.startsWith(slug+'/web/')&&/^[a-zA-Z0-9/_-]+\.(jpg|jpeg|png|webp)$/i.test(path)&&!path.includes('//')&&!/(demo|synthetic|sintetico)/i.test(path)?mediaUrl(mediaBase,path):undefined;
 // These legacy messages referred to the removed Atelier demo assets.
 // Keep merchant-authored copy and all other tenants untouched.
 const copy=(value:string|undefined)=>{
  if(!value)return '';
  if(slug!=='magenta-preview'||!testPreview)return value;
  if(/Fotografías editoriales demo del ZIP Atelier|Fotografía editorial de demostración Atelier\.|Catálogo real del backend de pruebas\. Los productos sintéticos no tienen fotografía comercial\./i.test(value))return '';
  return value.replace(/\s*Imagen editorial demo\./gi,'').trim();
 };
 const hero=section('hero'),featured=section('featured'),categories=section('categories'),wholesale=section('wholesale'),videos=section('videos');
 const heroLayout=hero?.image?(hero.mediaLayout??appearance.mediaLayout)?.[hero.image]:undefined;
 return {
  testPreview,hero,featured,categories,wholesale,videos,
  heroImage:image(hero?.image),heroMobileImage:image(heroLayout?.mobileImage),heroLayout,
  categoryEntries:categories?.entries.map((e,editorEntry)=>({...e,editorEntry,image:image(e.image)})).filter(e=>!!e.title)??[],
  wholesaleImage:image(wholesale?.image),
  videoEntries:(videos?.entries as VideoEntry[]|undefined)?.map((e,editorEntry)=>{
   const path=e.videoPath??'';
   const source=path.startsWith(slug+'/web/')?mediaUrl(mediaBase,path):path;
   return {...e,editorEntry,source,image:image(e.image)};
  }).filter(e=>ownedVideo(e.source,mediaBase,slug)).slice(0,4)??[],
  logo:image(appearance.logo)??'/atelier/magenta-logo.png',image,copy,
 };
}
