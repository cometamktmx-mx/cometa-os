-- Applies exclusively to the authorized magenta-preview-test project.
-- Return published editorial order only within the M5 eligible projection.
create function public.brand_storefront_related_order_v1(p_brand_slug text, p_product uuid)
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare projection jsonb; published jsonb; result jsonb;
begin
  projection := public.brand_storefront_product_m5(p_brand_slug,p_product);
  if projection is null then return null; end if;
  select w.published into published
  from public.brands b
  join public.pos_products p on p.brand_id::text=b.id::text and p.brand_slug=b.slug
  join public.pos_product_web_content w on w.product_id=p.id and w.brand_id=b.id
  where b.slug=p_brand_slug and p.id=p_product and w.published is not null;
  if published is null then return null; end if;
  select coalesce(jsonb_agg(to_jsonb(item.value) order by item.ordinality),'[]'::jsonb) into result
  from jsonb_array_elements_text(published->'relatedIds') with ordinality item(value,ordinality)
  where item.value <> p_product::text
    and exists (select 1 from jsonb_array_elements(projection->'product'->'related') eligible
                where eligible->>'id'=item.value);
  return result;
end $$;
revoke all on function public.brand_storefront_related_order_v1(text,uuid) from public;
grant execute on function public.brand_storefront_related_order_v1(text,uuid) to anon,authenticated,service_role;
