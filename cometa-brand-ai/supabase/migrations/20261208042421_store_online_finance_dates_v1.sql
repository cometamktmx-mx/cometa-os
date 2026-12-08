begin;
-- Independent calendar projection for ONLINE reporting. The caller authenticates
-- the operator and scopes the brand/location; this function is service-only.
-- Date and time-zone rules mirror pos_retail_report_v1, without its POS ledger
-- dependencies. No RLS, policies, table grants or existing functions change.
create function public.store_online_finance_dates_v1(
 p_brand text,p_from date,p_to date,p_location uuid default null
) returns jsonb language plpgsql stable security definer set search_path=public as $$
declare z text; start_at timestamptz; end_at timestamptz; report jsonb;
begin
 if p_from is null or p_to is null or p_to<p_from or p_to-p_from>366 then
  raise exception 'POS_REPORTS_INVALID_RANGE';
 end if;
 if (select count(distinct timezone) from public.pos_locations where brand_slug=p_brand and (p_location is null or id=p_location))>1 then
  raise exception 'POS_REPORTS_SELECT_LOCATION_TIMEZONE';
 end if;
 select min(timezone) into z from public.pos_locations where brand_slug=p_brand and (p_location is null or id=p_location);
 if z is null then raise exception 'POS_LOCATION_INVALID'; end if;
 if (select count(distinct currency) from public.pos_locations where brand_slug=p_brand and (p_location is null or id=p_location))>1 then
  raise exception 'POS_REPORTS_SELECT_LOCATION_TIMEZONE';
 end if;
 start_at:=p_from::timestamp at time zone z;
 end_at:=(p_to+1)::timestamp at time zone z;
 report:=public.store_online_finance_report_v1(p_brand,start_at,end_at,p_location);
 return report||jsonb_build_object('timezone',z,'from',start_at,'to',end_at);
end $$;
revoke all on function public.store_online_finance_dates_v1(text,date,date,uuid) from public,anon,authenticated;
grant execute on function public.store_online_finance_dates_v1(text,date,date,uuid) to service_role;
commit;
