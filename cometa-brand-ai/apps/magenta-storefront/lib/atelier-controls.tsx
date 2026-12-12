"use client";
import Link from 'next/link';
import {AtelierLogo} from './atelier-logo';
import {useEffect,useRef,useState} from 'react';
import {readBag,editBag} from '../../../packages/own-storefront/bag';
import {money,type CartQuote} from '../../../packages/own-storefront/checkout-contract';
import {variantAttributesLabel} from '../../../packages/own-storefront/product-contract';
import {movementImageStyle,type MovementImageLayout} from '../../../packages/own-storefront/movement-style';
import {MovementArrow} from '../../../packages/own-storefront/movement-arrow';
import './atelier-bag.css';

export function AtelierProductImage({src,alt}:{src?:string;alt:string}){
 const [failed,setFailed]=useState(false);
 return src&&!failed?<img src={src} alt={alt} loading="lazy" onError={()=>setFailed(true)}/>:<span>Fotografía no disponible</span>;
}

function bagVariantLabel(variant:{options:Record<string,string>;colorName?:string}|undefined,fallback:string){
 const label=variantAttributesLabel(variant?.options,fallback),color=variant?.colorName?.trim();
 return color&&!label.split(' · ').some(part=>part.trim().toLocaleLowerCase()===color.toLocaleLowerCase())?[color,label].filter(Boolean).join(' · '):label;
}

