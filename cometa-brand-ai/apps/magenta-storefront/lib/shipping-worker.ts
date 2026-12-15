/**
 * Shipping worker orchestration. This module has no route, scheduler, SQL
 * client, credentials, or default provider transport. Until real ledger and
 * Skydropx adapters are reviewed and wired, importing it cannot buy a label.
 *
 * The ledger is a security boundary, not a thin CRUD store: claim must commit
 * its one-use dispatch permission together with its revalidation under the
 * payment/order locks. A lost claim ACK MUST NOT make the job claimable again.
 */

type Scope = { brandId: string; locationId: string; orderId: string; jobId: string };
type Mode = 'test' | 'live';
export type ShippingPermit = Scope & {
  attemptId: string;
  accountKey: string;
  mode: Mode;
  quotationId: string;
  rateId: string;
  currency: string;
  costCents: number;
  requestDigest: string;
  packageKeys: string[];
};

/** These values must be verified against provider records by the adapter;
 * merely copying the request fields into this structure is not evidence. */
export type ShippingEvidence = {
  attemptId: string;
  accountKey: string;
  mode: Mode;
  quotationId: string;
  rateId: string;
  currency: string;
  costCents: number;
  requestDigest: string;
  packages: Array<{packageKey: string; shipmentReference: string; labelReference: string; trackingReference: string}>;
};

type ClaimResult = {kind: 'CLAIMED'; permit: ShippingPermit} | {kind: 'NOT_CLAIMED'};
type CompleteResult = 'RECORDED' | 'REVIEW_REQUIRED';

export interface ShippingLedger {
  /** Atomically checks eligibility, records a one-use claim, and returns
   * CLAIMED only when that transaction's commit is known to have succeeded. */
  claim(scope: Scope): Promise<ClaimResult>;
  /** Marks a claimed attempt for review; must never make it claimable again. */
  markUnknown(scope: Scope, attemptId: string): Promise<void>;
  /** A compare-and-set on scope and attempt; checks payment/cancellation and
   * all evidence transactionally and keeps records if reconciliation is needed. */
  complete(scope: Scope, permit: ShippingPermit, evidence: ShippingEvidence): Promise<CompleteResult>;
  /** Read an already dispatched/uncertain attempt for reconciliation only.
   * It must not acquire or reissue a purchase authorization. */
  readUncertain(scope: Scope): Promise<ShippingPermit | null | 'RECORDED'>;
}

export interface ShippingProvider {
  /** Makes at most ONE request for this already committed permission. Throw
   * or return null for any ambiguous result, including an unverified ACK. */
  sendOnce(permit: ShippingPermit): Promise<ShippingEvidence | null>;
  /** Read-only authenticated lookup; must never purchase, reprice or retry a
   * request. Null/absence cannot establish that a purchase did not occur. */
  lookup(permit: ShippingPermit): Promise<ShippingEvidence | null>;
}

export type ShippingWorkerResult = 'NOT_CLAIMED' | 'RECORDED' | 'REVIEW_REQUIRED';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const digest = /^[0-9a-f]{64}$/;
const opaque = (value: unknown): value is string => typeof value === 'string' &&
  value.length > 0 && value.length <= 256 && /^[A-Za-z0-9._:-]+$/.test(value);

function validScope(value: Scope): boolean {
  return !!value && [value.brandId, value.locationId, value.orderId, value.jobId]
    .every(id => typeof id === 'string' && uuid.test(id));
}

function validPermit(scope: Scope, permit: ShippingPermit): boolean {
  return !!permit && validScope(scope) && permit.brandId === scope.brandId &&
    permit.locationId === scope.locationId && permit.orderId === scope.orderId && permit.jobId === scope.jobId &&
    typeof permit.attemptId === 'string' && uuid.test(permit.attemptId) &&
    typeof permit.accountKey === 'string' && digest.test(permit.accountKey) &&
    (permit.mode === 'test' || permit.mode === 'live') && opaque(permit.quotationId) && opaque(permit.rateId) &&
    typeof permit.currency === 'string' && /^[A-Z]{3}$/.test(permit.currency) &&
    Number.isSafeInteger(permit.costCents) && permit.costCents > 0 &&
    typeof permit.requestDigest === 'string' && digest.test(permit.requestDigest) &&
    Array.isArray(permit.packageKeys) && permit.packageKeys.length > 0 && permit.packageKeys.length <= 100 &&
    permit.packageKeys.every(key => typeof key === 'string' && digest.test(key)) &&
    new Set(permit.packageKeys).size === permit.packageKeys.length;
}

