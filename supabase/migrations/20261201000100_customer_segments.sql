begin;

-- Read-only customer segments function per ADR-017 §2.1.
-- Adds no tables. Adds one partial covering index on app.order_fulfillment_snapshots
-- for restaurant-wide and branch-scoped customer order scans.
-- Permissions are resolved in SQL strictly from p_actor_id:
--   - reports.read required in scope;
--   - branchId = null requires restaurant-wide scope (owner/admin);
--   - phone is included only when the actor has customers.read (never viewer/auditor).

create index if not exists order_fulfillment_snapshots_restaurant_customer_idx
  on app.order_fulfillment_snapshots (restaurant_id, customer_id, branch_id, order_id)
  where customer_id is not null;

create or replace function app_private.list_customer_segments(p_actor_id uuid, p_request jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  v_allowed_keys constant text[] := array[
    'schemaVersion', 'restaurantId', 'branchId', 'from', 'to', 'minOrders', 'segment', 'limit', 'cursor'
  ];
  v_restaurant uuid;
  v_branch uuid;
  v_from date;
  v_to date;
  v_min_orders integer := 3;
  v_limit integer := 50;
  v_segment_filter text;
  v_cursor_raw text;
  v_cursor_b64 text;
  v_cursor_decoded text;
  v_cursor_parts text[];
  v_cursor_ts timestamptz;
  v_cursor_customer uuid;
  v_roles text[];
  v_can_read_phone boolean;
  v_tz text;
  v_start timestamptz;
  v_end timestamptz;
  v_inactive_start timestamptz;
  v_currencies text[];
  v_has_mixed_order_currency boolean;
  v_max_spent numeric;
  v_currency text;
  v_items jsonb;
  v_totals jsonb;
  v_next_cursor text;
begin
  if p_actor_id is null
    or p_request is null
    or pg_catalog.jsonb_typeof(p_request) is distinct from 'object'
    or not (p_request ? 'schemaVersion' and p_request ? 'restaurantId' and p_request ? 'from' and p_request ? 'to')
    or exists (
      select 1
      from pg_catalog.jsonb_object_keys(p_request) as k(key)
      where not (k.key = any(v_allowed_keys))
    )
    or p_request -> 'schemaVersion' is distinct from '1'::jsonb
    or pg_catalog.jsonb_typeof(p_request -> 'restaurantId') is distinct from 'string'
  then
    return pg_catalog.jsonb_build_object('status', 'rejected');
  end if;

  -- Validate branchId (optional or null; when non-null must be a valid UUID string).
  if p_request ? 'branchId' and p_request -> 'branchId' <> 'null'::jsonb then
    if pg_catalog.jsonb_typeof(p_request -> 'branchId') is distinct from 'string' then
      return pg_catalog.jsonb_build_object('status', 'rejected');
    end if;
    begin
      v_branch := (p_request ->> 'branchId')::uuid;
    exception when invalid_text_representation then
      return pg_catalog.jsonb_build_object('status', 'rejected');
    end;
    if v_branch is null then
      return pg_catalog.jsonb_build_object('status', 'rejected');
    end if;
  end if;

  begin
    v_restaurant := (p_request ->> 'restaurantId')::uuid;
  exception when invalid_text_representation then
    return pg_catalog.jsonb_build_object('status', 'rejected');
  end;
  if v_restaurant is null then
    return pg_catalog.jsonb_build_object('status', 'rejected');
  end if;

  -- Validate period [from, to]: local calendar dates, max 366 inclusive days.
  if pg_catalog.jsonb_typeof(p_request -> 'from') is distinct from 'string'
    or pg_catalog.jsonb_typeof(p_request -> 'to') is distinct from 'string'
    or not coalesce(p_request ->> 'from' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$', false)
    or not coalesce(p_request ->> 'to' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$', false)
  then
    return pg_catalog.jsonb_build_object(
      'status', 'rejected',
      'from', p_request -> 'from',
      'to', p_request -> 'to',
      'maxDays', 366
    );
  end if;

  begin
    v_from := (p_request ->> 'from')::date;
    v_to := (p_request ->> 'to')::date;
  exception when invalid_text_representation or numeric_value_out_of_range
    or datetime_field_overflow or invalid_datetime_format then
    return pg_catalog.jsonb_build_object(
      'status', 'rejected',
      'from', p_request -> 'from',
      'to', p_request -> 'to',
      'maxDays', 366
    );
  end;

  if v_from is null or v_to is null
    or v_from::text is distinct from p_request ->> 'from'
    or v_to::text is distinct from p_request ->> 'to'
    or v_from < date '2000-01-01' or v_from > date '2100-01-01'
    or v_to < date '2000-01-01' or v_to > date '2100-01-01'
    or v_from > v_to
    or (v_to - v_from) >= 366
  then
    return pg_catalog.jsonb_build_object(
      'status', 'rejected',
      'from', p_request ->> 'from',
      'to', p_request ->> 'to',
      'maxDays', 366
    );
  end if;

  -- Validate optional minOrders (default 3, range 2..20).
  if p_request ? 'minOrders' and p_request -> 'minOrders' <> 'null'::jsonb then
    if pg_catalog.jsonb_typeof(p_request -> 'minOrders') is distinct from 'number'
      or not coalesce(p_request ->> 'minOrders' ~ '^[0-9]+$', false)
    then
      return pg_catalog.jsonb_build_object('status', 'rejected');
    end if;
    begin
      v_min_orders := (p_request ->> 'minOrders')::integer;
    exception when invalid_text_representation or numeric_value_out_of_range then
      return pg_catalog.jsonb_build_object('status', 'rejected');
    end;
    if v_min_orders < 2 or v_min_orders > 20 then
      return pg_catalog.jsonb_build_object('status', 'rejected');
    end if;
  end if;

  -- Validate optional segment filter ('new' | 'recurring' | 'inactive').
  if p_request ? 'segment' and p_request -> 'segment' <> 'null'::jsonb then
    if pg_catalog.jsonb_typeof(p_request -> 'segment') is distinct from 'string'
      or not (p_request ->> 'segment' in ('new', 'recurring', 'inactive'))
    then
      return pg_catalog.jsonb_build_object('status', 'rejected');
    end if;
    v_segment_filter := p_request ->> 'segment';
  end if;

  -- Validate optional limit (default 50, range 1..200).
  if p_request ? 'limit' and p_request -> 'limit' <> 'null'::jsonb then
    if pg_catalog.jsonb_typeof(p_request -> 'limit') is distinct from 'number'
      or not coalesce(p_request ->> 'limit' ~ '^[0-9]+$', false)
    then
      return pg_catalog.jsonb_build_object('status', 'rejected');
    end if;
    begin
      v_limit := (p_request ->> 'limit')::integer;
    exception when invalid_text_representation or numeric_value_out_of_range then
      return pg_catalog.jsonb_build_object('status', 'rejected');
    end;
    if v_limit < 1 or v_limit > 200 then
      return pg_catalog.jsonb_build_object('status', 'rejected');
    end if;
  end if;

  -- Validate optional opaque cursor: base64url('v1|<UTC-ISO-US>|<uuid>').
  if p_request ? 'cursor' and p_request -> 'cursor' <> 'null'::jsonb then
    if pg_catalog.jsonb_typeof(p_request -> 'cursor') is distinct from 'string' then
      return pg_catalog.jsonb_build_object('status', 'rejected');
    end if;
    v_cursor_raw := p_request ->> 'cursor';
    if pg_catalog.char_length(v_cursor_raw) not between 1 and 256
      or not (v_cursor_raw ~ '^[A-Za-z0-9_-]+$')
    then
      return pg_catalog.jsonb_build_object('status', 'rejected');
    end if;
    v_cursor_b64 := pg_catalog.translate(v_cursor_raw, '-_', '+/');
    if pg_catalog.length(v_cursor_b64) % 4 = 2 then
      v_cursor_b64 := v_cursor_b64 || '==';
    elsif pg_catalog.length(v_cursor_b64) % 4 = 3 then
      v_cursor_b64 := v_cursor_b64 || '=';
    elsif pg_catalog.length(v_cursor_b64) % 4 = 1 then
      return pg_catalog.jsonb_build_object('status', 'rejected');
    end if;
    begin
      v_cursor_decoded := pg_catalog.convert_from(pg_catalog.decode(v_cursor_b64, 'base64'), 'UTF8');
      v_cursor_parts := pg_catalog.string_to_array(v_cursor_decoded, '|');
      if pg_catalog.cardinality(v_cursor_parts) is distinct from 3
        or v_cursor_parts[1] is distinct from 'v1'
      then
        return pg_catalog.jsonb_build_object('status', 'rejected');
      end if;
      v_cursor_ts := v_cursor_parts[2]::timestamptz;
      v_cursor_customer := v_cursor_parts[3]::uuid;
    exception when others then
      return pg_catalog.jsonb_build_object('status', 'rejected');
    end;
    if v_cursor_ts is null or v_cursor_customer is null
      or v_cursor_parts[2] is distinct from pg_catalog.to_char(v_cursor_ts at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
      or v_cursor_parts[3] is distinct from v_cursor_customer::text
    then
      return pg_catalog.jsonb_build_object('status', 'rejected');
    end if;
  end if;

  -- Resolve permissions strictly from p_actor_id.
  -- branchId = null requires restaurant-wide scope (owner/admin); branch-scoped actors see only their branch.
  if v_branch is null then
    select pg_catalog.array_agg(distinct g.role_code)
    into v_roles
    from app.memberships m
    join app.branches b on b.restaurant_id = m.restaurant_id and b.id = m.branch_id
    join app.restaurants r on r.id = m.restaurant_id
    join app.membership_role_grants g on g.membership_id = m.id
    where m.user_id = p_actor_id
      and m.restaurant_id = v_restaurant
      and m.revoked_at is null
      and b.disabled_at is null
      and r.disabled_at is null
      and g.revoked_at is null
      and g.role_code in ('owner', 'admin');

    if v_roles is null then
      return pg_catalog.jsonb_build_object('status', 'denied');
    end if;
  else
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
      or not (v_roles && array['owner', 'admin', 'manager', 'supervisor', 'viewer', 'auditor'])
    then
      return pg_catalog.jsonb_build_object('status', 'denied');
    end if;
  end if;

  -- Phone is exposed only to actors with customers.read (viewer/auditor never have it).
  v_can_read_phone := (v_roles && array['owner', 'admin', 'manager', 'supervisor', 'cashier', 'waiter']);

  select r.time_zone into v_tz
  from app.restaurants r
  where r.id = v_restaurant and r.disabled_at is null;
  if v_tz is null then
    return pg_catalog.jsonb_build_object('status', 'denied');
  end if;

  v_start := v_from::timestamp at time zone v_tz;
  v_end := (v_to + 1)::timestamp at time zone v_tz;
  v_inactive_start := (v_from - 180)::timestamp at time zone v_tz;

  with paid_orders as materialized (
    select
      ofs.customer_id,
      o.branch_id,
      o.id as order_id,
      o.channel,
      pg_catalog.max(p.captured_at) as paid_at,
      pg_catalog.sum(p.amount_minor) as spent_minor,
      pg_catalog.min(p.currency) as min_currency,
      pg_catalog.max(p.currency) as max_currency
    from app.order_fulfillment_snapshots ofs
    join app.customers c
      on c.restaurant_id = ofs.restaurant_id
     and c.id = ofs.customer_id
     and c.deleted_at is null
    join app.orders o
      on o.restaurant_id = ofs.restaurant_id
     and o.branch_id = ofs.branch_id
     and o.id = ofs.order_id
     and o.status in ('paid', 'closed')
    join app.payments p
      on p.restaurant_id = o.restaurant_id
     and p.branch_id = o.branch_id
     and p.order_id = o.id
     and p.state = 'captured'
    where ofs.restaurant_id = v_restaurant
      and ofs.customer_id is not null
      and (v_branch is null or ofs.branch_id = v_branch)
    group by ofs.customer_id, o.branch_id, o.id, o.channel
  ),
  customer_stats as (
    select
      po.customer_id,
      pg_catalog.count(*) filter (where po.paid_at >= v_start and po.paid_at < v_end)::bigint as period_orders,
      coalesce(pg_catalog.sum(po.spent_minor) filter (where po.paid_at >= v_start and po.paid_at < v_end), 0)::numeric as period_spent_minor,
      pg_catalog.count(*) filter (where po.paid_at < v_start)::bigint as before_orders,
      pg_catalog.count(*) filter (where po.paid_at >= v_inactive_start and po.paid_at < v_start)::bigint as inactive_window_orders,
      pg_catalog.max(po.paid_at) filter (where po.paid_at < v_end) as last_purchase_at
    from paid_orders po
    group by po.customer_id
  ),
  segmented as (
    select
      cs.customer_id,
      case
        when cs.period_orders = 1 and cs.before_orders = 0 then 'new'
        when cs.period_orders >= v_min_orders then 'recurring'
        when cs.period_orders = 0 and cs.inactive_window_orders >= 1 then 'inactive'
        else null
      end as segment,
      cs.period_orders as orders_count,
      cs.period_spent_minor as spent_minor,
      cs.last_purchase_at
    from customer_stats cs
  ),
  filtered as materialized (
    select s.*
    from segmented s
    where s.segment is not null
      and (v_segment_filter is null or s.segment = v_segment_filter)
  ),
  page_plus_one as materialized (
    select f.*
    from filtered f
    where v_cursor_ts is null
       or f.last_purchase_at < v_cursor_ts
       or (f.last_purchase_at = v_cursor_ts and f.customer_id > v_cursor_customer)
    order by f.last_purchase_at desc, f.customer_id asc
    limit v_limit + 1
  ),
  page as materialized (
    select *
    from page_plus_one
    order by last_purchase_at desc, customer_id asc
    limit v_limit
  ),
  page_enriched as (
    select
      p.customer_id,
      c.display_name,
      p.segment,
      p.orders_count,
      p.spent_minor,
      p.last_purchase_at,
      case
        when p.orders_count = 0 then null
        else (
          select po.channel
          from paid_orders po
          where po.customer_id = p.customer_id
            and po.paid_at >= v_start
            and po.paid_at < v_end
          group by po.channel
          order by pg_catalog.count(*) desc, pg_catalog.max(po.paid_at) desc, po.channel asc
          limit 1
        )
      end as dominant_channel,
      case
        when v_can_read_phone then (
          select cp.display_value
          from app.customer_phones cp
          where cp.restaurant_id = v_restaurant
            and cp.customer_id = p.customer_id
            and cp.deleted_at is null
          order by cp.updated_at desc, cp.contact_id asc
          limit 1
        )
        else null
      end as phone
    from page p
    join app.customers c
      on c.restaurant_id = v_restaurant
     and c.id = p.customer_id
  )
  select
    (select pg_catalog.array_agg(distinct po.min_currency order by po.min_currency) from paid_orders po),
    coalesce((select pg_catalog.bool_or(po.min_currency is distinct from po.max_currency) from paid_orders po), false),
    coalesce((select pg_catalog.max(f.spent_minor) from filtered f), 0),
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
        ) || case
          when v_can_read_phone and pe.phone is not null
          then pg_catalog.jsonb_build_object('phone', pe.phone)
          else '{}'::jsonb
        end
        order by pe.last_purchase_at desc, pe.customer_id asc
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
        select f.segment, pg_catalog.count(*)::bigint as cnt
        from filtered f
        group by f.segment
      ) t on t.segment = seg.segment
    ),
    case
      when (select pg_catalog.count(*) from page_plus_one) > v_limit then (
        select pg_catalog.rtrim(
          pg_catalog.translate(
            pg_catalog.replace(
              pg_catalog.encode(
                pg_catalog.convert_to(
                  'v1|'
                    || pg_catalog.to_char(lp.last_purchase_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
                    || '|' || lp.customer_id::text,
                  'UTF8'
                ),
                'base64'
              ),
              E'\n',
              ''
            ),
            '+/',
            '-_'
          ),
          '='
        )
        from page lp
        order by lp.last_purchase_at desc, lp.customer_id asc
        offset v_limit - 1
        limit 1
      )
      else null
    end
  into v_currencies, v_has_mixed_order_currency, v_max_spent, v_items, v_totals, v_next_cursor;

  if v_has_mixed_order_currency
    or pg_catalog.cardinality(coalesce(v_currencies, array[]::text[])) > 1
    or v_max_spent > 9007199254740991
  then
    return pg_catalog.jsonb_build_object('status', 'conflict');
  end if;

  v_currency := coalesce(
    v_currencies[1],
    (
      select s.currency
      from app.cash_register_sessions s
      where s.restaurant_id = v_restaurant
        and (v_branch is null or s.branch_id = v_branch)
      order by s.opened_at desc, s.id asc
      limit 1
    ),
    'MXN'
  );

  return pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'restaurantId', v_restaurant::text,
    'branchId', case when v_branch is null then null else v_branch::text end,
    'from', v_from::text,
    'to', v_to::text,
    'currency', v_currency,
    'timeZone', v_tz,
    'items', v_items,
    'totalsBySegment', v_totals,
    'nextCursor', v_next_cursor
  );
end $function$;

alter function app_private.list_customer_segments(uuid, jsonb) owner to postgres;
revoke all on function app_private.list_customer_segments(uuid, jsonb)
  from public, anon, authenticated, service_role, app_api;
grant execute on function app_private.list_customer_segments(uuid, jsonb) to app_api;
comment on function app_private.list_customer_segments(uuid, jsonb) is
  'Read-only customer segments (new, recurring, inactive) over paid orders per ADR-017 §2.1; permissions resolved from p_actor_id.';

commit;