export function AtelierIcon({name}:{name:'search'|'bag'|'user'|'menu'|'close'|'card'|'trash'}){
 return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">{name==='search'?<><circle cx="10" cy="10" r="6.5"/><path d="m15 15 6 6"/></>:name==='user'?<><circle cx="12" cy="7" r="4"/><path d="M4 22v-3a8 8 0 0 1 16 0v3"/></>:name==='menu'?<path d="M3 6h18M3 12h18M3 18h18"/>:name==='close'?<path d="m5 5 14 14M5 19 14 5"/>:name==='card'?<><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20m-16 5h5"/></>:name==='trash'?<><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></>:<><path d="M5 7h14l1 14H4L5 7Z"/><path d="M8 8V6a4 4 0 0 1 8 0v2"/></>}</svg>;
}
export function AtelierHeader({brandId,name,logo,announcement,navigation,identity='logo',centered=false,showNavigation=true,preview=false}:{brandId:string;name:string;logo:string;announcement:string;navigation:{title:string;url:string}[];identity?:'text'|'logo'|'both';centered?:boolean;showNavigation?:boolean;preview?:boolean}){
 const [menu,setMenu]=useState(false),[count,setCount]=useState(0),[quote,setQuote]=useState<CartQuote|null>(null),[images,setImages]=useState<Record<string,{url:string;kind:'color'|'general'}>>({}),[variants,setVariants]=useState<Record<string,{options:Record<string,string>;colorName?:string}>>({}),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const search=useRef<HTMLDialogElement>(null),bag=useRef<HTMLDialogElement>(null),revision=useRef(0),lock=useRef(false);
 const query=async()=>{const version=++revision.current;setBusy(true);setError('');setQuote(null);setImages({});setVariants({});try{
  const lines=readBag(brandId);setCount(lines.reduce((n,l)=>n+l.quantity,0));if(!lines.length){setQuote(null);return;}
  const r=await fetch('/api/checkout',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'quote',lines}),cache:'no-store'}),d=await r.json();if(!r.ok||d.brandId!==brandId)throw Error('No se pudo consultar tu bolsa. Intenta de nuevo.');if(version===revision.current){setQuote(d);void fetch('/api/bolsa/media',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({lines:lines.map(({productId,variantId})=>({productId,variantId}))}),cache:'no-store'}).then(async response=>response.ok?response.json():null).then(data=>{if(version!==revision.current)return;if(data?.images&&typeof data.images==='object')setImages(data.images);if(data?.variants&&typeof data.variants==='object')setVariants(data.variants);}).catch(()=>undefined);}
 }catch(e){if(version===revision.current){setQuote(null);setError(e instanceof Error?e.message:'No disponible.');}}finally{if(version===revision.current)setBusy(false);}};
 const openBag=()=>{if(bag.current&&!bag.current.open)bag.current.showModal();if(!preview)void query();};
 const change=async(id:string,quantity:number)=>{if(lock.current)return;lock.current=true;setBusy(true);try{await editBag(brandId,id,quantity);await query();}catch{setError('No se pudo cambiar la cantidad.');}finally{lock.current=false;setBusy(false);}};
 useEffect(()=>{
  if(preview)return;
  const sync=()=>setCount(readBag(brandId).reduce((n,l)=>n+l.quantity,0));sync();
  const open=()=>{if(bag.current&&!bag.current.open)bag.current.showModal();void query();};
  const escape=(e:KeyboardEvent)=>{if(e.key==='Escape')setMenu(false);};
  window.addEventListener('storage',sync);window.addEventListener('magenta-bag',sync);window.addEventListener('atelier-open-bag',open);window.addEventListener('keydown',escape);
  return()=>{window.removeEventListener('storage',sync);window.removeEventListener('magenta-bag',sync);window.removeEventListener('atelier-open-bag',open);window.removeEventListener('keydown',escape);};
 // The deployment binds brandId; changing it remounts all bag state.
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[brandId,preview]);
 const nav=navigation.map(item=><Link key={item.title+'|'+item.url} href={item.url}>{item.title}</Link>);
 return <>{announcement&&<div className="announcement" data-editor-section="header" data-editor-part="announcement">{announcement}</div>}<div className="atelier-header-wrap"><header data-editor-section="header" className={'header'+(centered?' movement-header-centered':'')}>{showNavigation&&navigation.length>0&&<button className="icon mobile-menu" aria-label={menu?'Cerrar menú':'Abrir menú'} aria-expanded={menu} aria-controls="MainMenu" onClick={()=>setMenu(!menu)}><AtelierIcon name={menu?'close':'menu'}/></button>}<Link data-editor-part="logo" className="logo" href="/" aria-label={name+' · Inicio'}>{identity!=='text'&&<AtelierLogo identity="header" src={logo} name={name}/>} {identity!=='logo'&&<span className="movement-header-name">{name}</span>}</Link>{showNavigation&&navigation.length>0&&<nav data-editor-part="navigation" id="MainMenu" className={menu?'open':''} aria-label="Principal" onClick={()=>setMenu(false)}>{nav}</nav>}<div className="header-actions"><button className="icon" onClick={()=>search.current?.showModal()} aria-label="Buscar"><AtelierIcon name="search"/></button><Link className="icon" href="/pedidos" aria-label="Consultar mis pedidos"><AtelierIcon name="user"/></Link><button className="icon bag" onClick={openBag} aria-label={'Abrir bolsa: '+count+' unidades'}><AtelierIcon name="bag"/><span aria-live="polite">{count}</span></button></div></header></div>
 <dialog ref={search} className="atelier-search" aria-labelledby="atelier-search-title"><div className="drawer-heading"><h2 id="atelier-search-title">Tu próximo favorito.</h2><button className="icon" aria-label="Cerrar búsqueda" onClick={()=>search.current?.close()}><AtelierIcon name="close"/></button></div>{preview&&<p>La búsqueda se ejecuta en la tienda; esta vista solo muestra su diseño.</p>}<form action="/catalogo" method="get"><label htmlFor="atelier-query">Busca una prenda, colección o color</label><div><input autoFocus={!preview} disabled={preview} id="atelier-query" name="q" type="search" maxLength={150} placeholder="Leggings, tops, conjuntos…"/><button className="button" type="submit" disabled={preview}>Buscar <AtelierIcon name="search"/></button></div></form></dialog>
 <dialog ref={bag} className="atelier-bag" aria-labelledby="atelier-bag-title"><div className="drawer-heading"><h2 id="atelier-bag-title">Mi bolsa <small>({count})</small></h2><button className="icon" aria-label="Cerrar bolsa" onClick={()=>bag.current?.close()}><AtelierIcon name="close"/></button></div>{preview&&<p>Vista previa con bolsa vacía; no utiliza la bolsa real.</p>}{busy&&<p role="status">Actualizando tu bolsa…</p>}{error&&<p role="alert">{error} <button onClick={()=>void query()}>Reintentar</button></p>}
 {!count?<div className="drawer-empty"><AtelierIcon name="bag"/><h3>Tu próximo favorito está esperando.</h3><Link className="button" href="/catalogo">Explorar colección</Link></div>:<><div className="atelier-bag-items">{quote?.items.map(item=>{const media=images[item.variantId];const label=bagVariantLabel(variants[item.variantId],item.variantName);return <article className="atelier-bag-item" key={item.variantId}><Link className="atelier-bag-image" href={'/productos/'+item.productId+'?variant='+item.variantId} aria-label={'Ver '+item.name}><AtelierProductImage key={media?.url} src={media?.url} alt={item.name}/></Link><div className="atelier-bag-item-info"><div className="atelier-bag-item-heading"><Link href={'/productos/'+item.productId+'?variant='+item.variantId}><strong>{item.name}</strong></Link><button className="atelier-bag-remove" type="button" disabled={busy} aria-label={'Eliminar '+item.name+' '+label} onClick={()=>void change(item.variantId,0)}><AtelierIcon name="trash"/></button></div>{media?.kind==='general'&&<small className="atelier-bag-image-note">Imagen general</small>}{label&&<p>{label}</p>}<p className="atelier-bag-line-price">{money(item.totalCents,quote.currency)}{item.quantity>1&&<small> · {money(item.unitCents,quote.currency)} por pieza</small>}</p><div className="drawer-item-controls" role="group" aria-label={'Cantidad de '+item.name+' '+label}><button type="button" disabled={busy||item.quantity<=1} aria-label={'Reducir cantidad de '+item.name+' '+label} onClick={()=>void change(item.variantId,item.quantity-1)}>−</button><span aria-label={'Cantidad: '+item.quantity}>{item.quantity}</span><button type="button" disabled={busy||item.quantity>=99} aria-label={'Aumentar cantidad de '+item.name+' '+label} onClick={()=>void change(item.variantId,item.quantity+1)}>+</button></div>{item.available!==true&&<p role="status">{item.available===null?"Disponibilidad por confirmar.":"Revisa la disponibilidad antes de continuar."}</p>}</div></article>})}</div>{quote&&<div className="atelier-bag-summary"><p><span>Productos</span><span>{money(quote.subtotalCents+(quote.discountCents??0),quote.currency)}</span></p>{!!quote.discountCents&&<p><span>Descuento</span><span>−{money(quote.discountCents,quote.currency)}</span></p>}<p><span>Entrega</span><span>Se calcula después</span></p><p className="cart-subtotal"><strong>Subtotal</strong><strong>{money(quote.subtotalCents,quote.currency)}</strong></p><Link className="button" href="/checkout">Continuar con entrega</Link><button type="button" className="atelier-bag-continue" onClick={()=>bag.current?.close()}>Seguir comprando</button><Link className="atelier-bag-full" href="/bolsa">Ver bolsa completa</Link></div>}</>}
 </dialog></>;
}

