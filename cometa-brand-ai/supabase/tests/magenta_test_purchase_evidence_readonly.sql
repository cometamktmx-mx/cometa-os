-- Read-only evidence queries for the expressly authorised Magenta Preview TEST.
-- The caller replaces the zero UUID in `target` with the independently
-- identified TEST order UUID. No contact, actor, payment IDs or snapshots are
-- returned. Compare outputs immediately after payment, after replay, and after
-- confirmed refund/restock; do not use this script to mutate anything.

-- Baseline and final stock fingerprint for the real test garment and the
-- currently configured test location. Compare before and after the scenario.
select count(*) as variants, sum(i.quantity) as physical_quantity,
       sum(i.reserved_quantity) as reserved_quantity,
       min(i.quantity) as minimum_per_variant, max(i.quantity) as maximum_per_variant,
       md5(string_agg(i.variant_id::text||':'||i.quantity::text||':'||i.reserved_quantity::text,
                      ',' order by i.variant_id)) as stock_fingerprint
from public.pos_inventory i
join public.store_checkout_configuration c on c.location_id=i.location_id
join public.brands b on b.id=c.brand_id and b.slug='magenta-preview'
join public.pos_product_variants v on v.id=i.variant_id and v.brand_slug=b.slug
where inet_server_addr()='2600:1f14:90b:6000:0:5963:da10:e897'::inet
  and i.brand_slug=b.slug and v.product_id='e6ef8d9d-b123-495c-8031-0c33c16d2700'::uuid;

with target as materialized (
 select o.* from public.store_orders o join public.brands b on b.id=o.brand_id
 where inet_server_addr()='2600:1f14:90b:6000:0:5963:da10:e897'::inet
   and b.slug='magenta-preview' and o.id='00000000-0000-0000-0000-000000000000'::uuid
), items as (
 select count(*) as item_lines, coalesce(sum(i.quantity),0) as pieces,
  coalesce(sum((i.snapshot->>'retailUnitCents')::numeric*i.quantity),0) as regular_cents,
  coalesce(sum((i.snapshot->>'discountCents')::numeric),0) as discount_cents,
  coalesce(sum(i.unit_cents*i.quantity),0) as final_items_cents,
  bool_and(i.unit_cents=(i.snapshot->>'unitCents')::bigint) as final_unit_matches_snapshot
 from public.store_order_items i join target t on t.id=i.order_id
), effects as (
 select count(*) filter(where e.effect='RESERVE') as reserve_rows,
  coalesce(sum(e.quantity) filter(where e.effect='RESERVE'),0) as reserved_pieces,
  count(*) filter(where e.effect='SALE') as sale_rows,
  coalesce(sum(e.quantity) filter(where e.effect='SALE'),0) as sold_pieces,
  count(*) filter(where e.effect='RELEASE') as release_rows
 from public.store_order_inventory_effects e join target t on t.id=e.order_id
), payments as (
 select count(*) as records, count(distinct e.event_id) as distinct_events,
  count(*) filter(where e.kind='PAID') as paid_records
 from public.store_payment_events e join target t on t.id=e.order_id
), movement as (
 select count(*) as sale_movements, coalesce(sum(m.quantity_delta),0) as sale_delta,
  bool_and(m.quantity_after=m.quantity_before+m.quantity_delta) as movement_arithmetic_valid
 from public.pos_inventory_movements m join public.store_order_items i
   on m.reference_type='store_order_item' and m.reference_id=i.id
 join target t on t.id=i.order_id where m.movement_type='sale'
), restock as (
 select count(*) as restock_movements, coalesce(sum(m.quantity_delta),0) as restock_delta
 from public.pos_inventory_movements m join target t on m.reference_id=t.id
 where m.reference_type='store_order_cancel' and m.movement_type='adjustment'
), refunds as (
 select count(*) as refund_records,
  coalesce(sum((r.value->>'amountCents')::numeric) filter(where r.value->>'status'='succeeded'),0) as confirmed_cents,
  coalesce(sum((r.value->>'amountCents')::numeric) filter(where r.value->>'status' in ('pending','requires_action','reconcile')),0) as unconfirmed_cents
 from target t cross join lateral jsonb_each(t.finance_refunds_v1) r
)
select t.status,t.preparation_status,t.delivery_status,t.payment_method,t.delivery_method,t.currency,
 t.subtotal_cents,t.shipping_cents,t.total_cents,t.refund_required,
 items.*,effects.*,payments.*,movement.*,restock.*,refunds.*
from target t cross join items cross join effects cross join payments
 cross join movement cross join restock cross join refunds;

-- Report projection for the same order. It returns only the selected financial
-- fields, never the report's order or refund identifiers. Capture before refund,
-- after refund and after event replay; compare exact deltas between snapshots.
with target as materialized (
 select o.id,o.paid_at,o.location_id from public.store_orders o
 join public.brands b on b.id=o.brand_id
 where inet_server_addr()='2600:1f14:90b:6000:0:5963:da10:e897'::inet
   and b.slug='magenta-preview' and o.id='00000000-0000-0000-0000-000000000000'::uuid
   and o.status='PAID' and o.paid_at is not null
), report as materialized (
 select t.id, public.store_online_finance_report_v1('magenta-preview',
   t.paid_at-interval '2 days',t.paid_at+interval '2 days',t.location_id) as value from target t
), rows as (
 select row from report r cross join lateral jsonb_array_elements(r.value->'orders') row
 where row->>'orderId'=r.id::text
), refunds as (
 select row from report r cross join lateral jsonb_array_elements(r.value->'confirmedRefunds') row
 where row->>'orderId'=r.id::text
)
select count(*) as report_order_rows,
 max(row->>'channel') as channel,max(row->>'paymentMethod') as payment_method,
 max((row->>'regularSubtotalCents')::numeric) as regular_cents,
 max((row->>'discountCents')::numeric) as discount_cents,
 max((row->>'shippingCents')::numeric) as shipping_cents,
 max((row->>'totalCents')::numeric) as total_cents,
 max((row->>'cashDrawerCents')::numeric) as cash_drawer_cents,
 max((row->>'confirmedRefundCents')::numeric) as confirmed_refund_cents,
 max((row->>'pendingRefundCents')::numeric) as pending_refund_cents,
 (select count(*) from refunds) as report_refund_rows,
 (select coalesce(sum((row->>'amountCents')::numeric),0) from refunds) as report_refund_cents
from rows;
