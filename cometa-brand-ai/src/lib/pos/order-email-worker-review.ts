import 'server-only';
import { createHash } from 'node:crypto';
import { claimOrderNotice, finishOrderNotice, type ClaimedNotice, type NoticeRpc } from './order-email-outbox';
import { planOrderNoticeDelivery, type PlanInput } from './order-email-delivery-plan';

// REVIEW ONLY. This module has no route, job, environment integration or
// provider implementation. The sole exported entry point aborts before claim.
// Buyer authentication, source-event binding, authoritative lease validation,
// frozen content, provider signature/account mapping, permissions and the
// race between database authorization and transmission are NOT resolved.
type Snapshot = Omit<PlanInput, 'claim'> & { content: unknown };
type Authorization = { brandId: string; noticeId: string; leaseId: string; payloadKey: string; validUntil: string };
type ProviderResult = { state: 'ACCEPTED'; providerKey: string } | { state: 'NOT_ACCEPTED' } | { state: 'UNKNOWN' };
type Dependencies = {
  rpc: NoticeRpc;
  loadSnapshot: (claim: ClaimedNotice) => Promise<Snapshot | null>;
  // This must eventually be a reviewed, authoritative server operation; a
  // client boolean or this type alone does not prove authorization.
  authorize: (claim: ClaimedNotice) => Promise<Authorization | null>;
  sendOnce: (input: { content: unknown; idempotencyKey: string }) => Promise<ProviderResult>;
};
type Result = { state: 'EMPTY' | 'ACCEPTED' | 'NOT_ACCEPTED' | 'UNKNOWN' };
const digest = /^[a-f0-9]{64}$/;

/** Intentionally impossible to start, including with injected dependencies. */
export async function runOrderNoticeWorkerReviewOnly(): Promise<never> {
  throw new Error('ORDER_NOTICE_WORKER_REVIEW_ONLY');
}

// Not exported. Tests extract this exact body into an isolated VM with fake
// dependencies. It must not be wired to real RPCs or a provider before review.
async function runPlanForFixture(brandId: string, deps: Dependencies): Promise<Result> {
  const claimed = await claimOrderNotice(deps.rpc, brandId);
  if (!claimed.ok) return { state: 'UNKNOWN' };
  const claim = claimed.value;
  if (!claim) return { state: 'EMPTY' };
  const finishUnknown = async (): Promise<Result> => {
    await finishOrderNotice(deps.rpc, brandId, claim.id, claim.leaseId, 'UNKNOWN', null);
    return { state: 'UNKNOWN' };
  };
  try {
    const snapshot = await deps.loadSnapshot(claim);
    if (!snapshot || planOrderNoticeDelivery({ ...snapshot, claim }).state !== 'REQUIRES_SERVER_REVALIDATION') return await finishUnknown();
    const auth = await deps.authorize(claim);
    const expires = auth && typeof auth.validUntil === 'string' ? Date.parse(auth.validUntil) : NaN;
    const claimExpires = Date.parse(claim.leaseUntil);
    const now = Date.now();
    if (!auth || auth.brandId !== brandId || auth.noticeId !== claim.id || auth.leaseId !== claim.leaseId ||
        auth.payloadKey !== claim.payloadKey || !Number.isFinite(expires) || !Number.isFinite(claimExpires) ||
        !Number.isFinite(now) || expires <= now || claimExpires <= now || expires > claimExpires) return await finishUnknown();
    // Stable across attempts for this particular frozen row and payload.
    const idempotencyKey = createHash('sha256').update(JSON.stringify(['store-notice-v1',brandId,claim.id,claim.payloadKey])).digest('hex');
    const delivered = await deps.sendOnce({ content: snapshot.content, idempotencyKey });
    if (!delivered || !['ACCEPTED','NOT_ACCEPTED','UNKNOWN'].includes(delivered.state)) return await finishUnknown();
    if (delivered.state === 'UNKNOWN' || (delivered.state === 'ACCEPTED' && !digest.test(delivered.providerKey))) return await finishUnknown();
    const saved = await finishOrderNotice(deps.rpc, brandId, claim.id, claim.leaseId, delivered.state,
      delivered.state === 'ACCEPTED' ? delivered.providerKey : null);
    if (!saved.ok || !saved.value) return { state: 'UNKNOWN' };
    return { state: delivered.state };
  } catch { return await finishUnknown(); }
}
