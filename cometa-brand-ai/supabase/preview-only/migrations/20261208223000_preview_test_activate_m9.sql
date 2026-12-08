-- Preview-only candidate. Do not add to the production migration sequence.
-- Activates one already-bound test account through M9, once, with a CAS guard.
begin;
do $$begin
 if inet_server_addr() is distinct from '2600:1f14:90b:6000:0:5963:da10:e897'::inet or current_user<>'postgres'
 then raise exception 'PREVIEW_TARGET_NOT_CONFIRMED';end if;
end$$;
alter table public.store_payment_accounts add column preview_test_activation_snapshot jsonb;
-- Preserve the expected revision when a provider sync changes only updated_at.
-- Any capability or other semantic change leaves the snapshot untouched and
-- therefore makes restore fail closed; the webhook itself is never blocked.
create function public.store_preview_test_sync_snapshot_m9() returns trigger
language plpgsql security definer set search_path=public set timezone='UTC' as $$
begin
 if old.preview_test_activation_snapshot is not null and old.mode='test'
    and old.brand_id=(select id from public.brands where slug='magenta-preview')
    and new.preview_test_activation_snapshot=old.preview_test_activation_snapshot
    and to_jsonb(old)-'preview_test_activation_snapshot'=old.preview_test_activation_snapshot->'after_account'
    and to_jsonb(new)-array['updated_at','preview_test_activation_snapshot']=to_jsonb(old)-array['updated_at','preview_test_activation_snapshot']
 then
  -- now() in M9 is the transaction start; a sync that waited behind this
  -- activation must not move the provider observation timestamp backwards.
  new.updated_at:=greatest(new.updated_at,old.updated_at,clock_timestamp());
  new.preview_test_activation_snapshot:=jsonb_set(new.preview_test_activation_snapshot,'{after_account,updated_at}',to_jsonb(new)->'updated_at');
 end if;
 return new;
end $$;
revoke all on function public.store_preview_test_sync_snapshot_m9() from public,anon,authenticated,service_role;
create trigger store_preview_test_sync_snapshot_m9 before update on public.store_payment_accounts
for each row execute function public.store_preview_test_sync_snapshot_m9();
create function public.store_preview_test_unresolved_m9(p_brand uuid) returns boolean
language sql stable security definer set search_path=public set timezone='UTC' as $$
 select exists(select 1 from public.store_orders o where o.brand_id=p_brand and (
  o.status in ('PENDING','PAYMENT_REVIEW') or
  exists(select 1 from jsonb_each(o.finance_refunds_v1) refund
   where coalesce(refund.value->>'status','') not in ('succeeded','failed','canceled') or
    (refund.value->>'status'='succeeded' and (
     refund.value->>'currency' is distinct from o.currency or
     coalesce(refund.value->>'amountCents','') !~ '^[1-9][0-9]*$' or
     coalesce(refund.value->>'eventCreated','') !~ '^[1-9][0-9]*$' or
     coalesce(refund.value->>'confirmedEventCreated','') !~ '^[1-9][0-9]*$' or
     (refund.value->>'confirmedEventCreated')::numeric>(refund.value->>'eventCreated')::numeric))) or
  (o.refund_required and coalesce((select sum((refund.value->>'amountCents')::numeric)
    from jsonb_each(o.finance_refunds_v1) refund where refund.value->>'status'='succeeded'),0)<>o.total_cents)))
