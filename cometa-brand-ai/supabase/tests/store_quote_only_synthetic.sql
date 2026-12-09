\set ON_ERROR_STOP on
do $$begin if not exists(select 1 from pg_roles where rolname='anon') then create role anon;end if;if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated;end if;if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role;end if;if not exists(select 1 from pg_roles where rolname='leaked_role') then create role leaked_role;end if;end$$;
create schema extensions;create extension pgcrypto with schema extensions;
create table public.brands(id uuid primary key,slug text unique,status text);
create table public.user_profiles(user_id uuid,status text,role text);
create table public.user_brand_access(user_id uuid,brand_slug text,status text,access_role text);
create table public.store_settings(brand_id uuid primary key,revision integer not null,document jsonb not null,updated_by uuid not null,updated_at timestamptz not null default now(),confirmed_checkout_required boolean not null default false,carrier_context jsonb);
create table public.store_checkout_configuration(brand_id uuid primary key,location_id uuid,pricing_policy text,currency text,stripe_account_ref text,reviewed_at timestamptz,reviewed_by uuid);
create table public.pos_locations(id uuid primary key,brand_slug text,active boolean,currency text);
create table public.pos_products(id uuid primary key,brand_slug text);
create table public.store_shipping_quotes(id uuid primary key default gen_random_uuid(),brand_id uuid,owner_hash text,request_hash text,location_id uuid,currency text,amount_cents bigint,provider text,provider_reference text,verified_at timestamptz,expires_at timestamptz,quote_metadata jsonb);
create table public.store_orders(id uuid primary key default gen_random_uuid(),brand_id uuid,owner_hash text,attempt_id uuid,shipping_quote_id uuid);
create function public.store_cart_m7(text,jsonb) returns jsonb language sql as $$select '{"subtotalCents":10000}'::jsonb$$;
create function public.store_cart_pos_v1(text,jsonb) returns jsonb language sql as $$select '{"subtotalCents":10000}'::jsonb$$;
\i /scratch/existing-functions.sql
revoke all on function public.store_order_confirmed_guard_v1() from public,anon,authenticated,service_role;
revoke all on function public.store_actor_m7(uuid,uuid) from public,anon,authenticated,service_role;
create trigger store_order_confirmed_guard_v1 before insert on public.store_orders for each row execute function public.store_order_confirmed_guard_v1();
alter default privileges grant execute on functions to leaked_role;
insert into public.brands values('11111111-1111-4111-8111-111111111111','magenta-preview','active'),('22222222-2222-4222-8222-222222222222','other-brand','active'),('77777777-7777-4777-8777-777777777777','new-brand','active');
insert into public.user_profiles values('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','active','admin');
insert into public.pos_locations values('33333333-3333-4333-8333-333333333333','magenta-preview',true,'MXN'),('88888888-8888-4888-8888-888888888888','new-brand',true,'MXN');
insert into public.store_settings(brand_id,revision,document,updated_by) select id,1,'{"name":"Synthetic","status":"OPEN","locationId":"33333333-3333-4333-8333-333333333333","currency":"MXN","shipping":{"enabled":true,"country":"MX","postalPrefixes":["06"],"feeCents":1200,"freeFromCents":null,"minDays":1,"maxDays":3},"pickup":{"enabled":true},"payments":{"stripe":true,"whatsapp":false},"recipients":[],"tiers":[]}','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' from public.brands where slug in ('magenta-preview','other-brand');
insert into public.store_checkout_configuration(brand_id,location_id,currency) select id,'33333333-3333-4333-8333-333333333333','MXN' from public.brands where slug in ('magenta-preview','other-brand');
\i /scratch/migration.sql
do $$declare o jsonb; olddoc jsonb; oldquote uuid; hash text; lines jsonb:='[{"productId":"44444444-4444-4444-8444-444444444444","variantId":"55555555-5555-4555-8555-555555555555","quantity":1}]'; contact jsonb:='{"country":"MX","postalCode":"06000"}'; begin
 if exists(select 1 from public.store_settings where carrier_quote_only_preview) then raise exception 'INSTALL_CHANGED_FLAGS';end if;
 select document into olddoc from public.store_settings where brand_id='11111111-1111-4111-8111-111111111111';
 hash:=public.store_request_hash_v1(lines,contact,'SHIPPING','STRIPE');
 o:=public.store_quote_m7('magenta-preview',repeat('a',64),lines,contact,'SHIPPING','STRIPE',hash);oldquote:=(o->>'quoteId')::uuid;
 begin perform public.store_quote_only_mode_preview_v1('magenta-preview','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',1,true);raise exception 'EXPECTED_BLOCK';exception when others then if sqlerrm<>'STORE_QUOTE_ONLY_GUARD_REQUIRED' then raise;end if;end;
 begin perform public.store_quote_only_mode_preview_v1('other-brand','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',1,true);raise exception 'EXPECTED_BLOCK';exception when others then if sqlerrm<>'POS_WEB_DENIED' then raise;end if;end;
 update public.store_settings set confirmed_checkout_required=true where brand_id='11111111-1111-4111-8111-111111111111';
 alter table public.store_orders disable trigger store_order_confirmed_guard_v1;
 begin perform public.store_quote_only_mode_preview_v1('magenta-preview','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',1,true);raise exception 'EXPECTED_BLOCK';exception when others then if sqlerrm<>'STORE_QUOTE_ONLY_GUARD_REQUIRED' then raise;end if;end;
 alter table public.store_orders enable trigger store_order_confirmed_guard_v1;
 alter function public.store_order_confirmed_guard_v1() set statement_timeout='10s';
 begin perform public.store_quote_only_mode_preview_v1('magenta-preview','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',1,true);raise exception 'EXPECTED_BLOCK';exception when others then if sqlerrm<>'STORE_QUOTE_ONLY_GUARD_REQUIRED' then raise;end if;end;
 alter function public.store_order_confirmed_guard_v1() reset statement_timeout;
 drop trigger store_order_confirmed_guard_v1 on public.store_orders;
 create trigger store_order_confirmed_guard_v1 before insert on public.store_orders for each row when (false) execute function public.store_order_confirmed_guard_v1();
 begin perform public.store_quote_only_mode_preview_v1('magenta-preview','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',1,true);raise exception 'EXPECTED_BLOCK';exception when others then if sqlerrm<>'STORE_QUOTE_ONLY_GUARD_REQUIRED' then raise;end if;end;
 drop trigger store_order_confirmed_guard_v1 on public.store_orders;
 create trigger store_order_confirmed_guard_v1 before insert on public.store_orders for each row execute function public.store_order_confirmed_guard_v1();
 o:=public.store_quote_only_mode_preview_v1('magenta-preview','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',1,true);
 if (o->>'quoteOnly')::boolean is distinct from true or (o->>'revision')::int<>2 then raise exception 'MODE_CAS_INVALID';end if;
 alter table public.store_shipping_quotes disable trigger store_quote_only_legacy_guard_preview_v1;
 begin update public.store_settings set document=document where brand_id='11111111-1111-4111-8111-111111111111';raise exception 'EXPECTED_BLOCK';exception when others then if sqlerrm<>'STORE_QUOTE_ONLY_GUARD_REQUIRED' then raise;end if;end;
 alter table public.store_shipping_quotes enable trigger store_quote_only_legacy_guard_preview_v1;
 alter function public.store_quote_only_legacy_guard_preview_v1() set statement_timeout='10s';
 begin update public.store_settings set document=document where brand_id='11111111-1111-4111-8111-111111111111';raise exception 'EXPECTED_BLOCK';exception when others then if sqlerrm<>'STORE_QUOTE_ONLY_GUARD_REQUIRED' then raise;end if;end;
 alter function public.store_quote_only_legacy_guard_preview_v1() reset statement_timeout;
 if (select document from public.store_settings where brand_id='11111111-1111-4111-8111-111111111111') is distinct from olddoc then raise exception 'DOCUMENT_CHANGED';end if;
 -- The real M6 BEFORE INSERT guard rejects even a quote made before opt-in.
 begin insert into public.store_orders(brand_id,owner_hash,attempt_id,shipping_quote_id) values('11111111-1111-4111-8111-111111111111',repeat('a',64),'99999999-9999-4999-8999-999999999999',oldquote);raise exception 'EXPECTED_BLOCK';exception when others then if sqlerrm<>'STORE_CONFIRMED_CHECKOUT_REQUIRED' then raise;end if;end;
 begin perform public.store_quote_confirm_v1('magenta-preview',repeat('a',64),lines,contact,'SHIPPING','STRIPE',hash,oldquote);raise exception 'EXPECTED_BLOCK';exception when others then if sqlerrm<>'STORE_SHIPPING_REQUIRED' then raise;end if;end;
 -- Even forged current metadata cannot make a MERCHANT_POLICY row a carrier rate.
 update public.store_settings set carrier_context='{"locationId":"33333333-3333-4333-8333-333333333333","revision":1}' where brand_id='11111111-1111-4111-8111-111111111111';
 update public.store_shipping_quotes set quote_metadata=jsonb_build_object('version',1,'delivery','SHIPPING','settingsRevision',2,'contextFingerprint',(select encode(extensions.digest(carrier_context::text,'sha256'),'hex') from public.store_settings where brand_id='11111111-1111-4111-8111-111111111111'),'providerQuoteId','q','providerRateId','r','serviceCode','s','serviceName','s','carrier','c','etaDays',1,'originVerificationRequired',false,'providerExpiresAt',to_jsonb(clock_timestamp()+interval '5 minutes'),'providerTotalCents',1200,'buyerChargeCents',1200,'merchantSubsidyCents',0,'promotionVersion',null) where id=oldquote;
 begin perform public.store_quote_confirm_v1('magenta-preview',repeat('a',64),lines,contact,'SHIPPING','STRIPE',hash,oldquote);raise exception 'EXPECTED_BLOCK';exception when others then if sqlerrm<>'STORE_CARRIER_CONTEXT_UNAVAILABLE' then raise;end if;end;
 -- Exercise exact versioned M7 INSERT without a column list and its UPDATE.
 o:=public.store_settings_save_m7('new-brand','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',0,jsonb_set(olddoc,'{locationId}','"88888888-8888-4888-8888-888888888888"'),'acct_synthetic');
 if (select carrier_quote_only_preview or confirmed_checkout_required from public.store_settings where brand_id='77777777-7777-4777-8777-777777777777') then raise exception 'M7_INSERT_FLAGS_CHANGED';end if;
 o:=public.store_settings_save_m7('magenta-preview','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',2,olddoc,'acct_synthetic');
 if (select (carrier_quote_only_preview and confirmed_checkout_required) is distinct from true from public.store_settings where brand_id='11111111-1111-4111-8111-111111111111') then raise exception 'M7_UPDATE_FLAGS_CHANGED';end if;
 begin perform public.store_quote_m7('magenta-preview',repeat('a',64),'[]','{"country":"MX","postalCode":"06000"}','SHIPPING','STRIPE',repeat('b',64));raise exception 'EXPECTED_BLOCK';exception when others then if sqlerrm<>'STORE_QUOTE_ONLY_CARRIER_REQUIRED' then raise;end if;end;
 o:=public.store_quote_m7('other-brand',repeat('a',64),'[]','{"country":"MX","postalCode":"06000"}','SHIPPING','STRIPE',repeat('b',64));
 if (o->>'shippingCents')::int<>1200 then raise exception 'OTHER_BRAND_CHANGED';end if;
 begin update public.store_shipping_quotes set brand_id='11111111-1111-4111-8111-111111111111' where id=(o->>'quoteId')::uuid;raise exception 'EXPECTED_BLOCK';exception when others then if sqlerrm<>'STORE_QUOTE_ONLY_CARRIER_REQUIRED' then raise;end if;end;
 insert into public.store_shipping_quotes(brand_id,provider) values('11111111-1111-4111-8111-111111111111','SKYDROPX'),('11111111-1111-4111-8111-111111111111','PICKUP');
 begin update public.store_shipping_quotes set provider='MERCHANT_POLICY' where brand_id='11111111-1111-4111-8111-111111111111' and provider='SKYDROPX';raise exception 'EXPECTED_BLOCK';exception when others then if sqlerrm<>'STORE_QUOTE_ONLY_CARRIER_REQUIRED' then raise;end if;end;
 update public.store_settings set document=jsonb_set(document,'{shipping,postalPrefixes}','[]') where brand_id='11111111-1111-4111-8111-111111111111';
 begin update public.store_settings set confirmed_checkout_required=false where brand_id='11111111-1111-4111-8111-111111111111';raise exception 'EXPECTED_BLOCK';exception when others then if sqlerrm<>'STORE_QUOTE_ONLY_GUARD_REQUIRED' then raise;end if;end;
 begin perform public.store_quote_only_mode_preview_v1('magenta-preview','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',3,false);raise exception 'EXPECTED_BLOCK';exception when others then if sqlerrm<>'STORE_QUOTE_ONLY_CLOSE_SHIPPING_FIRST' then raise;end if;end;
 begin perform public.store_quote_only_mode_preview_v1('magenta-preview','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',3,false);raise exception 'EXPECTED_BLOCK';exception when others then if sqlerrm<>'POS_WEB_DENIED' then raise;end if;end;
 if has_function_privilege('anon','public.store_quote_only_mode_preview_v1(text,uuid,integer,boolean)','EXECUTE') or has_function_privilege('authenticated','public.store_quote_only_mode_preview_v1(text,uuid,integer,boolean)','EXECUTE') or has_function_privilege('leaked_role','public.store_quote_only_mode_preview_v1(text,uuid,integer,boolean)','EXECUTE') or not has_function_privilege('service_role','public.store_quote_only_mode_preview_v1(text,uuid,integer,boolean)','EXECUTE') then raise exception 'ACL_INVALID';end if;
end $$;
select 'PASS synthetic guard: no fixed quote in carrier mode, scope, CAS, actor, old prefixes, other brand and no activation' as result;
