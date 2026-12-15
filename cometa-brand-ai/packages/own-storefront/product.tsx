"use client";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode, type KeyboardEvent } from "react";
import { webPhotos } from "../../src/lib/pos/product-web-contract";
import { mediaUrl } from "./contract";
import { defaultProduct, initialProductSelection, productHref, productSelectionForColor, reconcileProductSelection, variantDisplayName, variantOtherOptions, variantSize, variantsForColor, type ProductConfig, type PublicProduct } from "./product-contract";
import { addToBag, readBag } from "./bag";
import { generalImageNotice, productImages } from "./product-images";
import type { ProductCard } from "./contract";
import { MovementArrow } from "./movement-arrow";

function BenefitIcon({ icon }: { icon: "spark" | "layers" | "heart" | "feather" | "shield" | "ruler" }) {
  const paths = { spark: "m12 2 3 7 7 3-7 3-3 7-3-7-7-3 7-3Z", layers: "m2 8 10-6 10 6-10 6ZM2 12l10 6 10-6M2 16l10 6 10-6", heart: "M12 21S2 15 2 8c0-6 8-7 10-1 2-6 10-5 10 1 0 7-10 13-10 13Z", feather: "M4 20 17 7M7 17C-2 4 18-4 21 3s-5 19-14 14Z", shield: "m12 2 9 4v7c0 5-9 9-9 9s-9-4-9-9V6ZM7 12l3 3 7-7", ruler: "m2 16 14-14 6 6L8 22ZM7 11l3 3m1-7 3 3m1-7 3 3" };
  return <svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d={paths[icon]} /></svg>;
}

function RelatedProductCard({ product, source, excluded }: { product: ProductCard; source: (path: string) => string; excluded: Set<string> }) {
  const [failed, setFailed] = useState<string[]>([]);
  const canonical = (path: string) => { try { const url=source(path); return url ? new URL(url, "https://preview.invalid").href : ""; } catch { return ""; } };
  const available = (path: string | null | undefined) => Boolean(path && !failed.includes(path) && canonical(path) && !excluded.has(canonical(path)));
  const chosen = available(product.image) ? product.image : available(product.generalImage) ? product.generalImage : null;
  return <a href={productHref(product.id)} className="mp-related-card">
    <span className="mp-related-media">{chosen ? <img src={source(chosen)} alt={product.name} onError={() => setFailed(previous => [...previous, chosen])}/> : <span className="mp-no-photo">Fotografía no disponible</span>}
      {chosen && chosen === product.generalImage && <small>Imagen general</small>}
    </span>
    <span className="mp-related-body"><strong className="mp-related-name">{product.name}</strong><span className="mp-related-price">{product.price !== null && Number.isFinite(product.price) && product.currency && /^[A-Z]{3}$/.test(product.currency) ? new Intl.NumberFormat("es-MX", { style: "currency", currency: product.currency }).format(product.price) : ""}</span>
      <span className="mp-related-action">Ver producto <MovementArrow/></span>
    </span>
  </a>;
}

