-- This application is authorized only for magenta-preview-test. Do not apply
-- to any other project without separate authorization.
-- Return only existing, same-brand Storage paths for already eligible products.
create function public.brand_storefront_general_images_v1(
  p_brand_slug text, p_ids uuid[], p_media_base text
) returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare
  eligible jsonb;
  result jsonb;
begin
  if p_brand_slug is null or p_brand_slug !~ '^[a-z0-9-]+$'
    or p_ids is null or cardinality(p_ids) > 100
    or p_media_base is null or length(p_media_base) > 500
    or p_media_base !~ '^(https://[a-zA-Z0-9.-]+(:[0-9]+)?|http://(localhost|127[.]0[.]0[.]1)(:[0-9]+)?)/storage/v1/object/public/pos-products/$'
  then
    raise exception 'STOREFRONT_GENERAL_IMAGES_INVALID';
  end if;
  -- M4/M5 require a published, publicly available storefront as well as
  -- product eligibility. Do not expose media before that boundary is open.
  if public.brand_storefront_home_m3(p_brand_slug) is null then
    return '[]'::jsonb;
  end if;
  -- The existing public projection enforces store access, channel, publication,
  -- product and active-variant eligibility; it remains the authority here.
  eligible := public.brand_storefront_cards_m3(p_brand_slug,p_ids);
  select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'path',x.path)), '[]'::jsonb)
  into result
  from jsonb_array_elements(eligible) e
  join public.brands b on b.slug=p_brand_slug
  join public.pos_products p on p.id=(e->>'id')::uuid and p.brand_slug=b.slug and p.brand_id=b.id::text
  cross join lateral (select substr(p.image_url,length(p_media_base)+1) as path) x
  where p.image_url is not null and starts_with(p.image_url,p_media_base)
    and starts_with(x.path,p_brand_slug||'/')
    and x.path ~* '^[a-z0-9-]+/(web/)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|jpeg|png|webp)$'
    and exists(select 1 from storage.objects o join storage.buckets bucket on bucket.id=o.bucket_id
               where o.bucket_id='pos-products' and bucket.public is true and o.name=x.path);
  return result;
end $$;

revoke all on function public.brand_storefront_general_images_v1(text,uuid[],text) from public;
grant execute on function public.brand_storefront_general_images_v1(text,uuid[],text) to anon,authenticated,service_role;
