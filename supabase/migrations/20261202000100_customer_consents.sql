begin;

-- Immutable, append-only marketing consent ledger per ADR-017 §2.3.
-- Effective state for (customer_id, channel) is always the latest event ordered by (received_at desc, id desc).
-- A customer without events is never contactable. Corrections are new events; UPDATE/DELETE/TRUNCATE are blocked.
-- Table is not exposed via Data API (RLS enabled + forced, zero policies, all role privileges revoked).

create table app.customer_consents (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  restaurant_id uuid not null,
  customer_id uuid not null,
  channel text not null,
  state text not null,
  text_version text not null,
  text_hash text not null,
  actor_id uuid not null references auth.users (id) on delete restrict,
  device_id uuid not null,
  occurred_at timestamptz not null,
  received_at timestamptz not null default pg_catalog.now(),
  idempotency_key uuid not null,
  reason text,
  constraint customer_consents_customer_fk foreign key (restaurant_id, customer_id)
    references app.customers (restaurant_id, id) on delete restrict,
  constraint customer_consents_idempotency_unique unique (restaurant_id, idempotency_key),
  constraint customer_consents_channel_valid check (
    channel in ('marketing_email', 'marketing_whatsapp', 'marketing_sms')
  ),
  constraint customer_consents_state_valid check (
    state in ('granted', 'revoked')
  ),
  constraint customer_consents_text_version_valid check (
    pg_catalog.char_length(text_version) between 1 and 64
    and text_version = pg_catalog.btrim(text_version)
    and text_version !~ '[[:cntrl:]]'
  ),
  constraint customer_consents_text_hash_valid check (
    text_hash ~ '^[0-9a-f]{64}$'
  ),
  constraint customer_consents_reason_valid check (
    (state = 'granted' and (
      reason is null
      or (
        pg_catalog.char_length(pg_catalog.btrim(reason)) between 1 and 200
        and reason = pg_catalog.btrim(reason)
        and reason !~ '[[:cntrl:]]'
      )
    ))
    or (
      state = 'revoked'
      and reason is not null
      and pg_catalog.char_length(pg_catalog.btrim(reason)) between 1 and 200
      and reason = pg_catalog.btrim(reason)
      and reason !~ '[[:cntrl:]]'
    )
  )
);

create index customer_consents_customer_channel_received_idx
  on app.customer_consents (restaurant_id, customer_id, channel, received_at desc, id desc);

alter table app.customer_consents enable row level security;
alter table app.customer_consents force row level security;

revoke all on app.customer_consents
  from public, anon, authenticated, service_role, app_api;

comment on table app.customer_consents is
  'Immutable append-only marketing consent evidence per ADR-017 §2.3; no PII stored, server-only via app_private functions.';

create function app_private.reject_customer_consent_mutation()
returns trigger language plpgsql set search_path = '' as $function$
begin
  raise exception using errcode = '42501', message = 'CUSTOMER_CONSENTS_IMMUTABLE';
end $function$;

alter function app_private.reject_customer_consent_mutation() owner to postgres;
revoke all on function app_private.reject_customer_consent_mutation()
  from public, anon, authenticated, service_role, app_api;

create trigger customer_consents_immutable
  before update or delete or truncate on app.customer_consents
  for each statement execute function app_private.reject_customer_consent_mutation();
-- The table owner can still disable this trigger with ALTER TABLE ... DISABLE TRIGGER.
alter table app.customer_consents enable always trigger customer_consents_immutable;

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
  'Appends one immutable customer marketing consent event with idempotency and customers.update RBAC per ADR-017 §2.3.';