$$;
revoke all on function public.store_preview_test_unresolved_m9(uuid) from public,anon,authenticated,service_role;
create function public.store_preview_test_activate_m9(p_actor uuid,p_expected_account text,p_expected_updated_at timestamptz)
returns void language plpgsql security definer set search_path=public set timezone='UTC' as $$
declare b uuid;r public.store_payment_accounts%rowtype;c public.store_checkout_configuration%rowtype;before_account jsonb;before_config jsonb;
begin
 if inet_server_addr() is distinct from '2600:1f14:90b:6000:0:5963:da10:e897'::inet or current_user<>'postgres' then raise exception 'PREVIEW_TARGET_NOT_CONFIRMED';end if;
 select id into b from public.brands where slug='magenta-preview' for no key update;
 if b is null then raise exception 'STORE_PREVIEW_ACTIVATION_CONFLICT';end if;
 perform public.store_actor_m7(b,p_actor);
 select * into r from public.store_payment_accounts where brand_id=b and mode='test' for update;
 if not found or p_expected_account is null or p_expected_updated_at is null
    or r.stripe_account_id is distinct from p_expected_account
    or r.updated_at is distinct from p_expected_updated_at
    or not r.charges_enabled or not r.payouts_enabled or not r.details_submitted
 then raise exception 'STORE_PREVIEW_ACTIVATION_CONFLICT';end if;
 select * into c from public.store_checkout_configuration where brand_id=b for update;
 if not found or c.stripe_account_ref is distinct from r.stripe_account_id
 then raise exception 'STORE_PREVIEW_ACTIVATION_CONFLICT';end if;
 if r.active then
  if r.preview_test_activation_snapshot is not null and c.reviewed_by=p_actor
     and to_jsonb(r)-'preview_test_activation_snapshot'=r.preview_test_activation_snapshot->'after_account'
     and to_jsonb(c)=r.preview_test_activation_snapshot->'after_config' then return;end if;
  raise exception 'STORE_PREVIEW_ACTIVATION_CONFLICT';
 end if;
 if r.preview_test_activation_snapshot is not null then raise exception 'STORE_PREVIEW_ACTIVATION_CONFLICT';end if;
 perform id from public.store_orders where brand_id=b order by id for update;
 if public.store_preview_test_unresolved_m9(b) then raise exception 'STORE_PREVIEW_ACTIVATION_CONFLICT';end if;
 before_account:=to_jsonb(r)-'preview_test_activation_snapshot';before_config:=to_jsonb(c);
 perform public.store_payment_activate_m9('magenta-preview',p_actor,'test');
 select * into r from public.store_payment_accounts where brand_id=b and mode='test';
 select * into c from public.store_checkout_configuration where brand_id=b;
 update public.store_payment_accounts set preview_test_activation_snapshot=jsonb_build_object(
  'before_account',before_account,'before_config',before_config,'activation_updated_at',to_jsonb(r)->'updated_at',
  'after_account',to_jsonb(r)-'preview_test_activation_snapshot','after_config',to_jsonb(c))
 where brand_id=b and mode='test';
end $$;
-- Restore only the exact post-activation state. A pending/review/refund-required
-- order blocks cleanup; operations and webhook records are never modified.
create function public.store_preview_test_restore_m9(p_actor uuid)
returns void language plpgsql security definer set search_path=public set timezone='UTC' as $$
declare b uuid;r public.store_payment_accounts%rowtype;c public.store_checkout_configuration%rowtype;s jsonb;preserve_sync_time boolean;
begin
 if inet_server_addr() is distinct from '2600:1f14:90b:6000:0:5963:da10:e897'::inet or current_user<>'postgres' then raise exception 'PREVIEW_TARGET_NOT_CONFIRMED';end if;
 select id into b from public.brands where slug='magenta-preview' for no key update;
 if b is null then raise exception 'STORE_PREVIEW_RESTORE_CONFLICT';end if;
 perform public.store_actor_m7(b,p_actor);
 select * into r from public.store_payment_accounts where brand_id=b and mode='test' for update;
 if not found or r.preview_test_activation_snapshot is null then raise exception 'STORE_PREVIEW_RESTORE_CONFLICT';end if;
 s:=r.preview_test_activation_snapshot;
 select * into c from public.store_checkout_configuration where brand_id=b for update;
 if not found then raise exception 'STORE_PREVIEW_RESTORE_CONFLICT';end if;
 perform id from public.store_orders where brand_id=b order by id for update;
 if to_jsonb(r)-'preview_test_activation_snapshot' is distinct from s->'after_account'
    or to_jsonb(c) is distinct from s->'after_config'
    or public.store_preview_test_unresolved_m9(b)
 then raise exception 'STORE_PREVIEW_RESTORE_CONFLICT';end if;
 preserve_sync_time:=r.updated_at is distinct from (s->>'activation_updated_at')::timestamptz;
 update public.store_checkout_configuration set stripe_account_ref=s->'before_config'->>'stripe_account_ref',
  reviewed_at=(s->'before_config'->>'reviewed_at')::timestamptz,reviewed_by=(s->'before_config'->>'reviewed_by')::uuid where brand_id=b;
 update public.store_payment_accounts set active=(s->'before_account'->>'active')::boolean,
  updated_at=case when preserve_sync_time then r.updated_at else (s->'before_account'->>'updated_at')::timestamptz end,
  preview_test_activation_snapshot=null where brand_id=b and mode='test';
 select * into r from public.store_payment_accounts where brand_id=b and mode='test';
 select * into c from public.store_checkout_configuration where brand_id=b;
 if to_jsonb(r)-array['preview_test_activation_snapshot','updated_at'] is distinct from (s->'before_account')-'updated_at'
    or (not preserve_sync_time and r.updated_at is distinct from (s->'before_account'->>'updated_at')::timestamptz)
    or to_jsonb(c) is distinct from s->'before_config'
 then raise exception 'STORE_PREVIEW_RESTORE_CONFLICT';end if;
end $$;
revoke all on function public.store_preview_test_activate_m9(uuid,text,timestamptz) from public,anon,authenticated;
grant execute on function public.store_preview_test_activate_m9(uuid,text,timestamptz) to service_role;
revoke all on function public.store_preview_test_restore_m9(uuid) from public,anon,authenticated;
grant execute on function public.store_preview_test_restore_m9(uuid) to service_role;
commit;
