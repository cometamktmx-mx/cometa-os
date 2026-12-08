begin;
-- REVIEW ONLY: Preview ephmrsjnpkcgddulvckj; never apply in production.
-- Requires explicit permission for RLS on these NEW tables; no existing RLS/policy changes.
-- The server-address guard is intentionally strict; revalidate DNS before applying.
do $$ begin
 if inet_server_addr() is distinct from '2600:1f14:90b:6000:0:5963:da10:e897'::inet
   or current_user <> 'postgres' then raise exception 'PREVIEW_TARGET_NOT_CONFIRMED'; end if;
 if to_regclass('public.pos_retail_rules') is not null
   or to_regclass('public.pos_factory_prices') is not null
   or to_regclass('public.pos_customer_factory_benefits') is not null
   or to_regprocedure('public.pos_require_retail_profile_v1(text)') is not null
   or to_regprocedure('public.pos_retail_quote_v1(text,uuid,jsonb)') is not null
   or to_regprocedure('public.pos_retail_quote_customer_v1(text,uuid,jsonb,uuid)') is not null
   then raise exception 'POS_DEPENDENCY_ALREADY_EXISTS'; end if;
 if to_regclass('public.pos_business_profiles') is null or to_regclass('public.pos_products') is null
   or to_regclass('public.pos_product_variants') is null or to_regclass('public.pos_locations') is null
   or to_regclass('public.pos_customers') is null or to_regclass('public.pos_staff') is null
   or not exists (select 1 from public.brands where slug='magenta-preview')
   then raise exception 'POS_BASE_SCHEMA_MISSING'; end if;
end $$;
create table public.pos_retail_rules (
 brand_slug text primary key,
 wholesale_enabled boolean not null default false,
 minimum_pieces integer not null default 50 check(minimum_pieces between 1 and 100000),
 grouping text not null default 'product' check(grouping in ('product','variant')),
 combine_variants boolean not null default true,
 orders_enabled boolean not null default false,
 minimum_deposit numeric(14,2) not null default 500 check(minimum_deposit>0),
 validity_days integer not null default 15 check(validity_days between 1 and 365),
 retained_deposit numeric(14,2) not null default 500 check(retained_deposit>=0 and retained_deposit<=minimum_deposit),
 policy text not null default 'Al vencer se retiene el anticipo mínimo aceptado. Los abonos adicionales quedan pendientes de resolución administrativa. No hay reembolso automático.',
 updated_at timestamptz not null default now(), updated_by uuid
);
create table public.pos_factory_prices (
 id uuid primary key default gen_random_uuid(),brand_slug text not null,
 product_id uuid not null references public.pos_products(id),
 variant_id uuid references public.pos_product_variants(id),
 price numeric(14,2) not null check(price>0),updated_at timestamptz not null default now(),updated_by uuid
);
create unique index pos_factory_model_price on public.pos_factory_prices(brand_slug,product_id) where variant_id is null;
create unique index pos_factory_variant_price on public.pos_factory_prices(brand_slug,variant_id) where variant_id is not null;

create table public.pos_customer_factory_benefits (
 customer_id uuid primary key references public.pos_customers(id),brand_slug text not null,enabled boolean not null default false,
 updated_by uuid not null,staff_id uuid not null references public.pos_staff(id),updated_at timestamptz not null default clock_timestamp()
);
alter table public.pos_retail_rules
 add column pricing_mode text not null default 'factory_price' check(pricing_mode in ('factory_price','per_piece_discount')),
 add column per_piece_discount numeric(14,2) not null default 0 check(per_piece_discount>=0 and per_piece_discount<1000000),
 add column open_box boolean not null default false,
 add column allow_active_content_changes boolean not null default true,
 add column ordinary_returns_allowed boolean not null default true,
 add column product_discounts jsonb not null default '{}'::jsonb check(jsonb_typeof(product_discounts)='object' and not jsonb_path_exists(product_discounts,'$.* ? (@.type() != "number" || @ < 0 || @ >= 1000000)')),
 add column customer_benefit_exclusions jsonb not null default '[]'::jsonb check(jsonb_typeof(customer_benefit_exclusions)='array');
