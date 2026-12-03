import { MAX_STOREFRONT_VIDEO_BYTES } from "../../../packages/own-storefront/video-contract";

const MAX_INPUT_PIXELS = 16_777_216;
const MAX_OUTPUT_EDGE = 1280;
const MAX_POSTER_BYTES = 3_500_000;
const DEFAULT_TIMEOUT_MS = 12_000;
const FAILURE = "No se pudo generar la portada en este navegador. Puedes subir una imagen manualmente.";

function waitForMedia(video: HTMLVideoElement, event: "loadedmetadata" | "loadeddata" | "seeked", signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const cleanup = () => { video.removeEventListener(event, success); video.removeEventListener("error", failure); signal.removeEventListener("abort", failure); };
    const success = () => { cleanup(); resolve(); };
    const failure = () => { cleanup(); reject(new Error(FAILURE)); };
    if (signal.aborted) { failure(); return; }
    video.addEventListener(event, success, { once: true });
    video.addEventListener("error", failure, { once: true });
    signal.addEventListener("abort", failure, { once: true });
  });
}

function pngBlob(canvas: HTMLCanvasElement, signal: AbortSignal): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const failure = () => { signal.removeEventListener("abort", failure); reject(new Error(FAILURE)); };
    if (signal.aborted) { failure(); return; }
    signal.addEventListener("abort", failure, { once: true });
    try {
      canvas.toBlob(blob => {
        signal.removeEventListener("abort", failure);
        if (signal.aborted || !blob || blob.type !== "image/png") { reject(new Error(FAILURE)); return; }
        resolve(blob);
      }, "image/png");
    } catch { failure(); }
  });
}

/** Decode one frame locally. No upload occurs here and the original File is unchanged.
 * PNG avoids lossy encoding, but browser colour conversion can affect its appearance. */
export async function extractLocalVideoPoster(file: File, options: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<Blob> {
  if (!file || file.size <= 0 || file.size > MAX_STOREFRONT_VIDEO_BYTES || !["video/mp4", "video/webm"].includes(file.type)) throw new Error(FAILURE);
  const controller = new AbortController(), relayAbort = () => controller.abort();
  if (options.signal?.aborted) throw new Error(FAILURE);
  options.signal?.addEventListener("abort", relayAbort, { once: true });
  const timeout = setTimeout(relayAbort, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  let video: HTMLVideoElement | null = null, source = "";
  try {
    video = document.createElement("video"); source = URL.createObjectURL(file);
    video.muted = true; video.playsInline = true; video.preload = "auto";
    const metadata = waitForMedia(video, "loadedmetadata", controller.signal);
    try { video.src = source; video.load(); }
    catch { controller.abort(); await metadata.catch(() => {}); throw new Error(FAILURE); }
    await metadata;
    const width = video.videoWidth, height = video.videoHeight, duration = video.duration;
    if (!Number.isFinite(duration) || duration <= 0 || !Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0 || width * height > MAX_INPUT_PIXELS) throw new Error(FAILURE);
    if (video.readyState < 2) await waitForMedia(video, "loadeddata", controller.signal);
    // Short clips use their first decoded frame; otherwise seek early without autoplay.
    const time = duration > .25 ? Math.min(1, duration / 4) : 0;
    if (time > 0) {
      const seek = waitForMedia(video, "seeked", controller.signal);
      try { video.currentTime = time; }
      catch { controller.abort(); await seek.catch(() => {}); throw new Error(FAILURE); }
      await seek;
      if (video.readyState < 2) await waitForMedia(video, "loadeddata", controller.signal);
    }
    const canvas = document.createElement("canvas");
    let scale = Math.min(1, MAX_OUTPUT_EDGE / Math.max(width, height));
    for (let attempt = 0; attempt < 3; attempt++) {
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      const context = canvas.getContext("2d");
      if (!context || controller.signal.aborted) throw new Error(FAILURE);
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await pngBlob(canvas, controller.signal);
      if (blob.size > 0 && blob.size <= MAX_POSTER_BYTES) return blob;
      scale *= .7;
    }
    throw new Error(FAILURE);
  } catch { throw new Error(FAILURE); }
  finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener("abort", relayAbort);
    try { if (video) { video.pause(); video.removeAttribute("src"); video.load(); } } catch { /* Browser already discarded the media element. */ }
    if (source) URL.revokeObjectURL(source);
  }
}
