\set ON_ERROR_STOP on
create role anon;create role authenticated;create role service_role;
create table public.brands(id uuid primary key,slug text unique);
create table public.store_payment_accounts(brand_id uuid,mode text,stripe_account_id text,updated_at timestamptz,active boolean,charges_enabled boolean,payouts_enabled boolean,details_submitted boolean,primary key(brand_id,mode));
create table public.store_checkout_configuration(brand_id uuid primary key,stripe_account_ref text,reviewed_at timestamptz,reviewed_by uuid,other text);
create table public.store_orders(brand_id uuid,status text,refund_required boolean,finance_refunds_v1 jsonb,total_cents bigint default 1000,currency text default 'MXN',id uuid default gen_random_uuid() primary key);
alter table public.store_payment_accounts enable row level security;
create function public.store_actor_m7(p_brand uuid,p_actor uuid) returns void language plpgsql as $$begin if p_actor is null or p_actor not in ('00000000-0000-0000-0000-000000000001'::uuid,'00000000-0000-0000-0000-000000000004'::uuid) then raise exception 'POS_WEB_DENIED';end if;end$$;
create function public.store_payment_activate_m9(p_brand text,p_actor uuid,p_mode text) returns void language plpgsql as $$declare b uuid;begin select id into b from public.brands where slug=p_brand;perform public.store_actor_m7(b,p_actor);update public.store_checkout_configuration set reviewed_at=now(),reviewed_by=p_actor where brand_id=b;update public.store_payment_accounts set active=true,updated_at=now() where brand_id=b and mode=p_mode;end$$;
insert into public.brands values('00000000-0000-0000-0000-000000000002','magenta-preview'),('00000000-0000-0000-0000-000000000003','other');
insert into public.store_payment_accounts values('00000000-0000-0000-0000-000000000002','test','acct_synthetic','2026-01-01',false,true,true,true),('00000000-0000-0000-0000-000000000003','test','acct_other','2026-01-01',false,true,true,true),('00000000-0000-0000-0000-000000000002','live','acct_othermode','2026-01-01',false,true,true,true);
insert into public.store_checkout_configuration values('00000000-0000-0000-0000-000000000002','acct_synthetic','2026-01-02',null,'preserve'),('00000000-0000-0000-0000-000000000003','acct_other','2026-01-02',null,'preserve');
\i /tmp/candidate/20261208223000_preview_test_activate_m9.sql
do $$
declare actor uuid:='00000000-0000-0000-0000-000000000001';b uuid:='00000000-0000-0000-0000-000000000002';before_account jsonb;before_config jsonb;before_other jsonb;v jsonb;s text;sync_time timestamptz;
begin
 if has_function_privilege('anon','public.store_preview_test_activate_m9(uuid,text,timestamp with time zone)','execute') or has_function_privilege('authenticated','public.store_preview_test_restore_m9(uuid)','execute') or not has_function_privilege('service_role','public.store_preview_test_activate_m9(uuid,text,timestamp with time zone)','execute') then raise exception 'ACL';end if;
 if has_function_privilege('service_role','public.store_preview_test_sync_snapshot_m9()','execute') or has_function_privilege('anon','public.store_preview_test_sync_snapshot_m9()','execute') then raise exception 'TRIGGER_ACL';end if;
 if not (select relrowsecurity from pg_class where oid='public.store_payment_accounts'::regclass) then raise exception 'RLS_CHANGED';end if;
 select jsonb_agg(to_jsonb(a)-array['charges_enabled','updated_at'] order by brand_id,mode) into before_other from public.store_payment_accounts a where brand_id<>b or mode='live';
 update public.store_payment_accounts set charges_enabled=false,updated_at=updated_at+interval '1 second' where brand_id<>b or mode='live';
 select jsonb_agg(to_jsonb(a)-array['charges_enabled','updated_at'] order by brand_id,mode) into v from public.store_payment_accounts a where brand_id<>b or mode='live';
 if v is distinct from before_other or exists(select 1 from public.store_payment_accounts where (brand_id<>b or mode='live') and (charges_enabled or preview_test_activation_snapshot is not null or updated_at<>'2026-01-01 00:00:01+00'::timestamptz)) then raise exception 'OTHER_SCOPE_CHANGED';end if;
 select to_jsonb(a)-'preview_test_activation_snapshot' into before_account from public.store_payment_accounts a where brand_id=b and mode='test';
 select to_jsonb(c) into before_config from public.store_checkout_configuration c where brand_id=b;
 begin perform public.store_preview_test_activate_m9(null,'acct_synthetic','2026-01-01');raise exception 'MISSED_DENIED';exception when raise_exception then if sqlerrm<>'POS_WEB_DENIED' then raise;end if;end;
 begin perform public.store_preview_test_activate_m9(actor,'acct_synthetic','2026-01-03');raise exception 'MISSED_CAS';exception when raise_exception then if sqlerrm<>'STORE_PREVIEW_ACTIVATION_CONFLICT' then raise;end if;end;
 insert into public.store_orders(brand_id,status,refund_required,finance_refunds_v1) values(b,'PENDING',false,'{}');
 begin perform public.store_preview_test_activate_m9(actor,'acct_synthetic','2026-01-01');raise exception 'MISSED_PENDING_ACTIVATION';exception when raise_exception then if sqlerrm<>'STORE_PREVIEW_ACTIVATION_CONFLICT' then raise;end if;end;
 delete from public.store_orders;
 perform set_config('TimeZone','America/Mexico_City',true);
 perform public.store_preview_test_activate_m9(actor,'acct_synthetic',(select updated_at from public.store_payment_accounts where brand_id=b and mode='test'));
 if not (select active and preview_test_activation_snapshot is not null from public.store_payment_accounts where brand_id=b and mode='test') then raise exception 'NO_SNAPSHOT';end if;
 perform set_config('TimeZone','UTC',true);
 perform public.store_preview_test_activate_m9(actor,'acct_synthetic',(select updated_at from public.store_payment_accounts where brand_id=b and mode='test'));
 begin perform public.store_preview_test_activate_m9('00000000-0000-0000-0000-000000000004','acct_synthetic',(select updated_at from public.store_payment_accounts where brand_id=b and mode='test'));raise exception 'MISSED_ACTOR_CONFLICT';exception when raise_exception then if sqlerrm<>'STORE_PREVIEW_ACTIVATION_CONFLICT' then raise;end if;end;
 -- An equivalent verified provider sync advances only the timestamp.
 update public.store_payment_accounts set updated_at=updated_at+interval '1 second' where brand_id=b and mode='test' returning updated_at into sync_time;
 perform public.store_preview_test_activate_m9(actor,'acct_synthetic',sync_time);
 -- A real capability change is never folded into the saved expectation.
 begin
  update public.store_payment_accounts set charges_enabled=false,updated_at=updated_at+interval '1 second' where brand_id=b and mode='test';
  begin perform public.store_preview_test_restore_m9(actor);raise exception 'MISSED_CAPABILITY_CHANGE';exception when raise_exception then if sqlerrm<>'STORE_PREVIEW_RESTORE_CONFLICT' then raise;end if;end;
  raise exception 'ROLLBACK_SYNTHETIC_CHANGE';
 exception when raise_exception then if sqlerrm<>'ROLLBACK_SYNTHETIC_CHANGE' then raise;end if;end;
 foreach s in array array['PENDING','PAYMENT_REVIEW'] loop
  insert into public.store_orders(brand_id,status,refund_required,finance_refunds_v1) values(b,s,false,'{}');
  begin perform public.store_preview_test_restore_m9(actor);raise exception 'MISSED_ORDER_GUARD';exception when raise_exception then if sqlerrm<>'STORE_PREVIEW_RESTORE_CONFLICT' then raise;end if;end;
  delete from public.store_orders;
 end loop;
 foreach s in array array['pending','requires_action','reconcile','unexpected'] loop
  insert into public.store_orders(brand_id,status,refund_required,finance_refunds_v1) values(b,'PAID',false,jsonb_build_object('re_synthetic',jsonb_build_object('status',s)));
  begin perform public.store_preview_test_restore_m9(actor);raise exception 'MISSED_REFUND_GUARD';exception when raise_exception then if sqlerrm<>'STORE_PREVIEW_RESTORE_CONFLICT' then raise;end if;end;
  delete from public.store_orders;
 end loop;
 update public.store_checkout_configuration set other='concurrent' where brand_id=b;
 begin perform public.store_preview_test_restore_m9(actor);raise exception 'MISSED_CONCURRENT';exception when raise_exception then if sqlerrm<>'STORE_PREVIEW_RESTORE_CONFLICT' then raise;end if;end;
 update public.store_checkout_configuration set other='preserve' where brand_id=b;
 insert into public.store_orders(brand_id,status,refund_required,finance_refunds_v1) values(b,'PAID',true,jsonb_build_object('re_synthetic',jsonb_build_object('status','succeeded','amountCents',500,'currency','MXN','eventCreated',2,'confirmedEventCreated',1)));
 begin perform public.store_preview_test_restore_m9(actor);raise exception 'MISSED_PARTIAL';exception when raise_exception then if sqlerrm<>'STORE_PREVIEW_RESTORE_CONFLICT' then raise;end if;end;
 update public.store_orders set finance_refunds_v1=jsonb_build_object('re_synthetic',jsonb_build_object('status','succeeded','amountCents',1000,'currency','MXN','eventCreated',2,'confirmedEventCreated',1));
 perform public.store_preview_test_restore_m9(actor);
 select to_jsonb(a)-array['preview_test_activation_snapshot','updated_at'] into v from public.store_payment_accounts a where brand_id=b and mode='test';if v is distinct from before_account-'updated_at' or (select updated_at from public.store_payment_accounts where brand_id=b and mode='test') is distinct from sync_time then raise exception 'ACCOUNT_NOT_RESTORED';end if;
 select to_jsonb(c) into v from public.store_checkout_configuration c where brand_id=b;if v is distinct from before_config then raise exception 'CONFIG_NOT_RESTORED';end if;
 if (select active from public.store_payment_accounts where brand_id='00000000-0000-0000-0000-000000000003') then raise exception 'OTHER_BRAND_CHANGED';end if;
end$$;
select 'PASS synthetic Preview TEST activation/restore CAS; local database only' as result;
