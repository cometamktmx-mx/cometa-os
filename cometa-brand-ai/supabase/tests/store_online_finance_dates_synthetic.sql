create role anon; create role authenticated; create role service_role;
create table public.pos_locations(id uuid primary key,brand_slug text not null,timezone text,currency text);
create function public.store_online_finance_report_v1(text,timestamptz,timestamptz,uuid) returns jsonb language sql stable as $$
 select jsonb_build_object('channel','ONLINE','asOf','2026-01-01T00:00:00Z','orders','[]'::jsonb,'confirmedRefunds','[]'::jsonb,'brand',$1,'location',$4)
$$;
insert into public.pos_locations values
 ('00000000-0000-4000-8000-000000000001','alpha','America/New_York','USD'),
 ('00000000-0000-4000-8000-000000000002','alpha','America/Mexico_City','MXN'),
 ('00000000-0000-4000-8000-000000000003','beta','America/Mexico_City','MXN'),
 ('00000000-0000-4000-8000-000000000004','mixed-currency','America/Mexico_City','USD'),
 ('00000000-0000-4000-8000-000000000005','mixed-currency','America/Mexico_City','MXN');
\i /migration/20261208042421_store_online_finance_dates_v1.sql
DO $$ declare r jsonb; begin
 r:=public.store_online_finance_dates_v1('alpha','2026-03-08','2026-03-08','00000000-0000-4000-8000-000000000001');
 if (r->>'from')::timestamptz<>'2026-03-08 05:00:00+00'::timestamptz or (r->>'to')::timestamptz<>'2026-03-09 04:00:00+00'::timestamptz or r->>'timezone'<>'America/New_York' then raise exception 'DST boundary incorrect'; end if;
 r:=public.store_online_finance_dates_v1('beta','2026-03-08','2026-03-08',null);
 if (r->>'from')::timestamptz<>'2026-03-08 06:00:00+00'::timestamptz or (r->>'to')::timestamptz<>'2026-03-09 06:00:00+00'::timestamptz or r->>'brand'<>'beta' then raise exception 'MX boundary or brand incorrect'; end if;
 begin perform public.store_online_finance_dates_v1('alpha','2026-03-08','2026-03-08',null); raise exception 'mixed timezone accepted'; exception when raise_exception then if sqlerrm<>'POS_REPORTS_SELECT_LOCATION_TIMEZONE' then raise; end if; end;
 begin perform public.store_online_finance_dates_v1('mixed-currency','2026-03-08','2026-03-08',null); raise exception 'mixed currency accepted'; exception when raise_exception then if sqlerrm<>'POS_REPORTS_SELECT_LOCATION_TIMEZONE' then raise; end if; end;
 begin perform public.store_online_finance_dates_v1('beta','2026-03-08','2026-03-08','00000000-0000-4000-8000-000000000001'); raise exception 'foreign location accepted'; exception when raise_exception then if sqlerrm<>'POS_LOCATION_INVALID' then raise; end if; end;
 begin perform public.store_online_finance_dates_v1('beta','2026-03-09','2026-03-08',null); raise exception 'inverted range accepted'; exception when raise_exception then if sqlerrm<>'POS_REPORTS_INVALID_RANGE' then raise; end if; end;
 begin perform public.store_online_finance_dates_v1('beta','2024-01-01','2026-03-08',null); raise exception 'large range accepted'; exception when raise_exception then if sqlerrm<>'POS_REPORTS_INVALID_RANGE' then raise; end if; end;
 if has_function_privilege('anon','public.store_online_finance_dates_v1(text,date,date,uuid)','execute') or has_function_privilege('authenticated','public.store_online_finance_dates_v1(text,date,date,uuid)','execute') or not has_function_privilege('service_role','public.store_online_finance_dates_v1(text,date,date,uuid)','execute') then raise exception 'ACL incorrect'; end if;
end $$;
select 'PASS date boundaries, DST, brand/location, timezone/currency, range and ACL' as result;
