begin;

-- Restaurant-level switch for asking customers for marketing consent. Default false: the panel stays
-- hidden and new grants are rejected until an owner/admin/manager turns it on. Existing evidence in
-- app.customer_consents is untouched and revocations are always accepted.
alter table app.restaurants
  add column marketing_consent_enabled boolean not null default false;

comment on column app.restaurants.marketing_consent_enabled is
  'When true, marketing consent is requested and new grants are accepted. When false, only revocations are accepted. Managed by owner/admin/manager and audited in app.marketing_consent_setting_events.';

create table app.marketing_consent_setting_events (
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
  constraint marketing_consent_setting_events_actor_scope_fk foreign key (restaurant_id, branch_id, actor_membership_id, actor_id)
    references app.memberships (restaurant_id, branch_id, id, user_id) on delete restrict,
  constraint marketing_consent_setting_events_idempotency_unique unique (actor_id, restaurant_id, branch_id, idempotency_key),
  constraint marketing_consent_setting_events_fingerprint_valid check (command_fingerprint ~ '^[0-9a-f]{64}$'),
  constraint marketing_consent_setting_events_idempotency_valid check (
    char_length(idempotency_key) between 1 and 200
    and idempotency_key = pg_catalog.btrim(idempotency_key)
    and idempotency_key !~ '[[:cntrl:]]'
  )
);

alter table app.marketing_consent_setting_events enable row level security;
alter table app.marketing_consent_setting_events force row level security;
revoke all on app.marketing_consent_setting_events from public, anon, authenticated, service_role, app_api;

create trigger marketing_consent_setting_events_immutable
  before update or delete or truncate on app.marketing_consent_setting_events
  for each statement execute function app_private.reject_customer_consent_mutation();
alter table app.marketing_consent_setting_events enable always trigger marketing_consent_setting_events_immutable;

comment on table app.marketing_consent_setting_events is
  'Server-only append-only command journal and audit for the per-restaurant marketing consent switch. branch_id is the branch whose membership authorized the command; the value applies to the whole restaurant. Fingerprint binds the command, actor and scope.';

create function app_private.read_marketing_consent_setting(p_actor_id uuid, p_request jsonb)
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

  -- Same roles that can read consents: the customer profile needs to know whether to show the panel.
  select r.marketing_consent_enabled into v_enabled
  from app.memberships m
  join app.branches b on b.restaurant_id = m.restaurant_id and b.id = m.branch_id
  join app.restaurants r on r.id = m.restaurant_id
  join app.membership_role_grants g on g.membership_id = m.id
  where m.user_id = p_actor_id and m.restaurant_id = v_restaurant and m.branch_id = v_branch
    and m.revoked_at is null and b.disabled_at is null and r.disabled_at is null
    and g.revoked_at is null
    and g.role_code in ('owner', 'admin', 'manager', 'supervisor', 'cashier', 'waiter')
  limit 1;
  if v_enabled is null then return pg_catalog.jsonb_build_object('status', 'denied'); end if;

  return pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'scope', pg_catalog.jsonb_build_object('restaurantId', v_restaurant::text, 'branchId', v_branch::text),
    'enabled', v_enabled
  );
end
$function$;

alter function app_private.read_marketing_consent_setting(uuid, jsonb) owner to postgres;
revoke all on function app_private.read_marketing_consent_setting(uuid, jsonb) from public, anon, authenticated, service_role, app_api;
grant execute on function app_private.read_marketing_consent_setting(uuid, jsonb) to app_api;
comment on function app_private.read_marketing_consent_setting(uuid, jsonb) is
  'Reads the per-restaurant marketing consent switch for any role allowed to read customer consents.';

