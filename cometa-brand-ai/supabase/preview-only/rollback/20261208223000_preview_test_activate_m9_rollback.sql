-- REVIEW ONLY. Compensates the temporary M9 TEST activation objects in
-- ephmrsjnpkcgddulvckj. It is not part of the production migration stream.
-- Before running: restore the purchase hold, close the short activation window,
-- drain in-flight requests, reconcile Stripe TEST and call the authorized CAS
-- restore RPC. This script never changes a binding, order, payment or refund.
begin;
set local lock_timeout='5s';
do $$begin
 if inet_server_addr() is distinct from '2600:1f14:90b:6000:0:5963:da10:e897'::inet or current_user<>'postgres'
 then raise exception 'PREVIEW_TARGET_NOT_CONFIRMED';end if;
end$$;
-- Serialize against activation, binding updates, new order writes and cleanup.
-- This is intentionally a short, exclusive lock only on the test project.
lock table public.store_payment_accounts in access exclusive mode;
lock table public.store_orders in share row exclusive mode;
do $$
declare b uuid;
begin
 select id into b from public.brands where slug='magenta-preview';
 if b is null or to_regprocedure('public.store_preview_test_activate_m9(uuid,text,timestamp with time zone)') is null
  or to_regprocedure('public.store_preview_test_restore_m9(uuid)') is null
  or to_regprocedure('public.store_preview_test_unresolved_m9(uuid)') is null
  or to_regprocedure('public.store_preview_test_sync_snapshot_m9()') is null
  or not exists(select 1 from pg_trigger where tgrelid='public.store_payment_accounts'::regclass
    and tgname='store_preview_test_sync_snapshot_m9' and not tgisinternal
    and tgfoid=to_regprocedure('public.store_preview_test_sync_snapshot_m9()'))
 then raise exception 'PREVIEW_ROLLBACK_OBJECT_MISMATCH';end if;
 if exists(select 1 from public.store_payment_accounts where preview_test_activation_snapshot is not null)
  or exists(select 1 from public.store_payment_accounts where brand_id=b and mode='test' and active)
  or public.store_preview_test_unresolved_m9(b)
 then raise exception 'PREVIEW_ROLLBACK_NOT_RECONCILED';end if;
end$$;
drop trigger store_preview_test_sync_snapshot_m9 on public.store_payment_accounts;
drop function public.store_preview_test_sync_snapshot_m9();
drop function public.store_preview_test_activate_m9(uuid,text,timestamp with time zone);
drop function public.store_preview_test_restore_m9(uuid);
drop function public.store_preview_test_unresolved_m9(uuid);
alter table public.store_payment_accounts drop column preview_test_activation_snapshot;
commit;
