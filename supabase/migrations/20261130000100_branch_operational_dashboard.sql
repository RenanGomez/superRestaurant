begin;

-- Operational dashboard and 7-day kitchen times read functions for one Branch.
-- Adds no tables. Adds one covering index on app.kds_events for bounded 7-day scans.
-- Reuses app_private.read_branch_day_summary and app_private.list_inventory_alerts without
-- reimplementing formulas. Permissions are resolved in SQL strictly from p_actor_id.

create index if not exists kds_events_branch_received_idx
  on app.kds_events (restaurant_id, branch_id, received_at)
  include (order_item_id, station_id, status);

create or replace function app_private.read_branch_kitchen_times(p_actor_id uuid, p_request jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  v_restaurant uuid;
  v_branch uuid;
  v_date date;
  v_from date;
  v_tz text;
  v_start timestamptz;
  v_end timestamptz;
  v_stations jsonb;
begin
  if p_actor_id is null
    or not app_private.jsonb_has_exact_keys(p_request, array['schemaVersion','scope','date'])
    or not app_private.jsonb_has_exact_keys(p_request -> 'scope', array['restaurantId','branchId'])
    or p_request -> 'schemaVersion' is distinct from '1'::jsonb
    or pg_catalog.jsonb_typeof(p_request -> 'date') is distinct from 'string'
    or not coalesce(p_request ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$', false)
  then return pg_catalog.jsonb_build_object('status','rejected'); end if;

  begin
    v_restaurant := (p_request #>> '{scope,restaurantId}')::uuid;
    v_branch := (p_request #>> '{scope,branchId}')::uuid;
    v_date := (p_request ->> 'date')::date;
  exception when invalid_text_representation or numeric_value_out_of_range
    or datetime_field_overflow or invalid_datetime_format then
    return pg_catalog.jsonb_build_object('status','rejected');
  end;

  if v_restaurant is null or v_branch is null or v_date is null
    or v_date::text is distinct from p_request ->> 'date'
    or v_date < date '2000-01-01' or v_date > date '2100-01-01'
  then return pg_catalog.jsonb_build_object('status','rejected'); end if;

  if not exists (
    select 1 from app.memberships m
    join app.branches b on b.restaurant_id = m.restaurant_id and b.id = m.branch_id
    join app.restaurants r on r.id = m.restaurant_id
    join app.membership_role_grants g on g.membership_id = m.id
    where m.user_id = p_actor_id
      and m.restaurant_id = v_restaurant
      and m.branch_id = v_branch
      and m.revoked_at is null
      and b.disabled_at is null
      and r.disabled_at is null
      and g.revoked_at is null
      and g.role_code in ('owner','admin','manager','supervisor','viewer','auditor')
  ) then return pg_catalog.jsonb_build_object('status','denied'); end if;

  select r.time_zone into v_tz from app.restaurants r where r.id = v_restaurant;
  if v_tz is null then return pg_catalog.jsonb_build_object('status','denied'); end if;

  v_from := v_date - 6;
  v_start := v_from::timestamp at time zone v_tz;
  v_end := (v_date + 1)::timestamp at time zone v_tz;

  with window_events as materialized (
    select e.order_item_id, e.station_id, e.status, e.received_at
    from app.kds_events e
    where e.restaurant_id = v_restaurant
      and e.branch_id = v_branch
      and e.received_at >= v_start
      and e.received_at < v_end
  ),
  stations as (
    select distinct we.station_id
    from window_events we
  ),
  first_sent as (
    select we.order_item_id, we.station_id, pg_catalog.min(we.received_at) as sent_at
    from window_events we
    where we.status = 'sent'
    group by we.order_item_id, we.station_id
  ),
  pairs as (
    select
      fs.station_id,
      extract(epoch from (pg_catalog.min(we.received_at) - fs.sent_at)) as seconds
    from first_sent fs
    join window_events we
      on we.order_item_id = fs.order_item_id
     and we.station_id = fs.station_id
     and we.status = 'ready'
     and we.received_at >= fs.sent_at
    group by fs.order_item_id, fs.station_id, fs.sent_at
  ),
  agg as (
    select
      p.station_id,
      pg_catalog.count(*)::bigint as cnt,
      pg_catalog.round(pg_catalog.avg(p.seconds))::bigint as avg_s,
      pg_catalog.round(
        pg_catalog.percentile_disc(0.9::double precision) within group (order by p.seconds)
      )::bigint as p90_s
    from pairs p
    group by p.station_id
  )
  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'stationId', s.station_id,
        'count', coalesce(a.cnt, 0),
        'avgSeconds', a.avg_s,
        'p90Seconds', a.p90_s
      )
      order by s.station_id
    ),
    '[]'::jsonb
  )
  into v_stations
  from stations s
  left join agg a on a.station_id = s.station_id;

  return pg_catalog.jsonb_build_object(
    'windowDays', 7,
    'from', v_from::text,
    'to', v_date::text,
    'stations', v_stations
  );
end $function$;

alter function app_private.read_branch_kitchen_times(uuid,jsonb) owner to postgres;
revoke all on function app_private.read_branch_kitchen_times(uuid,jsonb)
  from public, anon, authenticated, service_role, app_api;
grant execute on function app_private.read_branch_kitchen_times(uuid,jsonb) to app_api;
comment on function app_private.read_branch_kitchen_times(uuid,jsonb) is
  'Read-only 7-day kitchen preparation times (first sent to first subsequent ready by received_at) per station for one Branch; reports.read roles only.';

create or replace function app_private.read_branch_operational_dashboard(p_actor_id uuid, p_request jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  v_restaurant uuid;
  v_branch uuid;
  v_date date;
  v_roles text[];
  v_money_visible boolean;
  v_has_catalog_read boolean;
  v_day jsonb;
  v_today jsonb;
  v_open_orders jsonb;
  v_stock_alerts jsonb;
  v_cash jsonb;
  v_kitchen jsonb;
begin
  if p_actor_id is null
    or not app_private.jsonb_has_exact_keys(p_request, array['schemaVersion','scope','date'])
    or not app_private.jsonb_has_exact_keys(p_request -> 'scope', array['restaurantId','branchId'])
    or p_request -> 'schemaVersion' is distinct from '1'::jsonb
    or pg_catalog.jsonb_typeof(p_request -> 'date') is distinct from 'string'
    or not coalesce(p_request ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$', false)
  then return pg_catalog.jsonb_build_object('status','rejected'); end if;

  begin
    v_restaurant := (p_request #>> '{scope,restaurantId}')::uuid;
    v_branch := (p_request #>> '{scope,branchId}')::uuid;
    v_date := (p_request ->> 'date')::date;
  exception when invalid_text_representation or numeric_value_out_of_range
    or datetime_field_overflow or invalid_datetime_format then
    return pg_catalog.jsonb_build_object('status','rejected');
  end;

  if v_restaurant is null or v_branch is null or v_date is null
    or v_date::text is distinct from p_request ->> 'date'
    or v_date < date '2000-01-01' or v_date > date '2100-01-01'
  then return pg_catalog.jsonb_build_object('status','rejected'); end if;

  -- Resolve all effective permissions strictly from p_actor_id in the target branch.
  select pg_catalog.array_agg(distinct g.role_code)
  into v_roles
  from app.memberships m
  join app.branches b on b.restaurant_id = m.restaurant_id and b.id = m.branch_id
  join app.restaurants r on r.id = m.restaurant_id
  join app.membership_role_grants g on g.membership_id = m.id
  where m.user_id = p_actor_id
    and m.restaurant_id = v_restaurant
    and m.branch_id = v_branch
    and m.revoked_at is null
    and b.disabled_at is null
    and r.disabled_at is null
    and g.revoked_at is null;

  if v_roles is null
    or not (v_roles && array['owner','admin','manager','supervisor','viewer','auditor'])
  then return pg_catalog.jsonb_build_object('status','denied'); end if;

  v_money_visible := (v_roles && array['owner','admin','manager','supervisor']);
  v_has_catalog_read := (v_roles && array['owner','admin','manager','supervisor','cashier','waiter','viewer','auditor']);

  -- 1) Today summary: literal copy from read_branch_day_summary (never recalculated).
  v_day := app_private.read_branch_day_summary(p_actor_id, p_request);
  if v_day is null then
    return pg_catalog.jsonb_build_object('status','conflict');
  end if;
  if v_day ? 'status' then
    return v_day;
  end if;

  v_today := pg_catalog.jsonb_build_object(
    'salesMinor', case when v_money_visible then v_day -> 'totals' -> 'salesMinor' else 'null'::jsonb end,
    'tipsMinor', case when v_money_visible then v_day -> 'totals' -> 'tipsMinor' else 'null'::jsonb end,
    'paymentCount', v_day -> 'totals' -> 'paymentCount',
    'ordersPaid', pg_catalog.jsonb_build_object(
      'count', v_day -> 'ordersPaid' -> 'count',
      'amountMinor', case when v_money_visible then v_day -> 'ordersPaid' -> 'amountMinor' else 'null'::jsonb end,
      'averageMinor', case when v_money_visible then v_day -> 'ordersPaid' -> 'averageMinor' else 'null'::jsonb end
    ),
    'cancellations', pg_catalog.jsonb_build_object(
      'orders', v_day -> 'cancellations' -> 'orders',
      'captures', v_day -> 'cancellations' -> 'captures',
      'refundPendingMinor', case when v_money_visible then v_day -> 'cancellations' -> 'refundPendingMinor' else 'null'::jsonb end
    )
  );

  -- 2) Open orders by operational work-tray status, fixed order, no pagination.
  with counts as (
    select o.status, pg_catalog.count(*)::bigint as cnt
    from app.orders o
    where o.restaurant_id = v_restaurant
      and o.branch_id = v_branch
      and o.status in ('draft', 'open', 'partially_paid')
    group by o.status
  )
  select pg_catalog.jsonb_build_object(
    'byStatus', pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object('status', s.status, 'count', coalesce(c.cnt, 0))
      order by s.ord
    ),
    'total', coalesce(pg_catalog.sum(coalesce(c.cnt, 0)), 0)::bigint
  )
  into v_open_orders
  from (values ('draft', 1), ('open', 2), ('partially_paid', 3)) as s(status, ord)
  left join counts c on c.status = s.status;

  -- 3) Stock alerts from list_inventory_alerts, capped at top 10 by deficit.
  if v_has_catalog_read then
    select pg_catalog.jsonb_build_object(
      'count', pg_catalog.count(*)::bigint,
      'items', coalesce(
        pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'itemId', a.item_id::text,
            'itemName', a.item_name,
            'unitCode', a.unit_code,
            'warehouseId', a.warehouse_id::text,
            'warehouseName', a.warehouse_name,
            'quantity', a.quantity,
            'minQuantity', a.min_quantity,
            'deficit', a.deficit
          )
          order by a.ord
        ) filter (where a.ord <= 10),
        '[]'::jsonb
      ),
      'hasMore', (pg_catalog.count(*) > 10)
    )
    into v_stock_alerts
    from app_private.list_inventory_alerts(p_actor_id, v_restaurant, v_branch) with ordinality as a(
      item_id, item_name, unit_code, warehouse_id, warehouse_name, quantity, min_quantity, deficit, ord
    );
  else
    v_stock_alerts := null;
  end if;

  -- 4) Cash from day summary shifts[].registers[] (null when moneyVisible = false).
  if v_money_visible then
    select pg_catalog.jsonb_build_object(
      'openShifts', coalesce((
        select pg_catalog.count(*)::bigint
        from pg_catalog.jsonb_array_elements(v_day -> 'shifts') as s(elem)
        where s.elem ->> 'status' = 'open'
      ), 0),
      'registers', coalesce((
        select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'registerId', r.elem ->> 'registerId',
            'expectedCashBalanceMinor', (r.elem ->> 'expectedCashBalanceMinor')::bigint
          )
          order by s.ord, r.ord
        )
        from pg_catalog.jsonb_array_elements(v_day -> 'shifts') with ordinality as s(elem, ord)
        cross join lateral pg_catalog.jsonb_array_elements(s.elem -> 'registers') with ordinality as r(elem, ord)
        where s.elem ->> 'status' = 'open'
          and r.elem ->> 'status' = 'open'
      ), '[]'::jsonb)
    )
    into v_cash;
  else
    v_cash := null;
  end if;

  -- 5) Kitchen times (7-day window ending on date) in the same round-trip.
  v_kitchen := app_private.read_branch_kitchen_times(p_actor_id, p_request);
  if v_kitchen is null then
    return pg_catalog.jsonb_build_object('status','conflict');
  end if;
  if v_kitchen ? 'status' then
    return v_kitchen;
  end if;

  return pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'restaurantId', v_restaurant::text,
    'branchId', v_branch::text,
    'date', v_date::text,
    'generatedAt', pg_catalog.to_char(pg_catalog.now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'timeZone', v_day ->> 'timeZone',
    'currency', v_day ->> 'currency',
    'moneyVisible', v_money_visible,
    'today', v_today,
    'openOrders', v_open_orders,
    'stockAlerts', v_stock_alerts,
    'cash', v_cash,
    'kitchen', v_kitchen
  );
end $function$;

alter function app_private.read_branch_operational_dashboard(uuid,jsonb) owner to postgres;
revoke all on function app_private.read_branch_operational_dashboard(uuid,jsonb)
  from public, anon, authenticated, service_role, app_api;
grant execute on function app_private.read_branch_operational_dashboard(uuid,jsonb) to app_api;
comment on function app_private.read_branch_operational_dashboard(uuid,jsonb) is
  'Read-only operational dashboard of one Branch in a single round-trip: today KPIs from read_branch_day_summary, active open orders, top-10 stock alerts, open cash registers, and 7-day kitchen times; permissions resolved from p_actor_id.';

commit;
