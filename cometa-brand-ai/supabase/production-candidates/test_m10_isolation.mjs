// Builds a synthetic database script only; never connects to Supabase.
// The two guards stripped below are deliberately retained in the candidate.
import {readFileSync,writeFileSync} from 'node:fs';
const original=readFileSync('docs/magenta-lanzamiento-preparado/rollback_m10_borrador.sql','utf8');
const names=['brand_storefront_cards_m3','brand_storefront_catalog_m4','brand_storefront_product_m5','brand_storefront_bag_validate_m5','store_cart_m6'];
const defs=names.map(n=>{const d=original.match(new RegExp('CREATE OR REPLACE FUNCTION public\\.'+n+'\\([\\s\\S]*?\\$function\\$;','g'));if(d?.length!==1)throw Error(n);return d[0];}).join('\n');
const candidate=readFileSync('supabase/production-candidates/20261210000000_storefront_location_isolated_review.sql','utf8')
 .replace("do $review$ begin raise exception 'M10_REVIEW_ONLY'; end $review$;",'-- stripped for synthetic database only')
 .replace(" or inet_server_addr() is distinct from '2600:1f16:1e8d:b801:a969:f5e2:5545:e365'::inet",'');
const guardedRollback=readFileSync('supabase/production-candidates/20261210000000_storefront_location_isolated_rollback_review.sql','utf8')
 .replace("do $review$ begin raise exception 'M10_ROLLBACK_REVIEW_ONLY'; end $review$;",'-- stripped for synthetic database only');
