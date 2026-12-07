-- Run ONLY in ephmrsjnpkcgddulvckj, after the two files have been uploaded and
-- independently verified. Every product/channel change below is rolled back.
-- Never fabricate Storage metadata or run this against production.
begin;
do $$
begin
  if (select count(*) from storage.objects where bucket_id='pos-products' and name in (
    'magenta-preview/web/e6ef8d9d-b123-495c-8031-0c33c16d2700/4d520f7c-f592-4f40-bfda-2517ac2c8f03.jpg',
    'magenta-preview/web/3ac0522a-cf4a-4297-a40b-93feda7a7125/f1aa070a-fa77-4cf0-b14b-e2d41e8c7743.jpg'
  )) <> 2 then raise exception 'Upload and verify both objects before this test'; end if;
  if (select count(*) from public.pos_products p join public.brands b on b.id::text=p.brand_id and b.slug=p.brand_slug
      where b.id='e3e98412-4ece-4cea-bd92-377ebc68a4e7' and b.slug='magenta-preview'
      and p.id in ('e6ef8d9d-b123-495c-8031-0c33c16d2700','3ac0522a-cf4a-4297-a40b-93feda7a7125')) <> 2
  then raise exception 'Unexpected sample or brand'; end if;
end $$;
update public.pos_products set image_url=case id
  when 'e6ef8d9d-b123-495c-8031-0c33c16d2700' then 'https://ephmrsjnpkcgddulvckj.supabase.co/storage/v1/object/public/pos-products/magenta-preview/web/e6ef8d9d-b123-495c-8031-0c33c16d2700/4d520f7c-f592-4f40-bfda-2517ac2c8f03.jpg'
  when '3ac0522a-cf4a-4297-a40b-93feda7a7125' then 'https://ephmrsjnpkcgddulvckj.supabase.co/storage/v1/object/public/pos-products/magenta-preview/web/3ac0522a-cf4a-4297-a40b-93feda7a7125/f1aa070a-fa77-4cf0-b14b-e2d41e8c7743.jpg'
  end
where brand_slug='magenta-preview' and id in ('e6ef8d9d-b123-495c-8031-0c33c16d2700','3ac0522a-cf4a-4297-a40b-93feda7a7125');
set local role anon;
do $$ declare result jsonb; begin
  result:=public.brand_storefront_general_images_v1('magenta-preview',array['e6ef8d9d-b123-495c-8031-0c33c16d2700'::uuid,'3ac0522a-cf4a-4297-a40b-93feda7a7125'::uuid],'https://ephmrsjnpkcgddulvckj.supabase.co/storage/v1/object/public/pos-products/');
  if jsonb_array_length(result)<>2
     or not result @> '[{"id":"e6ef8d9d-b123-495c-8031-0c33c16d2700","path":"magenta-preview/web/e6ef8d9d-b123-495c-8031-0c33c16d2700/4d520f7c-f592-4f40-bfda-2517ac2c8f03.jpg"}]'::jsonb
     or not result @> '[{"id":"3ac0522a-cf4a-4297-a40b-93feda7a7125","path":"magenta-preview/web/3ac0522a-cf4a-4297-a40b-93feda7a7125/f1aa070a-fa77-4cf0-b14b-e2d41e8c7743.jpg"}]'::jsonb
     or exists(select 1 from jsonb_array_elements(result) x where (select count(*) from jsonb_object_keys(x))<>2)
  then raise exception 'Positive projection or fields mismatch'; end if;
  if public.brand_storefront_general_images_v1('magenta-fitwear',array['e6ef8d9d-b123-495c-8031-0c33c16d2700'::uuid],'https://ephmrsjnpkcgddulvckj.supabase.co/storage/v1/object/public/pos-products/')<>'[]'::jsonb then raise exception 'Cross-brand disclosure'; end if;
  if public.brand_storefront_general_images_v1('magenta-preview',array['e6ef8d9d-b123-495c-8031-0c33c16d2700'::uuid],'https://other.example/storage/v1/object/public/pos-products/')<>'[]'::jsonb then raise exception 'Foreign origin disclosed'; end if;
end $$;
reset role;
-- The positive assertion above ensures the empty-result checks below are not vacuous.
update public.pos_product_sales_channels set online_requested=false where product_id='e6ef8d9d-b123-495c-8031-0c33c16d2700';
set local role anon;
do $$ begin
  if public.brand_storefront_general_images_v1('magenta-preview',array['e6ef8d9d-b123-495c-8031-0c33c16d2700'::uuid],'https://ephmrsjnpkcgddulvckj.supabase.co/storage/v1/object/public/pos-products/')<>'[]'::jsonb then raise exception 'Offline product disclosed'; end if;
end $$;
reset role;
update public.pos_product_sales_channels set online_requested=true where product_id='e6ef8d9d-b123-495c-8031-0c33c16d2700';
update public.pos_product_web_content set published=null,published_revision=null,published_at=null where product_id='e6ef8d9d-b123-495c-8031-0c33c16d2700';
set local role anon;
do $$ begin
  if public.brand_storefront_general_images_v1('magenta-preview',array['e6ef8d9d-b123-495c-8031-0c33c16d2700'::uuid],'https://ephmrsjnpkcgddulvckj.supabase.co/storage/v1/object/public/pos-products/')<>'[]'::jsonb then raise exception 'Unpublished product disclosed'; end if;
end $$;
rollback;