create function app_private.set_marketing_consent_setting(p_actor_id uuid, p_command jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  v_keys constant text[] := array[
    'schemaVersion', 'scope', 'enabled', 'eventId', 'idempotencyKey', 'deviceId', 'occurredAt'
  ];
  v_uuid_pattern constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
  v_restaurant uuid;
  v_branch uuid;
  v_event uuid;
  v_device uuid;
  v_occurred timestamptz;
  v_enabled boolean;
  v_member uuid;
  v_fingerprint text;
  v_stored app.marketing_consent_setting_events%rowtype;
begin
  if p_actor_id is null
    or not app_private.jsonb_has_exact_keys(p_command, v_keys)
    or not app_private.jsonb_has_exact_keys(p_command -> 'scope', array['restaurantId', 'branchId'])
    or p_command -> 'schemaVersion' is distinct from '1'::jsonb
    or pg_catalog.jsonb_typeof(p_command -> 'enabled') is distinct from 'boolean'
    or not coalesce(p_command ->> 'eventId' ~ v_uuid_pattern, false)
    or not coalesce(p_command ->> 'deviceId' ~ v_uuid_pattern, false)
    or not coalesce(p_command ->> 'idempotencyKey' ~ v_uuid_pattern, false)
    or pg_catalog.jsonb_typeof(p_command -> 'occurredAt') is distinct from 'string'
  then return pg_catalog.jsonb_build_object('status', 'rejected'); end if;

  begin
    v_restaurant := (p_command #>> '{scope,restaurantId}')::uuid;
    v_branch := (p_command #>> '{scope,branchId}')::uuid;
    v_event := (p_command ->> 'eventId')::uuid;
    v_device := (p_command ->> 'deviceId')::uuid;
    v_occurred := (p_command ->> 'occurredAt')::timestamptz;
  exception when data_exception then
    return pg_catalog.jsonb_build_object('status', 'rejected');
  end;
  v_enabled := (p_command ->> 'enabled')::boolean;
  if v_restaurant is null or v_branch is null or v_event is null or v_device is null or v_occurred is null
    or p_command ->> 'occurredAt' is distinct from pg_catalog.to_char(v_occurred at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  then return pg_catalog.jsonb_build_object('status', 'rejected'); end if;

  -- The restaurant row is locked for update from the start (not shared and upgraded later): two
  -- branches changing the same restaurant value serialize instead of deadlocking, and the same lock
  -- serializes idempotency below and any concurrent grant in record_customer_consent.
  select m.id into v_member from app.memberships m
    join app.branches b on b.id = m.branch_id and b.restaurant_id = m.restaurant_id
    join app.restaurants r on r.id = m.restaurant_id
    join app.membership_role_grants g on g.membership_id = m.id
    where m.user_id = p_actor_id and m.restaurant_id = v_restaurant and m.branch_id = v_branch
      and m.revoked_at is null and b.disabled_at is null and r.disabled_at is null
      and g.revoked_at is null and g.role_code in ('owner', 'admin', 'manager')
    order by g.role_code limit 1
    for no key update of r for share of m, b, g;
  if v_member is null then return pg_catalog.jsonb_build_object('status', 'denied'); end if;

  v_fingerprint := encode(pg_catalog.sha256(convert_to(
    'marketing_consent_setting.updated:' || p_command::text || ':' || p_actor_id::text, 'UTF8')), 'hex');

  select * into v_stored from app.marketing_consent_setting_events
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

  -- event_id is unique across restaurants, so a collision is resolved by the constraint itself; the
  -- value change is rolled back together with the rejected journal row.
  begin
    update app.restaurants set marketing_consent_enabled = v_enabled where id = v_restaurant;
    insert into app.marketing_consent_setting_events(
      event_id, restaurant_id, branch_id, actor_id, actor_membership_id, device_id,
      idempotency_key, command_fingerprint, enabled, occurred_at
    ) values (
      v_event, v_restaurant, v_branch, p_actor_id, v_member, v_device,
      p_command ->> 'idempotencyKey', v_fingerprint, v_enabled, v_occurred
    );
  exception when unique_violation then
    return pg_catalog.jsonb_build_object('status', 'conflict');
  end;

  return pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'scope', pg_catalog.jsonb_build_object('restaurantId', v_restaurant::text, 'branchId', v_branch::text),
    'enabled', v_enabled,
    'replayed', false
  );
end
$function$;

alter function app_private.set_marketing_consent_setting(uuid, jsonb) owner to postgres;
revoke all on function app_private.set_marketing_consent_setting(uuid, jsonb) from public, anon, authenticated, service_role, app_api;
grant execute on function app_private.set_marketing_consent_setting(uuid, jsonb) to app_api;
comment on function app_private.set_marketing_consent_setting(uuid, jsonb) is
  'Sets the per-restaurant marketing consent switch (owner/admin/manager) with idempotency and append-only audit.';

-- Same definition as 20261202000100_customer_consents.sql plus the switch check for new grants.
create or replace function app_private.record_customer_consent(p_actor_id uuid, p_request jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  v_allowed_keys constant text[] := array[
    'schemaVersion', 'restaurantId', 'customerId', 'channel', 'state',
    'deviceId', 'occurredAt', 'idempotencyKey', 'reason', 'textVersion', 'textHash'
  ];
  v_uuid_pattern constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
  v_restaurant uuid;
  v_customer uuid;
  v_device uuid;
  v_idempotency_key uuid;
  v_channel text;
  v_state text;
  v_text_version text;
  v_text_hash text;
  v_occurred_raw text;
  v_occurred_at timestamptz;
  v_reason text;
  v_existing app.customer_consents%rowtype;
  v_current app.customer_consents%rowtype;
  v_prev_received_at timestamptz;
  v_received_at timestamptz;
  v_marketing_enabled boolean;
begin
  if p_actor_id is null
    or p_request is null
    or pg_catalog.jsonb_typeof(p_request) is distinct from 'object'
    or not (
      p_request ? 'schemaVersion'
      and p_request ? 'restaurantId'
      and p_request ? 'customerId'
      and p_request ? 'channel'
      and p_request ? 'state'
      and p_request ? 'deviceId'
      and p_request ? 'occurredAt'
      and p_request ? 'idempotencyKey'
      and p_request ? 'textVersion'
      and p_request ? 'textHash'
    )
    or exists (
      select 1
      from pg_catalog.jsonb_object_keys(p_request) as k(key)
      where not (k.key = any(v_allowed_keys))
    )
    or p_request -> 'schemaVersion' is distinct from '1'::jsonb
    or pg_catalog.jsonb_typeof(p_request -> 'restaurantId') is distinct from 'string'
    or pg_catalog.jsonb_typeof(p_request -> 'customerId') is distinct from 'string'
    or pg_catalog.jsonb_typeof(p_request -> 'channel') is distinct from 'string'
    or pg_catalog.jsonb_typeof(p_request -> 'state') is distinct from 'string'
    or pg_catalog.jsonb_typeof(p_request -> 'deviceId') is distinct from 'string'
    or pg_catalog.jsonb_typeof(p_request -> 'occurredAt') is distinct from 'string'
    or pg_catalog.jsonb_typeof(p_request -> 'idempotencyKey') is distinct from 'string'
    or pg_catalog.jsonb_typeof(p_request -> 'textVersion') is distinct from 'string'
    or pg_catalog.jsonb_typeof(p_request -> 'textHash') is distinct from 'string'
  then
    return pg_catalog.jsonb_build_object('status', 'rejected');
  end if;

  if not coalesce((p_request ->> 'restaurantId') ~* v_uuid_pattern, false)
    or not coalesce((p_request ->> 'customerId') ~* v_uuid_pattern, false)
    or not coalesce((p_request ->> 'deviceId') ~* v_uuid_pattern, false)
    or not coalesce((p_request ->> 'idempotencyKey') ~* v_uuid_pattern, false)
  then
    return pg_catalog.jsonb_build_object('status', 'rejected');
  end if;

  begin
    v_restaurant := (p_request ->> 'restaurantId')::uuid;
    v_customer := (p_request ->> 'customerId')::uuid;
    v_device := (p_request ->> 'deviceId')::uuid;
    v_idempotency_key := (p_request ->> 'idempotencyKey')::uuid;
  exception when data_exception then
    return pg_catalog.jsonb_build_object('status', 'rejected');
  end;

  v_channel := p_request ->> 'channel';
  v_state := p_request ->> 'state';
  v_text_version := p_request ->> 'textVersion';
  v_text_hash := p_request ->> 'textHash';
  v_occurred_raw := p_request ->> 'occurredAt';

  if v_restaurant is null
    or v_customer is null
    or v_device is null
    or v_idempotency_key is null
    or v_channel not in ('marketing_email', 'marketing_whatsapp', 'marketing_sms')
    or v_state not in ('granted', 'revoked')
    or pg_catalog.char_length(v_text_version) not between 1 and 64
    or v_text_version <> pg_catalog.btrim(v_text_version)
    or v_text_version ~ '[[:cntrl:]]'
    or not (v_text_hash ~ '^[0-9a-f]{64}$')
    or not (v_occurred_raw ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$')
  then
    return pg_catalog.jsonb_build_object('status', 'rejected');
  end if;

  begin
    v_occurred_at := v_occurred_raw::timestamptz;
  exception when data_exception then
    return pg_catalog.jsonb_build_object('status', 'rejected');
  end;
  if v_occurred_at is null then
    return pg_catalog.jsonb_build_object('status', 'rejected');
  end if;

  if p_request ? 'reason' and p_request -> 'reason' <> 'null'::jsonb then
    if pg_catalog.jsonb_typeof(p_request -> 'reason') is distinct from 'string' then
      return pg_catalog.jsonb_build_object('status', 'rejected');
    end if;
    v_reason := p_request ->> 'reason';
    if pg_catalog.char_length(pg_catalog.btrim(v_reason)) not between 1 and 200
      or v_reason <> pg_catalog.btrim(v_reason)
      or v_reason ~ '[[:cntrl:]]'
    then
      return pg_catalog.jsonb_build_object('status', 'rejected');
    end if;
  else
    v_reason := null;
  end if;

  if v_state = 'revoked' and v_reason is null then
    return pg_catalog.jsonb_build_object('status', 'rejected');
  end if;

  -- Permission check: customers.update in v_restaurant (RBAC matrix v1).
  if not exists (
    select 1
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
      and g.role_code in ('owner', 'admin', 'manager', 'supervisor', 'cashier', 'waiter')
  ) then
    return pg_catalog.jsonb_build_object('status', 'denied');
  end if;

  -- Customer must exist and belong to v_restaurant (and not be deleted).
  perform 1
  from app.customers c
  where c.restaurant_id = v_restaurant
    and c.id = v_customer
    and c.deleted_at is null;
  if not found then
    return pg_catalog.jsonb_build_object('status', 'denied');
  end if;

  -- Serialize idempotency check and monotonic received_at assignment in deterministic lock order.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('customer-consent-idem:' || v_restaurant::text || ':' || v_idempotency_key::text, 0)
  );
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('customer-consent-cust:' || v_restaurant::text || ':' || v_customer::text, 0)
  );

  select *
  into v_existing
  from app.customer_consents cc
  where cc.restaurant_id = v_restaurant
    and cc.idempotency_key = v_idempotency_key;

  if found then
    if v_existing.customer_id is distinct from v_customer
      or v_existing.channel is distinct from v_channel
      or v_existing.state is distinct from v_state
      or v_existing.text_version is distinct from v_text_version
      or v_existing.text_hash is distinct from v_text_hash
      or v_existing.device_id is distinct from v_device
      or v_existing.occurred_at is distinct from v_occurred_at
      or v_existing.reason is distinct from v_reason
    then
      return pg_catalog.jsonb_build_object('status', 'conflict');
    end if;

    select *
    into v_current
    from app.customer_consents cc
    where cc.restaurant_id = v_restaurant
      and cc.customer_id = v_customer
      and cc.channel = v_channel
    order by cc.received_at desc, cc.id desc
    limit 1;

    return pg_catalog.jsonb_build_object(
      'status', 'replayed',
      'schemaVersion', 1,
      'restaurantId', v_restaurant::text,
      'customerId', v_customer::text,
      'eventId', v_current.id::text,
      'channel', v_current.channel,
      'state', v_current.state,
      'allowed', (v_current.state = 'granted'),
      'textVersion', v_current.text_version,
      'textHash', v_current.text_hash,
      'occurredAt', pg_catalog.to_char(v_current.occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'receivedAt', pg_catalog.to_char(v_current.received_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'reason', v_current.reason
    );
  end if;

  -- New grants require the restaurant switch. The shared row lock conflicts with the row lock taken by
  -- set_marketing_consent_setting, so a grant either commits before the switch goes off or sees it off.
  -- Revocations and replays (resolved above) never depend on the switch.
  if v_state = 'granted' then
    select r.marketing_consent_enabled into v_marketing_enabled
    from app.restaurants r
    where r.id = v_restaurant
    for share;
    if v_marketing_enabled is distinct from true then
      return pg_catalog.jsonb_build_object('status', 'disabled');
    end if;
  end if;

  select pg_catalog.max(cc.received_at)
  into v_prev_received_at
  from app.customer_consents cc
  where cc.restaurant_id = v_restaurant
    and cc.customer_id = v_customer;

  v_received_at := pg_catalog.date_trunc('milliseconds', pg_catalog.clock_timestamp());
  if v_prev_received_at is not null and v_received_at <= v_prev_received_at then
    v_received_at := pg_catalog.date_trunc('milliseconds', v_prev_received_at) + interval '1 millisecond';
  end if;

  begin
    insert into app.customer_consents (
      restaurant_id,
      customer_id,
      channel,
      state,
      text_version,
      text_hash,
      actor_id,
      device_id,
      occurred_at,
      received_at,
      idempotency_key,
      reason
    ) values (
      v_restaurant,
      v_customer,
      v_channel,
      v_state,
      v_text_version,
      v_text_hash,
      p_actor_id,
      v_device,
      v_occurred_at,
      v_received_at,
      v_idempotency_key,
      v_reason
    );
  exception when unique_violation then
    return pg_catalog.jsonb_build_object('status', 'conflict');
  end;

  select *
  into v_current
  from app.customer_consents cc
  where cc.restaurant_id = v_restaurant
    and cc.customer_id = v_customer
    and cc.channel = v_channel
  order by cc.received_at desc, cc.id desc
  limit 1;

  return pg_catalog.jsonb_build_object(
    'status', 'ok',
    'schemaVersion', 1,
    'restaurantId', v_restaurant::text,
    'customerId', v_customer::text,
    'eventId', v_current.id::text,
    'channel', v_current.channel,
    'state', v_current.state,
    'allowed', (v_current.state = 'granted'),
    'textVersion', v_current.text_version,
    'textHash', v_current.text_hash,
    'occurredAt', pg_catalog.to_char(v_current.occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'receivedAt', pg_catalog.to_char(v_current.received_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'reason', v_current.reason
  );
end $function$;

alter function app_private.record_customer_consent(uuid, jsonb) owner to postgres;
revoke all on function app_private.record_customer_consent(uuid, jsonb)
  from public, anon, authenticated, service_role, app_api;
grant execute on function app_private.record_customer_consent(uuid, jsonb) to app_api;
comment on function app_private.record_customer_consent(uuid, jsonb) is
  'Appends one immutable customer marketing consent event with idempotency and customers.update RBAC per ADR-017 §2.3; new grants require app.restaurants.marketing_consent_enabled.';

commit;
