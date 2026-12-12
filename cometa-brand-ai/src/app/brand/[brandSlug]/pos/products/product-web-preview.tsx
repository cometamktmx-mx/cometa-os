"use client";
/* eslint-disable @next/next/no-img-element -- POS managed media previews use original uploaded URLs. */
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { ProductDetail } from "../../../../../../packages/own-storefront/product";
import type { PublicProduct } from "../../../../../../packages/own-storefront/product-contract";
import reference from "../../../../../../apps/magenta-storefront/lib/atelier-reference.json";
import { type WebCatalog, type WebColor, type WebContent, type WebIcon, type WebRelated } from "@/lib/pos/product-web-contract";

export function BenefitIcon({ icon }: { icon: WebIcon }) {
  const paths: Record<WebIcon, string> = { spark: "m12 2 3 7 7 3-7 3-3 7-3-7-7-3 7-3Z", layers: "m2 8 10-6 10 6-10 6ZM2 12l10 6 10-6M2 16l10 6 10-6", heart: "M12 21S2 15 2 8c0-6 8-7 10-1 2-6 10-5 10 1 0 7-10 13-10 13Z", feather: "M4 20 17 7M7 17C-2 4 18-4 21 3s-5 19-14 14Z", shield: "m12 2 9 4v7c0 5-9 9-9 9s-9-4-9-9V6ZM7 12l3 3 7-7", ruler: "m2 16 14-14 6 6L8 22ZM7 11l3 3m1-7 3 3m1-7 3 3" };
  return <svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d={paths[icon]} /></svg>;
}
export function ColorCircle({ color, media, selected, onClick }: { color: WebColor; media: Record<string, string>; selected: boolean; onClick: () => void }) {
  const [failedSwatch, setFailedSwatch] = useState("");
  const swatch = color.swatchPath && failedSwatch !== color.swatchPath ? media[color.swatchPath] : "";
  const missing = !color.hex && !swatch;
  return <span className="pw-swatch-wrap"><button type="button" className={`pw-swatch ${selected ? "selected" : ""} ${missing ? "neutral" : ""}`} title={`${color.name || "Sin nombre"}${missing ? " · tono pendiente de configurar" : ""}`} aria-label={`Color ${color.name || "sin nombre"}`} aria-pressed={selected} onClick={onClick} style={{ backgroundColor: color.hex || undefined }}>
    {swatch ? <img src={swatch} alt="" onError={() => setFailedSwatch(color.swatchPath)} /> : null}
  </button><span className="pw-color-focus" aria-hidden="true">{color.name || "Sin nombre"}</span></span>;
}

/** Adapts the live draft to the same public component without writing it. */
export function productPreviewModel(content:WebContent,catalog:WebCatalog,related:WebRelated[]):PublicProduct {
  const base=catalog.mediaBase||"";
  const general=catalog.generalImageUrl && base && catalog.generalImageUrl.startsWith(base) ? catalog.generalImageUrl.slice(base.length) : catalog.generalImageUrl || null;
  return {id:catalog.id,brandId:"preview",name:catalog.name,currency:catalog.publicCurrency === undefined ? catalog.currency : catalog.publicCurrency,
    content,generalImage:general,factoryInfo:catalog.factoryInfo,related:related.flatMap(r=>r.card?[r.card]:[]),variants:catalog.variants.filter(v=>v.active).map(v=>({
      id:v.id,name:v.name,price:v.price,available:catalog.publicAvailability?.[v.id] ?? null,
      options:Object.fromEntries(Object.entries(v.attributes).filter(([,value])=>typeof value==="string"||typeof value==="number").map(([key,value])=>[key,String(value)])),
    }))};
}

export function ProductWebPreview({ content, catalog, media, related, phone=false, movement=false }: { content: WebContent; catalog: WebCatalog; media: Record<string, string>; related: WebRelated[]; phone?:boolean; movement?:boolean }) {
  const ref=useRef<HTMLIFrameElement>(null),box=useRef<HTMLDivElement>(null),[body,setBody]=useState<HTMLElement|null>(null),[width,setWidth]=useState(390),[height,setHeight]=useState(900);
  useEffect(()=>{if(!box.current||typeof ResizeObserver==="undefined")return;const observer=new ResizeObserver(entries=>setWidth(entries[0].contentRect.width));observer.observe(box.current);return()=>observer.disconnect();},[]);
  useEffect(()=>{if(!body||typeof ResizeObserver==="undefined")return;const observer=new ResizeObserver(()=>setHeight(Math.max(500,body.scrollHeight)));observer.observe(body);return()=>observer.disconnect();},[body]);
  const ready=()=>{const doc=ref.current?.contentDocument;if(!doc)return;const style=doc.createElement("style");style.textContent=(movement?process.env.MAGENTA_PREVIEW_CSS:process.env.LEGACY_PREVIEW_CSS)||"";doc.head.appendChild(style);const reset=doc.createElement("style");reset.textContent="html,body{margin:0;background:#f7f3ef}body{overflow-x:hidden}";doc.head.appendChild(reset);setBody(doc.body);};
  const frameWidth=phone?390:Math.max(768,Math.min(width,1440)),scale=Math.min(1,width/frameWidth),frameHeight=phone?800:height,model=productPreviewModel(content,catalog,related);
  const g=reference.global;
  // MovementHome applies these same tokens to the public product's ancestor.
  const tokens={"--accent":g.accent,"--paper":g.paper,"--ink":g.ink,"--wine":g.wine,"--soft":g.soft,"--on-dark":g.on_dark,"--blush":g.blush,"--line":"#29191f29","--heading-font":"Georgia,'Times New Roman',serif","--body-font":"Arial,Helvetica,sans-serif","--body-size":g.body_size+"px","--button-radius":g.button_radius+"px","--image-radius":g.image_radius+"px","--page-width":g.page_width+"px","--gutter":g.gutter+"px","--gutter-mobile":g.gutter_mobile+"px","--mag-paper":g.paper,"--mag-ink":g.ink,"--mag-soft":g.soft,"--mag-accent":g.accent} as CSSProperties;
  const resolveMedia=(path:string)=>media[path]||(catalog.generalImageUrl===path?path:(catalog.mediaBase?catalog.mediaBase+path.split("/").map(encodeURIComponent).join("/"):""));
  return <div ref={box} style={{position:"relative",height:Math.ceil(frameHeight*scale),overflow:"hidden"}}><iframe ref={ref} title={phone?"Vista previa móvil de ficha":"Vista previa de ficha"} onLoad={ready} srcDoc="<!doctype html><html><head><meta name='viewport' content='width=device-width,initial-scale=1'></head><body></body></html>" style={{border:0,width:frameWidth,height:frameHeight,transform:`scale(${scale})`,transformOrigin:"top left",display:"block"}}>
    {body&&createPortal(<div className={movement?"atelier-store":"mag-home"} style={tokens} onClickCapture={e=>{if((e.target as HTMLElement).closest("a"))e.preventDefault();}} onSubmitCapture={e=>e.preventDefault()}><ProductDetail product={model} config={catalog.productConfig} mediaBase={catalog.mediaBase||""} resolveMedia={resolveMedia} preview /></div>,body)}
  </iframe></div>;
}
