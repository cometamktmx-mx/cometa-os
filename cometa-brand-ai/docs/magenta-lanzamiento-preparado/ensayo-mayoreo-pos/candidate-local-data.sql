insert into public.pos_retail_rules(brand_slug,wholesale_enabled,minimum_pieces,grouping,combine_variants,pricing_mode,per_piece_discount,product_discounts)
 values ('fixture-a',true,50,'product',true,'per_piece_discount',10,'{"20000000-0000-4000-8000-000000000002":5}'::jsonb),
        ('fixture-b',true,5,'product',true,'per_piece_discount',3,'{}'::jsonb);
insert into public.pos_customer_factory_benefits(customer_id,brand_slug,enabled,updated_by,staff_id)
 values ('40000000-0000-4000-8000-000000000001','fixture-a',true,'50000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001');
do $$begin
 if md5(pg_get_functiondef('public.pos_require_retail_profile_v1(text)'::regprocedure)) <> '41d9d702ba6159ce8f61a120b01f5330' then raise exception 'profile function differs from production metadata';end if;
 if exists(select 1 from pg_class where oid in ('public.pos_retail_rules'::regclass,'public.pos_factory_prices'::regclass,'public.pos_customer_factory_benefits'::regclass) and not relrowsecurity)
   or exists(select 1 from pg_policy where polrelid in ('public.pos_retail_rules'::regclass,'public.pos_factory_prices'::regclass,'public.pos_customer_factory_benefits'::regclass))
   or has_table_privilege('anon','public.pos_retail_rules','select')
   or has_table_privilege('authenticated','public.pos_customer_factory_benefits','select')
   or has_function_privilege('anon','public.pos_retail_quote_v1(text,uuid,jsonb)','execute')
   or not has_function_privilege('service_role','public.pos_retail_quote_v1(text,uuid,jsonb)','execute') then raise exception 'unexpected ACL or RLS';end if;
end$$;
