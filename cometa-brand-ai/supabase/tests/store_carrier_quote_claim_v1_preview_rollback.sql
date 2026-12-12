-- Preview transaction only, to execute after embedding the exact candidate
-- migration inside BEGIN/ROLLBACK. No provider requests or real order data.
-- All fixture changes and the candidate function/index must be rolled back.
do $$
declare
  real_brand uuid; real_location uuid; actor uuid; other_brand uuid; other_location uuid;
  other_slug text:='qa-carrier-'||replace(gen_random_uuid()::text,'-','');
  v_owner_hash text:=encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex');
  v_other_hash text:=encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex');
  v_request_hash text:=encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex');
  rejected boolean:=false;
begin
  if current_user<>'postgres' then raise exception 'PREVIEW_TEST_WRONG_ROLE';end if;
  if has_function_privilege('anon','public.store_carrier_quote_claim_v1(text,text,text)','execute')
    or has_function_privilege('authenticated','public.store_carrier_quote_claim_v1(text,text,text)','execute')
    or not has_function_privilege('service_role','public.store_carrier_quote_claim_v1(text,text,text)','execute')
    then raise exception 'CLAIM_WRONG_ACL';end if;
  if exists(select 1 from public.store_shipping_quotes where provider='CARRIER_CLAIM_V1') then raise exception 'CLAIM_RESERVED_PROVIDER_IN_USE';end if;
  select b.id,(s.document->>'locationId')::uuid,s.updated_by
   into strict real_brand,real_location,actor
   from public.brands b join public.store_settings s on s.brand_id=b.id
   where b.slug='magenta-preview' and b.status='active'
     and s.document->>'status'='OPEN' and (s.document->'shipping'->>'enabled')::boolean
   for update of s;
  if not exists(select 1 from public.pos_locations where id=real_location and brand_slug='magenta-preview' and active) then raise exception 'CLAIM_WRONG_LOCATION';end if;
  -- Minimal context exists only inside this transaction. It is not a valid
  -- provider configuration and must never be committed or used for quoting.
  update public.store_settings set carrier_context=jsonb_build_object('locationId',real_location::text) where brand_id=real_brand;
  for n in 1..5 loop perform public.store_carrier_quote_claim_v1('magenta-preview',v_owner_hash,v_request_hash);end loop;
  begin
    perform public.store_carrier_quote_claim_v1('magenta-preview',v_owner_hash,v_request_hash);
  exception when others then if SQLERRM like '%STORE_CARRIER_RATE_LIMITED%' then rejected:=true;else raise;end if;end;
  if not rejected then raise exception 'CLAIM_SIXTH_ACCEPTED';end if;
  -- A different owner within the same brand is not affected by that owner's cap.
  perform public.store_carrier_quote_claim_v1('magenta-preview',v_other_hash,v_request_hash);
  -- A synthetic second brand proves the owner limit is scoped by brand.
  insert into public.brands(slug,name,status) values(other_slug,'Synthetic claim isolation','active') returning id into other_brand;
  insert into public.pos_locations(brand_id,brand_slug,name,code,active,currency)
    values(other_brand::text,other_slug,'Synthetic location','TEST',true,'MXN') returning id into other_location;
  insert into public.store_settings(brand_id,revision,document,updated_by,carrier_context)
    values(other_brand,1,jsonb_build_object('status','OPEN','currency','MXN','locationId',other_location::text,'shipping',jsonb_build_object('enabled',true)),actor,jsonb_build_object('locationId',other_location::text));
  perform public.store_carrier_quote_claim_v1(other_slug,v_owner_hash,v_request_hash);
  if (select count(*) from public.store_shipping_quotes q where q.brand_id=real_brand and q.owner_hash=v_owner_hash and q.provider='CARRIER_CLAIM_V1')<>5 then raise exception 'CLAIM_FIXTURE_MISSING';end if;
  if (select count(*) from public.store_shipping_quotes where brand_id=other_brand and provider='CARRIER_CLAIM_V1')<>1 then raise exception 'CLAIM_BRAND_SCOPE';end if;
  if not (select relrowsecurity from pg_class where oid='public.store_shipping_quotes'::regclass) then raise exception 'CLAIM_RLS_CHANGED';end if;
  raise notice 'PASS Preview claim fixture: limit, owner/brand isolation and ACL; rollback required';
end $$;