export function AtelierMotion(){
 const marker=useRef<HTMLSpanElement>(null);
 useEffect(()=>{const doc=marker.current?.ownerDocument,view=doc?.defaultView;if(!doc||!view||view.matchMedia('(prefers-reduced-motion: reduce)').matches||!('IntersectionObserver'in view))return;
 const nodes=[...doc.querySelectorAll<HTMLElement>('.movement-section-heading,.movement-category')];
 const observer=new view.IntersectionObserver(entries=>entries.forEach(entry=>{if(entry.isIntersecting){entry.target.classList.add('movement-revealed');observer.unobserve(entry.target);}}),{threshold:.05});
 nodes.forEach(node=>observer.observe(node));
 return()=>observer.disconnect();
 },[]);return <span ref={marker} hidden/>;
}

export type MovementVideo = {title:string;source:string;poster?:string;destination?:string;socialUrl?:string;editorEntry?:number;posterLayout?:MovementImageLayout};

function MovementVideoCard({video,motion}:{video:MovementVideo;motion:boolean}){
 const card=useRef<HTMLElement>(null),player=useRef<HTMLVideoElement>(null);
 const [near,setNear]=useState(false),[visible,setVisible]=useState(false),[pageVisible,setPageVisible]=useState(true);
 const [autoAllowed,setAutoAllowed]=useState(false),[manualPlay,setManualPlay]=useState(false),[userPaused,setUserPaused]=useState(false);
 const [playing,setPlaying]=useState(false),[started,setStarted]=useState(false),[muted,setMuted]=useState(true),[blocked,setBlocked]=useState(false),[failed,setFailed]=useState(false);
 useEffect(()=>{
  const node=card.current,doc=node?.ownerDocument,view=doc?.defaultView;if(!node||!doc||!view)return;
  const preference=view.matchMedia('(prefers-reduced-motion: reduce)');
  const updateMotion=()=>setAutoAllowed(motion&&!preference.matches);updateMotion();preference.addEventListener('change',updateMotion);
  const page=()=>setPageVisible(doc.visibilityState==='visible');page();doc.addEventListener('visibilitychange',page);
  if(!('IntersectionObserver'in view)){setNear(true);return()=>{doc.removeEventListener('visibilitychange',page);preference.removeEventListener('change',updateMotion);};}
  const warm=new view.IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting)){setNear(true);warm.disconnect();}},{rootMargin:'300px 0px'});
  const inView=new view.IntersectionObserver(entries=>setVisible(entries.some(e=>e.isIntersecting)),{threshold:.1});
  warm.observe(node);inView.observe(node);
  return()=>{warm.disconnect();inView.disconnect();doc.removeEventListener('visibilitychange',page);preference.removeEventListener('change',updateMotion);};
 },[motion]);
 useEffect(()=>{
  const el=player.current;if(!el||!near)return;
  if(visible&&pageVisible&&!userPaused&&(autoAllowed||manualPlay)){
   const attempt=el.play();if(attempt)void attempt.then(()=>setBlocked(false)).catch(()=>setBlocked(true));
  }else el.pause();
 },[near,visible,pageVisible,userPaused,autoAllowed,manualPlay]);
 const togglePlay=()=>{const el=player.current;if(!el)return;
  if(!el.paused){setUserPaused(true);el.pause();return;}
  setUserPaused(false);setManualPlay(true);if(!('IntersectionObserver'in (card.current?.ownerDocument.defaultView??window)))setVisible(true);
  void el.play().then(()=>setBlocked(false)).catch(()=>setBlocked(true));
 };
 const toggleSound=()=>{const el=player.current;if(!el)return;el.muted=!el.muted;setMuted(el.muted);};
 return <article className="movement-video-card" data-editor-entry={video.editorEntry} ref={card}>
  <div className="movement-video-frame"><video ref={player} src={near?video.source:undefined} poster={near?video.poster:undefined} muted={muted} loop playsInline preload="none" aria-label={video.title||'Video de la colección'} onPlay={()=>{setPlaying(true);setStarted(true);}} onPause={()=>setPlaying(false)} onError={()=>setFailed(true)} />
   {near&&video.poster&&video.posterLayout&&!started&&<picture className="movement-video-poster" data-editor-part="image" style={movementImageStyle(video.posterLayout)}>{video.posterLayout.mobileImage&&<source media="(max-width: 650px)" srcSet={video.posterLayout.mobileImage}/>}<img src={video.poster} alt=""/></picture>}
   <div className="movement-video-controls"><button type="button" disabled={!near||failed} onClick={togglePlay}>{playing?'Pausar':'Reproducir'}</button><button type="button" disabled={!near||failed} aria-pressed={!muted} onClick={toggleSound}>{muted?'Activar sonido':'Silenciar'}</button></div>
   {failed&&<p role="status" className="movement-video-message">No se pudo cargar este video.</p>}
   {blocked&&!failed&&<p role="status" className="movement-video-message">Pulsa Reproducir para ver el video.</p>}
  </div>{video.title&&<h3>{video.title}</h3>}<div className="movement-video-links">{video.destination&&<Link className="movement-action" href={video.destination}>Comprar este look <MovementArrow direction="up-right"/></Link>}{video.socialUrl&&<a href={video.socialUrl} target="_blank" rel="noopener noreferrer">Ver reel <MovementArrow direction="up-right"/></a>}</div>
 </article>;
}

export function AtelierVideos({videos,motion}:{videos:MovementVideo[];motion:boolean}){
 const rail=useRef<HTMLDivElement>(null);
 const scroll=(left:number)=>rail.current?.scrollBy({left,behavior:motion&&!rail.current?.ownerDocument.defaultView?.matchMedia('(prefers-reduced-motion: reduce)').matches?'smooth':'auto'});
 return <div className="movement-videos-wrapper"><p className="movement-sr-only" id="movement-video-help">Usa las flechas del teclado o desliza para explorar los videos.</p><div className="movement-video-navigation"><button type="button" aria-label="Videos anteriores" onClick={()=>scroll(-280)}><MovementArrow direction="left"/></button><button type="button" aria-label="Videos siguientes" onClick={()=>scroll(280)}><MovementArrow/></button></div><div className="movement-video-grid" ref={rail} tabIndex={0} aria-label="Videos de la colección" aria-describedby="movement-video-help">{videos.map((video,i)=><MovementVideoCard key={video.source+'|'+i} video={video} motion={motion}/>)}</div></div>;
}