alter table public.pos_retail_rules enable row level security;
alter table public.pos_factory_prices enable row level security;
alter table public.pos_customer_factory_benefits enable row level security;
revoke all on public.pos_retail_rules,public.pos_factory_prices,public.pos_customer_factory_benefits from public,anon,authenticated,service_role;
grant select on public.pos_retail_rules,public.pos_factory_prices,public.pos_customer_factory_benefits to service_role;
create or replace function public.pos_require_retail_profile_v1(p_brand text) returns void
language plpgsql security definer set search_path=public as $$
begin
 if not exists(select 1 from pos_business_profiles where brand_slug=p_brand and nullif(btrim(profile_code),'') is not null and profile_code not in ('restaurant','coffee_shop')) then raise exception 'POS_RETAIL_REQUIRED';end if;
end $$;
CREATE OR REPLACE FUNCTION public.pos_retail_quote_customer_v1(p_brand text, p_location uuid, p_items jsonb, p_customer uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare benefit boolean:=false; rules public.pos_retail_rules%rowtype; loc public.pos_locations%rowtype; i jsonb; v record;
 qty numeric; grouped numeric; unit_price numeric; factory numeric; discount numeric; subtotal numeric; tax numeric; amount numeric;
 lines jsonb:='[]'; total numeric:=0; sub numeric:=0; taxes numeric:=0; discounts numeric:=0;
begin

 perform pos_require_retail_profile_v1(p_brand);
 if p_customer is not null then
  perform 1 from pos_customers where id=p_customer and brand_slug=p_brand and active for share;
  if not found then raise exception 'POS_CUSTOMER_INVALID';end if;
  select enabled into benefit from pos_customer_factory_benefits where customer_id=p_customer and brand_slug=p_brand;
  benefit:=coalesce(benefit,false);
 end if;
 select * into loc from pos_locations where id=p_location and brand_slug=p_brand and active;
 if not found then raise exception 'POS_LOCATION_INVALID'; end if;
 select * into rules from pos_retail_rules where brand_slug=p_brand;
 if jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items) not between 1 and 250 then raise exception 'POS_ITEMS_INVALID';end if;
 if (select count(*) from jsonb_array_elements(p_items))<>(select count(distinct x->>'variant_id') from jsonb_array_elements(p_items) x) then raise exception 'POS_DUPLICATE_VARIANT';end if;
 for i in select value from jsonb_array_elements(p_items) loop
  qty:=(i->>'quantity')::numeric;discount:=coalesce((i->>'discount_amount')::numeric,0);
  if qty is null or qty<=0 or qty>100000 or qty<>round(qty,3) or discount<0 or discount<>round(discount,2) then raise exception 'POS_QUANTITY_OR_DISCOUNT_INVALID';end if;
  select pv.*,p.name product_name,p.tax_rate,p.track_inventory into v from pos_product_variants pv join pos_products p on p.id=pv.product_id and p.brand_slug=p_brand where pv.id=(i->>'variant_id')::uuid and pv.brand_slug=p_brand and pv.active and p.active and p.sellable;
  if not found then raise exception 'POS_PRODUCT_UNAVAILABLE';end if;
  if rules.wholesale_enabled and v.unit_code='piece' and qty<>trunc(qty) then raise exception 'POS_WHOLE_PIECES_REQUIRED';end if;
  select sum((x->>'quantity')::numeric) into grouped from jsonb_array_elements(p_items) x join pos_product_variants pv on pv.id=(x->>'variant_id')::uuid and pv.brand_slug=p_brand
   where case when rules.grouping='product' and rules.combine_variants then pv.product_id=v.product_id else pv.id=v.id end and pv.unit_code='piece';
  factory:=null;
  if rules.wholesale_enabled and rules.pricing_mode='factory_price' and v.unit_code='piece' and qty=trunc(qty) then
   select fp.price into factory from pos_factory_prices fp where fp.brand_slug=p_brand and fp.product_id=v.product_id and (fp.variant_id=v.id or fp.variant_id is null) order by (fp.variant_id is not null) desc limit 1;
  end if;
  unit_price:=case when rules.wholesale_enabled and rules.pricing_mode='per_piece_discount' and v.unit_code='piece' and (coalesce(grouped,0)>=rules.minimum_pieces or (benefit and not rules.customer_benefit_exclusions ? v.product_id::text)) then greatest(v.price-coalesce((rules.product_discounts->>v.product_id::text)::numeric,rules.per_piece_discount),0) when rules.wholesale_enabled and (coalesce(grouped,0)>=rules.minimum_pieces or (benefit and not rules.customer_benefit_exclusions ? v.product_id::text)) and factory is not null then least(factory,v.price) else v.price end;
  subtotal:=round(unit_price*qty,2);
  if discount>subtotal then raise exception 'POS_DISCOUNT_EXCEEDS_SUBTOTAL';end if;
  tax:=case when loc.prices_include_tax then round((subtotal-discount)-(subtotal-discount)/(1+v.tax_rate/100),2) else round((subtotal-discount)*v.tax_rate/100,2) end;
  amount:=subtotal-discount+case when loc.prices_include_tax then 0 else tax end;
  lines:=lines||jsonb_build_array(jsonb_build_object('variant_id',v.id,'product_id',v.product_id,'product_name',v.product_name,'variant_name',v.name,'sku',v.sku,'quantity',qty,'unit_price',unit_price,'regular_price',v.price,'discount_amount',discount,'tax_amount',tax,'line_total',amount,'track_inventory',v.track_inventory,'model_quantity',coalesce(grouped,0),'remaining',greatest(coalesce(rules.minimum_pieces,50)-coalesce(grouped,0),0),'bulk_discount_amount',round((v.price-unit_price)*qty,2),'pricing_mode',rules.pricing_mode,'factory_applied',unit_price<v.price,'factory_missing',coalesce(rules.wholesale_enabled,false) and v.unit_code='piece' and rules.pricing_mode='factory_price' and factory is null));
  if benefit then lines:=jsonb_set(lines,array[(jsonb_array_length(lines)-1)::text],(lines->(jsonb_array_length(lines)-1))||jsonb_build_object('factory_source',case when unit_price<v.price and not rules.customer_benefit_exclusions ? v.product_id::text then 'customer' when unit_price<v.price then 'volume' else 'regular' end));end if;
  total:=total+amount;sub:=sub+subtotal+case when rules.pricing_mode='per_piece_discount' then round((v.price-unit_price)*qty,2) else 0 end;taxes:=taxes+tax;discounts:=discounts+discount+case when rules.pricing_mode='per_piece_discount' then round((v.price-unit_price)*qty,2) else 0 end;
 end loop;
 return jsonb_build_object('items',lines,'total',total,'subtotal',sub,'tax_total',taxes,'discount_total',discounts,'currency',loc.currency,'pricing_mode',coalesce(rules.pricing_mode,'factory_price'),'wholesale_enabled',coalesce(rules.wholesale_enabled,false))||case when benefit then jsonb_build_object('customer_factory_benefit',true,'pricing_customer_id',p_customer) else '{}'::jsonb end;
end $function$
;

CREATE OR REPLACE FUNCTION public.pos_retail_quote_v1(p_brand text, p_location uuid, p_items jsonb)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$select pos_retail_quote_customer_v1(p_brand,p_location,p_items,null)$function$
;

revoke all on function public.pos_require_retail_profile_v1(text) from public,anon,authenticated;
revoke all on function public.pos_retail_quote_v1(text,uuid,jsonb) from public,anon,authenticated;
revoke all on function public.pos_retail_quote_customer_v1(text,uuid,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.pos_require_retail_profile_v1(text) to service_role;
grant execute on function public.pos_retail_quote_v1(text,uuid,jsonb) to service_role;
grant execute on function public.pos_retail_quote_customer_v1(text,uuid,jsonb,uuid) to service_role;
commit;
