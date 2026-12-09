import Link from 'next/link';
import type {CSSProperties,ReactNode} from 'react';
import {AtelierLogo} from '../../apps/magenta-storefront/lib/atelier-logo';
import {atelierContent,commerceDestination} from '../../apps/magenta-storefront/lib/atelier-content';
import {AtelierHeader,AtelierIcon,AtelierMotion,AtelierProductImage,AtelierVideos,type MovementVideo} from '../../apps/magenta-storefront/lib/atelier-controls';
import reference from '../../apps/magenta-storefront/lib/atelier-reference.json';
import {NewsletterPopup} from '../../apps/magenta-storefront/lib/newsletter-popup';
import {catalogDestination,safeLink,type HomeData,type ProductCard,type Section} from './contract';
import {CatalogCard} from './catalog';
import {defaultCatalog,type CatalogResult} from './catalog-contract';
import type {StoreSettings} from './operations-contract';
import {sectionId,sectionRegistry} from './section-registry';
import {movementDesignStyle,movementImageLayout,movementImageStyle} from './movement-style';
import {MovementArrow} from './movement-arrow';

const css=(value:Record<string,string|number>)=>value as CSSProperties;
const usableLink=(value:string)=>!!value&&safeLink(value);
function SelectedProduct({product,image}:{product:ProductCard;image?:string}){
 const price=product.price!==null&&product.currency&&/^[A-Z]{3}$/.test(product.currency)?new Intl.NumberFormat('es-MX',{style:'currency',currency:product.currency}).format(product.price):null;
 return <article className="movement-product-fallback"><Link href={'/productos/'+product.id}><div className="movement-product-photo"><AtelierProductImage key={image} src={image} alt={product.name}/></div><h3>{product.name}</h3>{price&&<p>{price}</p>}</Link></article>;
}

