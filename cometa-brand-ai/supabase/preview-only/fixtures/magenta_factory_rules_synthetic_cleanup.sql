begin;
set local timezone='UTC';

-- Execute only after stopping the confirmed checkout and reconciling all
-- pending attempts. A changed or missing rule is never overwritten/deleted.
do $$
declare actual jsonb; expected jsonb; checkout_required boolean;
begin
 if inet_server_addr() is distinct from '2600:1f14:90b:6000:0:5963:da10:e897'::inet
  or current_user<>'postgres' then raise exception 'PREVIEW_TARGET_NOT_CONFIRMED';end if;
 perform 1 from public.brands where slug='magenta-preview' for update;
 if not found then raise exception 'FIXTURE_BRAND_UNAVAILABLE';end if;
 if exists(select 1 from information_schema.columns where table_schema='public' and table_name='store_settings' and column_name='confirmed_checkout_required') then
  execute 'select coalesce(bool_or(s.confirmed_checkout_required),false) from public.store_settings s join public.brands b on b.id=s.brand_id where b.slug=$1'
   into checkout_required using 'magenta-preview';
  if checkout_required then raise exception 'FIXTURE_CHECKOUT_STILL_ENABLED';end if;
 end if;
 if exists(select 1 from public.store_orders o join public.brands b on b.id=o.brand_id where b.slug='magenta-preview' and o.status='PENDING')
  then raise exception 'FIXTURE_PENDING_ORDER';end if;
 if exists(select 1 from pg_trigger where tgrelid='public.pos_retail_rules'::regclass and not tgisinternal)
  then raise exception 'FIXTURE_RULE_UNEXPECTED_TRIGGER';end if;
 expected:=jsonb_build_object(
  'brand_slug','magenta-preview','wholesale_enabled',true,'minimum_pieces',50,
  'grouping','product','combine_variants',true,'orders_enabled',false,
  'minimum_deposit',500.00::numeric,'validity_days',15,'retained_deposit',500.00::numeric,
  'policy','FIXTURE SYNTHETIC MAGENTA PREVIEW - NOT A STORE POLICY',
  'updated_at','2000-01-01T00:00:00Z'::timestamptz,'updated_by',null::uuid,
  'pricing_mode','per_piece_discount','per_piece_discount',10.00::numeric,
  'open_box',false,'allow_active_content_changes',true,'ordinary_returns_allowed',true,
  'product_discounts','{}'::jsonb,'customer_benefit_exclusions','[]'::jsonb);
 select to_jsonb(r) into actual from public.pos_retail_rules r where brand_slug='magenta-preview' for update;
 if actual is distinct from expected then raise exception 'FIXTURE_RULE_CHANGED_OR_ABSENT';end if;
 delete from public.pos_retail_rules r where r.brand_slug='magenta-preview' and to_jsonb(r)=expected;
 if not found then raise exception 'FIXTURE_RULE_CHANGED_OR_ABSENT';end if;
end $$;
commit;
