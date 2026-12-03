-- Run only in Supabase SQL editor for project ephmrsjnpkcgddulvckj.
-- The dashboard project identity MUST be checked separately: this SQL guard is
-- necessary but does not cryptographically identify a Supabase project.
-- All fixtures and DDL are inside one transaction and the final ROLLBACK.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '30s';
do $$
begin
 if current_database() <> 'postgres' or current_user <> 'postgres'
    or (select count(*) from public.brands) <> 1
    or (select count(*) from public.brands where slug='magenta-preview') <> 1
    or exists(select 1 from public.brands where slug in ('magenta-fitwear','magenta-fit-wear')) then
   raise exception 'TEST_PROJECT_GUARD_FAILED';
 end if;
 if to_regprocedure('public.store_web_location_m10(text)') is not null then
   raise exception 'M10_ALREADY_INSTALLED_STOP';
 end if;
end $$;

-- Returns only the location designated by the store checkout configuration, never a fallback.
-- Kept internal; public projections expose only availability, not a location identifier or stock count.
create function public.store_web_location_m10(p_brand_slug text) returns uuid
language sql stable security definer set search_path=public as $$
 select l.id from brands b
 join store_checkout_configuration c on c.brand_id=b.id
 join pos_locations l on l.id=c.location_id and l.brand_slug=b.slug
 where b.slug=p_brand_slug
$$;
revoke all on function public.store_web_location_m10(text) from public,anon,authenticated,service_role;

