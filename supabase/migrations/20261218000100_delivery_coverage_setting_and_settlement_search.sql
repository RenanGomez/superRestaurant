begin;

-- Branch-level switch for delivery coverage validation. Default true keeps the existing behavior
-- for every branch. When false, quotes/matches ignore configured zones and charge $0 shipping.
alter table app.branches
  add column if not exists delivery_coverage_enabled boolean not null default true;

comment on column app.branches.delivery_coverage_enabled is
  'When true, delivery quotes/match require a configured coverage zone. When false, no coverage validation is applied and shipping is always $0.00. Managed from /app/delivery-zones (owner/admin/manager) and audited in app.delivery_coverage_setting_events.';

create table app.delivery_coverage_setting_events (
  event_id uuid primary key,
  restaurant_id uuid not null,
  branch_id uuid not null,
  actor_id uuid not null references auth.users (id) on delete restrict,
  actor_membership_id uuid not null,
  device_id uuid not null,
  idempotency_key text not null,
  command_fingerprint text not null,
  enabled boolean not null,
  occurred_at timestamptz not null,
  received_at timestamptz not null default pg_catalog.clock_timestamp(),
  constraint delivery_coverage_setting_events_actor_scope_fk foreign key (restaurant_id, branch_id, actor_membership_id, actor_id)
    references app.memberships (restaurant_id, branch_id, id, user_id) on delete restrict,
  constraint delivery_coverage_setting_events_idempotency_unique unique (actor_id, restaurant_id, branch_id, idempotency_key),
  constraint delivery_coverage_setting_events_fingerprint_valid check (command_fingerprint ~ '^[0-9a-f]{64}$'),
  constraint delivery_coverage_setting_events_idempotency_valid check (
    char_length(idempotency_key) between 1 and 200
    and idempotency_key = pg_catalog.btrim(idempotency_key)
    and idempotency_key !~ '[[:cntrl:]]'
  ),
  constraint delivery_coverage_setting_events_timestamp_order check (received_at >= occurred_at)
);

alter table app.delivery_coverage_setting_events enable row level security;
alter table app.delivery_coverage_setting_events force row level security;
revoke all on app.delivery_coverage_setting_events from public, anon, authenticated, service_role, app_api;

comment on table app.delivery_coverage_setting_events is
  'Server-only append-only command journal and audit for the per-branch delivery coverage switch. Fingerprint binds the command, actor and scope; replay never re-derives a result.';

