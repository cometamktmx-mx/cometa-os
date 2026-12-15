"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { mediaUrl } from "../../../../../../../packages/own-storefront/contract";
import { MAX_STOREFRONT_VIDEO_BYTES } from "../../../../../../../packages/own-storefront/video-contract";
import { extractLocalVideoPoster } from "@/lib/pos/video-poster-client";
export function MediaControl({ value, onChange, upload, mediaBase, library, onBusy, prepare = async path => path }: { value: string; onChange: (path: string) => void; upload: (file: File) => Promise<string>; mediaBase: string; library: () => Promise<string[]>; onBusy: (busy: boolean) => void; prepare?: (path: string) => Promise<string> }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [files, setFiles] = useState<string[] | null>(null);
  const load = async (file?: File) => { if (!file || busy) return; setBusy(true); onBusy(true); setError(""); try { onChange(await upload(file)); } catch (e) { setError(e instanceof Error ? e.message : "No se pudo cargar la imagen."); } finally { setBusy(false); onBusy(false); } };
  return <div className="appearance-image" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); void load(e.dataTransfer.files[0]); }}>
    {value ? <img src={mediaUrl(mediaBase, value)} alt="Imagen seleccionada" /> : <div className="ae-photo-empty">＋<small>Agrega una fotografía</small></div>}
    <label className="ae-upload">{busy ? "Subiendo…" : value ? "Cambiar foto" : "Subir foto"}<input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={e => void load(e.target.files?.[0])} /></label>
    <button type="button" disabled={busy} onClick={async () => { setError(""); try { setFiles(await library()); } catch { setError("No se pudo abrir la biblioteca. Reintenta."); } }}>Elegir de mis archivos</button>
    <small>Arrastra una imagen · JPG, PNG o WebP · hasta 5 MB</small>
    {value && <button type="button" disabled={busy} onClick={() => onChange("")}>Quitar imagen</button>}
    {error && <p role="alert">{error}</p>}
    {files && <div className="ae-library"><strong>Archivos de esta marca</strong><button type="button" onClick={() => setFiles(null)}>Cerrar biblioteca</button>{files.length ? files.map(path => <button key={path} type="button" aria-label={"Usar " + path.split("/").at(-1)} disabled={busy} onClick={async () => { setBusy(true); onBusy(true); setError(""); try { onChange(await prepare(path)); setFiles(null); } catch { setError("No se pudo seleccionar la imagen. Reintenta."); } finally { setBusy(false); onBusy(false); } }}><img src={mediaUrl(mediaBase, path)} alt="" loading="lazy" /></button>) : <p>Aún no hay imágenes. Sube la primera.</p>}</div>}
  </div>;
}

export function VideoControl({ value, onChange, upload, posterValue, onPosterChange, uploadImage, mediaBase, onBusy }: { value: string; onChange: (path: string) => void; upload: (file: File) => Promise<string>; posterValue: string; onPosterChange: (path: string) => void; uploadImage: (file: File) => Promise<string>; mediaBase: string; onBusy: (busy: boolean) => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [local, setLocal] = useState<{ path: string; file: File } | null>(null), [preview, setPreview] = useState<{ blob: Blob; url: string } | null>(null);
  const active = useRef<AbortController | null>(null), previewUrl = useRef(""), mounted = useRef(true);
  const clearPreview = useCallback(() => { active.current?.abort(); active.current = null; if (previewUrl.current) URL.revokeObjectURL(previewUrl.current); previewUrl.current = ""; setPreview(null); }, []);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; active.current?.abort(); if (previewUrl.current) URL.revokeObjectURL(previewUrl.current); }; }, []);
  useEffect(() => { if (local && local.path !== value) { clearPreview(); setLocal(null); } }, [local, value, clearPreview]);
  const load = async (file?: File) => {
    if (!file || busy) return;
    setError("");
    if (file.size <= 0 || file.size > MAX_STOREFRONT_VIDEO_BYTES || !["video/mp4", "video/webm"].includes(file.type)) {
      setError("Selecciona un video MP4 o WebM de hasta 3.5 MB."); return;
    }
    clearPreview(); setLocal(null); setBusy(true); onBusy(true);
    try { const path = await upload(file); if (mounted.current) { setLocal({path,file}); onChange(path); } }
    catch (e) { if (mounted.current) setError(e instanceof Error ? e.message : "No se pudo cargar el video."); }
    finally { if (mounted.current) setBusy(false); onBusy(false); }
  };
  const generate = async () => {
    if (busy || !local || local.path !== value) return;
    clearPreview(); setError(""); setBusy(true); onBusy(true);
    const controller = new AbortController(); active.current = controller;
    try {
      const blob = await extractLocalVideoPoster(local.file, {signal:controller.signal});
      if (!mounted.current || controller.signal.aborted) return;
      const url = URL.createObjectURL(blob); previewUrl.current = url; setPreview({blob,url});
    } catch { if (mounted.current && !controller.signal.aborted) setError("No se pudo generar la portada en este navegador. Puedes subir una imagen manualmente."); }
    finally { if (active.current === controller) active.current = null; if (mounted.current) setBusy(false); onBusy(false); }
  };
  const usePoster = async () => {
    if (busy || !preview || !local || local.path !== value) return;
    setBusy(true); onBusy(true); setError("");
    try { const path = await uploadImage(new File([preview.blob], "portada-video.png", {type:"image/png"})); if (mounted.current) { onPosterChange(path); clearPreview(); } }
    catch (e) { if (mounted.current) setError(e instanceof Error ? e.message : "No se pudo guardar la portada. Intenta de nuevo o sube una imagen manualmente."); }
    finally { if (mounted.current) setBusy(false); onBusy(false); }
  };
  return <div className="appearance-image">
    {value ? <video src={mediaUrl(mediaBase, value)} controls preload="metadata" playsInline aria-label="Video original seleccionado" style={{maxWidth:"100%",maxHeight:240}} /> : <p>Agrega un video original de tu marca.</p>}
    <label className="ae-upload">{busy ? "Procesando…" : value ? "Cambiar video" : "Subir video original"}<input type="file" accept="video/mp4,video/webm" disabled={busy} onChange={e => void load(e.target.files?.[0])} /></label>
    <small>MP4 o WebM · hasta 3.5 MB. El archivo queda accesible por su enlace público desde la subida y no se comprime.</small>
    {local?.path === value && <button type="button" disabled={busy} onClick={() => void generate()}>Generar portada desde este video</button>}
    {value && !local && <small>Para generar una portada desde un archivo, vuelve a seleccionar el video original; también puedes subir una imagen manualmente.</small>}
    {preview && local?.path === value && <div><p>Revisa este fotograma antes de usarlo. La apariencia del color puede variar según el navegador.</p><img src={preview.url} alt="Vista previa de la portada generada" /><button type="button" disabled={busy} onClick={() => void usePoster()}>{posterValue ? "Reemplazar portada por esta imagen" : "Usar y subir esta portada"}</button><button type="button" disabled={busy} onClick={clearPreview}>Descartar portada</button></div>}
    {value && <button type="button" disabled={busy} onClick={() => { clearPreview(); setLocal(null); onChange(""); }}>Quitar video</button>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
