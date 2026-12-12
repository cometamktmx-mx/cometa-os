import { uuidPattern } from "./product-contract";
export type BagLine = { productId: string; variantId: string; quantity: number };
export const bagKey = (brandId: string) => "cometa.own-store.bag.v1." + brandId;
export function parseBag(raw: string | null): BagLine[] {
  try {
    const data: unknown = JSON.parse(raw ?? "[]");
    if (!Array.isArray(data) || data.length > 100) return [];
    const lines = new Map<string, BagLine>();
    for (const x of data) {
      if (!x || typeof x !== "object" || !uuidPattern.test(x.productId) || !uuidPattern.test(x.variantId) || !Number.isInteger(x.quantity) || x.quantity < 1 || x.quantity > 99) continue;
      const prior = lines.get(x.variantId);
      if (prior && prior.productId !== x.productId) return [];
      lines.set(x.variantId, { productId: x.productId, variantId: x.variantId, quantity: Math.min(99, (prior?.quantity ?? 0) + x.quantity) });
    }
    return [...lines.values()];
  } catch { return []; }
}
const memory = new Map<string, string>();
const volatile = new Set<string>();
export function readBag(brand: string) { try { return parseBag(volatile.has(brand) ? memory.get(brand) ?? null : localStorage.getItem(bagKey(brand))); } catch { return parseBag(memory.get(brand) ?? null); } }
let queue: Promise<unknown> = Promise.resolve();
// Every mutation and paid-order reconciliation uses the same brand lock.
function locked<T>(brand: string, update: () => Promise<T>) {
  const task = async () => typeof navigator !== "undefined" && navigator.locks ? navigator.locks.request(bagKey(brand), update) : update();
  const result = queue.then(task, task); queue = result.catch(() => undefined); return result;
}
export async function editBag(brand: string, variant: string, quantity: number) {
  const update = async () => {
  if (!uuidPattern.test(brand) || !uuidPattern.test(variant) || !Number.isInteger(quantity) || quantity < 0 || quantity > 99) throw Error("Cantidad inválida");
  const lines = readBag(brand).flatMap(l => l.variantId === variant ? quantity ? [{ ...l, quantity }] : [] : [l]);
  const raw = JSON.stringify(lines);memory.set(brand, raw);
  try { localStorage.setItem(bagKey(brand), raw); } catch { volatile.add(brand); }
  window.dispatchEvent(new CustomEvent("magenta-bag", { detail: brand }));return lines;
  };
  return locked(brand, update);
}
export async function addToBag(brand: string, productId: string, variantId: string, quantity: number) {
  const update = async () => {
    if (!uuidPattern.test(brand) || !uuidPattern.test(productId) || !uuidPattern.test(variantId) || !Number.isInteger(quantity) || quantity < 1 || quantity > 99) throw Error("Selecciona una variante y cantidad válidas.");
    const lines = readBag(brand), old = lines.find(l => l.variantId === variantId);
    if (old && old.productId !== productId) throw Error("La bolsa contiene una referencia inválida.");
    const total = (old?.quantity ?? 0) + quantity;
    if (total > 99 || (!old && lines.length >= 100)) throw Error("Se alcanzó el límite de la bolsa.");
    const response = await fetch("/api/bolsa/validar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ productId, variantId, quantity: total }), cache: "no-store" });
    if (!response.ok) throw Error("No se pudo agregar: revisa la disponibilidad e intenta de nuevo.");
    const checked = await response.json();
    if (checked.brandId !== brand || checked.productId !== productId || checked.variantId !== variantId || checked.quantity !== total) throw Error("No se pudo validar esta selección.");
    const next = [...lines.filter(l => l.variantId !== variantId), { productId, variantId, quantity: total }];
    const raw = JSON.stringify(next); let persisted = true;
    memory.set(brand, raw);
    try { localStorage.setItem(bagKey(brand), raw); } catch { persisted = false; volatile.add(brand); }
    window.dispatchEvent(new CustomEvent("magenta-bag", { detail: brand }));
    return { count: next.reduce((n, l) => n + l.quantity, 0), persisted };
  };
  // Web Locks serializes same-brand additions across tabs; queue covers older browsers.
  return locked(brand, update);
}

const attemptKey = (brand: string) => "store.attempt.v1." + brand;
// A browser without cross-tab locks cannot safely replace a shared attempt
// after payment: another tab may be using it. New attempts after a verified
// paid order stay in this tab's session storage instead.
const tabAttemptKey = (brand: string) => "store.attempt.tab.v1." + brand;
const paidProofKey = (brand: string) => "store.attempt.paid.v1." + brand;
type Attempt = { digest?: string; id?: string; orderId?: string; bagSnapshot?: string };
type AttemptRef = { value: Attempt; scope: "tab" | "shared" };
const paidInMemory = new Map<string, { id: string; orderId: string }>();
const tabAttemptKnown = new Set<string>();
function readAttempt(storage: Storage, key: string): Attempt {
  try { const value: unknown = JSON.parse(storage.getItem(key) ?? "{}");return value && typeof value === "object" && !Array.isArray(value) ? value as Attempt : {}; }
  catch { return {}; }
}
function savedAttempt(brand: string): AttemptRef {
  try {
    if (typeof sessionStorage !== "undefined") {
      const value = readAttempt(sessionStorage, tabAttemptKey(brand));
      if (typeof value.id === "string" && uuidPattern.test(value.id)) { tabAttemptKnown.add(brand);return { value, scope: "tab" }; }
    }
  } catch { /* The shared record remains the only available recovery path. */ }
  // Do not fall back to an older shared attempt after tab storage disappears.
  if (tabAttemptKnown.has(brand)) throw Error("No se pudo recuperar el intento de compra de esta pestaña. Revisa el almacenamiento del navegador.");
  try { return { value: readAttempt(localStorage, attemptKey(brand)), scope: "shared" }; }
  catch { return { value: {}, scope: "shared" }; }
}
function paidProof(brand: string): { id: string; orderId: string } | undefined {
  const live = paidInMemory.get(brand);if (live) return live;
  try {
    if (typeof sessionStorage !== "undefined") {
      const value = readAttempt(sessionStorage, paidProofKey(brand));
      if (typeof value.id === "string" && uuidPattern.test(value.id) && typeof value.orderId === "string" && uuidPattern.test(value.orderId)) return { id: value.id, orderId: value.orderId };
    }
  } catch { /* Fall back to proof obtained in this tab during this page. */ }
  return paidInMemory.get(brand);
}
function rememberPaid(brand: string, attempt: Attempt, order: string) {
  if (typeof attempt.id !== "string" || !uuidPattern.test(attempt.id) || attempt.orderId !== order) return;
  const proof = { id: attempt.id, orderId: order };paidInMemory.set(brand, proof);
  try { if (typeof sessionStorage !== "undefined") sessionStorage.setItem(paidProofKey(brand), JSON.stringify(proof)); } catch { /* Preserve a memory-only proof; starting a new attempt will fail closed if needed. */ }
}
function saveAttempt(brand: string, scope: AttemptRef["scope"], attempt: Attempt) {
  if (scope === "tab") {
    try {
      if (typeof sessionStorage === "undefined") throw Error("Session storage unavailable");
      sessionStorage.setItem(tabAttemptKey(brand), JSON.stringify(attempt));tabAttemptKnown.add(brand);return;
    } catch { throw Error("No se pudo iniciar una nueva compra de forma segura. Revisa el almacenamiento del navegador."); }
  }
  localStorage.setItem(attemptKey(brand), JSON.stringify(attempt));
}
function removeAttempt(brand: string, scope: AttemptRef["scope"]) {
  if (scope === "tab") { sessionStorage.removeItem(tabAttemptKey(brand));tabAttemptKnown.delete(brand); }
  else localStorage.removeItem(attemptKey(brand));
}
export function boundBagCheckoutOrder(brand: string): string | undefined {
  if (!uuidPattern.test(brand)) return undefined;
  let order: string | undefined;
  try { order = savedAttempt(brand).value.orderId; } catch { return undefined; }
  return typeof order === "string" && uuidPattern.test(order) ? order : undefined;
}

// The marker is part of each line rather than a separate key: a single
// localStorage write changes the version, including when an older client
// rewrites the same lines. parseBag deliberately ignores this extra field.
export async function beginBagCheckout(brand: string, lines: BagLine[], digest: string): Promise<string> {
  return locked(brand, async () => {
    if (!uuidPattern.test(brand) || !/^[0-9a-f]{64}$/.test(digest)) throw Error("No se pudo guardar el intento de compra.");
    const priorRef = savedAttempt(brand), prior = priorRef.value, proof = paidProof(brand);
    const completed = !!proof && proof.id === prior.id && proof.orderId === prior.orderId;
    if (!completed && prior.digest === digest && typeof prior.id === "string" && uuidPattern.test(prior.id)) return prior.id;
    // Never overwrite an in-flight tab-local order when its selection changes.
    if (!completed && priorRef.scope === "tab" && prior.id) throw Error("Hay un intento pendiente en esta pestaña. Recupéralo o cancélalo antes de crear otro.");
    const id = crypto.randomUUID();let bagSnapshot: string | undefined;
    // A different selection must not overwrite a shared attempt another tab
    // might still be submitting, even before its order id has been bound.
    const scope = completed || (priorRef.scope === "shared" && typeof prior.id === "string" && uuidPattern.test(prior.id)) ? "tab" : priorRef.scope;
    if (scope === "shared" && typeof navigator !== "undefined" && navigator.locks && !volatile.has(brand)) {
      const saved = localStorage.getItem(bagKey(brand));
      // If another tab has changed the selection, never associate it with this payment.
      if (lines.length && JSON.stringify(parseBag(saved)) === JSON.stringify(lines)) {
        const version = crypto.randomUUID();
        bagSnapshot = JSON.stringify(lines.map(line => ({ ...line, checkoutBagVersion: version })));
        localStorage.setItem(bagKey(brand), bagSnapshot);memory.set(brand, bagSnapshot);
      }
    }
    // As before, failure to persist an attempt must prevent creating an
    // unrecoverable payment. No contact or payment data is stored here.
    saveAttempt(brand, scope, { digest, id, ...(bagSnapshot ? { bagSnapshot } : {}) });
    return id;
  });
}

// Only bind the order returned for this attempt, never an unrelated pending
// order returned by the API's recovery path.
export async function bindBagCheckoutOrder(brand: string, attempt: string, order: string): Promise<void> {
  if (!uuidPattern.test(brand) || !uuidPattern.test(attempt) || !uuidPattern.test(order)) return;
  await locked(brand, async () => {
    const ref = savedAttempt(brand), saved = ref.value;
    if (saved.id !== attempt || (saved.orderId && saved.orderId !== order)) return;
    saveAttempt(brand, ref.scope, { ...saved, orderId: order });
  });
}

// Call only after the owner-scoped API confirms PAID. A changed or unbound
// bag is preserved, including historical attempts without a marker.
export async function finishPaidBag(brand: string, order: string): Promise<boolean> {
  if (!uuidPattern.test(brand) || !uuidPattern.test(order) || typeof navigator === "undefined") return false;
  return locked(brand, async () => {
    const ref = savedAttempt(brand), saved = ref.value;
    if (saved.orderId !== order) return false;
    if (!navigator.locks || volatile.has(brand)) { rememberPaid(brand, saved, order);return false; }
    if (typeof saved.bagSnapshot !== "string" || localStorage.getItem(bagKey(brand)) !== saved.bagSnapshot || !parseBag(saved.bagSnapshot).length) {
      // The paid attempt is complete, but this is a changed or legacy bag.
      // Preserve it while allowing a later, deliberate checkout to get a new id.
      removeAttempt(brand, ref.scope);return false;
    }
    localStorage.setItem(bagKey(brand), "[]");memory.set(brand, "[]");
    removeAttempt(brand, ref.scope);
    window.dispatchEvent(new CustomEvent("magenta-bag", { detail: brand }));return true;
  });
}

// An owner-confirmed cancelled or expired order may be followed by a new
// purchase, but its bag and shared attempt must never be deleted here.
export async function finishClosedBagAttempt(brand: string, order: string): Promise<void> {
  if (!uuidPattern.test(brand) || !uuidPattern.test(order)) return;
  await locked(brand, async () => { const saved = savedAttempt(brand).value;if (saved.orderId === order) rememberPaid(brand, saved, order); });
}

export async function emptyBag(brand: string): Promise<{ persisted: boolean }> {
  return locked(brand, async () => {
    if (!uuidPattern.test(brand)) throw Error("No se pudo vaciar la bolsa.");
    memory.set(brand, "[]");let persisted = true;
    try { localStorage.setItem(bagKey(brand), "[]"); } catch { persisted = false;volatile.add(brand); }
    window.dispatchEvent(new CustomEvent("magenta-bag", { detail: brand }));return { persisted };
  });
}
