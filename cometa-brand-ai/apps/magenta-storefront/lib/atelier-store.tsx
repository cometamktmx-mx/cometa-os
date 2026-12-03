import Link from 'next/link';
import {AtelierLogo} from './atelier-logo';
import type {CSSProperties,ReactNode} from 'react';
import {atelierContent,commerceDestination} from './atelier-content';
import {catalogDestination,safeLink,type HomeData,type ProductCard} from '../../../packages/own-storefront/contract';
import {CatalogCard} from '../../../packages/own-storefront/catalog';
import {defaultCatalog,type CatalogResult} from '../../../packages/own-storefront/catalog-contract';
import type {StoreSettings} from '../../../packages/own-storefront/operations-contract';
import {publicStore} from './public-store';
import {AtelierHeader,AtelierIcon,AtelierMotion,AtelierProductImage,AtelierVideos,type MovementVideo} from './atelier-controls';
import reference from './atelier-reference.json';

const css=(value:Record<string,string|number>)=>value as CSSProperties;
const usableLink=(value:string)=>!!value&&safeLink(value);
function SelectedProduct({product,image}:{product:ProductCard;image?:string}){
 const price=product.price!==null&&product.currency&&/^[A-Z]{3}$/.test(product.currency)?new Intl.NumberFormat('es-MX',{style:'currency',currency:product.currency}).format(product.price):null;
 return <article className="movement-product-fallback"><Link href={'/productos/'+product.id}><div className="movement-product-photo"><AtelierProductImage key={image} src={image} alt={product.name}/></div><h3>{product.name}</h3>{price&&<p>{price}</p>}</Link></article>;
}