function matches(permit: ShippingPermit, evidence: ShippingEvidence): boolean {
  if (!evidence || evidence.attemptId !== permit.attemptId || evidence.accountKey !== permit.accountKey ||
      evidence.mode !== permit.mode || evidence.quotationId !== permit.quotationId || evidence.rateId !== permit.rateId ||
      evidence.currency !== permit.currency || evidence.costCents !== permit.costCents ||
      evidence.requestDigest !== permit.requestDigest || !Array.isArray(evidence.packages) ||
      evidence.packages.length !== permit.packageKeys.length) return false;
  const keys = new Set<string>();
  for (const parcel of evidence.packages) {
    if (!parcel || typeof parcel.packageKey !== 'string' || !permit.packageKeys.includes(parcel.packageKey) ||
        keys.has(parcel.packageKey) || !opaque(parcel.shipmentReference) || !opaque(parcel.labelReference) ||
        !opaque(parcel.trackingReference)) return false;
    keys.add(parcel.packageKey);
  }
  return keys.size === permit.packageKeys.length;
}

async function unknown(ledger: ShippingLedger, scope: Scope, permit: ShippingPermit): Promise<ShippingWorkerResult> {
  // This write can itself lose its ACK. The committed claim remains consumed,
  // so failure is review-required and cannot authorize another call.
  try { await ledger.markUnknown(scope, permit.attemptId); } catch { /* persist state remains uncertain */ }
  return 'REVIEW_REQUIRED';
}

async function record(ledger: ShippingLedger, scope: Scope, permit: ShippingPermit, evidence: ShippingEvidence | null): Promise<ShippingWorkerResult> {
  let snapshot: ShippingEvidence;
  try {
    if (!evidence || !matches(permit, evidence)) return unknown(ledger, scope, permit);
    // Do not let a transport mutate evidence after validation but before the
    // database binds it. The database still performs its own revalidation.
    snapshot = {...evidence, packages: evidence.packages.map(p => ({...p}))};
    snapshot.packages.forEach(Object.freeze);
    Object.freeze(snapshot.packages);
    Object.freeze(snapshot);
  } catch { return unknown(ledger, scope, permit); }
  try {
    return await ledger.complete(scope, permit, snapshot) === 'RECORDED' ? 'RECORDED' : 'REVIEW_REQUIRED';
  } catch {
    // The provider may have accepted and the DB commit may have succeeded. Do
    // not resend or overwrite the possibly committed record with a guess.
    return 'REVIEW_REQUIRED';
  }
}

/** One invocation makes at most one purchase call. No automatic retry exists. */
export async function dispatchShippingOnce(scope: Scope, ledger: ShippingLedger, provider: ShippingProvider): Promise<ShippingWorkerResult> {
  if (!validScope(scope)) return 'REVIEW_REQUIRED';
  scope = Object.freeze({...scope});
  let claim: ClaimResult;
  try { claim = await ledger.claim(scope); } catch { return 'REVIEW_REQUIRED'; }
  if (!claim || claim.kind !== 'CLAIMED') return claim?.kind === 'NOT_CLAIMED' ? 'NOT_CLAIMED' : 'REVIEW_REQUIRED';
  if (!validPermit(scope, claim.permit)) return 'REVIEW_REQUIRED';
  const permit = {...claim.permit, packageKeys: [...claim.permit.packageKeys]};
  Object.freeze(permit.packageKeys);
  Object.freeze(permit);
  let evidence: ShippingEvidence | null;
  try { evidence = await provider.sendOnce(permit); } catch { return unknown(ledger, scope, permit); }
  return record(ledger, scope, permit, evidence);
}

/** Reconcile without ever invoking the purchase operation. */
export async function reconcileShipping(scope: Scope, ledger: ShippingLedger, provider: ShippingProvider): Promise<ShippingWorkerResult> {
  if (!validScope(scope)) return 'REVIEW_REQUIRED';
  scope = Object.freeze({...scope});
  let captured: ShippingPermit | null | 'RECORDED';
  try { captured = await ledger.readUncertain(scope); } catch { return 'REVIEW_REQUIRED'; }
  // A lost acknowledgement from complete() may have hidden a successful
  // commit. An exact-scope durable read resolves it without provider calls.
  if (captured === 'RECORDED') return 'RECORDED';
  if (!captured || !validPermit(scope, captured)) return 'REVIEW_REQUIRED';
  const permit = {...captured, packageKeys: [...captured.packageKeys]};
  Object.freeze(permit.packageKeys);
  Object.freeze(permit);
  let evidence: ShippingEvidence | null;
  try { evidence = await provider.lookup(permit); } catch { return 'REVIEW_REQUIRED'; }
  // An empty lookup is never proof that the charge/label does not exist.
  if (!evidence) return 'REVIEW_REQUIRED';
  return record(ledger, scope, permit, evidence);
}