const rollback=guardedRollback.replaceAll(" or inet_server_addr() is distinct from '2600:1f16:1e8d:b801:a969:f5e2:5545:e365'::inet",'');
const setup=`
create role anon; create role authenticated; create role service_role;
alter default privileges in schema public grant execute on functions to anon,authenticated,service_role;
create table brands(id uuid primary key,slug text,status text);
create table store_settings(brand_id uuid primary key);
create table store_checkout_configuration(brand_id uuid,location_id uuid,currency text);
create table brand_online_store_access(brand_id uuid,status text);
create table pos_products(id uuid primary key,brand_id uuid,brand_slug text,name text,active boolean,sellable boolean,product_type text,inventory_mode text,created_at timestamptz,category_id uuid);
create table pos_product_sales_channels(product_id uuid,online_requested boolean);
create table pos_product_web_content(product_id uuid,brand_id uuid,published jsonb);
create table pos_product_variants(id uuid,product_id uuid,brand_slug text,active boolean,price numeric,name text,attributes jsonb);
create table pos_locations(id uuid,brand_slug text,currency text);
create table pos_inventory(variant_id uuid,brand_slug text,location_id uuid,quantity integer,reserved_quantity integer);
create table pos_categories(id uuid,brand_slug text,name text,active boolean);
create function brand_storefront_home_m3(text) returns jsonb language sql stable as $$ select '{"appearance":{"catalog":{}}}'::jsonb $$;
insert into brands values
 ('00000000-0000-0000-0000-000000000001','magenta-fitwear','active'),
 ('00000000-0000-0000-0000-000000000002','other-with','active'),
 ('00000000-0000-0000-0000-000000000003','other-without','active');
insert into store_settings select id from brands;
insert into brand_online_store_access select id,'enabled' from brands;
insert into pos_products select ('10000000-0000-0000-0000-'||right(id::text,12))::uuid,id,slug,slug,true,true,'physical','direct',now(),null from brands;
insert into pos_product_sales_channels select id,true from pos_products;
insert into pos_product_variants select ('20000000-0000-0000-0000-'||right(id::text,12))::uuid,id,brand_slug,true,75,'S','{"size":"S"}' from pos_products;
insert into pos_product_web_content select p.id,p.brand_id,jsonb_build_object('colors',jsonb_build_array(jsonb_build_object('id','c','name','C','variantIds',jsonb_build_array(v.id::text),'photos','[]'::jsonb)),'details','[]'::jsonb,'benefits','[]'::jsonb,'guide','{}'::jsonb,'wholesale',jsonb_build_object('enabled',false),'relatedIds','[]'::jsonb) from pos_products p join pos_product_variants v on v.product_id=p.id;
insert into pos_locations select ('30000000-0000-0000-0000-'||right(id::text,12))::uuid,slug,'MXN' from brands;
insert into pos_locations select ('40000000-0000-0000-0000-'||right(id::text,12))::uuid,slug,'MXN' from brands where slug<>'other-without';
insert into store_checkout_configuration select b.id,l.id,'MXN' from brands b join pos_locations l on l.brand_slug=b.slug and l.id::text like '4000%';
insert into pos_inventory select v.id,v.brand_slug,l.id,4,0 from pos_product_variants v join pos_locations l on l.brand_slug=v.brand_slug and l.id::text like '3000%';
`;
const grant=`
revoke all on function brand_storefront_cards_m3(text,uuid[]),store_cart_m6(text,jsonb),brand_storefront_catalog_m4(text,jsonb),brand_storefront_product_m5(text,uuid),brand_storefront_bag_validate_m5(text,uuid,uuid,integer) from public,anon,authenticated,service_role;
grant execute on function brand_storefront_cards_m3(text,uuid[]),store_cart_m6(text,jsonb) to service_role;
grant execute on function brand_storefront_catalog_m4(text,jsonb),brand_storefront_product_m5(text,uuid),brand_storefront_bag_validate_m5(text,uuid,uuid,integer) to anon,authenticated,service_role;
create table original_meta as select p.oid,p.proname,p.proowner,p.proacl,p.provolatile,p.prosecdef,p.proconfig,p.proargdefaults::text from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('${names.join("','")}');
create function snapshot(p_brand text) returns jsonb language plpgsql as $$
declare p uuid;v uuid;lines jsonb;begin
 select id into p from pos_products where brand_slug=p_brand; select id into v from pos_product_variants where product_id=p;
 lines:=jsonb_build_array(jsonb_build_object('productId',p,'variantId',v,'quantity',1));
 return jsonb_build_object('cards',brand_storefront_cards_m3(p_brand,array[p]),'catalog',brand_storefront_catalog_m4(p_brand,'{}'),'product',brand_storefront_product_m5(p_brand,p),'bag',brand_storefront_bag_validate_m5(p_brand,p,v,1),'cart',store_cart_m6(p_brand,lines));
end $$;
create table before_m10 as select slug,snapshot(slug) result from brands;
`;
const assertions=`
do $$ declare b record; current_result jsonb; begin
 for b in select * from before_m10 loop
  current_result:=snapshot(b.slug);
  if current_result is distinct from b.result then raise exception 'opt-out changed %',b.slug; end if;
 end loop;
 if exists(select 1 from original_meta m left join pg_proc p on p.oid=m.oid where p.oid is null or p.proname<>m.proname or p.proowner<>m.proowner or p.proacl is distinct from m.proacl or p.provolatile<>m.provolatile or p.prosecdef<>m.prosecdef or p.proconfig is distinct from m.proconfig or p.proargdefaults::text is distinct from m.proargdefaults) then raise exception 'function metadata changed';end if;
 if exists(select 1 from pg_proc p where (p.proname ~ '__(legacy|location)_v1$' or p.proname in ('store_web_location_m10','store_m10_scope_enabled_v1')) and (has_function_privilege('anon',p.oid,'execute') or has_function_privilege('authenticated',p.oid,'execute') or has_function_privilege('service_role',p.oid,'execute'))) then raise exception 'private routine accessible';end if;
end $$;
update store_settings set location_m10_enabled=true;
do $$ declare b record; v jsonb; begin
 for b in select * from before_m10 where slug<>'magenta-fitwear' loop if snapshot(b.slug) is distinct from b.result then raise exception 'other brand changed even with flag set: %',b.slug;end if;end loop;
 v:=snapshot('magenta-fitwear');
 if v->'cards'->0->>'soldOut'<>'true' or v->'product'->'product'->'variants'->0->>'available'<>'false' or v->'bag'<>'null'::jsonb or v->'cart'->'items'->0->>'available'<>'false' then raise exception 'Magenta did not use configured web location: %',v;end if;
end $$;
delete from store_checkout_configuration where brand_id=(select id from brands where slug='magenta-fitwear');
do $$ declare v jsonb:=snapshot('magenta-fitwear'); begin if v->'cards'->0->'soldOut'<>'null'::jsonb or v->'product'->'product'->'variants'->0->'available'<>'null'::jsonb or v->'cart'->'items'->0->'available'<>'null'::jsonb then raise exception 'missing location should be unknown';end if; end $$;
select 'PASS: five outputs, other brands with/without web location, default opt-out, explicit opt-in, nested dispatch, metadata and private ACL' as result;
select p.proname,md5(pg_get_functiondef(p.oid)) definition_hash,md5(p.prosrc) body_hash from pg_proc p where p.oid in (select oid from original_meta) order by p.proname;
`;
const afterRollback=`
do $$ declare b record; begin
 for b in select * from before_m10 loop if snapshot(b.slug) is distinct from b.result then raise exception 'rollback output changed %',b.slug;end if;end loop;
 if exists(select 1 from original_meta m left join pg_proc p on p.oid=m.oid where p.oid is null or p.proowner<>m.proowner or p.proacl is distinct from m.proacl or p.provolatile<>m.provolatile or p.prosecdef<>m.prosecdef or p.proconfig is distinct from m.proconfig or p.proargdefaults::text is distinct from m.proargdefaults) then raise exception 'rollback metadata changed';end if;
end $$;
select 'PASS: reversal restores five outputs and public OIDs/ACL/metadata; no columns, helper functions, grants or data removed' as result;
`;
const beforeRollback=setup+defs+grant+candidate+assertions+`
update store_settings set location_m10_enabled=false;
insert into store_checkout_configuration select b.id,l.id,'MXN' from brands b join pos_locations l on l.brand_slug=b.slug and l.id::text like '4000%' where b.slug='magenta-fitwear';
`;
writeFileSync('/private/tmp/m10-isolation-synthetic.sql',beforeRollback+rollback+afterRollback,{flag:'w'});
writeFileSync('/private/tmp/m10-isolation-before-rollback.sql',beforeRollback,{flag:'w'});
writeFileSync('/private/tmp/m10-isolation-rollback.sql',rollback.replace('commit;','select pg_sleep(3);\ncommit;'),{flag:'w'});
writeFileSync('/private/tmp/m10-isolation-wrong-target.sql',guardedRollback,{flag:'w'});
writeFileSync('/private/tmp/m10-isolation-after-rollback.sql',afterRollback,{flag:'w'});
