begin;

-- Additive only: keep existing RLS and table privileges unchanged. Each key is
-- a Stripe refund ID; values are provider-confirmed observations, not commands.
alter table public.store_orders
  add column finance_refunds_v1 jsonb not null default '{}'::jsonb
  check (jsonb_typeof(finance_refunds_v1) = 'object');
alter table public.store_payment_events
  add column finance_refund_payload_v1 jsonb;

-- This RPC records a *verified* Stripe event only. It neither issues a refund
-- nor changes the order, cash sessions, stock or inventory effects. The caller
-- must verify webhook signature/mode and resolve the connected account.
create function public.store_record_stripe_refund_v1(
  p_brand text, p_order uuid, p_event text, p_event_created bigint,
  p_account text, p_intent text, p_refund text, p_status text,
  p_amount bigint, p_currency text
) returns jsonb
language plpgsql security definer set search_path=public as $$
declare
  o store_orders%rowtype; prev jsonb; current_status text; old_created bigint;
  result_status text; committed numeric; existing store_payment_events%rowtype; payload jsonb;
  confirmed_at bigint;
begin
  if p_brand is null or p_order is null
    or coalesce(p_event,'') !~ '^evt_[A-Za-z0-9]+$'
    or coalesce(p_refund,'') !~ '^re_[A-Za-z0-9]+$'
    or coalesce(p_account,'') !~ '^acct_[A-Za-z0-9]+$'
    or coalesce(p_intent,'') !~ '^pi_[A-Za-z0-9]+$'
    or p_event_created is null or p_event_created <= 0
    or p_status is null or p_status not in ('pending','requires_action','succeeded','failed','canceled')
    or p_amount is null or p_amount <= 0
    or p_currency is null or p_currency !~ '^[A-Za-z]{3}$'
  then raise exception 'STORE_REFUND_INVALID'; end if;

  select s.* into o from store_orders s join brands b on b.id=s.brand_id
    where s.id=p_order and b.slug=p_brand for update of s;
  if not found then raise exception 'STORE_ORDER_NOT_FOUND'; end if;
  if o.payment_method <> 'STRIPE' or o.status not in ('PAID','PAYMENT_REVIEW')
    or o.stripe_account_ref is distinct from p_account
    or o.payment_intent_id is distinct from p_intent
    or o.currency is distinct from upper(p_currency)
    or p_amount > o.total_cents
  then raise exception 'STORE_REFUND_MISMATCH'; end if;

  payload:=jsonb_build_object('orderId',p_order,'eventCreated',p_event_created,
    'account',p_account,'intent',p_intent,'refundId',p_refund,'status',p_status,
    'amountCents',p_amount,'currency',upper(p_currency));
  select * into existing from store_payment_events where event_id=p_event;
  if found then
    if existing.order_id<>o.id or existing.kind<>'REFUND'
      or existing.finance_refund_payload_v1 is distinct from payload then
      raise exception 'STORE_REFUND_EVENT_CONFLICT';
    end if;
    return jsonb_build_object('recorded',false);
  end if;

  prev:=o.finance_refunds_v1->p_refund;
  if prev is null and (select count(*) from jsonb_object_keys(o.finance_refunds_v1))>=100 then
    raise exception 'STORE_REFUND_RECONCILIATION_REQUIRED';
  end if;
  if prev is not null and (
    (prev->>'amountCents')::bigint is distinct from p_amount
    or prev->>'currency' is distinct from upper(p_currency)
  ) then raise exception 'STORE_REFUND_MISMATCH'; end if;
  old_created:=coalesce((prev->>'eventCreated')::bigint,0);
  current_status:=prev->>'status';
  if p_event_created > old_created then
    result_status:=p_status;
  elsif p_event_created = old_created and current_status is distinct from p_status then
    -- Stripe timestamps have second resolution; equal-time conflicting states
    -- are ambiguous and must not be represented as a confirmed refund.
    result_status:='reconcile';
  else
    result_status:=current_status;
  end if;
  if result_status is null then raise exception 'STORE_REFUND_INVALID'; end if;

  if p_event_created >= old_created then
    confirmed_at:=case when result_status='succeeded' then
      case when current_status='succeeded' then
        coalesce((prev->>'confirmedEventCreated')::bigint,p_event_created)
      else p_event_created end
    else null end;
    o.finance_refunds_v1:=jsonb_set(o.finance_refunds_v1,array[p_refund],
      jsonb_build_object('amountCents',p_amount,'currency',upper(p_currency),
        'status',result_status,'eventCreated',p_event_created,
        'confirmedEventCreated',confirmed_at),true);
  end if;
  select coalesce(sum((value->>'amountCents')::numeric),0) into committed
    from jsonb_each(o.finance_refunds_v1)
    where value->>'status' in ('pending','requires_action','succeeded','reconcile');
  if committed > o.total_cents then raise exception 'STORE_REFUND_AMOUNT_CONFLICT'; end if;
  update store_orders set finance_refunds_v1=o.finance_refunds_v1 where id=o.id;
  insert into store_payment_events(event_id,order_id,kind,finance_refund_payload_v1)
    values(p_event,o.id,'REFUND',payload);
  return jsonb_build_object('recorded',true,'status',result_status);