export type MovementSettings = Pick<StoreSettings,'name'|'email'|'phone'|'address'|'policies'> & {pickup:Pick<StoreSettings['pickup'],'enabled'|'hours'>;payments:Pick<StoreSettings['payments'],'stripe'>};
export type MovementHomeProps = HomeData & {slug:string;brandId?:string;settings?:MovementSettings|null;catalogProducts?:CatalogResult['products'];preview?:boolean;selectedSectionId?:string;testPreview?:boolean;logoFallback?:string;children?:ReactNode};
// Pure presentation: backend data and preview behavior are supplied by each host.
export function MovementHome(props:MovementHomeProps){
 const {preview=false,slug,selectedSectionId}=props;
 const a=props.appearance,s=props.settings??null,catalogProducts=props.catalogProducts??[];
 const env=props.testPreview?{VERCEL_ENV:'preview',STOREFRONT_PAYMENTS_MODE:'test'}:{};
 const content=atelierContent(a,props.mediaBase,slug,env);
 const g=reference.global,f=reference.sections.footer,logo=content.logo==='/atelier/magenta-logo.png'?(props.logoFallback??content.logo):content.logo,name=a.name||s?.name||'MAGENTA FITWEAR';
 const tokens=css({'--accent':g.accent,'--paper':g.paper,'--ink':g.ink,'--wine':g.wine,'--soft':g.soft,'--on-dark':g.on_dark,'--blush':g.blush,'--line':'#29191f29','--heading-font':"Georgia,'Times New Roman',serif",'--body-font':'Arial,Helvetica,sans-serif','--body-size':g.body_size+'px','--button-radius':g.button_radius+'px','--image-radius':g.image_radius+'px','--page-width':g.page_width+'px','--gutter':g.gutter+'px','--gutter-mobile':g.gutter_mobile+'px','--logo-width':(a.headerDesign?.logoWidth??g.logo_width)+'px','--logo-width-mobile':(a.headerDesign?.mobileLogoWidth??g.logo_width_mobile)+'px','--drawer-width':g.drawer_width+'px','--card-ratio':'3/4','--card-fit':'cover','--header-padding':'14px','--header-bg':g.paper,'--header-fg':g.ink,'--mag-paper':g.paper,'--mag-ink':g.ink,'--mag-soft':g.soft,'--mag-accent':g.accent});
 const policies=Object.entries(s?.policies??{}).filter(([,value])=>!!value);
 const fd=a.footerDesign;
 const social=fd?.social.filter(link=>link.title&&link.url.startsWith('https://')&&safeLink(link.url))??[];
 const nav=a.navigation.filter(item=>item.title&&usableLink(item.url)).map(item=>({title:item.title,url:item.url.startsWith('#')?'/'+item.url:item.url}));
 if(!a.headerDesign&&!nav.length)nav.push({title:'Comprar',url:'/catalogo'});

 const renderSection=(section:Section)=>{
  const id=sectionId(section);
  if(!section.enabled&&(!preview||selectedSectionId!==id))return null;
  // Compute each section from its own document entry, including duplicated kinds.
  const c=atelierContent({...a,sections:[{...section,enabled:true}]},props.mediaBase,slug,env);
  const designSetting=section.design??a.design?.[section.kind];
  const design=movementDesignStyle(designSetting);
  const marker={'data-editor-section':id,'data-design-bg':!!design&&!!designSetting?.background||undefined,'data-design-color':!!design&&!!designSetting?.color||undefined,'data-design-font':!!design&&designSetting?.font!=='inherit'||undefined,'data-design-button-bg':!!design&&!!designSetting?.buttonColor||undefined,'data-design-button-color':!!design&&!!designSetting?.buttonText||undefined};
  const designClass=design?' movement-design':'';
  const layout=(path:string)=>movementImageLayout(path,section.mediaLayout??a.mediaLayout,c.image);
  const disabled=!section.enabled&&preview;
  const notice=disabled?<p className="movement-empty" role="status">Sección oculta en la tienda publicada</p>:null;
  if(section.kind==='hero'){
   const hero=c.hero!;
   return <section {...marker} id={id} key={id} className={'movement-hero'+(!c.heroImage?' movement-hero-empty':'')+designClass} style={css({...design,'--movement-focus-x':(c.heroLayout?.x??60)+'%','--movement-focus-y':(c.heroLayout?.y??50)+'%','--movement-mobile-x':(c.heroLayout?.mobileX??67)+'%','--movement-mobile-y':(c.heroLayout?.mobileY??50)+'%'})}>
    {c.heroImage&&<picture className="movement-hero-media" data-editor-part="image">{c.heroMobileImage&&<source media="(max-width: 650px)" srcSet={c.heroMobileImage}/>}<img src={c.heroImage} alt="" fetchPriority="high"/></picture>}
    <div className="movement-hero-content"><p className="movement-kicker">{name}</p><h1 data-editor-part="title">{hero.title||name}</h1>{c.copy(hero.text)&&<p data-editor-part="description">{c.copy(hero.text)}</p>}{commerceDestination(hero.url)&&<Link data-editor-part="button" className="movement-action movement-action-light" href={hero.url}>{(hero.buttonLabel??a.buttonLabels?.hero)||'Explorar colección'} <MovementArrow direction="up-right"/></Link>}{!c.heroImage&&<span data-editor-part="image" className="movement-media-empty">Fotografía de campaña pendiente</span>}{notice}</div>
   </section>;
  }
  if(section.kind==='categories')return <section {...marker} className={"movement-section movement-categories"+designClass} style={design} id={id} key={id}><div className="movement-section-heading"><h2 data-editor-part="title">{section.title||'Encuentra tu ritmo'}</h2>{c.copy(section.text)&&<p data-editor-part="description">{c.copy(section.text)}</p>}</div>{c.categoryEntries.length?<div className="movement-category-grid">{c.categoryEntries.map((entry,i)=>{
    const index=entry.editorEntry;
    const crop=layout(section.entries[index<0?i:index]?.image??'');
    const image=entry.image?<picture className="movement-category-media" data-has-crop={!!crop||undefined} style={movementImageStyle(crop)} data-editor-part="image">{crop?.mobileImage&&<source media="(max-width: 650px)" srcSet={crop.mobileImage}/>}<img src={entry.image} alt="" loading="lazy"/></picture>:<span data-editor-part="image" className="movement-category-empty">Fotografía pendiente</span>;
    const body=<>{image}<span className="movement-category-title">{entry.title}{commerceDestination(entry.url)&&<> <MovementArrow direction="up-right"/></>}</span></>;
    return commerceDestination(entry.url)?<Link data-editor-entry={index<0?i:index} className="movement-category" href={entry.url} key={i}>{body}</Link>:<div data-editor-entry={index<0?i:index} className="movement-category" key={i}>{body}</div>;
   })}</div>:<p className="movement-empty" data-editor-part="products">Las colecciones se están preparando.</p>}{notice}</section>;
  if(section.kind==='featured'||section.kind==='look'){
   const chosen=section.entries.map((entry,index)=>({index,catalog:catalogProducts.find(p=>p.id===entry.productId),card:props.products.find(p=>p.id===entry.productId)})).filter(x=>x.catalog||x.card);
   return <section {...marker} className={"movement-section movement-featured"+designClass} style={design} id={id} key={id}><div className="movement-section-heading movement-heading-row"><h2 data-editor-part="title">{section.title||(section.kind==='look'?'Selección de productos':'Selección de la tienda')}</h2><Link href="/catalogo">Ver todos <MovementArrow direction="up-right"/></Link></div>{c.copy(section.text)&&<p data-editor-part="description">{c.copy(section.text)}</p>}{section.kind==='look'&&c.image(section.image)&&<picture data-editor-part="image" className="movement-look-media" style={movementImageStyle(layout(section.image))}>{layout(section.image)?.mobileImage&&<source media="(max-width: 650px)" srcSet={layout(section.image)?.mobileImage}/>}<img src={c.image(section.image)} alt="" loading="lazy"/></picture>}{preview&&section.kind==='look'&&<p className="movement-empty">Precios habituales; descuentos pendientes de validar.</p>}{chosen.length?<div className="movement-product-grid" data-count={chosen.length} data-editor-part="products">{chosen.map(({catalog:product,card,index})=><div data-editor-entry={index} key={index}>{product?<CatalogCard product={product} config={a.catalog??defaultCatalog()} mediaBase={props.mediaBase}/>:card?<SelectedProduct product={card} image={c.image(card.image??undefined)}/>:null}</div>)}</div>:<p className="movement-empty" data-editor-part="products">La selección de productos estará disponible próximamente.</p>}{notice}</section>;
  }
  if(section.kind==='wholesale')return <section {...marker} className={"movement-wholesale"+designClass} style={design} id={id} key={id}>{c.wholesaleImage&&<picture data-editor-part="image" className="movement-wholesale-media" style={movementImageStyle(layout(section.image))}>{layout(section.image)?.mobileImage&&<source media="(max-width: 650px)" srcSet={layout(section.image)?.mobileImage}/>}<img className="movement-wholesale-image" src={c.wholesaleImage} alt="" loading="lazy"/></picture>}<div className="movement-wholesale-copy"><h2 data-editor-part="title">{section.title||'Precio de fábrica'}</h2>{c.copy(section.text)&&<p data-editor-part="description">{c.copy(section.text)}</p>}{commerceDestination(section.url)&&<Link data-editor-part="button" className="movement-action" href={section.url}>{(section.buttonLabel??a.buttonLabels?.wholesale)||'Conocer la regla'} <MovementArrow direction="up-right"/></Link>}{preview&&!c.wholesaleImage&&<span data-editor-part="image" className="movement-media-empty">Fotografía pendiente</span>}{notice}</div></section>;
  if(section.kind==='videos'){
   const videoItems:MovementVideo[]=c.videoEntries.map(e=>{
    const destination=e.productId?(!e.url&&props.products.some(p=>p.id===e.productId)?'/productos/'+e.productId:undefined):(catalogDestination(e.url)?e.url:undefined);
    const socialUrl=e.socialUrl?.startsWith('https://')&&commerceDestination(e.socialUrl)?e.socialUrl:undefined;
    const editorEntry=e.editorEntry;
    return {title:e.title,source:e.source,poster:e.image,destination,socialUrl,editorEntry,posterLayout:layout(section.entries[editorEntry]?.image??'')};
   }).filter(video=>!!video.poster&&!!video.destination);
   return <section {...marker} className={"movement-section movement-videos"+designClass} style={design} id={id} key={id}><div className="movement-section-heading"><h2 data-editor-part="title">{section.title||'Así se mueve Magenta'}</h2>{section.text&&<p data-editor-part="description">{section.text}</p>}</div>{videoItems.length?<AtelierVideos videos={videoItems} motion={a.motion&&!preview}/>:<p className="movement-empty" data-editor-part="products">Los videos de la colección estarán disponibles próximamente.</p>}{notice}</section>;
  }
  if(preview&&section.kind==='newsletter'&&selectedSectionId===id)return <div {...marker} id={id} key={id}><NewsletterPopup key={id+':'+(a.newsletterDelayMs??1800)} title={section.title} text={section.text} buttonLabel={section.buttonLabel??a.buttonLabels?.newsletter} image={c.image(section.image)??''} policy={s?.policies.privacy||'El aviso configurado se mostrará en la tienda.'} policyHash="" delayMs={a.newsletterDelayMs??1800} imageLayout={layout(section.image)} design={section.design??a.design?.newsletter} preview previewHidden={disabled}/></div>;
  // Unsupported legacy sections and newsletter are not emitted in the public home.
  // Newsletter is presented separately as a gated popup by the storefront.
  if(preview&&selectedSectionId===id)return <section {...marker} className="movement-section" id={id} key={id}><div className="movement-section-heading"><h2 data-editor-part="title">{section.title||sectionRegistry[section.kind].label}</h2>{section.text&&<p data-editor-part="description">{section.text}</p>}</div><p className="movement-empty">{section.kind==='newsletter'?'El newsletter aparece como ventana emergente cuando está habilitado.':'Esta sección no se muestra en la portada Movimiento.'}</p>{notice}</section>;
  return null;
 };
 return <div className={'atelier-store'+(!props.children?' atelier-movement':'')} style={tokens}>
  <Link className="skip" href="#MainContent">Ir al contenido</Link>
  <AtelierHeader key={props.brandId??slug} brandId={props.brandId??slug} preview={preview} name={name} logo={logo} announcement={a.headerDesign?.showAnnouncement===false?'':content.copy(a.announcement)} navigation={nav} identity={a.headerDesign?.identity} centered={a.headerDesign?.centered} showNavigation={a.headerDesign?.showNavigation}/>
  {content.testPreview&&<div className="atelier-test-notice">Entorno de pruebas · Stripe test</div>}
  <main id="MainContent" tabIndex={-1}>{props.children??<div className={'movement-home'+(a.motion?'':' movement-no-motion')+(a.motion&&a.entrance?' movement-intro':'')}>{a.sections.map(renderSection)}</div>}</main>
  <footer data-editor-section="footer" className="footer" style={css({'--footer-bg':f.background,'--footer-fg':f.foreground,'--footer-top':f.padding_top+'px','--footer-bottom':f.padding_bottom+'px','--footer-logo-width':f.logo_width+'px'})}>
   <div className="footer-top"><div className="footer-brand">
    {(!fd||fd.identity==='logo'||fd.identity==='both')&&<Link href="/" className="footer-logo"><AtelierLogo identity="footer" src={logo} name={name}/></Link>}
    {fd&&(fd.identity==='text'||fd.identity==='both')&&<Link href="/" className="movement-footer-name">{name}</Link>}
    {content.copy(a.footer)&&<div className="rte"><p>{content.copy(a.footer)}</p></div>}{social.length>0&&<div className="footer-social">{social.map(link=><Link key={link.url} href={link.url} rel="noopener noreferrer">{link.title} <MovementArrow direction="up-right"/></Link>)}</div>}
   </div>
   {fd?fd.columns.map((column,i)=>{const links=column.links.filter(link=>link.title&&usableLink(link.url));return column.title||links.length?<nav className="footer-column" aria-label={column.title||'Enlaces'} key={i}>{column.title&&<h2>{column.title}</h2>}{links.map((link,j)=><Link key={j} href={link.url.startsWith('#')?'/'+link.url:link.url}>{link.title}</Link>)}</nav>:null;}):<nav className="footer-column" aria-label="Tu Magenta"><h2>Tu Magenta</h2><Link href="/catalogo">Colección</Link><Link href="/bolsa">Mi bolsa</Link><Link href="/pedidos">Mis pedidos</Link>{content.wholesale&&<Link href="/#wholesale">Mayoreo</Link>}</nav>}
   {fd?fd.contact&&<div className="footer-column" id="contact"><p className="movement-footer-contact">{fd.contact}</p></div>:<div className="footer-column" id="contact"><h2>Te ayudamos</h2>{s?.email&&<Link href={'mailto:'+s.email}>{s.email}</Link>}{s?.phone&&<Link href={'tel:'+s.phone.replace(/[^+0-9]/g,'')}>{s.phone}</Link>}{s?.address&&<p>{s.address}</p>}{s?.pickup.enabled&&<p>{s.pickup.hours}</p>}</div>}
   {policies.length>0&&<div className="footer-column"><h2>Políticas</h2>{policies.map(([key,value])=><details key={key}><summary>{{privacy:'Privacidad',returns:'Devoluciones',terms:'Términos'}[key]}</summary><p className="atelier-policy">{value}</p></details>)}</div>}</div>
   {fd?.wordmark&&<p className="movement-footer-wordmark" aria-hidden="true" style={css({'--movement-wordmark-size':fd.wordmarkSize+'px','--movement-wordmark-mobile-size':fd.mobileWordmarkSize+'px'})}>{fd.wordmarkText||name}</p>}
   <div className="footer-bottom"><span>© {new Date().getFullYear()} {name} · Todos los derechos reservados.</span>{s?.payments.stripe&&<span className="atelier-payment"><AtelierIcon name="card"/> Tarjeta{content.testPreview?' · Stripe test':''}</span>}</div>
  </footer>{!props.children&&a.motion&&<AtelierMotion/>}
 </div>;
}