-- Internal, caller-authorized feed used by the delivery quote/match service. Like
-- list_active_delivery_zones_for_quote, the API must authorize the actor before calling it.
create or replace function app_private.get_branch_delivery_coverage_enabled(p_restaurant_id uuid, p_branch_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  v_enabled boolean;
begin
  if p_restaurant_id is null or p_branch_id is null then
    return pg_catalog.jsonb_build_object('status', 'rejected');
  end if;
  select b.delivery_coverage_enabled into v_enabled
  from app.branches b
  where b.restaurant_id = p_restaurant_id and b.id = p_branch_id;
  if v_enabled is null then
    return pg_catalog.jsonb_build_object('status', 'missing');
  end if;
  return pg_catalog.jsonb_build_object('enabled', v_enabled);
end
$function$;

alter function app_private.get_branch_delivery_coverage_enabled(uuid, uuid) owner to postgres;
revoke all on function app_private.get_branch_delivery_coverage_enabled(uuid, uuid) from public, anon, authenticated, service_role, app_api;
grant execute on function app_private.get_branch_delivery_coverage_enabled(uuid, uuid) to app_api;

create or replace function app_private.read_delivery_coverage_setting(p_actor_id uuid, p_request jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  v_restaurant uuid;
  v_branch uuid;
  v_enabled boolean;
begin
  if p_actor_id is null
    or not app_private.jsonb_has_exact_keys(p_request, array['schemaVersion', 'scope'])
    or not app_private.jsonb_has_exact_keys(p_request -> 'scope', array['restaurantId', 'branchId'])
    or p_request -> 'schemaVersion' is distinct from '1'::jsonb
  then return pg_catalog.jsonb_build_object('status', 'rejected'); end if;

  begin
    v_restaurant := (p_request #>> '{scope,restaurantId}')::uuid;
    v_branch := (p_request #>> '{scope,branchId}')::uuid;
  exception when invalid_text_representation then
    return pg_catalog.jsonb_build_object('status', 'rejected');
  end;
  if v_restaurant is null or v_branch is null then
    return pg_catalog.jsonb_build_object('status', 'rejected');
  end if;

  if not exists (
    select 1 from app.memberships m
    join app.branches b on b.restaurant_id = m.restaurant_id and b.id = m.branch_id
    join app.restaurants r on r.id = m.restaurant_id
    join app.membership_role_grants g on g.membership_id = m.id
    where m.user_id = p_actor_id and m.restaurant_id = v_restaurant and m.branch_id = v_branch
      and m.revoked_at is null and b.disabled_at is null and r.disabled_at is null
      and g.revoked_at is null and g.role_code in ('owner', 'admin', 'manager')
  ) then return pg_catalog.jsonb_build_object('status', 'denied'); end if;

  select b.delivery_coverage_enabled into v_enabled
  from app.branches b
  where b.restaurant_id = v_restaurant and b.id = v_branch;
  if v_enabled is null then return pg_catalog.jsonb_build_object('status', 'missing'); end if;

  return pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'scope', pg_catalog.jsonb_build_object('restaurantId', v_restaurant::text, 'branchId', v_branch::text),
    'enabled', v_enabled
  );
end
$function$;

alter function app_private.read_delivery_coverage_setting(uuid, jsonb) owner to postgres;
revoke all on function app_private.read_delivery_coverage_setting(uuid, jsonb) from public, anon, authenticated, service_role, app_api;
grant execute on function app_private.read_delivery_coverage_setting(uuid, jsonb) to app_api;

create or replace function app_private.set_delivery_coverage_setting(p_actor_id uuid, p_command jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  v_keys constant text[] := array[
    'schemaVersion', 'scope', 'enabled', 'eventId', 'idempotencyKey', 'deviceId', 'occurredAt'
  ];
  v_restaurant uuid;
  v_branch uuid;
  v_event uuid;
  v_device uuid;
  v_occurred timestamptz;
  v_enabled boolean;
  v_member uuid;
  v_fingerprint text;
  v_stored app.delivery_coverage_setting_events%rowtype;
begin
  if p_actor_id is null
    or not app_private.jsonb_has_exact_keys(p_command, v_keys)
    or not app_private.jsonb_has_exact_keys(p_command -> 'scope', array['restaurantId', 'branchId'])
    or p_command -> 'schemaVersion' is distinct from '1'::jsonb
    or pg_catalog.jsonb_typeof(p_command -> 'enabled') is distinct from 'boolean'
    or not coalesce(p_command ->> 'eventId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$', false)
    or not coalesce(p_command ->> 'deviceId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$', false)
    or not coalesce(p_command ->> 'idempotencyKey' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$', false)
    or pg_catalog.jsonb_typeof(p_command -> 'occurredAt') is distinct from 'string'
    or p_command -> 'occurredAt' = 'null'::jsonb
  then return pg_catalog.jsonb_build_object('status', 'rejected'); end if;

  begin
    v_restaurant := (p_command #>> '{scope,restaurantId}')::uuid;
    v_branch := (p_command #>> '{scope,branchId}')::uuid;
    v_event := (p_command ->> 'eventId')::uuid;
    v_device := (p_command ->> 'deviceId')::uuid;
    v_occurred := (p_command ->> 'occurredAt')::timestamptz;
  exception when invalid_text_representation or numeric_value_out_of_range
    or datetime_field_overflow or invalid_datetime_format then
    return pg_catalog.jsonb_build_object('status', 'rejected');
  end;
  v_enabled := (p_command ->> 'enabled')::boolean;
  if v_restaurant is null or v_branch is null or v_event is null or v_device is null or v_occurred is null
    or p_command ->> 'occurredAt' is distinct from pg_catalog.to_char(v_occurred at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  then return pg_catalog.jsonb_build_object('status', 'rejected'); end if;

  select m.id into v_member from app.memberships m
    join app.branches b on b.id = m.branch_id and b.restaurant_id = m.restaurant_id
    join app.restaurants r on r.id = m.restaurant_id
    join app.membership_role_grants g on g.membership_id = m.id
    where m.user_id = p_actor_id and m.restaurant_id = v_restaurant and m.branch_id = v_branch
      and m.revoked_at is null and b.disabled_at is null and r.disabled_at is null
      and g.revoked_at is null and g.role_code in ('owner', 'admin', 'manager')
    order by g.role_code limit 1 for share of m, b, r, g;
  if v_member is null then return pg_catalog.jsonb_build_object('status', 'denied'); end if;

  v_fingerprint := encode(pg_catalog.sha256(convert_to(
    'delivery_coverage_setting.updated:' || p_command::text || ':' || p_actor_id::text, 'UTF8')), 'hex');
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'delivery-coverage-setting:' || p_actor_id::text || ':' || v_restaurant::text || ':' || v_branch::text
      || ':' || (p_command ->> 'idempotencyKey'), 0));

  select * into v_stored from app.delivery_coverage_setting_events
    where actor_id = p_actor_id and restaurant_id = v_restaurant and branch_id = v_branch
      and idempotency_key = p_command ->> 'idempotencyKey';
  if found then
    if v_stored.command_fingerprint <> v_fingerprint then
      return pg_catalog.jsonb_build_object('status', 'conflict');
    end if;
    return pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'scope', pg_catalog.jsonb_build_object('restaurantId', v_restaurant::text, 'branchId', v_branch::text),
      'enabled', v_stored.enabled,
      'replayed', true
    );
  end if;

  if exists (select 1 from app.delivery_coverage_setting_events where event_id = v_event) then
    return pg_catalog.jsonb_build_object('status', 'conflict');
  end if;

  update app.branches
  set delivery_coverage_enabled = v_enabled
  where restaurant_id = v_restaurant and id = v_branch;
  if not found then return pg_catalog.jsonb_build_object('status', 'missing'); end if;

  insert into app.delivery_coverage_setting_events(
    event_id, restaurant_id, branch_id, actor_id, actor_membership_id, device_id,
    idempotency_key, command_fingerprint, enabled, occurred_at
  ) values (
    v_event, v_restaurant, v_branch, p_actor_id, v_member, v_device,
    p_command ->> 'idempotencyKey', v_fingerprint, v_enabled, v_occurred
  );

  return pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'scope', pg_catalog.jsonb_build_object('restaurantId', v_restaurant::text, 'branchId', v_branch::text),
    'enabled', v_enabled,
    'replayed', false
  );
end
$function$;

alter function app_private.set_delivery_coverage_setting(uuid, jsonb) owner to postgres;
revoke all on function app_private.set_delivery_coverage_setting(uuid, jsonb) from public, anon, authenticated, service_role, app_api;
grant execute on function app_private.set_delivery_coverage_setting(uuid, jsonb) to app_api;

-- Partial-name settlement search: match anywhere in the normalized name, keeping exact and
-- prefix matches first so typing the beginning of a colony still ranks it ahead.
create or replace function app_private.search_settlements(p_actor_id uuid, p_request jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  v_restaurant uuid;
  v_branch uuid;
  v_branch_name text;
  v_locality text;
  v_region text;
  v_country text;
  v_query text;
  v_postal_code text;
  v_limit integer;
  v_settlements jsonb;
begin
  if p_actor_id is null
    or not app_private.jsonb_has_exact_keys(p_request, array['schemaVersion', 'scope', 'query', 'postalCode', 'limit'])
    or not app_private.jsonb_has_exact_keys(p_request -> 'scope', array['restaurantId', 'branchId'])
    or p_request -> 'schemaVersion' is distinct from '1'::jsonb
  then return pg_catalog.jsonb_build_object('status', 'rejected'); end if;

  begin
    v_restaurant := (p_request #>> '{scope,restaurantId}')::uuid;
    v_branch := (p_request #>> '{scope,branchId}')::uuid;
  exception when invalid_text_representation then
    return pg_catalog.jsonb_build_object('status', 'rejected');
  end;
  if v_restaurant is null or v_branch is null then
    return pg_catalog.jsonb_build_object('status', 'rejected');
  end if;

  if pg_catalog.jsonb_typeof(p_request -> 'limit') is distinct from 'number'
    or not coalesce(p_request ->> 'limit' ~ '^(0|[1-9][0-9]*)$', false)
  then return pg_catalog.jsonb_build_object('status', 'rejected'); end if;
  v_limit := (p_request ->> 'limit')::integer;
  if v_limit not between 1 and 50 then
    return pg_catalog.jsonb_build_object('status', 'rejected');
  end if;

  if (p_request -> 'query' = 'null'::jsonb) = (p_request -> 'postalCode' = 'null'::jsonb) then
    return pg_catalog.jsonb_build_object('status', 'rejected');
  end if;
  if p_request -> 'query' <> 'null'::jsonb then
    if pg_catalog.jsonb_typeof(p_request -> 'query') is distinct from 'string' then
      return pg_catalog.jsonb_build_object('status', 'rejected');
    end if;
    v_query := app_private.normalize_settlement_name(p_request ->> 'query');
    if pg_catalog.char_length(v_query) not between 2 and 40 then
      return pg_catalog.jsonb_build_object('status', 'rejected');
    end if;
  else
    v_postal_code := p_request ->> 'postalCode';
    if v_postal_code is null or v_postal_code !~ '^[0-9]{5}$' then
      return pg_catalog.jsonb_build_object('status', 'rejected');
    end if;
  end if;

  if not exists (
    select 1 from app.memberships m
    join app.branches b on b.restaurant_id = m.restaurant_id and b.id = m.branch_id
    join app.restaurants r on r.id = m.restaurant_id
    join app.membership_role_grants g on g.membership_id = m.id
    where m.user_id = p_actor_id and m.restaurant_id = v_restaurant and m.branch_id = v_branch
      and m.revoked_at is null and b.disabled_at is null and r.disabled_at is null
      and g.revoked_at is null
      and g.role_code in ('owner', 'admin', 'manager', 'supervisor', 'cashier', 'waiter')
  ) then return pg_catalog.jsonb_build_object('status', 'denied'); end if;

  select name, locality, region, country_code into v_branch_name, v_locality, v_region, v_country
  from app.branches where restaurant_id = v_restaurant and id = v_branch;
  if v_branch_name is null then
    return pg_catalog.jsonb_build_object('status', 'denied');
  end if;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'settlementId', s.id::text,
    'name', s.name,
    'postalCode', s.postal_code,
    'settlementType', s.settlement_type,
    'municipality', s.municipality,
    'state', s.state,
    'countryCode', s.country_code
  ) order by s.normalized_name, s.postal_code, s.settlement_type, s.id), '[]'::jsonb)
  into v_settlements
  from (
    select candidate.*
    from app.settlements candidate
    where candidate.municipality = v_locality and candidate.state = v_region
      and (
        (v_query is not null and pg_catalog.strpos(candidate.normalized_name, v_query) > 0)
        or (v_postal_code is not null and candidate.postal_code = v_postal_code)
      )
    order by
      case when v_query is not null and candidate.normalized_name = v_query then 0
           when v_query is not null and candidate.normalized_name like v_query || '%' then 1
           else 2 end,
      case when v_query is not null then pg_catalog.strpos(candidate.normalized_name, v_query) else 0 end,
      candidate.normalized_name,
      candidate.postal_code,
      candidate.settlement_type,
      candidate.id
    limit v_limit
  ) s;

  return pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'scope', pg_catalog.jsonb_build_object('restaurantId', v_restaurant::text, 'branchId', v_branch::text),
    'branch', pg_catalog.jsonb_build_object(
      'name', v_branch_name,
      'locality', v_locality,
      'region', v_region,
      'countryCode', v_country
    ),
    'settlements', v_settlements
  );
end
$function$;

alter function app_private.search_settlements(uuid, jsonb) owner to postgres;
revoke all on function app_private.search_settlements(uuid, jsonb) from public, anon, authenticated, service_role, app_api;
grant execute on function app_private.search_settlements(uuid, jsonb) to app_api;

commit;
