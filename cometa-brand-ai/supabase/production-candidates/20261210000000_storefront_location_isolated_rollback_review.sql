-- REVIEW ONLY: no execution without a separately approved, reconciled rollback plan.
-- Intentionally retains the new column and private routines: no data or later grants are dropped.
-- Disable/reconcile the Magenta flag first under separate approval. No CASCADE, no RLS changes.
begin;
do $review$ begin raise exception 'M10_ROLLBACK_REVIEW_ONLY'; end $review$;
do $target$ begin
 if current_user<>'postgres' or inet_server_addr() is distinct from '2600:1f16:1e8d:b801:a969:f5e2:5545:e365'::inet then raise exception 'M10_TARGET_NOT_CONFIRMED'; end if;
end $target$;
set local lock_timeout='3s';
lock table public.store_settings in access exclusive mode;
do $check$ declare r record; p pg_proc%rowtype; begin
 if current_user<>'postgres' or inet_server_addr() is distinct from '2600:1f16:1e8d:b801:a969:f5e2:5545:e365'::inet then raise exception 'M10_TARGET_NOT_CONFIRMED'; end if;
 if not exists(select 1 from pg_attribute where attrelid='public.store_settings'::regclass and attname='location_m10_enabled' and atttypid='boolean'::regtype and attnotnull and not attisdropped) then raise exception 'M10_FLAG_DEFINITION_CHANGED'; end if;
 if exists(select 1 from public.store_settings where location_m10_enabled is distinct from false) then raise exception 'M10_OPT_IN_STILL_ACTIVE'; end if;
 for r in select * from (values ('brand_storefront_cards_m3(text,uuid[])','3ae7b981e5e7384f7187190db0b2ed93','a85acb6ff9f0cbf323115961dccaab6f','{postgres=X/postgres,service_role=X/postgres}'),
('brand_storefront_catalog_m4(text,jsonb)','532908f7c604078b654eae401ef667b4','2feb9e80ebd6705b2b4759352f3de204','{postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
('brand_storefront_product_m5(text,uuid)','9f6e7a89a3aa0ed3d385f468cca55def','3c4647b6cd183445f6e00c42942945de','{postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
('brand_storefront_bag_validate_m5(text,uuid,uuid,integer)','4b29451f7a560e0bf4c9d898a706e8a5','31caa7814026d7072c189af40e3f9a0f','{postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
('store_cart_m6(text,jsonb)','6e9c0e9ac034fd72b52a8d723dce9d95','3f6f6eb648204832c63e9aa5306cfeff','{postgres=X/postgres,service_role=X/postgres}')) x(signature,wrapper_hash,original_hash,acl) loop
  select * into p from pg_proc where oid=to_regprocedure('public.'||r.signature);
  if not found or md5(pg_get_functiondef(p.oid)) is distinct from r.wrapper_hash or p.proacl::text is distinct from r.acl or pg_get_userbyid(p.proowner)<>'postgres' then raise exception 'M10_ROLLBACK_DEPENDENCY_CHANGED: %',r.signature;end if;
 end loop;
end $check$;
alter table public.store_settings add constraint store_settings_location_m10_disabled_after_rollback check (location_m10_enabled is false);
CREATE OR REPLACE FUNCTION public.brand_storefront_cards_m3(p_brand_slug text, p_ids uuid[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
 select coalesce(jsonb_agg(card order by card->>'id'),'[]'::jsonb) from (
 select jsonb_build_object('id',p.id,'name',p.name,
 'price',(select min(v.price) from pos_product_variants v where v.product_id=p.id and v.brand_slug=b.slug and v.active),
 'currency',(select case when count(distinct currency)=1 then min(currency) end from pos_locations where brand_slug=b.slug),
 'soldOut',not exists(select 1 from pos_inventory i join pos_product_variants v on v.id=i.variant_id where v.product_id=p.id and v.active and v.brand_slug=b.slug and i.brand_slug=b.slug and i.quantity-i.reserved_quantity>0),
 'image',(select photo->>'path' from jsonb_array_elements(w.published->'colors') col cross join lateral jsonb_array_elements(col->'photos') photo
 where photo->>'path' like b.slug||'/web/%' and exists(select 1 from pos_product_variants v where v.product_id=p.id and v.brand_slug=b.slug and v.active and col->'variantIds' ? v.id::text) limit 1)) card
 from brands b join brand_online_store_access a on a.brand_id=b.id and a.status='enabled'
 join pos_products p on p.brand_slug=b.slug and p.brand_id::text=b.id::text
 join pos_product_sales_channels ch on ch.product_id=p.id and ch.online_requested
 join pos_product_web_content w on w.product_id=p.id and w.brand_id=b.id and w.published is not null
 where b.slug=p_brand_slug and b.status='active' and p.active and p.sellable and p.product_type='physical' and p.inventory_mode='direct'
 and p.id=any(p_ids)
 and exists(select 1 from pos_product_variants v where v.product_id=p.id and v.brand_slug=b.slug and v.active)
 ) cards;
$function$;

CREATE OR REPLACE FUNCTION public.brand_storefront_catalog_m4(p_brand_slug text, p_query jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare home jsonb; cfg jsonb; ids uuid[]; eligible jsonb; result jsonb; page_number integer; per_page integer; sort_order text;
 search_text text; category text; filter_color text; filter_size text; price_min numeric; price_max numeric; only_available boolean;
begin
 home:=brand_storefront_home_m3(p_brand_slug);
 if home is null then return null; end if;
 if p_query is null or jsonb_typeof(p_query)<>'object' or octet_length(p_query::text)>4000 then raise exception 'CATALOG_QUERY_INVALID'; end if;
 cfg:=home->'appearance'->'catalog';
 per_page:=coalesce((cfg->>'perPage')::integer,24); if per_page not in (8,12,16,24,32,48) then per_page:=24; end if;
 page_number:=greatest(1,least(100000,coalesce((p_query->>'page')::integer,1)));
 sort_order:=coalesce(nullif(p_query->>'sort',''),cfg->>'sort','newest');
 if sort_order not in ('newest','price_asc','price_desc','name') then raise exception 'CATALOG_QUERY_INVALID'; end if;
 search_text:=left(btrim(coalesce(p_query->>'q','')),150); category:=coalesce(p_query->>'category','');
 filter_color:=left(coalesce(p_query->>'color',''),100); filter_size:=left(coalesce(p_query->>'size',''),100);
 price_min:=nullif(p_query->>'min','')::numeric; price_max:=nullif(p_query->>'max','')::numeric;
 only_available:=coalesce((p_query->>'available')::boolean,false);
 select array_agg(id) into ids from pos_products where brand_slug=p_brand_slug;
 -- The existing M3 projection is the eligibility authority, including A1/M1/M2.
 eligible:=brand_storefront_cards_m3(p_brand_slug,coalesce(ids,'{}'));
 with base as materialized (
  select p.id,p.name,p.created_at,p.category_id,c.name category_name,e->>'currency' currency,w.published,
  coalesce((select string_agg((d->>'title')||' '||(d->>'content'),' ') from jsonb_array_elements(w.published->'details') d where d->>'enabled'='true'),'') description
  from jsonb_array_elements(eligible) e join pos_products p on p.id=(e->>'id')::uuid and p.brand_slug=p_brand_slug
  join pos_product_web_content w on w.product_id=p.id
  left join pos_categories c on c.id=p.category_id and c.brand_slug=p_brand_slug and c.active
 ), variants as materialized (
  select b.id product_id,v.id,v.price,coalesce(nullif(v.attributes->>'size',''),v.attributes->>'talla','') size,
   col.value color,coalesce(col.value->>'name','') color_name,
   exists(select 1 from pos_inventory i where i.variant_id=v.id and i.brand_slug=p_brand_slug and i.quantity-i.reserved_quantity>0) available
  from base b join pos_product_variants v on v.product_id=b.id and v.brand_slug=p_brand_slug and v.active
  left join lateral jsonb_array_elements(b.published->'colors') col on col.value->'variantIds' ? v.id::text
 ), matched as materialized (
  select b.*, (select min(v.price) from variants v where v.product_id=b.id) min_price,
   (select max(v.price) from variants v where v.product_id=b.id) max_price,
   exists(select 1 from variants v where v.product_id=b.id and v.available) available
  from base b where (search_text='' or strpos(lower(b.name||' '||b.description),lower(search_text))>0)
   and (category='' or (b.category_name is not null and b.category_id::text=category))
   and exists(select 1 from variants v where v.product_id=b.id
    and (filter_color='' or lower(v.color_name)=lower(filter_color))
    and (filter_size='' or lower(v.size)=lower(filter_size))
    and (price_min is null or (b.currency is not null and v.price>=price_min))
    and (price_max is null or (b.currency is not null and v.price<=price_max))
    and (not only_available or v.available))
 ), ranked as (
  select m.*,row_number() over(order by
   case when sort_order='price_asc' and currency is not null then min_price end asc nulls last,
   case when sort_order='price_desc' and currency is not null then min_price end desc nulls last,
   case when sort_order='name' then lower(name) end asc,
   case when sort_order='newest' then created_at end desc,id) rank
  from matched m
 ), cards as (
  select rank,jsonb_build_object('id',b.id,'name',b.name,'min',b.min_price,'max',b.max_price,'currency',b.currency,'available',b.available,
   'colors',coalesce((select jsonb_agg(x.doc order by x.ordinal) from (
    select col.ordinality ordinal,jsonb_build_object('id',col.value->>'id','name',col.value->>'name','hex',col.value->>'hex','swatch',col.value->>'swatchPath',
     'photos',col.value->'photos','min',min(v.price),'max',max(v.price),'available',bool_or(v.available)) doc
    from jsonb_array_elements(b.published->'colors') with ordinality col
    join variants v on v.product_id=b.id and col.value->'variantIds' ? v.id::text
    group by col.ordinality,col.value
   ) x),'[]'::jsonb)) card
  from ranked b where rank>(page_number-1)*per_page and rank<=page_number*per_page
 )
 select jsonb_build_object('appearance',home->'appearance','products',coalesce((select jsonb_agg(card order by rank) from cards),'[]'::jsonb),
  'total',(select count(*) from matched),'page',page_number,'perPage',per_page,
  'categories',coalesce((select jsonb_agg(jsonb_build_object('value',category_id,'label',category_name,'count',n) order by category_name) from (select category_id,category_name,count(*) n from base where category_name is not null group by category_id,category_name) c),'[]'::jsonb),
  'colors',coalesce((select jsonb_agg(jsonb_build_object('value',name,'label',name,'count',n) order by name) from (select color_name name,count(distinct product_id) n from variants where color_name<>'' group by color_name) c),'[]'::jsonb),
  'sizes',coalesce((select jsonb_agg(jsonb_build_object('value',name,'label',name,'count',n) order by name) from (select size name,count(distinct product_id) n from variants where size<>'' group by size) c),'[]'::jsonb)
 ) into result;
 return result;
end $function$;

CREATE OR REPLACE FUNCTION public.brand_storefront_product_m5(p_brand_slug text, p_product uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare home jsonb; card jsonb; doc jsonb; variants jsonb; related jsonb; brand uuid;
begin
 home:=public.brand_storefront_home_m3(p_brand_slug);
 if home is null then return null; end if;
 card:=public.brand_storefront_cards_m3(p_brand_slug,array[p_product])->0;
 if card is null then return null; end if;
 select b.id,w.published into brand,doc from brands b join pos_product_web_content w on w.brand_id=b.id where b.slug=p_brand_slug and w.product_id=p_product;
 select coalesce(jsonb_agg(jsonb_build_object('id',v.id,'name',v.name,'price',v.price,
 'options',(select coalesce(jsonb_object_agg(key,value #>> '{}'),'{}') from jsonb_each(v.attributes) where jsonb_typeof(value) in ('string','number') and length(key)<=80 and length(value::text)<=160),
 'available',exists(select 1 from pos_inventory i join pos_locations l on l.id=i.location_id and l.brand_slug=p_brand_slug where i.variant_id=v.id and i.brand_slug=p_brand_slug and i.quantity-i.reserved_quantity>=1)) order by v.name,v.id),'[]') into variants
 from pos_product_variants v where v.product_id=p_product and v.brand_slug=p_brand_slug and v.active;
 related:=public.brand_storefront_cards_m3(p_brand_slug,array(select value::uuid from jsonb_array_elements_text(doc->'relatedIds') where value<>p_product::text));
 -- Disabled editorial content and stale variant references do not cross the public boundary.
 doc:=jsonb_build_object(
 'colors',(select coalesce(jsonb_agg(c || jsonb_build_object('variantIds',(select jsonb_agg(v->>'id') from jsonb_array_elements(variants) v where c->'variantIds' ? (v->>'id')))),'[]') from jsonb_array_elements(doc->'colors') c where exists(select 1 from jsonb_array_elements(variants) v where c->'variantIds' ? (v->>'id'))),
 'benefits',(select coalesce(jsonb_agg(x),'[]') from jsonb_array_elements(doc->'benefits') x where (x->>'enabled')::boolean),
 'details',(select coalesce(jsonb_agg(x),'[]') from jsonb_array_elements(doc->'details') x where (x->>'enabled')::boolean),
 'guide',doc->'guide','wholesale',case when (doc->'wholesale'->>'enabled')::boolean then doc->'wholesale' else '{"enabled":false,"title":"","content":""}'::jsonb end,
 'relatedIds',(select coalesce(jsonb_agg(x->>'id'),'[]') from jsonb_array_elements(related) x));
 return jsonb_build_object('appearance',home->'appearance','product',jsonb_build_object('id',p_product,'brandId',brand,'name',card->'name','currency',card->'currency','content',doc,'variants',variants,'related',related));
end $function$;

CREATE OR REPLACE FUNCTION public.brand_storefront_bag_validate_m5(p_brand_slug text, p_product uuid, p_variant uuid, p_quantity integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d jsonb; v jsonb;
begin
 if p_quantity is null or p_quantity<1 or p_quantity>99 then return null; end if;
 d:=public.brand_storefront_product_m5(p_brand_slug,p_product);
 if d is null or d->'product'->>'currency' is null then return null; end if;
 select x into v from jsonb_array_elements(d->'product'->'variants') x where x->>'id'=p_variant::text;
 if v is null or not exists(select 1 from pos_inventory i join pos_locations l on l.id=i.location_id and l.brand_slug=p_brand_slug where i.variant_id=p_variant and i.brand_slug=p_brand_slug and i.quantity-i.reserved_quantity>=p_quantity) then return null; end if;
 return jsonb_build_object('brandId',d->'product'->'brandId','productId',p_product,'variantId',p_variant,'quantity',p_quantity,'price',v->'price','currency',d->'product'->'currency');
end $function$;

CREATE OR REPLACE FUNCTION public.store_cart_m6(p_brand text, p_lines jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare home jsonb; c record; x jsonb; d jsonb; v jsonb; items jsonb:='[]'; subtotal bigint:=0; n integer; price bigint;
begin
 home:=brand_storefront_home_m3(p_brand);if home is null then raise exception 'STORE_UNAVAILABLE';end if;
 if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) not between 1 and 100 then raise exception 'STORE_CART_INVALID';end if;
 if (select count(distinct line.value->>'variantId') from jsonb_array_elements(p_lines) as line(value))<>jsonb_array_length(p_lines) then raise exception 'STORE_CART_INVALID';end if;
 select cfg.*,b.id bid into c from brands b left join store_checkout_configuration cfg on cfg.brand_id=b.id where b.slug=p_brand;
 for x in select value from jsonb_array_elements(p_lines) order by value->>'variantId' loop
  if (x->>'quantity') !~ '^[0-9]+$' then raise exception 'STORE_CART_INVALID';end if;
  n:=(x->>'quantity')::integer;if n not between 1 and 99 then raise exception 'STORE_CART_INVALID';end if;
  d:=brand_storefront_product_m5(p_brand,(x->>'productId')::uuid);
  select item into v from jsonb_array_elements(d->'product'->'variants') item where item->>'id'=x->>'variantId';
  if d is null or v is null then raise exception 'STORE_PRODUCT_UNAVAILABLE';end if;
  if d->'product'->>'currency' is null or d->'product'->>'currency' not in ('MXN','USD','EUR') then raise exception 'STORE_CURRENCY_UNSUPPORTED';end if;
  if c.currency is not null and c.currency<>d->'product'->>'currency' then raise exception 'STORE_CURRENCY_UNSUPPORTED';end if;
  price:=round((v->>'price')::numeric*100);subtotal:=subtotal+price*n;
  items:=items||jsonb_build_array(jsonb_build_object('productId',x->>'productId','variantId',x->>'variantId','quantity',n,'name',d->'product'->>'name','variantName',v->>'name','unitCents',price,'totalCents',price*n,'currency',d->'product'->>'currency','available',exists(select 1 from pos_inventory i join pos_locations l on l.id=i.location_id and l.brand_slug=p_brand where i.brand_slug=p_brand and i.variant_id=(x->>'variantId')::uuid and (c.location_id is null or i.location_id=c.location_id) and i.quantity-i.reserved_quantity>=n)));
 end loop;
 return jsonb_build_object('brandId',c.bid,'items',items,'subtotalCents',subtotal,'currency',items->0->>'currency','discountCents',case when c.brand_id is not null then 0 end,'configurationReady',c.brand_id is not null,'shippingCents',null,'totalCents',null);
end $function$;
do $check$ declare r record; p pg_proc%rowtype; begin
 for r in select * from (values ('brand_storefront_cards_m3(text,uuid[])','3ae7b981e5e7384f7187190db0b2ed93','a85acb6ff9f0cbf323115961dccaab6f','{postgres=X/postgres,service_role=X/postgres}'),
('brand_storefront_catalog_m4(text,jsonb)','532908f7c604078b654eae401ef667b4','2feb9e80ebd6705b2b4759352f3de204','{postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
('brand_storefront_product_m5(text,uuid)','9f6e7a89a3aa0ed3d385f468cca55def','3c4647b6cd183445f6e00c42942945de','{postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
('brand_storefront_bag_validate_m5(text,uuid,uuid,integer)','4b29451f7a560e0bf4c9d898a706e8a5','31caa7814026d7072c189af40e3f9a0f','{postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
('store_cart_m6(text,jsonb)','6e9c0e9ac034fd72b52a8d723dce9d95','3f6f6eb648204832c63e9aa5306cfeff','{postgres=X/postgres,service_role=X/postgres}')) x(signature,wrapper_hash,original_hash,acl) loop
  select * into p from pg_proc where oid=to_regprocedure('public.'||r.signature);
  if not found or md5(pg_get_functiondef(p.oid)) is distinct from r.original_hash or p.proacl::text is distinct from r.acl or pg_get_userbyid(p.proowner)<>'postgres' then raise exception 'M10_ROLLBACK_POSTCHECK_FAILED: %',r.signature;end if;
 end loop;
end $check$;
commit;