create or replace function app_private.read_customer_consent_state(p_actor_id uuid, p_request jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  v_allowed_keys constant text[] := array[
    'schemaVersion', 'restaurantId', 'customerId', 'limit', 'cursor'
  ];
  v_uuid_pattern constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
  v_restaurant uuid;
  v_customer uuid;
  v_limit integer := 20;
  v_cursor_raw text;
  v_cursor_parts text[];
  v_cursor_ts timestamptz;
  v_cursor_id uuid;
  v_channels jsonb;
  v_events jsonb;
  v_next_cursor text;
begin
  if p_actor_id is null
    or p_request is null
    or pg_catalog.jsonb_typeof(p_request) is distinct from 'object'
    or not (
      p_request ? 'schemaVersion'
      and p_request ? 'restaurantId'
      and p_request ? 'customerId'
    )
    or exists (
      select 1
      from pg_catalog.jsonb_object_keys(p_request) as k(key)
      where not (k.key = any(v_allowed_keys))
    )
    or p_request -> 'schemaVersion' is distinct from '1'::jsonb
    or pg_catalog.jsonb_typeof(p_request -> 'restaurantId') is distinct from 'string'
    or pg_catalog.jsonb_typeof(p_request -> 'customerId') is distinct from 'string'
    or not coalesce((p_request ->> 'restaurantId') ~* v_uuid_pattern, false)
    or not coalesce((p_request ->> 'customerId') ~* v_uuid_pattern, false)
  then
    return pg_catalog.jsonb_build_object('status', 'rejected');
  end if;

  begin
    v_restaurant := (p_request ->> 'restaurantId')::uuid;
    v_customer := (p_request ->> 'customerId')::uuid;
  exception when data_exception then
    return pg_catalog.jsonb_build_object('status', 'rejected');
  end;

  if v_restaurant is null or v_customer is null then
    return pg_catalog.jsonb_build_object('status', 'rejected');
  end if;

  if p_request ? 'limit' and p_request -> 'limit' <> 'null'::jsonb then
    if pg_catalog.jsonb_typeof(p_request -> 'limit') is distinct from 'number'
      or not coalesce(p_request ->> 'limit' ~ '^[0-9]+$', false)
    then
      return pg_catalog.jsonb_build_object('status', 'rejected');
    end if;
    begin
      v_limit := (p_request ->> 'limit')::integer;
    exception when data_exception then
      return pg_catalog.jsonb_build_object('status', 'rejected');
    end;
    if v_limit < 1 or v_limit > 50 then
      return pg_catalog.jsonb_build_object('status', 'rejected');
    end if;
  end if;

  if p_request ? 'cursor' and p_request -> 'cursor' <> 'null'::jsonb then
    if pg_catalog.jsonb_typeof(p_request -> 'cursor') is distinct from 'string' then
      return pg_catalog.jsonb_build_object('status', 'rejected');
    end if;
    v_cursor_raw := p_request ->> 'cursor';
    if pg_catalog.char_length(v_cursor_raw) not between 1 and 128 then
      return pg_catalog.jsonb_build_object('status', 'rejected');
    end if;
    v_cursor_parts := pg_catalog.string_to_array(v_cursor_raw, '|');
    if pg_catalog.cardinality(v_cursor_parts) is distinct from 3
      or v_cursor_parts[1] is distinct from 'v1'
      or not coalesce(v_cursor_parts[3] ~ v_uuid_pattern, false)
    then
      return pg_catalog.jsonb_build_object('status', 'rejected');
    end if;
    begin
      v_cursor_ts := v_cursor_parts[2]::timestamptz;
      v_cursor_id := v_cursor_parts[3]::uuid;
    exception when data_exception then
      return pg_catalog.jsonb_build_object('status', 'rejected');
    end;
    if v_cursor_ts is null or v_cursor_id is null
      or v_cursor_parts[2] is distinct from pg_catalog.to_char(v_cursor_ts at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
      or v_cursor_parts[3] is distinct from v_cursor_id::text
    then
      return pg_catalog.jsonb_build_object('status', 'rejected');
    end if;
  end if;

  -- Permission check: customers.read in v_restaurant (RBAC matrix v1).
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

  -- Foreign or nonexistent customer behaves as denied (never 404 with leaked details).
  if not exists (
    select 1
    from app.customers c
    where c.restaurant_id = v_restaurant
      and c.id = v_customer
  ) then
    return pg_catalog.jsonb_build_object('status', 'denied');
  end if;

  with channel_list(channel, ord) as (
    values
      ('marketing_email'::text, 1),
      ('marketing_whatsapp'::text, 2),
      ('marketing_sms'::text, 3)
  ),
  channel_states as (
    select
      cl.channel,
      cl.ord,
      latest.state,
      latest.text_version,
      latest.occurred_at,
      latest.received_at
    from channel_list cl
    left join lateral (
      select
        cc.state,
        cc.text_version,
        cc.occurred_at,
        cc.received_at
      from app.customer_consents cc
      where cc.restaurant_id = v_restaurant
        and cc.customer_id = v_customer
        and cc.channel = cl.channel
      order by cc.received_at desc, cc.id desc
      limit 1
    ) latest on true
  ),
  page_plus_one as materialized (
    select
      cc.id,
      cc.channel,
      cc.state,
      cc.text_version,
      cc.text_hash,
      cc.actor_id,
      cc.device_id,
      cc.occurred_at,
      cc.received_at,
      cc.idempotency_key,
      cc.reason
    from app.customer_consents cc
    where cc.restaurant_id = v_restaurant
      and cc.customer_id = v_customer
      and (
        v_cursor_ts is null
        or cc.received_at < v_cursor_ts
        or (cc.received_at = v_cursor_ts and cc.id < v_cursor_id)
      )
    order by cc.received_at desc, cc.id desc
    limit v_limit + 1
  ),
  page as materialized (
    select *
    from page_plus_one
    order by received_at desc, id desc
    limit v_limit
  )
  select
    (
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'channel', cs.channel,
          'state', cs.state,
          'allowed', coalesce(cs.state = 'granted', false),
          'textVersion', cs.text_version,
          'occurredAt', case
            when cs.occurred_at is null then null
            else pg_catalog.to_char(cs.occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
          end,
          'receivedAt', case
            when cs.received_at is null then null
            else pg_catalog.to_char(cs.received_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
          end
        )
        order by cs.ord
      )
      from channel_states cs
    ),
    coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'id', p.id::text,
          'channel', p.channel,
          'state', p.state,
          'allowed', (p.state = 'granted'),
          'textVersion', p.text_version,
          'textHash', p.text_hash,
          'actorId', p.actor_id::text,
          'deviceId', p.device_id::text,
          'occurredAt', pg_catalog.to_char(p.occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
          'receivedAt', pg_catalog.to_char(p.received_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
          'idempotencyKey', p.idempotency_key::text,
          'reason', p.reason
        )
        order by p.received_at desc, p.id desc
      )
      from page p
    ), '[]'::jsonb),
    case
      when (select pg_catalog.count(*) from page_plus_one) > v_limit then (
        select
          'v1|'
            || pg_catalog.to_char(lp.received_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
            || '|' || lp.id::text
        from page lp
        order by lp.received_at desc, lp.id desc
        offset v_limit - 1
        limit 1
      )
      else null
    end
  into v_channels, v_events, v_next_cursor;

  return pg_catalog.jsonb_build_object(
    'status', 'ok',
    'schemaVersion', 1,
    'restaurantId', v_restaurant::text,
    'customerId', v_customer::text,
    'channels', v_channels,
    'events', v_events,
    'nextCursor', v_next_cursor
  );
end $function$;

alter function app_private.read_customer_consent_state(uuid, jsonb) owner to postgres;
revoke all on function app_private.read_customer_consent_state(uuid, jsonb)
  from public, anon, authenticated, service_role, app_api;
grant execute on function app_private.read_customer_consent_state(uuid, jsonb) to app_api;
comment on function app_private.read_customer_consent_state(uuid, jsonb) is
  'Read-only effective marketing consent state per channel plus keyset-paginated event history per ADR-017 §2.3.';

commit;