function modalKeyboard(event: KeyboardEvent<HTMLDialogElement>) {
  if (event.key !== "Tab") return;
  const nodes = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not([disabled]),a[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex="0"]')];
  const first = nodes[0], last = nodes[nodes.length - 1];
  if (!first || !last) return;
  if (event.shiftKey && event.currentTarget.ownerDocument.activeElement === first) { event.preventDefault(); last.focus(); }
  else if (!event.shiftKey && event.currentTarget.ownerDocument.activeElement === last) { event.preventDefault(); first.focus(); }
}
export function ProductDetail({ product: p, config = defaultProduct(), mediaBase, initialVariant = "", initialColor = "", preview = false, resolveMedia }: { product: PublicProduct; config?: ProductConfig; mediaBase: string; initialVariant?: string; initialColor?: string; preview?: boolean; resolveMedia?: (path: string) => string }) {
  const [storedSelection, setSelection] = useState(() => initialProductSelection(p, initialVariant, initialColor));
  const selection = reconcileProductSelection(p, storedSelection);
  const [photoIndex, setPhoto] = useState(0), [quantity, setQuantity] = useState(1), [busy, setBusy] = useState(false), [message, setMessage] = useState(""), [count, setCount] = useState(0);
  const [focusedColorId, setFocusedColorId] = useState<string | null>(null), [failedSwatches, setFailedSwatches] = useState<string[]>([]);
  const quantityId = useId();
  const guide = useRef<HTMLDialogElement>(null), zoom = useRef<HTMLDialogElement>(null), pending = useRef(false);
  const color = p.content.colors.find(c => c.id === selection.colorId);
  const focusedColor = p.content.colors.find(c => c.id === focusedColorId);
  const variants = variantsForColor(p, selection.colorId);
  const variant = variants.find(v => v.id === selection.variantId);
  const sizes = [...new Set(variants.map(variantSize))];
  const sized = sizes.some(Boolean);
  const selectedSize = variant ? variantSize(variant) : selection.size;
  const optionsForSize = sized ? selectedSize === null ? [] : variants.filter(v => variantSize(v) === selectedSize) : variants;
  const [failedPhotos, setFailedPhotos] = useState<string[]>([]);
  const source = (path: string) => resolveMedia ? resolveMedia(path) : mediaUrl(mediaBase, path);
  const images = productImages((color ? webPhotos(p.content, color.id) : []).filter(f=>Boolean(source(f.path))), p.generalImage && source(p.generalImage) ? p.generalImage : null, failedPhotos);
  const photos = images.kind === "color" ? images.photos : [];
  const generalImage = images.kind === "general" ? images.photos[0].path : null;
  const photo = photos[photoIndex] ?? photos[0] ?? (generalImage ? { path: generalImage, alt: `Imagen general de ${p.name}` } : null);
  const money = (price: number) => p.currency ? new Intl.NumberFormat("es-MX", { style: "currency", currency: p.currency }).format(price) : "Precio no disponible";
  const price = variant ? money(variant.price) : variants.length ? `${new Set(variants.map(v => v.price)).size > 1 ? "Desde " : ""}${money(Math.min(...variants.map(v => v.price)))}` : "";
  const canBuy = variant?.available === true && !!p.currency && !busy && Number.isInteger(quantity) && quantity > 0 && quantity <= 99;
  const select = (next: typeof selection) => { if (pending.current) return; setSelection(next); setPhoto(0); setMessage(""); if (!preview) history.replaceState(history.state, "", productHref(p.id, next.colorId, next.variantId)); };
  const changeQuantity = (delta: number) => { if (!pending.current) setQuantity(value => Math.max(1, Math.min(99, (Number.isFinite(value) ? Math.floor(value) : 0) + delta))); };
  useEffect(() => {
    if (preview) return;
    const sync = () => setCount(readBag(p.brandId).reduce((n, l) => n + l.quantity, 0)); sync();
    const back = () => { const q = new URLSearchParams(location.search); setSelection(initialProductSelection(p, q.get("variant") ?? "", q.get("color") ?? "")); setPhoto(0); };
    window.addEventListener("storage", sync); window.addEventListener("magenta-bag", sync); window.addEventListener("popstate", back);
    // Remove invalid external identifiers; they never select another product's variant.
    const valid = initialProductSelection(p, initialVariant, initialColor);
    history.replaceState(history.state, "", productHref(p.id, valid.colorId, valid.variantId));
    return () => { window.removeEventListener("storage", sync); window.removeEventListener("magenta-bag", sync); window.removeEventListener("popstate", back); };
  }, [p, initialColor, initialVariant, preview]);
  const add = async () => {
    if (preview) { setMessage("Vista previa: no se modifica la bolsa ni se generan pedidos."); return; }
    if (!canBuy || !variant || pending.current) return;
    pending.current = true; setBusy(true); setMessage("");
    const choice = variantDisplayName(variant);
    try { const result = await addToBag(p.brandId, p.id, variant.id, quantity); setCount(result.count); window.dispatchEvent(new CustomEvent("atelier-open-bag")); setMessage(result.persisted ? `Agregado a tu bolsa: ${choice} · ${quantity} ${quantity === 1 ? "pieza" : "piezas"}.` : `Agregado solo en esta pestaña: ${choice} · ${quantity} ${quantity === 1 ? "pieza" : "piezas"}. El navegador no permite guardar la bolsa al recargar.`); }
    catch (error) { setMessage(error instanceof Error ? error.message : "No se pudo agregar. Intenta de nuevo."); }
    finally { pending.current = false; setBusy(false); }
  };
  const buy = <button className="mp-buy" disabled={!canBuy} onClick={add}>{busy ? "Validando…" : variant?.available === null ? "Disponibilidad por confirmar" : variant && !variant.available ? "Agotado" : config.buyText} <MovementArrow/></button>;
  const g = p.content.guide, hasGuide = !!(g.content || g.imagePath || g.rows.length);
  const image = (path: string, alt: string, onError?: () => void) => <img src={source(path)} alt={alt} onError={onError} />;
  const canonical = (path: string) => { try { const url=source(path); return url ? new URL(url, "https://preview.invalid").href : ""; } catch { return ""; } };
  const ownImages = new Set([p.generalImage, ...p.content.colors.flatMap(c => c.photos.map(f => f.path))].filter((path):path is string => Boolean(path)).map(canonical).filter(Boolean));
  const factoryPrice = variant && p.factoryInfo?.available && p.factoryInfo.currency===p.currency ? p.factoryInfo.variants[variant.id] : undefined;
  const related = (p.content.relatedIds ?? []).flatMap(id => id === p.id ? [] : p.related.filter(r => r.id === id));
  const blocks: Record<ProductConfig["blocks"][number]["kind"], ReactNode> = {
    heading: <><small className="mp-eyebrow">LA COLECCIÓN</small><h1>{p.name}</h1></>,
    price: <div className="mp-price" aria-live="polite">{price}</div>,
    selection: <>
      {p.content.colors.some(c => c.name) && <fieldset><legend>Color{color ? ` · ${color.name}` : ""}</legend><div className="mp-colors">{p.content.colors.map(c => { const hasSwatch=Boolean(c.swatchPath && !failedSwatches.includes(c.swatchPath) && source(c.swatchPath)); return <button key={c.id} type="button" disabled={busy} className={!c.hex&&!hasSwatch ? "mp-color-neutral" : undefined} aria-label={`Color ${c.name}`} aria-pressed={c.id === color?.id} title={c.hex || hasSwatch ? c.name : `${c.name}: tono sin configurar`} onFocus={() => setFocusedColorId(c.id)} onBlur={() => setFocusedColorId(null)} onClick={() => select(productSelectionForColor(p, c.id, c.id === selection.colorId ? selection.variantId : ""))} style={c.hex ? { backgroundColor: c.hex } : undefined}>{hasSwatch ? image(c.swatchPath, "", () => setFailedSwatches(previous => [...previous, c.swatchPath])) : null}</button>; })}</div>{focusedColor && focusedColor.id !== color?.id && <p className="mp-color-focus" aria-hidden="true">En foco · {focusedColor.name}</p>}</fieldset>}
      {variants.length === 1 ? <div className="mp-single-variant"><strong>{variantSize(variants[0]) ? "Talla" : "Opción"}</strong><p>{variantSize(variants[0]) || variantOtherOptions(variants[0]) || variants[0].name}</p>{variantSize(variants[0]) && variantOtherOptions(variants[0]) && <p>{variantOtherOptions(variants[0])}</p>}</div> : sized ? <fieldset><legend>Talla</legend><div className="mp-options">{sizes.map(size => { const group=variants.filter(v => variantSize(v) === size); const status=group.every(v=>v.available===false)?"Agotado":group.every(v=>v.available!==true)?"Por confirmar":""; return <button key={JSON.stringify(size)} type="button" disabled={busy} aria-pressed={selectedSize === size} onClick={() => select({ ...selection, size, variantId: group.length === 1 ? group[0].id : "" })}>{size || "Sin talla especificada"}{status && <small>{status}</small>}</button>; })}</div></fieldset> : null}
      {variants.length > 1 && optionsForSize.length > 1 && <fieldset><legend>{sized ? "Más opciones" : "Opciones"}</legend><div className="mp-options">{optionsForSize.map((v,i) => { const label=variantOtherOptions(v) || v.name || `Opción ${i + 1}`; const duplicates=optionsForSize.filter(other => (variantOtherOptions(other) || other.name) === (variantOtherOptions(v) || v.name)).length>1; return <button key={v.id} type="button" disabled={busy} aria-pressed={v.id === variant?.id} onClick={() => select({ ...selection, variantId: v.id, size: variantSize(v) })}>{label}{duplicates ? ` · Opción ${i + 1}` : ""}{v.available !== true && <small>{v.available === null ? "Por confirmar" : "Agotado"}</small>}</button>; })}</div></fieldset>}
      <p className="mp-muted" aria-live="polite">{!variants.length ? "No hay variantes disponibles para este color." : !variant ? "Selecciona una talla o variante para continuar." : variant.available === null ? "Disponibilidad por confirmar" : variant.available ? "Disponible al consultar" : "Esta variante está agotada"}</p>
    </>,
    guide: hasGuide ? <button className="mp-link" onClick={() => guide.current?.showModal()}>{config.guideText} <MovementArrow direction="up-right"/></button> : null,
    benefits: p.content.benefits.some(b => b.enabled && b.title) ? <div className="mp-benefits">{p.content.benefits.filter(b => b.enabled && b.title).map(b => <div key={b.id}><BenefitIcon icon={b.icon} /><strong>{b.title}</strong><small>{b.description}</small></div>)}</div> : null,
    buy: <><div className="mp-quantity"><label htmlFor={quantityId}>Cantidad</label><div className="mp-quantity-control"><button type="button" className="mp-quantity-adjust" aria-label="Disminuir cantidad" disabled={busy || quantity <= 1} onClick={() => changeQuantity(-1)}>−</button><input id={quantityId} aria-label="Cantidad" type="number" min="1" max="99" step="1" value={quantity} disabled={busy} onChange={e => { if (!pending.current) setQuantity(Number(e.target.value)); }} /><button type="button" className="mp-quantity-adjust" aria-label="Aumentar cantidad" disabled={busy || quantity >= 99} onClick={() => changeQuantity(1)}>+</button></div></div>{buy}<small className="mp-muted">Tu bolsa no reserva existencias. Se volverán a comprobar antes de una compra.</small></>,
    details: <>{p.content.details.filter(d => d.enabled && d.title && d.content).map(d => <details key={d.id} open={d.open || undefined}><summary>{d.title}</summary><p className="mp-prose">{d.content}</p></details>)}</>,
    wholesale: p.content.wholesale.enabled ? p.factoryInfo ? <aside className="mp-wholesale"><h2>Precio de fábrica</h2>{p.factoryInfo.available ? <p className="mp-prose">Desde {p.factoryInfo.minimumPieces} piezas del mismo modelo, combinando tallas y colores. {factoryPrice && factoryPrice.unitCents < factoryPrice.regularCents ? `${money(factoryPrice.unitCents/100)} por pieza para la variante seleccionada.` : variant ? "El precio de esta variante se confirmará en la bolsa." : "Selecciona una variante para ver su precio."} Precio y disponibilidad se confirman al comprar.</p> : <p className="mp-prose">Condiciones por confirmar.</p>}</aside> : p.content.wholesale.content ? <aside className="mp-wholesale"><h2>{p.content.wholesale.title}</h2><p className="mp-prose">{p.content.wholesale.content}</p></aside> : null : null,
    related: null,
  };
  const enabledBlocks = config.blocks.filter(b => b.enabled && b.kind !== "related");
  const isPurchaseBlock = (kind: ProductConfig["blocks"][number]["kind"]) => kind === "selection" || kind === "guide" || kind === "buy";
  const firstPurchase = enabledBlocks.findIndex(b => isPurchaseBlock(b.kind));
  const renderBlock = (b: ProductConfig["blocks"][number]) => blocks[b.kind] ? <section className={"mp-block mp-block-" + b.kind} key={b.kind}>{blocks[b.kind]}</section> : null;
  return <article className="mp-product" style={{ "--mp-gap": config.gap + "px", "--mp-fit": config.fit } as CSSProperties}>
    <div className="mp-top"><nav aria-label="Ruta del producto"><Link href="/">Inicio</Link> / <a href="/catalogo">Catálogo</a></nav><a href="/bolsa" aria-label={`Bolsa: ${count} unidades`}>Mi bolsa · {count}</a></div>
    <div className="mp-layout"><section className="mp-gallery" aria-label="Fotografías del producto">
      <div className={"mp-stage" + (photo ? " mp-stage-has-photo" : "") + (generalImage ? " mp-stage-general" : "") + (photo && config.fit === "contain" ? " mp-stage-contained" : "")} key={color?.id ?? "none"}>{photo ? <><img src={source(photo.path)} alt={photo.alt || p.name} onError={() => { setFailedPhotos(previous => [...previous, photo.path]); setPhoto(0); }} /><button className="mp-zoom" aria-label="Ampliar fotografía" onClick={() => zoom.current?.showModal()}>＋</button></> : <div className="mp-no-photo">Fotografía no disponible para este color</div>}</div>
      {generalImage && <p className="mp-general-image-notice">{generalImageNotice}</p>}
      {photos.length > 1 && <><div className="mp-gallery-nav"><button aria-label="Foto anterior" onClick={() => setPhoto((photoIndex + photos.length - 1) % photos.length)}><MovementArrow direction="left"/></button><span>{photoIndex + 1} / {photos.length}</span><button aria-label="Foto siguiente" onClick={() => setPhoto((photoIndex + 1) % photos.length)}><MovementArrow/></button></div><div className={"mp-thumbs " + (config.gallery === "grid" ? "mp-grid" : "")}>{photos.map((f, i) => <button key={f.path} aria-label={`Ver foto ${i + 1}`} aria-pressed={i === photoIndex} onClick={() => setPhoto(i)}>{image(f.path, f.alt)}</button>)}</div></>}
    </section><div className="mp-info">{enabledBlocks.map((b, index) => index === firstPurchase ? <div className="mp-purchase-group" key="purchase-group">{enabledBlocks.filter(block => isPurchaseBlock(block.kind)).map(renderBlock)}</div> : isPurchaseBlock(b.kind) ? null : renderBlock(b))}
    <p className="mp-status" role="status" aria-live="polite">{message}</p></div></div>
    {config.blocks.some(b => b.kind === "related" && b.enabled) && related.length > 0 && <section className="mp-related"><h2>{config.relatedText}</h2>{related.length > 1 && <p className="mp-related-hint">Desliza para ver más <MovementArrow/></p>}<div className="mp-related-list" role="region" aria-label={config.relatedText} tabIndex={0}>{related.map(r => <RelatedProductCard key={r.id} product={r} source={source} excluded={ownImages} />)}</div></section>}
    {config.sticky && config.blocks.some(b => b.kind === "buy" && b.enabled) && <div className="mp-sticky"><div><strong className="mp-sticky-name">{p.name}</strong><strong className="mp-sticky-price">{price || p.name}</strong><small>{variant ? variantDisplayName(variant) : "Selecciona una variante"}<span className="mp-sticky-inline-price"> · {price}</span></small></div>{buy}</div>}
    <dialog onKeyDown={modalKeyboard} ref={guide} className="mp-modal" aria-labelledby="mp-guide-title"><button autoFocus onClick={() => guide.current?.close()}>Cerrar ×</button><h2 id="mp-guide-title">{config.guideText}</h2><p className="mp-prose">{g.content}</p>{g.imagePath && image(g.imagePath, config.guideText)}{g.rows.length > 0 && <div className="mp-table"><table><thead><tr>{g.columns.map((c, i) => <th key={i} scope="col">{c}</th>)}</tr></thead><tbody>{g.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody></table></div>}</dialog>
    <dialog onKeyDown={modalKeyboard} ref={zoom} className="mp-modal mp-lightbox" aria-label="Fotografía ampliada"><button autoFocus onClick={() => zoom.current?.close()}>Cerrar ×</button>{photo && image(photo.path, photo.alt || p.name)}</dialog>
  </article>;
}
