begin;

-- Paginated customer directory with all-history segmentation and no date window.
-- Segments:
--   none      = customer without paid orders, or with exactly 2 recent paid orders
--   new       = exactly 1 paid order and last purchase within the last 180 days
--   recurring = 3 or more paid orders and last purchase within the last 180 days
--   inactive  = has at least 1 paid order, last purchase older than 180 days
-- "Todos" lists every registered customer of the restaurant (branch-scoped orders).
create or replace function app_private.list_customer_directory_segments(p_actor_id uuid, p_request jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  v_allowed_keys constant text[] := array['schemaVersion', 'restaurantId', 'branchId', 'segment', 'page', 'pageSize'];
  v_restaurant uuid;
  v_branch uuid;
  v_segment text;
  v_page integer;
  v_page_size integer;
  v_roles text[];
  v_can_read_money boolean;
  v_tz text;
  v_currencies text[];
  v_has_mixed_order_currency boolean;
  v_max_spent numeric;
  v_currency text;
  v_total_items bigint;
  v_total_pages integer;
  v_items jsonb;
  v_totals jsonb;
  v_page_result integer;
begin
  if p_actor_id is null
    or p_request is null
    or pg_catalog.jsonb_typeof(p_request) is distinct from 'object'
    or exists (
      select 1 from pg_catalog.jsonb_object_keys(p_request) as k(key)
      where not (k.key = any(v_allowed_keys))
    )
    or not (p_request ? 'schemaVersion' and p_request ? 'restaurantId' and p_request ? 'branchId'
      and p_request ? 'segment' and p_request ? 'page' and p_request ? 'pageSize')
    or p_request -> 'schemaVersion' is distinct from '1'::jsonb
  then return pg_catalog.jsonb_build_object('status', 'rejected'); end if;

  begin
    v_restaurant := (p_request ->> 'restaurantId')::uuid;
    v_branch := (p_request ->> 'branchId')::uuid;
    v_page := (p_request ->> 'page')::integer;
    v_page_size := (p_request ->> 'pageSize')::integer;
  exception when invalid_text_representation or numeric_value_out_of_range then
    return pg_catalog.jsonb_build_object('status', 'rejected');
  end;
  if v_restaurant is null or v_branch is null or v_page is null or v_page_size is null
    or v_page not between 1 and 1000000
    or v_page_size not in (10, 20, 50)
  then return pg_catalog.jsonb_build_object('status', 'rejected'); end if;

  if p_request -> 'segment' is null or p_request -> 'segment' = 'null'::jsonb then
    v_segment := null;
  else
    if pg_catalog.jsonb_typeof(p_request -> 'segment') is distinct from 'string'
      or not (p_request ->> 'segment' in ('new', 'recurring', 'inactive'))
    then return pg_catalog.jsonb_build_object('status', 'rejected'); end if;
    v_segment := p_request ->> 'segment';
  end if;

  select pg_catalog.array_agg(distinct g.role_code)
  into v_roles
  from app.memberships m
  join app.branches b on b.restaurant_id = m.restaurant_id and b.id = m.branch_id
  join app.restaurants r on r.id = m.restaurant_id
  join app.membership_role_grants g on g.membership_id = m.id
  where m.user_id = p_actor_id and m.restaurant_id = v_restaurant and m.branch_id = v_branch
    and m.revoked_at is null and b.disabled_at is null and r.disabled_at is null and g.revoked_at is null;
  if v_roles is null
    or not (v_roles && array['owner', 'admin', 'manager', 'supervisor', 'viewer', 'auditor'])
  then return pg_catalog.jsonb_build_object('status', 'denied'); end if;

  v_can_read_money := (v_roles && array['owner', 'admin', 'manager', 'supervisor']);

  select r.time_zone into v_tz from app.restaurants r where r.id = v_restaurant and r.disabled_at is null;
  if v_tz is null then return pg_catalog.jsonb_build_object('status', 'denied'); end if;

  with paid_orders as materialized (
    select
      ofs.customer_id,
      o.channel,
      pg_catalog.max(p.captured_at) as paid_at,
      pg_catalog.sum(p.amount_minor) as spent_minor,
      pg_catalog.min(p.currency) as min_currency,
      pg_catalog.max(p.currency) as max_currency
    from app.order_fulfillment_snapshots ofs
    join app.customers c
      on c.restaurant_id = ofs.restaurant_id and c.id = ofs.customer_id and c.deleted_at is null
    join app.orders o
      on o.restaurant_id = ofs.restaurant_id and o.branch_id = ofs.branch_id and o.id = ofs.order_id
     and o.status in ('paid', 'closed')
    join app.payments p
      on p.restaurant_id = o.restaurant_id and p.branch_id = o.branch_id and p.order_id = o.id
     and p.state = 'captured'
    where ofs.restaurant_id = v_restaurant and ofs.customer_id is not null and ofs.branch_id = v_branch
    group by ofs.customer_id, o.branch_id, o.id, o.channel
  ),
  customer_stats as (
    select
      customer_id,
      pg_catalog.count(*)::bigint as orders_count,
      coalesce(pg_catalog.sum(spent_minor), 0)::numeric as spent_minor,
      pg_catalog.max(paid_at) as last_purchase_at
    from paid_orders
    group by customer_id
  ),
  classified as (
    select
      c.id as customer_id,
      c.display_name,
      coalesce(cs.orders_count, 0)::bigint as orders_count,
      coalesce(cs.spent_minor, 0)::numeric as spent_minor,
      cs.last_purchase_at,
      case
        when coalesce(cs.orders_count, 0) = 0 then 'none'
        when cs.last_purchase_at < pg_catalog.now() - interval '180 days' then 'inactive'
        when cs.orders_count = 1 then 'new'
        when cs.orders_count >= 3 then 'recurring'
        else 'none'
      end as segment
    from app.customers c
    left join customer_stats cs
      on cs.customer_id = c.id
    where c.restaurant_id = v_restaurant and c.deleted_at is null
  ),
  filtered as materialized (
    select * from classified
    where v_segment is null or segment = v_segment
  ),
  page_rows as materialized (
    select * from filtered
    order by last_purchase_at desc nulls last, display_name asc, customer_id asc
    limit v_page_size
    offset ((least(v_page, greatest(1, ((select count(*) from filtered) + v_page_size - 1) / v_page_size)) - 1) * v_page_size)
  ),
  page_enriched as (
    select
      pr.*,
      case
        when pr.orders_count = 0 then null
        else (
          select po.channel
          from paid_orders po
          where po.customer_id = pr.customer_id
          group by po.channel
          order by pg_catalog.count(*) desc, pg_catalog.max(po.paid_at) desc, po.channel asc
          limit 1
        )
      end as dominant_channel
    from page_rows pr
  )
  select
    (select pg_catalog.array_agg(distinct po.min_currency order by po.min_currency) from paid_orders po),
    coalesce((select pg_catalog.bool_or(po.min_currency is distinct from po.max_currency) from paid_orders po), false),
    coalesce((select pg_catalog.max(f.spent_minor) from filtered f), 0),
    (select count(*) from filtered),
    coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'customerId', pe.customer_id::text,
          'displayName', pe.display_name,
          'segment', pe.segment,
          'ordersCount', pe.orders_count,
          'spentMinor', pe.spent_minor::bigint,
          'averageMinor', case
            when pe.orders_count = 0 then null
            else (((pe.spent_minor::bigint * 2) + pe.orders_count) / (2 * pe.orders_count))
          end,
          'lastPurchaseAt', case
            when pe.last_purchase_at is null then null
            else pg_catalog.to_char(pe.last_purchase_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
          end,
          'dominantChannel', pe.dominant_channel
        )
        order by pe.last_purchase_at desc nulls last, pe.display_name asc, pe.customer_id asc
      )
      from page_enriched pe
    ), '[]'::jsonb),
    (
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object('segment', seg.segment, 'customers', coalesce(t.cnt, 0))
        order by seg.ord
      )
      from (values ('new', 1), ('recurring', 2), ('inactive', 3)) as seg(segment, ord)
      left join (
        select c.segment, pg_catalog.count(*)::bigint as cnt
        from classified c
        where c.segment in ('new', 'recurring', 'inactive')
        group by c.segment
      ) t on t.segment = seg.segment
    )
  into v_currencies, v_has_mixed_order_currency, v_max_spent, v_total_items, v_items, v_totals;

  if v_has_mixed_order_currency
    or pg_catalog.cardinality(coalesce(v_currencies, array[]::text[])) > 1
    or v_max_spent > 9007199254740991
  then return pg_catalog.jsonb_build_object('status', 'conflict'); end if;

  v_total_pages := greatest(1, ceil(v_total_items::numeric / v_page_size)::integer);
  v_page_result := least(v_page, v_total_pages);

  v_currency := coalesce(
    v_currencies[1],
    (
      select s.currency from app.cash_register_sessions s
      where s.restaurant_id = v_restaurant and s.branch_id = v_branch
      order by s.opened_at desc, s.id asc limit 1
    ),
    'MXN'
  );

  return pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'restaurantId', v_restaurant::text,
    'branchId', v_branch::text,
    'currency', v_currency,
    'timeZone', v_tz,
    'moneyVisible', v_can_read_money,
    'page', v_page_result,
    'pageSize', v_page_size,
    'totalItems', v_total_items,
    'totalPages', v_total_pages,
    'items', v_items,
    'totalsBySegment', v_totals
  );
end
$function$;

alter function app_private.list_customer_directory_segments(uuid, jsonb) owner to postgres;
revoke all on function app_private.list_customer_directory_segments(uuid, jsonb)
  from public, anon, authenticated, service_role, app_api;
grant execute on function app_private.list_customer_directory_segments(uuid, jsonb) to app_api;

comment on function app_private.list_customer_directory_segments(uuid, jsonb) is
  'Paginated all-history customer directory segmentation (10/20/50 per page, no date range). Permissions resolved from p_actor_id; money redacted for viewer/auditor by the API.';

commit;
