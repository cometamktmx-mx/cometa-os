-- Manual rollback only after exporting any required consents and confirming the
-- exact non-production project. This deletes newsletter subscriptions.
begin;
drop function if exists public.store_newsletter_subscribe_m11(text,text,text,text,text);
drop function if exists public.store_newsletter_available_m11(text);
drop table if exists public.store_newsletter_brand_throttle;
drop table if exists public.store_newsletter_throttle;
drop table if exists public.store_newsletter_consents;
drop table if exists public.store_newsletter_subscriptions;
commit;