end $$;

-- Channel-specific projection: one row per paid/review order. It never creates
-- a physical-cash session or a second inventory movement. No contact/customer
-- data or provider credentials are returned.
create function public.store_online_finance_report_v1(
  p_brand text, p_from timestamptz, p_to timestamptz, p_location uuid default null
) returns jsonb
language plpgsql stable security definer set search_path=public as $$
declare bid uuid; rows jsonb; refunds jsonb; count_rows bigint;
begin
  if p_brand is null or p_from is null or p_to is null or p_to<=p_from
    or p_to-p_from>interval '366 days' then raise exception 'STORE_REPORT_RANGE_INVALID'; end if;
  select id into bid from brands where slug=p_brand;
  if bid is null then raise exception 'STORE_REPORT_BRAND_INVALID'; end if;
  if p_location is not null and not exists(
    select 1 from pos_locations where id=p_location and brand_slug=p_brand
  ) then raise exception 'STORE_REPORT_LOCATION_INVALID'; end if;
  select count(*) into count_rows from store_orders o
    where o.brand_id=bid and (p_location is null or o.location_id=p_location)
      and o.payment_method='STRIPE'
      and ((o.status='PAID' and o.paid_at>=p_from and o.paid_at<p_to)
        or (o.status='PAYMENT_REVIEW' and o.created_at>=p_from and o.created_at<p_to));
  if count_rows>5000 then raise exception 'STORE_REPORT_REDUCE_RANGE'; end if;
  if exists (
    select 1 from store_orders o where o.brand_id=bid
      and (p_location is null or o.location_id=p_location)
      and o.payment_method='STRIPE'
      and ((o.status='PAID' and o.paid_at>=p_from and o.paid_at<p_to)
        or (o.status='PAYMENT_REVIEW' and o.created_at>=p_from and o.created_at<p_to))
      and (o.total_cents<0 or o.subtotal_cents<0 or o.shipping_cents<0
        or o.total_cents>9007199254740991 or o.subtotal_cents>9007199254740991
        or o.shipping_cents>9007199254740991
        or (select coalesce(sum(case
          when coalesce(i.snapshot->>'retailUnitCents','') ~ '^[0-9]{1,15}$'
          then (i.snapshot->>'retailUnitCents')::numeric*i.quantity else 0 end),0)
          from store_order_items i where i.order_id=o.id)>9007199254740991
        or (select coalesce(sum((value->>'amountCents')::numeric),0)
          from jsonb_each(o.finance_refunds_v1)
          where value->>'status' in ('failed','canceled'))>9007199254740991)
  ) then raise exception 'STORE_REPORT_AMOUNT_UNSUPPORTED'; end if;
  select count(*) into count_rows
  from store_orders o cross join lateral jsonb_each(o.finance_refunds_v1) v
  where o.brand_id=bid and (p_location is null or o.location_id=p_location)
    and o.payment_method='STRIPE' and v.value->>'status'='succeeded'
    and (v.value->>'confirmedEventCreated')::bigint>=extract(epoch from p_from)
    and (v.value->>'confirmedEventCreated')::bigint<extract(epoch from p_to);
  if count_rows>5000 then raise exception 'STORE_REPORT_REDUCE_RANGE'; end if;
  if exists (
    select 1 from store_orders o cross join lateral jsonb_each(o.finance_refunds_v1) v
    where o.brand_id=bid and (p_location is null or o.location_id=p_location)
      and o.payment_method='STRIPE' and v.value->>'status'='succeeded'
      and (v.value->>'confirmedEventCreated')::bigint>=extract(epoch from p_from)
      and (v.value->>'confirmedEventCreated')::bigint<extract(epoch from p_to)
      and (v.value->>'amountCents')::numeric>9007199254740991
  ) then raise exception 'STORE_REPORT_AMOUNT_UNSUPPORTED'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'orderId',o.id,'channel','ONLINE','paymentMethod','STRIPE',
    'locationId',o.location_id,'currency',o.currency,'paidAt',o.paid_at,
    'paymentState',case when o.status='PAYMENT_REVIEW' then 'REVIEW' else 'PAID' end,
    'regularSubtotalCents',case when i.valid then i.regular else null end,
    'discountCents',case when i.valid then i.regular-o.subtotal_cents else null end,
    'subtotalCents',o.subtotal_cents,'shippingCents',o.shipping_cents,
    'totalCents',o.total_cents,'cashDrawerCents',0,
    'confirmedRefundCents',r.confirmed,'pendingRefundCents',r.pending,
    'reviewRefundCents',r.review,'failedRefundCents',r.failed,
    'refundRequired',o.refund_required,
    'refundDueCents',case when o.refund_required then o.total_cents-r.confirmed else 0 end,
    'priceBreakdownValid',i.valid
  ) order by coalesce(o.paid_at,o.created_at),o.id),'[]'::jsonb) into rows
  from store_orders o
  cross join lateral (
    select count(*)>0
      and bool_and(jsonb_typeof(x.snapshot->'retailUnitCents')='number'
        and coalesce(x.snapshot->>'retailUnitCents','') ~ '^[0-9]{1,15}$'
        and case when coalesce(x.snapshot->>'retailUnitCents','') ~ '^[0-9]{1,15}$'
          then (x.snapshot->>'retailUnitCents')::numeric >= x.unit_cents else false end
        and case when x.snapshot ? 'unitCents' then
          jsonb_typeof(x.snapshot->'unitCents')='number'
          and case when coalesce(x.snapshot->>'unitCents','') ~ '^[0-9]{1,15}$'
            then (x.snapshot->>'unitCents')::numeric=x.unit_cents else false end
          else true end
        and case when x.snapshot ? 'totalCents' then
          jsonb_typeof(x.snapshot->'totalCents')='number'
          and case when coalesce(x.snapshot->>'totalCents','') ~ '^[0-9]{1,17}$'
            then (x.snapshot->>'totalCents')::numeric=x.unit_cents::numeric*x.quantity else false end
          else true end
        and case when x.snapshot ? 'discountUnitCents' then
          jsonb_typeof(x.snapshot->'discountUnitCents')='number'
          and case when coalesce(x.snapshot->>'discountUnitCents','') ~ '^[0-9]{1,15}$'
            and coalesce(x.snapshot->>'retailUnitCents','') ~ '^[0-9]{1,15}$'
            then (x.snapshot->>'discountUnitCents')::numeric=(x.snapshot->>'retailUnitCents')::numeric-x.unit_cents
            else false end
          else true end
        and case when x.snapshot ? 'discountCents' then
          jsonb_typeof(x.snapshot->'discountCents')='number'
          and case when coalesce(x.snapshot->>'discountCents','') ~ '^[0-9]{1,17}$'
            and coalesce(x.snapshot->>'retailUnitCents','') ~ '^[0-9]{1,15}$'
            then (x.snapshot->>'discountCents')::numeric=((x.snapshot->>'retailUnitCents')::numeric-x.unit_cents)*x.quantity
            else false end
          else true end)
      and sum(x.unit_cents::numeric*x.quantity)=o.subtotal_cents
      and o.total_cents::numeric=o.subtotal_cents::numeric+o.shipping_cents::numeric as valid,
      sum(case when coalesce(x.snapshot->>'retailUnitCents','') ~ '^[0-9]{1,15}$'
        then (x.snapshot->>'retailUnitCents')::numeric*x.quantity else 0 end) as regular
    from store_order_items x where x.order_id=o.id
  ) i
  cross join lateral (
    select coalesce(sum((value->>'amountCents')::numeric) filter(where value->>'status'='succeeded'),0) confirmed,
      coalesce(sum((value->>'amountCents')::numeric) filter(where value->>'status' in ('pending','requires_action')),0) pending,
      coalesce(sum((value->>'amountCents')::numeric) filter(where value->>'status'='reconcile'),0) review,
      coalesce(sum((value->>'amountCents')::numeric) filter(where value->>'status' in ('failed','canceled')),0) failed
    from jsonb_each(o.finance_refunds_v1)
  ) r
  where o.brand_id=bid and (p_location is null or o.location_id=p_location)
    and o.payment_method='STRIPE'
    and ((o.status='PAID' and o.paid_at>=p_from and o.paid_at<p_to)
      or (o.status='PAYMENT_REVIEW' and o.created_at>=p_from and o.created_at<p_to));
  -- Refunds are selected independently by their first confirmed event time,
  -- so a refund for a sale from an earlier reporting period is not omitted.
  -- This is an as-of projection: ambiguous/failed later states are excluded
  -- from confirmed totals and require reconciliation.
  select coalesce(jsonb_agg(jsonb_build_object(
    'orderId',o.id,'channel','ONLINE','currency',o.currency,
    'refundId',v.key,'amountCents',(v.value->>'amountCents')::numeric,
    'confirmedEventAt',to_timestamp((v.value->>'confirmedEventCreated')::bigint)
  ) order by (v.value->>'confirmedEventCreated')::bigint,o.id,v.key),'[]'::jsonb)
  into refunds
  from store_orders o cross join lateral jsonb_each(o.finance_refunds_v1) v
  where o.brand_id=bid and (p_location is null or o.location_id=p_location)
    and o.payment_method='STRIPE' and v.value->>'status'='succeeded'
    and (v.value->>'confirmedEventCreated')::bigint>=extract(epoch from p_from)
    and (v.value->>'confirmedEventCreated')::bigint<extract(epoch from p_to);
  return jsonb_build_object('channel','ONLINE','asOf',now(),'orders',rows,'confirmedRefunds',refunds);
end $$;

revoke all on function public.store_record_stripe_refund_v1(text,uuid,text,bigint,text,text,text,text,bigint,text) from public,anon,authenticated;
revoke all on function public.store_online_finance_report_v1(text,timestamptz,timestamptz,uuid) from public,anon,authenticated;
grant execute on function public.store_record_stripe_refund_v1(text,uuid,text,bigint,text,text,text,text,bigint,text) to service_role;
grant execute on function public.store_online_finance_report_v1(text,timestamptz,timestamptz,uuid) to service_role;
commit;
