begin;
set local timezone='UTC';

-- Only a synthetic rule for magenta-preview; no product, customer, stock,
-- reservation, order or payment data is inserted or copied.
do $$
declare actual jsonb; expected jsonb;
begin
 if inet_server_addr() is distinct from '2600:1f14:90b:6000:0:5963:da10:e897'::inet
  or current_user<>'postgres' then raise exception 'PREVIEW_TARGET_NOT_CONFIRMED';end if;
 perform 1 from public.brands where slug='magenta-preview' and status='active' for update;
 if not found then raise exception 'FIXTURE_BRAND_UNAVAILABLE';end if;
 if not exists(select 1 from public.pos_business_profiles where brand_slug='magenta-preview' and profile_code='retail')
  then raise exception 'FIXTURE_RETAIL_REQUIRED';end if;
 if exists(select 1 from public.pos_retail_rules where brand_slug='magenta-preview')
  then raise exception 'FIXTURE_RULE_ALREADY_EXISTS';end if;
 if exists(select 1 from pg_trigger where tgrelid='public.pos_retail_rules'::regclass and not tgisinternal)
  then raise exception 'FIXTURE_RULE_UNEXPECTED_TRIGGER';end if;

 -- The fixed time is a fixture sentinel, not a claim about event time. The
 -- marker and all other columns are compared exactly during cleanup.
 expected:=jsonb_build_object(
  'brand_slug','magenta-preview','wholesale_enabled',true,'minimum_pieces',50,
  'grouping','product','combine_variants',true,'orders_enabled',false,
  'minimum_deposit',500.00::numeric,'validity_days',15,'retained_deposit',500.00::numeric,
  'policy','FIXTURE SYNTHETIC MAGENTA PREVIEW - NOT A STORE POLICY',
  'updated_at','2000-01-01T00:00:00Z'::timestamptz,'updated_by',null::uuid,
  'pricing_mode','per_piece_discount','per_piece_discount',10.00::numeric,
  'open_box',false,'allow_active_content_changes',true,'ordinary_returns_allowed',true,
  'product_discounts','{}'::jsonb,'customer_benefit_exclusions','[]'::jsonb);
 insert into public.pos_retail_rules(brand_slug,wholesale_enabled,minimum_pieces,grouping,combine_variants,
  orders_enabled,minimum_deposit,validity_days,retained_deposit,policy,updated_at,updated_by,
  pricing_mode,per_piece_discount,open_box,allow_active_content_changes,ordinary_returns_allowed,
  product_discounts,customer_benefit_exclusions)
 values('magenta-preview',true,50,'product',true,false,500.00,15,500.00,
  'FIXTURE SYNTHETIC MAGENTA PREVIEW - NOT A STORE POLICY','2000-01-01T00:00:00Z',null,
  'per_piece_discount',10.00,false,true,true,'{}'::jsonb,'[]'::jsonb)
 returning to_jsonb(pos_retail_rules) into actual;
 if actual is distinct from expected then raise exception 'FIXTURE_RULE_SCHEMA_OR_VALUE_MISMATCH';end if;
end $$;
commit;
