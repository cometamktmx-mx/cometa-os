-- MAGENTA POS: strictly more than 1000 MXN in merchandise activates the
-- factory discount. This migration and its POS caller must ship together.
begin;
do $patch$
declare original text; definition text; anchor text; replacement text;
begin
 select pg_get_functiondef('public.pos_retail_quote_customer_v1(text,uuid,jsonb,uuid)'::regprocedure) into original;
 definition:=replace(original,'public.pos_retail_quote_customer_v1(', 'public.pos_retail_sale_quote_v1(');
 if definition=original then raise exception 'SALE_QUOTE_NAME_ANCHOR'; end if;
 anchor:='declare benefit boolean:=false; rules';
 if position(anchor in definition)=0 then raise exception 'SALE_QUOTE_DECLARE_ANCHOR'; end if;
 definition:=replace(definition,anchor,$decl$declare amount_eligible boolean:=false; amount_applies boolean:=false;
 excluded_products constant uuid[]:=array[
  '1442e568-14c9-459d-b3c5-d4ef3fc5d537'::uuid, -- Salsa Don Vasco 500ml
  '2e0a065a-875f-4edf-b48e-8cfb1c1d8525'::uuid, -- Tostada Yaneth Doble
  '58952f37-ae1d-4a34-8585-d4f3e7193bd5'::uuid, -- Moderna Codo3 200g
  '908391bc-d26c-406b-b36a-886aa1f75aaf'::uuid, -- Sopa Moderna Lengua
  'b14965cd-b263-4843-bd52-7cbef0327f6d'::uuid, -- Sopa Moderna Macarron
  'b71dfadb-2941-4b01-810a-382d85a6a900'::uuid, -- Sopa Fideo #0 200g
  -- Exclusión permanente de la condición por importe, confirmada por el usuario.
  '7216362e-5613-4eb6-971b-1ba58fb1df81'::uuid, -- Pares De Copas
  -- Exclusiones provisionales de la condición por importe: pendientes de
  -- clasificación comercial por identificador. No afectan el mínimo ni la
  -- regla previa de fábrica. Levantarlas requiere revisión y cambio explícito.
  '2bc4687e-0569-44c6-a2d2-06ecbef7918f'::uuid, -- Ct072 Mayoreo
  '4f4608bd-4c65-44a0-b2bb-32e27c19d8f0'::uuid, -- Faja 001 Compresion
  '8ae4ec91-ceaf-476f-9ed4-195e5b20ac52'::uuid, -- G555 M
  'f8c78d6a-4304-477e-a089-7bcbfbdffcd4'::uuid, -- G556m
  '46b10ae7-55e1-4df1-88c2-30aafaab480a'::uuid, -- Mangas A010
  '1d32d519-3229-4fb9-947e-bb0244db8e1a'::uuid, -- MODELO ESPECIAL
  '99b46788-8f69-4fbe-a5c5-a0fd7292d22d'::uuid, -- Muestras
  '7e25f176-ea6c-4225-8814-cc72d2c673c2'::uuid, -- Panti Siza
  'd5d691c1-b831-4e80-9759-4de631ef07ad'::uuid, -- Pechera M023
  'eaf00b37-ca0f-4283-8896-791c792162d0'::uuid, -- T357top
  '24aed61d-bd84-4c5d-a033-b08bee583afe'::uuid, -- T358m S/C
  '9658d219-eb18-4c77-8e3a-4585fdf86a10'::uuid, -- Tt358s S/C
  'ac1cc836-0d70-4e0b-8be6-a22f29009371'::uuid, -- X389M
  'a436fc34-9e06-4c5c-83b4-6c6680021b9d'::uuid  -- X426s
 ]; benefit boolean:=false; rules$decl$);
 anchor:=' for i in select value from jsonb_array_elements(p_items) loop';
 if position(anchor in definition)=0 then raise exception 'SALE_QUOTE_ITEMS_ANCHOR'; end if;
 replacement:=$code$
 -- The existing validation runs before this calculation. Catalog prices, not
 -- negotiated or discounted prices, determine the merchandise subtotal.
 if p_brand='magenta-fitwear' and loc.currency='MXN' then
  select coalesce(sum(round(pv.price*(x->>'quantity')::numeric,2)),0)>1000
   into amount_eligible
   from jsonb_array_elements(p_items) x
   join pos_product_variants pv on pv.id=(x->>'variant_id')::uuid and pv.brand_slug=p_brand;
 end if;
 -- The subtotal above is unchanged: excluded merchandise still counts toward
 -- the threshold. A cart of excluded products keeps the previous quote mode.
 if amount_eligible then
  select exists(select 1 from jsonb_array_elements(p_items) x
   join pos_product_variants pv on pv.id=(x->>'variant_id')::uuid and pv.brand_slug=p_brand
   where not (pv.product_id=any(excluded_products)))
   into amount_applies;
 end if;
 for i in select value from jsonb_array_elements(p_items) loop$code$;
 definition:=replace(definition,anchor,replacement);
 anchor:=$old$if rules.wholesale_enabled and v.unit_code='piece' and qty<>trunc(qty) then$old$;
 if position(anchor in definition)=0 then raise exception 'SALE_QUOTE_PIECES_ANCHOR'; end if;
 definition:=replace(definition,anchor,$new$if (rules.wholesale_enabled or (amount_eligible and not (v.product_id=any(excluded_products)))) and v.unit_code='piece' and qty<>trunc(qty) then$new$);
 anchor:='  subtotal:=round(unit_price*qty,2);';
 if position(anchor in definition)=0 then raise exception 'SALE_QUOTE_PRICE_ANCHOR'; end if;
 replacement:=$code$
 -- Exact identities already documented in the POS catalog. Existing quantity
 -- and customer prices win when lower; the two factory conditions never add.
 if amount_eligible and v.unit_code='piece' and not (v.product_id=any(excluded_products)) then
  unit_price:=least(unit_price,greatest(v.price-case when v.product_id in
   ('4d1afc58-fd94-447c-8619-352969374124'::uuid,'22873a43-aee6-4313-b110-38262c80b907'::uuid)
   then 5 else 10 end,0));
 end if;
  subtotal:=round(unit_price*qty,2);$code$;
 definition:=replace(definition,anchor,replacement);
 -- A quote in per-piece mode records the factory saving as a discount instead
 -- of changing base prices. This also works when editable settings use another
 -- mode or wholesale is disabled.
 anchor:=$old$'pricing_mode',rules.pricing_mode$old$;
 if position(anchor in definition)=0 then raise exception 'SALE_QUOTE_LINE_MODE_ANCHOR'; end if;
 definition:=replace(definition,anchor,$new$'pricing_mode',case when amount_applies then 'per_piece_discount' else rules.pricing_mode end$new$);
 anchor:=$old$case when rules.pricing_mode='per_piece_discount' then round((v.price-unit_price)*qty,2) else 0 end$old$;
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>2 then raise exception 'SALE_QUOTE_TOTAL_MODE_ANCHOR'; end if;
 definition:=replace(definition,anchor,$new$case when amount_applies or rules.pricing_mode='per_piece_discount' then round((v.price-unit_price)*qty,2) else 0 end$new$);
 anchor:=$old$'pricing_mode',coalesce(rules.pricing_mode,'factory_price'),'wholesale_enabled',coalesce(rules.wholesale_enabled,false))$old$;
 if position(anchor in definition)=0 then raise exception 'SALE_QUOTE_RESULT_ANCHOR'; end if;
 definition:=replace(definition,anchor,$new$'pricing_mode',case when amount_applies then 'per_piece_discount' else coalesce(rules.pricing_mode,'factory_price') end,'wholesale_enabled',(coalesce(rules.wholesale_enabled,false) or amount_applies))||case when p_brand='magenta-fitwear' then jsonb_build_object('factory_discount_receipt',true) else '{}'::jsonb end$new$);
 execute definition;

 -- Order agreements retain their accepted quote and previous closing logic.
 select pg_get_functiondef('public.pos_complete_retail_sale_v1(text,uuid,uuid,uuid,uuid,jsonb,jsonb,text,uuid,uuid,uuid,uuid,uuid,uuid,jsonb)'::regprocedure) into original;
 definition:=replace(original,'public.pos_complete_retail_sale_v1(', 'public.pos_complete_retail_order_sale_v1(');
 if definition=original then raise exception 'ORDER_SALE_NAME_ANCHOR'; end if;
 execute definition;
 anchor:='q:=pos_retail_quote_customer_v1(p_brand_slug,p_location_id,p_items,p_customer_id);';
 if position(anchor in original)=0 then raise exception 'SALE_QUOTE_CALL_ANCHOR'; end if;
 definition:=replace(original,anchor,'q:=pos_retail_sale_quote_v1(p_brand_slug,p_location_id,p_items,p_customer_id);');
 execute definition;
 select pg_get_functiondef('public.pos_retail_order_action_v1(text,uuid,uuid,uuid,text,uuid,jsonb)'::regprocedure) into original;
 anchor:='sale:=pos_complete_retail_sale_v1(';
 if position(anchor in original)=0 then raise exception 'ORDER_SALE_CALL_ANCHOR'; end if;
 definition:=replace(original,anchor,'sale:=pos_complete_retail_order_sale_v1(');
 execute definition;
end $patch$;
revoke all on function public.pos_retail_sale_quote_v1(text,uuid,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.pos_retail_sale_quote_v1(text,uuid,jsonb,uuid) to service_role;
revoke all on function public.pos_complete_retail_order_sale_v1(text,uuid,uuid,uuid,uuid,jsonb,jsonb,text,uuid,uuid,uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.pos_complete_retail_order_sale_v1(text,uuid,uuid,uuid,uuid,jsonb,jsonb,text,uuid,uuid,uuid,uuid,uuid,uuid,jsonb) to service_role;
commit;
