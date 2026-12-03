'use client';
import { useEffect, useRef, useState } from 'react';
import { newsletterConsentText } from './newsletter-contract';

type Props = { title: string; text: string; image: string; policy: string; policyHash: string; delayMs: number };
const storageKey = 'magenta-preview.newsletter.dismissed.v1';
const focusable = 'button:not([disabled]),input:not([disabled]),summary,a[href]';

export function NewsletterPopup({ title, text, image, policy, policyHash, delayMs }: Props) {
  const [open, setOpen] = useState(false), [email, setEmail] = useState(''), [consent, setConsent] = useState(false);
  const [status, setStatus] = useState<'idle'|'sending'|'saved'|'error'>('idle'), [message, setMessage] = useState('');
  const dialog = useRef<HTMLDivElement>(null), previousFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    let active = true, interacted = false, timer: ReturnType<typeof setTimeout> | undefined;
    const abort = new AbortController();
    try { if (localStorage.getItem(storageKey)) return; } catch { return; }
    const interact = () => { interacted = true; if (timer) clearTimeout(timer); };
    document.addEventListener('pointerdown', interact, { once: true, capture: true });
    document.addEventListener('keydown', interact, { once: true, capture: true });
    const eligible = () => active && !interacted && document.visibilityState === 'visible' && location.pathname === '/' &&
      !document.querySelector('dialog[open], [role="dialog"][aria-modal="true"], [aria-controls="MainMenu"][aria-expanded="true"]');
    const noPendingOrder = async () => {
      const response = await fetch('/api/checkout', { cache: 'no-store', signal: abort.signal });
      return response.ok && !(await response.json()).order;
    };
    // A pending order or an unavailable recovery endpoint suppresses the pop-up.
    void Promise.all([
      fetch('/api/newsletter', { cache: 'no-store', signal: abort.signal }).then(async r => r.ok && (await r.json()).available === true),
      noPendingOrder(),
    ]).then(([available, noPendingOrder]) => {
      if (eligible() && available && noPendingOrder) timer = setTimeout(() => {
        if (!eligible()) return;
        void fetch('/api/checkout', { cache: 'no-store', signal: abort.signal })
          .then(async response => response.ok && !(await response.json()).order)
          .then(clear => { if (clear && eligible()) setOpen(true); }).catch(() => {});
      }, delayMs);
    }).catch(() => {});
    return () => { active = false; abort.abort(); if (timer) clearTimeout(timer); document.removeEventListener('pointerdown', interact, true); document.removeEventListener('keydown', interact, true); };
  }, [delayMs]);

  useEffect(() => {
    if (!open) return;
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const current = dialog.current;
    current?.querySelector<HTMLElement>('[data-newsletter-close]')?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); close(); return; }
      if (event.key !== 'Tab' || !current) return;
      const nodes = [...current.querySelectorAll<HTMLElement>(focusable)].filter(node => node.getClientRects().length > 0);
      if (!nodes.length) { event.preventDefault(); return; }
      const first = nodes[0], last = nodes[nodes.length - 1];
      if (!current.contains(document.activeElement)) { event.preventDefault(); first.focus(); }
      else if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', keydown);
    return () => { document.removeEventListener('keydown', keydown); previousFocus.current?.focus(); };
  }, [open]);

  function close() { try { localStorage.setItem(storageKey, '1'); } catch { /* the current dialog still closes */ } setOpen(false); }
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (status === 'sending' || !consent) return;
    setStatus('sending'); setMessage('');
    try {
      const response = await fetch('/api/newsletter', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, consent, policyHash }) });
      const data = await response.json() as { saved?: boolean; error?: string };
      if (!response.ok || data.saved !== true) throw new Error(data.error || 'No se pudo guardar tu solicitud.');
      try { localStorage.setItem(storageKey, '1'); } catch { /* the saved result remains visible */ }
      setEmail(''); setStatus('saved');
    } catch (error) { setStatus('error'); setMessage(error instanceof Error ? error.message : 'No se pudo guardar tu solicitud.'); }
  }
  if (!open) return null;
  return <div className="movement-newsletter-backdrop">
    <div className="movement-newsletter" role="dialog" aria-modal="true" aria-labelledby="movement-newsletter-title" ref={dialog}>
      <button className="movement-newsletter-close" type="button" data-newsletter-close aria-label="Cerrar" onClick={close}>×</button>
      {image ? <img className="movement-newsletter-image" src={image} alt="" /> : <div className="movement-newsletter-empty" aria-hidden="true" />}
      <div className="movement-newsletter-copy">
        <p className="movement-newsletter-kicker">MAGENTA FITWEAR · PRUEBAS</p>
        <h2 id="movement-newsletter-title">{title || 'Entra en el movimiento.'}</h2>
        <p>{text || 'Conoce las novedades de Magenta.'}</p>
        {status === 'saved' ? <p role="status">Tu registro de prueba quedó guardado.</p> : <form onSubmit={submit}>
          <label htmlFor="movement-newsletter-email">Correo de prueba</label>
          <input id="movement-newsletter-email" type="email" required maxLength={254} autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} placeholder="nombre@example.test" />
          <p className="movement-newsletter-hint">Solo correos terminados en .test; no se envían campañas.</p>
          <details><summary>Leer aviso de privacidad</summary><p className="movement-newsletter-policy">{policy}</p></details>
          <label className="movement-newsletter-consent"><input type="checkbox" required checked={consent} onChange={event => setConsent(event.target.checked)} /> {newsletterConsentText}</label>
          <button type="submit" disabled={status === 'sending'}>{status === 'sending' ? 'Guardando…' : 'Quiero enterarme'} <span aria-hidden="true">→</span></button>
          {status === 'error' && <p role="alert">{message}</p>}
        </form>}
        <button type="button" className="movement-newsletter-later" onClick={close}>{status === 'saved' ? 'Cerrar' : 'Ahora no'}</button>
      </div>
    </div>
  </div>;
}