export async function AtelierStore(props:HomeData&{children?:ReactNode;footerContent?:ReactNode}){
 const store=publicStore();if(!store)return <p>Esta tienda no está disponible.</p>;
 const a=props.appearance,content=atelierContent(a,props.mediaBase,store.slug),featuredIds=content.featured?.entries.map(e=>e.productId).filter(Boolean).slice(0,4)??[];
 const [context,settings,catalog]=await Promise.all([
  store.client.rpc('store_brand_context_m6',{p_brand:store.slug}),
  store.client.rpc('store_public_settings_m7',{p_brand:store.slug}),
  !props.children&&featuredIds.length?store.client.rpc('brand_storefront_catalog_m4',{p_brand_slug:store.slug,p_query:{page:1,perPage:48,sort:'newest'}}):Promise.resolve(null),
 ]);
 if(context.error||!context.data?.brandId)throw Error('No se pudo consultar la tienda.');
 const s:StoreSettings|null=settings.error?null:settings.data;
 const catalogProducts:CatalogResult['products']=catalog?.error?[]:catalog?.data?.products??[];
 const chosen=featuredIds.map(id=>({catalog:catalogProducts.find(p=>p.id===id),card:props.products.find(p=>p.id===id)})).filter(x=>x.catalog||x.card);
 const g=reference.global,f=reference.sections.footer,logo=content.logo,name=s?.name||a.name||'MAGENTA FITWEAR';
 const tokens=css({'--accent':g.accent,'--paper':g.paper,'--ink':g.ink,'--wine':g.wine,'--soft':g.soft,'--on-dark':g.on_dark,'--blush':g.blush,'--line':'#29191f29','--heading-font':"Georgia,'Times New Roman',serif",'--body-font':'Arial,Helvetica,sans-serif','--body-size':g.body_size+'px','--button-radius':g.button_radius+'px','--image-radius':g.image_radius+'px','--page-width':g.page_width+'px','--gutter':g.gutter+'px','--gutter-mobile':g.gutter_mobile+'px','--logo-width':(a.headerDesign?.logoWidth??g.logo_width)+'px','--logo-width-mobile':(a.headerDesign?.mobileLogoWidth??g.logo_width_mobile)+'px','--drawer-width':g.drawer_width+'px','--card-ratio':'3/4','--card-fit':'cover','--header-padding':'14px','--header-bg':g.paper,'--header-fg':g.ink,'--mag-paper':g.paper,'--mag-ink':g.ink,'--mag-soft':g.soft,'--mag-accent':g.accent});
 const policies=Object.entries(s?.policies??{}).filter(([,value])=>!!value);
 const fd=a.footerDesign;
 const social=fd?.social.filter(link=>link.title&&link.url.startsWith('https://')&&safeLink(link.url))??[];
 const nav=a.navigation.filter(item=>item.title&&usableLink(item.url)).map(item=>({title:item.title,url:item.url.startsWith('#')?'/'+item.url:item.url}));
 if(!a.headerDesign&&!nav.length)nav.push({title:'Comprar',url:'/catalogo'});
 const hero=content.hero,heroUrl=hero?.url??'',heroButton=hero?.buttonLabel||a.buttonLabels?.hero||'Explorar colección';
 const videoItems:MovementVideo[]=content.videoEntries.map(e=>{
  // A missing product or two destinations must not silently become a different look.
  const destination=e.productId?(!e.url&&props.products.some(p=>p.id===e.productId)?'/productos/'+e.productId:undefined):(catalogDestination(e.url)?e.url:undefined);
  const socialUrl=e.socialUrl?.startsWith('https://')&&commerceDestination(e.socialUrl)?e.socialUrl:undefined;
  return {title:e.title,source:e.source,poster:e.image,destination,socialUrl};
 }).filter(video=>!!video.poster&&!!video.destination);
 return <div className={'atelier-store'+(!props.children?' atelier-movement':'')} style={tokens}>
  <Link className="skip" href="#MainContent">Ir al contenido</Link>
  <AtelierHeader key={context.data.brandId} brandId={context.data.brandId} name={name} logo={logo} announcement={a.headerDesign?.showAnnouncement===false?'':content.copy(a.announcement)} navigation={nav} identity={a.headerDesign?.identity} centered={a.headerDesign?.centered} showNavigation={a.headerDesign?.showNavigation}/>
  {content.testPreview&&<div className="atelier-test-notice">Entorno de pruebas · Stripe test</div>}
  <main id="MainContent" tabIndex={-1}>{props.children??<div className={'movement-home'+(a.motion?'':' movement-no-motion')}>
   {hero&&<section className={'movement-hero'+(!content.heroImage?' movement-hero-empty':'')} style={css({'--movement-focus-x':(content.heroLayout?.x??60)+'%','--movement-focus-y':(content.heroLayout?.y??50)+'%','--movement-mobile-x':(content.heroLayout?.mobileX??67)+'%','--movement-mobile-y':(content.heroLayout?.mobileY??50)+'%'})}>
    {content.heroImage&&<picture className="movement-hero-media">{content.heroMobileImage&&<source media="(max-width: 650px)" srcSet={content.heroMobileImage}/>}<img src={content.heroImage} alt="" fetchPriority="high"/></picture>}
    <div className="movement-hero-content"><p className="movement-kicker">{name}</p><h1>{hero.title||name}</h1>{content.copy(hero.text)&&<p>{content.copy(hero.text)}</p>}{commerceDestination(heroUrl)&&<Link className="movement-action movement-action-light" href={heroUrl}>{heroButton} <span aria-hidden="true">↗</span></Link>}{!content.heroImage&&<span className="movement-media-empty">Fotografía de campaña pendiente</span>}</div>
   </section>}
   {content.categories&&<section className="movement-section movement-categories" id="categories"><div className="movement-section-heading"><h2>{content.categories.title||'Encuentra tu ritmo'}</h2>{content.copy(content.categories.text)&&<p>{content.copy(content.categories.text)}</p>}</div>{content.categoryEntries.length?<div className="movement-category-grid">{content.categoryEntries.map((entry,i)=>{
    const image=entry.image?<img src={entry.image} alt="" loading="lazy"/>:<span className="movement-category-empty">Fotografía pendiente</span>;
    const body=<>{image}<span className="movement-category-title">{entry.title}{commerceDestination(entry.url)&&<span aria-hidden="true"> ↗</span>}</span></>;
    return commerceDestination(entry.url)?<Link className="movement-category" href={entry.url} key={entry.title+'|'+i}>{body}</Link>:<div className="movement-category" key={entry.title+'|'+i}>{body}</div>;
   })}</div>:<p className="movement-empty">Las colecciones se están preparando.</p>}</section>}
   {content.featured&&<section className="movement-section movement-featured" id="featured"><div className="movement-section-heading movement-heading-row"><h2>{content.featured.title||'Selección de la tienda'}</h2><Link href="/catalogo">Ver todos ↗</Link></div>{content.copy(content.featured.text)&&<p>{content.copy(content.featured.text)}</p>}{chosen.length?<div className="movement-product-grid">{chosen.map(({catalog:product,card})=>product?<CatalogCard key={product.id} product={product} config={a.catalog??defaultCatalog()} mediaBase={props.mediaBase}/>:card?<SelectedProduct key={card.id} product={card} image={content.image(card.image??undefined)}/>:null)}</div>:<p className="movement-empty">La selección de productos estará disponible próximamente.</p>}</section>}
   {/* The current public catalogue has no verifiable sale-price projection. Hide offers instead of inventing discounts. */}
   {content.wholesale&&<section className="movement-wholesale" id="wholesale">{content.wholesaleImage&&<img className="movement-wholesale-image" src={content.wholesaleImage} alt="" loading="lazy"/>}<div className="movement-wholesale-copy"><h2>{content.wholesale.title||'¿Te interesa el mayoreo?'}</h2>{content.copy(content.wholesale.text)&&<p>{content.copy(content.wholesale.text)}</p>}{commerceDestination(content.wholesale.url)&&<Link className="movement-action" href={content.wholesale.url}>{content.wholesale.buttonLabel||a.buttonLabels?.wholesale||'Conocer mayoreo'} ↗</Link>}{!content.wholesaleImage&&<span className="movement-media-empty">Fotografía de mayoreo pendiente</span>}</div></section>}
   {content.videos&&<section className="movement-section movement-videos" id="videos"><div className="movement-section-heading"><h2>{content.videos.title||'Así se mueve Magenta'}</h2>{content.videos.text&&<p>{content.videos.text}</p>}</div>{videoItems.length?<AtelierVideos videos={videoItems} motion={a.motion}/>:<p className="movement-empty">Los videos de la colección estarán disponibles próximamente.</p>}</section>}
  </div>}</main>
  <footer className="footer" style={css({'--footer-bg':f.background,'--footer-fg':f.foreground,'--footer-top':f.padding_top+'px','--footer-bottom':f.padding_bottom+'px','--footer-logo-width':f.logo_width+'px'})}>
   <div className="footer-top"><div className="footer-brand">
    {(!fd||fd.identity==='logo'||fd.identity==='both')&&<Link href="/" className="footer-logo"><AtelierLogo identity="footer" src={logo} name={name}/></Link>}
    {fd&&(fd.identity==='text'||fd.identity==='both')&&<Link href="/" className="movement-footer-name">{name}</Link>}
    {content.copy(a.footer)&&<div className="rte"><p>{content.copy(a.footer)}</p></div>}{social.length>0&&<div className="footer-social">{social.map(link=><Link key={link.url} href={link.url} rel="noopener noreferrer">{link.title} ↗</Link>)}</div>}
   </div>
   {fd?fd.columns.map((column,i)=>{const links=column.links.filter(link=>link.title&&usableLink(link.url));return column.title||links.length?<nav className="footer-column" aria-label={column.title||'Enlaces'} key={i}>{column.title&&<h2>{column.title}</h2>}{links.map((link,j)=><Link key={j} href={link.url.startsWith('#')?'/'+link.url:link.url}>{link.title}</Link>)}</nav>:null;}):<nav className="footer-column" aria-label="Tu Magenta"><h2>Tu Magenta</h2><Link href="/catalogo">Colección</Link><Link href="/bolsa">Mi bolsa</Link><Link href="/pedidos">Mis pedidos</Link>{content.wholesale&&<Link href="/#wholesale">Mayoreo</Link>}</nav>}
   {fd?fd.contact&&<div className="footer-column" id="contact"><p className="movement-footer-contact">{fd.contact}</p></div>:<div className="footer-column" id="contact"><h2>Te ayudamos</h2>{s?.email&&<Link href={'mailto:'+s.email}>{s.email}</Link>}{s?.phone&&<Link href={'tel:'+s.phone.replace(/[^+0-9]/g,'')}>{s.phone}</Link>}{s?.address&&<p>{s.address}</p>}{s?.pickup.enabled&&<p>{s.pickup.hours}</p>}</div>}
   {policies.length>0&&<div className="footer-column"><h2>Políticas</h2>{policies.map(([key,value])=><details key={key}><summary>{{privacy:'Privacidad',returns:'Devoluciones',terms:'Términos'}[key]}</summary><p className="atelier-policy">{value}</p></details>)}</div>}</div>
   {fd?.wordmark&&<p className="movement-footer-wordmark" aria-hidden="true" style={css({'--movement-wordmark-size':fd.wordmarkSize+'px','--movement-wordmark-mobile-size':fd.mobileWordmarkSize+'px'})}>{fd.wordmarkText||name}</p>}
   <div className="footer-bottom"><span>© {new Date().getFullYear()} {name} · Todos los derechos reservados.</span>{s?.payments.stripe&&<span className="atelier-payment"><AtelierIcon name="card"/> Tarjeta{content.testPreview?' · Stripe test':''}</span>}</div>
  </footer>{!props.children&&a.motion&&<AtelierMotion/>}
 </div>;
}
