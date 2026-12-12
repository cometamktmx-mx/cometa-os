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
