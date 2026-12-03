begin;

-- No buyer account is created and no messages are sent by this migration.
create table public.store_newsletter_subscriptions (
  brand_id uuid not null references public.brands(id),
  email text not null check (length(email) between 3 and 254 and email = lower(btrim(email))),
  created_at timestamptz not null default now(),
  primary key (brand_id, email)
);
create table public.store_newsletter_consents (
  brand_id uuid not null,
  email text not null,
  policy_checksum text not null check (policy_checksum ~ '^[0-9a-f]{32}$'),
  consent_version integer not null check (consent_version=1),
  consent_text text not null check (consent_text='Acepto recibir novedades por correo y he leído el aviso de privacidad.'),
  consent_policy text not null check (length(consent_policy) between 1 and 5000),
  consented_at timestamptz not null default now(),
  primary key (brand_id, email, policy_checksum, consent_version),
  foreign key (brand_id,email) references public.store_newsletter_subscriptions(brand_id,email)
);
create table public.store_newsletter_throttle (
  subject_hash text not null check (subject_hash ~ '^[0-9a-f]{64}$'),
  hour_start timestamptz not null,
  attempts integer not null check (attempts between 1 and 5),
  primary key (subject_hash, hour_start)
);
create table public.store_newsletter_brand_throttle (
  brand_id uuid not null references public.brands(id),
  hour_start timestamptz not null,
  attempts integer not null check (attempts between 1 and 30),
  primary key (brand_id, hour_start)
);
create index store_newsletter_throttle_hour on public.store_newsletter_throttle(hour_start);
create index store_newsletter_brand_throttle_hour on public.store_newsletter_brand_throttle(hour_start);
alter table public.store_newsletter_subscriptions enable row level security;
alter table public.store_newsletter_consents enable row level security;
alter table public.store_newsletter_throttle enable row level security;
alter table public.store_newsletter_brand_throttle enable row level security;
revoke all on public.store_newsletter_subscriptions, public.store_newsletter_consents, public.store_newsletter_throttle, public.store_newsletter_brand_throttle from public, anon, authenticated, service_role;
grant select on public.store_newsletter_subscriptions, public.store_newsletter_consents to service_role;

create function public.store_newsletter_available_m11(p_brand text)
returns boolean language sql stable security definer set search_path=public,pg_temp as $$
  select exists (
    select 1 from public.brands b
    join public.brand_online_store_access a on a.brand_id=b.id and a.status='enabled'
    join public.brand_storefront_appearance app on app.brand_id=b.id and app.published is not null
    join public.store_settings settings on settings.brand_id=b.id
    where p_brand='magenta-preview' and b.slug=p_brand and b.status='active' and settings.document->>'status'='OPEN'
      and length(btrim(coalesce(settings.document->'policies'->>'privacy',''))) between 1 and 5000
      and exists (select 1 from jsonb_array_elements(app.published->'sections') s
        where s->>'kind'='newsletter' and s->'enabled'='true'::jsonb)
  );
$$;

create function public.store_newsletter_subscribe_m11(p_brand text,p_email text,p_policy text,p_subject_hash text,p_consent_text text)
returns text language plpgsql security definer set search_path=public,pg_temp as $$
declare v_brand uuid; v_policy text; v_attempts integer; v_hour timestamptz:=date_trunc('hour',now());
begin
  if p_consent_text is distinct from 'Acepto recibir novedades por correo y he leído el aviso de privacidad.' then raise exception 'NEWSLETTER_CONSENT_CHANGED'; end if;
  if p_brand is distinct from 'magenta-preview' or p_email is null or p_email <> lower(btrim(p_email)) or length(p_email)>254
    or p_email !~ '^[^[:space:]@]{1,64}@[^[:space:]@.]+(\.[^[:space:]@.]+)*\.test$'
    or p_subject_hash is null or p_subject_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'NEWSLETTER_INVALID';
  end if;
  if not public.store_newsletter_available_m11(p_brand) then raise exception 'NEWSLETTER_UNAVAILABLE'; end if;
  select b.id,s.document->'policies'->>'privacy' into v_brand,v_policy
    from public.brands b
    join public.store_settings s on s.brand_id=b.id
    join public.brand_storefront_appearance app on app.brand_id=b.id
    join public.brand_online_store_access access on access.brand_id=b.id
    where b.slug=p_brand and b.status='active' and access.status='enabled'
      and s.document->>'status'='OPEN' and app.published is not null
      and exists (select 1 from jsonb_array_elements(app.published->'sections') section
        where section->>'kind'='newsletter' and section->'enabled'='true'::jsonb)
    for share of b,s,app,access;
  if v_brand is null or p_policy is null or p_policy is distinct from v_policy then raise exception 'NEWSLETTER_POLICY_CHANGED'; end if;
  delete from public.store_newsletter_throttle where hour_start < v_hour - interval '48 hours';
  delete from public.store_newsletter_brand_throttle where hour_start < v_hour - interval '48 hours';
  insert into public.store_newsletter_brand_throttle(brand_id,hour_start,attempts) values(v_brand,v_hour,1)
    on conflict(brand_id,hour_start) do update set attempts=public.store_newsletter_brand_throttle.attempts+1
      where public.store_newsletter_brand_throttle.attempts < 30 returning attempts into v_attempts;
  if v_attempts is null then return 'rate_limited'; end if;
  v_attempts:=null;
  insert into public.store_newsletter_throttle(subject_hash,hour_start,attempts) values(p_subject_hash,v_hour,1)
    on conflict(subject_hash,hour_start) do update set attempts=public.store_newsletter_throttle.attempts+1
      where public.store_newsletter_throttle.attempts < 5 returning attempts into v_attempts;
  if v_attempts is null then return 'rate_limited'; end if;
  insert into public.store_newsletter_subscriptions(brand_id,email) values(v_brand,p_email)
    on conflict(brand_id,email) do nothing;
  insert into public.store_newsletter_consents(brand_id,email,policy_checksum,consent_version,consent_text,consent_policy)
    values(v_brand,p_email,md5(p_policy),1,p_consent_text,p_policy)
    on conflict(brand_id,email,policy_checksum,consent_version) do nothing;
  return 'saved';
end $$;

revoke all on function public.store_newsletter_available_m11(text), public.store_newsletter_subscribe_m11(text,text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.store_newsletter_available_m11(text), public.store_newsletter_subscribe_m11(text,text,text,text,text) to service_role;
commit;