create or replace function public.brand_storefront_cards_m3(p_brand_slug text,p_ids uuid[]) returns jsonb
language sql stable security definer set search_path=public as $$
 select coalesce(jsonb_agg(card order by card->>'id'),'[]'::jsonb) from (
 select jsonb_build_object('id',p.id,'name',p.name,
 'price',(select min(v.price) from pos_product_variants v where v.product_id=p.id and v.brand_slug=b.slug and v.active),
 'currency',(select case when count(distinct currency)=1 then min(currency) end from pos_locations where brand_slug=b.slug),
 'soldOut',case when public.store_web_location_m10(p_brand_slug) is null then null else not exists(select 1 from pos_inventory i join pos_product_variants v on v.id=i.variant_id where v.product_id=p.id and v.active and v.brand_slug=b.slug and i.brand_slug=b.slug and i.location_id=public.store_web_location_m10(p_brand_slug) and i.quantity-i.reserved_quantity>0) end,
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
$$;

create or replace function public.brand_storefront_catalog_m4(p_brand_slug text,p_query jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path=public as $$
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
   case when public.store_web_location_m10(p_brand_slug) is null then null else exists(select 1 from pos_inventory i where i.variant_id=v.id and i.brand_slug=p_brand_slug and i.location_id=public.store_web_location_m10(p_brand_slug) and i.quantity-i.reserved_quantity>0) end available
  from base b join pos_product_variants v on v.product_id=b.id and v.brand_slug=p_brand_slug and v.active
  left join lateral jsonb_array_elements(b.published->'colors') col on col.value->'variantIds' ? v.id::text
 ), matched as materialized (
  select b.*, (select min(v.price) from variants v where v.product_id=b.id) min_price,
   (select max(v.price) from variants v where v.product_id=b.id) max_price,
   case when public.store_web_location_m10(p_brand_slug) is null then null else exists(select 1 from variants v where v.product_id=b.id and v.available) end available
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
end $$;

create or replace function public.brand_storefront_product_m5(p_brand_slug text,p_product uuid) returns jsonb
language plpgsql stable security definer set search_path=public as $$
declare home jsonb; card jsonb; doc jsonb; variants jsonb; related jsonb; brand uuid;
begin
 home:=public.brand_storefront_home_m3(p_brand_slug);
 if home is null then return null; end if;
 card:=public.brand_storefront_cards_m3(p_brand_slug,array[p_product])->0;
 if card is null then return null; end if;
 select b.id,w.published into brand,doc from brands b join pos_product_web_content w on w.brand_id=b.id where b.slug=p_brand_slug and w.product_id=p_product;
 select coalesce(jsonb_agg(jsonb_build_object('id',v.id,'name',v.name,'price',v.price,
 'options',(select coalesce(jsonb_object_agg(key,value #>> '{}'),'{}') from jsonb_each(v.attributes) where jsonb_typeof(value) in ('string','number') and length(key)<=80 and length(value::text)<=160),
 'available',case when public.store_web_location_m10(p_brand_slug) is null then null else exists(select 1 from pos_inventory i join pos_locations l on l.id=i.location_id and l.brand_slug=p_brand_slug where i.variant_id=v.id and i.brand_slug=p_brand_slug and i.location_id=public.store_web_location_m10(p_brand_slug) and i.quantity-i.reserved_quantity>=1) end) order by v.name,v.id),'[]') into variants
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
end $$;

create or replace function public.brand_storefront_bag_validate_m5(p_brand_slug text,p_product uuid,p_variant uuid,p_quantity integer) returns jsonb
language plpgsql stable security definer set search_path=public as $$
declare d jsonb; v jsonb;
begin
 if p_quantity is null or p_quantity<1 or p_quantity>99 then return null; end if;
 d:=public.brand_storefront_product_m5(p_brand_slug,p_product);
 if d is null or d->'product'->>'currency' is null then return null; end if;
 select x into v from jsonb_array_elements(d->'product'->'variants') x where x->>'id'=p_variant::text;
 if v is null or not exists(select 1 from pos_inventory i join pos_locations l on l.id=i.location_id and l.brand_slug=p_brand_slug where i.variant_id=p_variant and i.brand_slug=p_brand_slug and i.location_id=public.store_web_location_m10(p_brand_slug) and i.quantity-i.reserved_quantity>=p_quantity) then return null; end if;
 return jsonb_build_object('brandId',d->'product'->'brandId','productId',p_product,'variantId',p_variant,'quantity',p_quantity,'price',v->'price','currency',d->'product'->'currency');
end $$;

create or replace function public.store_cart_m6(p_brand text,p_lines jsonb) returns jsonb
language plpgsql stable security definer set search_path=public as $$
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
  items:=items||jsonb_build_array(jsonb_build_object('productId',x->>'productId','variantId',x->>'variantId','quantity',n,'name',d->'product'->>'name','variantName',v->>'name','unitCents',price,'totalCents',price*n,'currency',d->'product'->>'currency','available',case when public.store_web_location_m10(p_brand) is null then null else exists(select 1 from pos_inventory i join pos_locations l on l.id=i.location_id and l.brand_slug=p_brand where i.brand_slug=p_brand and i.variant_id=(x->>'variantId')::uuid and i.location_id=public.store_web_location_m10(p_brand) and i.quantity-i.reserved_quantity>=n) end));
 end loop;
 return jsonb_build_object('brandId',c.bid,'items',items,'subtotalCents',subtotal,'currency',items->0->>'currency','discountCents',case when c.brand_id is not null then 0 end,'configurationReady',public.store_web_location_m10(p_brand) is not null,'shippingCents',null,'totalCents',null);
end $$;

-- Synthetic fixture only. These writes and all M10 DDL run inside a transaction
-- that is unconditionally rolled back. Never run on a production project.
set local session_replication_role = replica;
do $$
declare
  b uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); product uuid:=gen_random_uuid();
  web_location uuid:=gen_random_uuid(); other_location uuid:=gen_random_uuid();
  rosa uuid:=gen_random_uuid(); negro uuid:=gen_random_uuid();
  slug text:='m10-fixture-'||replace(gen_random_uuid()::text,'-','');
  doc jsonb; appearance jsonb; r jsonb; d jsonb; q jsonb; item jsonb;
begin
 insert into brands(id,slug,name,status) values(b,slug,'M10 synthetic fixture','active');
 insert into brand_online_store_access(brand_id,status,revision,updated_by) values(b,'enabled',1,actor);
 insert into pos_locations(id,brand_id,brand_slug,name,code,currency,prices_include_tax)
 values(web_location,b::text,slug,'M10 Web','M10WEB','MXN',false),(other_location,b::text,slug,'M10 Other','M10OTHER','MXN',false);
 insert into pos_products(id,brand_id,brand_slug,name,sellable) values(product,b::text,slug,'M10 synthetic product',true);
 insert into pos_product_variants(id,brand_id,brand_slug,product_id,name,price,attributes,active,variant_signature)
 values(rosa,b::text,slug,product,'Rosa M',120,'{"color":"Rosa","size":"M"}',true,'m10-rosa'),(negro,b::text,slug,product,'Negro S',130,'{"color":"Negro","size":"S"}',true,'m10-negro');
 insert into pos_inventory(brand_id,brand_slug,location_id,variant_id,quantity,reserved_quantity)
 values(b::text,slug,web_location,rosa,0,0),(b::text,slug,other_location,rosa,5,0),(b::text,slug,web_location,negro,1,1);
 insert into pos_product_sales_channels(product_id,physical_requested,online_requested,revision,updated_by) values(product,true,true,1,actor);
 doc:=jsonb_build_object('colors',jsonb_build_array(
   jsonb_build_object('id','rosa','name','Rosa','variantIds',jsonb_build_array(rosa::text),'hex','#bb397d','swatchPath','','photos','[]'::jsonb),
   jsonb_build_object('id','negro','name','Negro','variantIds',jsonb_build_array(negro::text),'hex','#111111','swatchPath','','photos','[]'::jsonb)),
   'benefits','[]'::jsonb,'details','[]'::jsonb,'guide',jsonb_build_object('content','','columns','[]'::jsonb,'rows','[]'::jsonb,'imagePath',''),
   'relatedIds','[]'::jsonb,'wholesale',jsonb_build_object('enabled',false,'title','','content',''));
 insert into pos_product_web_content(product_id,brand_id,revision,draft,published,published_revision,updated_by,published_at) values(product,b,1,doc,doc,1,actor,now());
 appearance:=jsonb_build_object('sections','[]'::jsonb,'catalog',jsonb_build_object('perPage',24,'sort','newest'));
 insert into brand_storefront_appearance(brand_id,revision,draft,published,published_revision,updated_by,published_at) values(b,1,appearance,appearance,1,actor,now());
 r:=brand_storefront_catalog_m4(slug,'{}');
 if jsonb_array_length(r->'products')<>1 then raise exception 'fixture catalog was not eligible: %',r;end if;
 d:=brand_storefront_product_m5(slug,product);
 if (r->'products'->0->'available') is distinct from 'null'::jsonb or (d->'product'->'variants'->0->'available') is distinct from 'null'::jsonb then raise exception 'unconfigured availability must be null';end if;
 if brand_storefront_bag_validate_m5(slug,product,rosa,1) is not null then raise exception 'unconfigured bag validation must fail';end if;
 q:=store_cart_m6(slug,jsonb_build_array(jsonb_build_object('productId',product,'variantId',rosa,'quantity',1)));
 if q->'configurationReady' is distinct from 'false'::jsonb or q->'items'->0->'available' is distinct from 'null'::jsonb then raise exception 'unconfigured cart must be unknown: %',q;end if;
 insert into store_checkout_configuration(brand_id,location_id,pricing_policy,currency,stripe_account_ref,reviewed_at,reviewed_by) values(b,web_location,'RETAIL_GROSS','MXN','M10_FIXTURE',now(),actor);
 r:=brand_storefront_catalog_m4(slug,'{}');d:=brand_storefront_product_m5(slug,product);
 select v into item from jsonb_array_elements(d->'product'->'variants') v where v->>'id'=rosa::text;
 q:=store_cart_m6(slug,jsonb_build_array(jsonb_build_object('productId',product,'variantId',rosa,'quantity',1)));
 if r->'products'->0->'available' is distinct from 'false'::jsonb or item->'available' is distinct from 'false'::jsonb or q->'items'->0->'available' is distinct from 'false'::jsonb or brand_storefront_bag_validate_m5(slug,product,rosa,1) is not null then raise exception 'another branch/reservations falsely marked available';end if;
 update pos_inventory set quantity=2,reserved_quantity=1 where location_id=web_location and variant_id=rosa and brand_slug=slug;
 r:=brand_storefront_catalog_m4(slug,'{"color":"Rosa","size":"M","available":true}');
 if (r->>'total')::int<>1 then raise exception 'available Rosa M omitted from catalog';end if;
 r:=brand_storefront_catalog_m4(slug,'{"color":"Negro","available":true}');
 if (r->>'total')::int<>0 then raise exception 'reserved Negro incorrectly available';end if;
 d:=brand_storefront_product_m5(slug,product); select v into item from jsonb_array_elements(d->'product'->'variants') v where v->>'id'=rosa::text;
 if item->'available' is distinct from 'true'::jsonb or brand_storefront_bag_validate_m5(slug,product,rosa,1) is null or brand_storefront_bag_validate_m5(slug,product,rosa,2) is not null then raise exception 'quantity/reservation mismatch';end if;
 q:=store_cart_m6(slug,jsonb_build_array(jsonb_build_object('productId',product,'variantId',rosa,'quantity',2)));
 if q->'items'->0->'available' is distinct from 'false'::jsonb then raise exception 'cart did not check requested quantity';end if;
 if has_function_privilege('anon','public.store_web_location_m10(text)','execute') or has_function_privilege('authenticated','public.store_web_location_m10(text)','execute') or has_function_privilege('service_role','public.store_web_location_m10(text)','execute') then raise exception 'helper permissions widened';end if;
 if not has_function_privilege('anon','public.brand_storefront_catalog_m4(text,jsonb)','execute') or not has_function_privilege('authenticated','public.brand_storefront_product_m5(text,uuid)','execute') or not has_function_privilege('anon','public.brand_storefront_bag_validate_m5(text,uuid,uuid,integer)','execute') or has_function_privilege('anon','public.store_cart_m6(text,jsonb)','execute') or not has_function_privilege('service_role','public.store_cart_m6(text,jsonb)','execute') or has_function_privilege('anon','public.brand_storefront_cards_m3(text,uuid[])','execute') then raise exception 'RPC grants changed';end if;
 raise notice 'PASS M10 synthetic fixture: null, branches, reservations, colors, sizes, quantities, helper permissions';
end $$;
rollback;

select 'PASS M10 synthetic fixture; transaction rolled back' as result;
