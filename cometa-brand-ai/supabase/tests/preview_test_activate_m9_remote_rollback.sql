-- Appended after the exact candidate inside one external BEGIN/ROLLBACK.
-- Synthetic actor has no password, session or credential; no Stripe call.
do $$
declare actor uuid:='b8e7e6c5-4d3c-4210-8100-000000000001';other_actor uuid:='b8e7e6c5-4d3c-4210-8100-000000000002';
 b uuid;r public.store_payment_accounts%rowtype;c public.store_checkout_configuration%rowtype;before_account jsonb;before_config jsonb;sync_time timestamptz;
begin
 if exists(select 1 from auth.users where id in (actor,other_actor)) then raise exception 'SYNTHETIC_ACTOR_ALREADY_EXISTS';end if;
 if has_function_privilege('anon','public.store_preview_test_activate_m9(uuid,text,timestamp with time zone)','execute')
 or has_function_privilege('authenticated','public.store_preview_test_restore_m9(uuid)','execute')
 or not has_function_privilege('service_role','public.store_preview_test_activate_m9(uuid,text,timestamp with time zone)','execute')
 or has_function_privilege('service_role','public.store_preview_test_unresolved_m9(uuid)','execute')
 then raise exception 'PREVIEW_ACL_FAILED';end if;
 if not (select relrowsecurity from pg_class where oid='public.store_payment_accounts'::regclass) then raise exception 'PREVIEW_RLS_CHANGED';end if;
 insert into auth.users(id) values(actor),(other_actor);
 insert into public.user_profiles(user_id,email,role,status) values(actor,'preview-cas-actor-one@example.invalid','client','active'),(other_actor,'preview-cas-actor-two@example.invalid','client','active');
 insert into public.user_brand_access(user_id,brand_slug,access_role,status) values(actor,'magenta-preview','admin','active'),(other_actor,'magenta-preview','admin','active');
 select id into b from public.brands where slug='magenta-preview';
 select * into r from public.store_payment_accounts where brand_id=b and mode='test';
 select * into c from public.store_checkout_configuration where brand_id=b;
 if b is null or r.active or r.stripe_account_id is null or not r.charges_enabled or not r.payouts_enabled or not r.details_submitted or c.stripe_account_ref is distinct from r.stripe_account_id or public.store_preview_test_unresolved_m9(b) then raise exception 'PREVIEW_PRECONDITION_FAILED';end if;
 before_account:=to_jsonb(r)-'preview_test_activation_snapshot';before_config:=to_jsonb(c);
 begin perform public.store_preview_test_activate_m9(actor,r.stripe_account_id,r.updated_at-'1 second'::interval);raise exception 'MISSED_STALE';exception when raise_exception then if sqlerrm<>'STORE_PREVIEW_ACTIVATION_CONFLICT' then raise;end if;end;
 perform set_config('TimeZone','America/Mexico_City',true);
 perform public.store_preview_test_activate_m9(actor,r.stripe_account_id,r.updated_at);
 select * into r from public.store_payment_accounts where brand_id=b and mode='test';
 if not r.active or r.preview_test_activation_snapshot is null then raise exception 'PREVIEW_SNAPSHOT_MISSING';end if;
 perform set_config('TimeZone','UTC',true);
 perform public.store_preview_test_activate_m9(actor,r.stripe_account_id,r.updated_at);
 begin perform public.store_preview_test_activate_m9(other_actor,r.stripe_account_id,r.updated_at);raise exception 'MISSED_OTHER_ACTOR';exception when raise_exception then if sqlerrm<>'STORE_PREVIEW_ACTIVATION_CONFLICT' then raise;end if;end;
 update public.store_payment_accounts set updated_at=updated_at+interval '1 second' where brand_id=b and mode='test' returning updated_at into sync_time;
 -- Exercise the real canonical capability sync with unchanged values; it is
 -- local SQL only and does not represent a received Stripe webhook.
 perform public.store_payment_sync_m9(b,'test',r.stripe_account_id,true,true,true);
 select updated_at into sync_time from public.store_payment_accounts where brand_id=b and mode='test';
 perform public.store_preview_test_activate_m9(actor,r.stripe_account_id,sync_time);
 begin
  update public.store_payment_accounts set charges_enabled=false,updated_at=updated_at+interval '1 second' where brand_id=b and mode='test';
  begin perform public.store_preview_test_restore_m9(actor);raise exception 'MISSED_CAPABILITY_CHANGE';exception when raise_exception then if sqlerrm<>'STORE_PREVIEW_RESTORE_CONFLICT' then raise;end if;end;
  raise exception 'ROLLBACK_SYNTHETIC_CHANGE';
 exception when raise_exception then if sqlerrm<>'ROLLBACK_SYNTHETIC_CHANGE' then raise;end if;end;
 update public.store_checkout_configuration set reviewed_by=other_actor where brand_id=b;
 begin perform public.store_preview_test_restore_m9(actor);raise exception 'MISSED_CAS';exception when raise_exception then if sqlerrm<>'STORE_PREVIEW_RESTORE_CONFLICT' then raise;end if;end;
 update public.store_checkout_configuration set reviewed_by=actor where brand_id=b;
 perform public.store_preview_test_restore_m9(actor);
 select * into r from public.store_payment_accounts where brand_id=b and mode='test';select * into c from public.store_checkout_configuration where brand_id=b;
 if to_jsonb(r)-array['preview_test_activation_snapshot','updated_at'] is distinct from before_account-'updated_at' or r.updated_at is distinct from sync_time or to_jsonb(c) is distinct from before_config then raise exception 'PREVIEW_NOT_RESTORED';end if;
end $$;
