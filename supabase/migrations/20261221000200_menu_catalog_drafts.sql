begin;

-- Server-persisted menu drafts: "Guardar cambios" writes this row (not live), and
-- "Publicar" turns the saved draft into the next immutable catalog version. The row is
-- restaurant-scoped because the menu catalog itself is restaurant-scoped; branchId is
-- carried only for the same membership authorization and audit shape as the live save.
create table app.menu_catalog_drafts (
  restaurant_id uuid primary key references app.restaurants (id) on delete cascade,
  catalog_version uuid not null,
  base_catalog_id uuid null,
  base_version bigint not null,
  currency text not null,
  payload jsonb not null,
  revision bigint not null,
  updated_at timestamptz not null,
  updated_by uuid not null,
  last_event_id uuid not null,
  last_idempotency_key uuid not null,
  constraint menu_catalog_drafts_currency_valid check (currency ~ '^[A-Z]{3}$'),
  constraint menu_catalog_drafts_revision_valid check (revision >= 1),
  constraint menu_catalog_drafts_base_version_valid check (base_version >= 0),
  constraint menu_catalog_drafts_payload_valid check (
    pg_catalog.jsonb_typeof(payload) = 'object'
    and app_private.jsonb_has_exact_keys(payload - 'sizePresets', array['categories','products','modifierGroups'])
    and pg_catalog.jsonb_typeof(payload->'categories') = 'array'
    and pg_catalog.jsonb_typeof(payload->'products') = 'array'
    and pg_catalog.jsonb_typeof(payload->'modifierGroups') = 'array'
    and pg_catalog.jsonb_array_length(payload->'categories') <= 200
    and pg_catalog.jsonb_array_length(payload->'products') <= 2000
    and pg_catalog.jsonb_array_length(payload->'modifierGroups') <= 2000
    and (
      not (payload ? 'sizePresets')
      or (pg_catalog.jsonb_typeof(payload->'sizePresets') = 'array' and pg_catalog.jsonb_array_length(payload->'sizePresets') <= 24)
    )
  )
);

alter table app.menu_catalog_drafts enable row level security;
alter table app.menu_catalog_drafts force row level security;
revoke all on app.menu_catalog_drafts from public, anon, authenticated, service_role, app_api;
comment on table app.menu_catalog_drafts is
  'Server-side work-in-progress menu catalog; not live until published into app.menu_catalogs.';

create or replace function app_private.build_menu_catalog_draft_state(
  p_restaurant_id uuid, p_branch_id uuid
) returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare d app.menu_catalog_drafts%rowtype;
begin
  select * into d from app.menu_catalog_drafts where restaurant_id = p_restaurant_id;
  return pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'scope', pg_catalog.jsonb_build_object('restaurantId', p_restaurant_id::text, 'branchId', p_branch_id::text),
    'draft', case when d.restaurant_id is null then null else pg_catalog.jsonb_build_object(
      'catalogVersion', d.catalog_version::text,
      'currency', d.currency,
      'categories', d.payload->'categories',
      'products', d.payload->'products',
      'modifierGroups', d.payload->'modifierGroups',
      'sizePresets', coalesce(d.payload->'sizePresets', '[]'::jsonb),
      'baseCatalogVersion', d.base_catalog_id::text,
      'baseVersion', d.base_version,
      'revision', d.revision,
      'updatedAt', pg_catalog.to_char(d.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'updatedBy', d.updated_by::text
    ) end
  );
end $function$;

alter function app_private.build_menu_catalog_draft_state(uuid, uuid) owner to postgres;
revoke all on function app_private.build_menu_catalog_draft_state(uuid, uuid) from public, anon, authenticated, service_role, app_api;

create or replace function app_private.get_menu_catalog_draft(
  p_actor_id uuid, p_restaurant_id uuid, p_branch_id uuid
) returns jsonb language plpgsql stable security definer set search_path = '' as $function$
begin
  if p_actor_id is null or p_restaurant_id is null or p_branch_id is null then return null; end if;
  if not exists (
    select 1 from app.memberships as membership
    join app.membership_role_grants as role_grant
      on role_grant.membership_id = membership.id and role_grant.revoked_at is null
      and role_grant.role_code in ('owner','admin','manager','supervisor','cashier','waiter','viewer','auditor')
    join app.restaurants as restaurant
      on restaurant.id = membership.restaurant_id and restaurant.disabled_at is null
    join app.branches as branch
      on branch.id = membership.branch_id and branch.restaurant_id = membership.restaurant_id and branch.disabled_at is null
    where membership.user_id = p_actor_id and membership.restaurant_id = p_restaurant_id
      and membership.branch_id = p_branch_id and membership.revoked_at is null
  ) then return null; end if;
  return app_private.build_menu_catalog_draft_state(p_restaurant_id, p_branch_id);
end $function$;

alter function app_private.get_menu_catalog_draft(uuid, uuid, uuid) owner to postgres;
revoke all on function app_private.get_menu_catalog_draft(uuid, uuid, uuid) from public, anon, authenticated, service_role, app_api;
grant execute on function app_private.get_menu_catalog_draft(uuid, uuid, uuid) to app_api;

create or replace function app_private.save_menu_catalog_draft(
  p_actor_id uuid, p_restaurant_id uuid, p_branch_id uuid, p_event_id uuid, p_idempotency_key uuid,
  p_device_id uuid, p_occurred_at timestamptz, p_expected_revision bigint, p_catalog_version uuid,
  p_currency text, p_payload jsonb
) returns table (status text, state jsonb)
language plpgsql volatile security definer set search_path = '' as $function$
declare
  existing app.menu_catalog_drafts%rowtype;
  current_version bigint;
  current_catalog_id uuid;
  next_revision bigint;
  touched_at timestamptz;
begin
  if p_actor_id is null or p_restaurant_id is null or p_branch_id is null or p_event_id is null
    or p_idempotency_key is null or p_device_id is null or p_occurred_at is null or p_catalog_version is null
    or p_expected_revision is null or p_expected_revision < 0 or p_currency is null or p_currency !~ '^[A-Z]{3}$'
    or p_payload is null
    or not app_private.jsonb_has_exact_keys(p_payload - 'sizePresets', array['categories','products','modifierGroups'])
    or (p_payload ? 'sizePresets' and (
      pg_catalog.jsonb_typeof(p_payload->'sizePresets') <> 'array'
      or pg_catalog.jsonb_array_length(p_payload->'sizePresets') > 24
    ))
    or pg_catalog.jsonb_typeof(p_payload->'categories') <> 'array'
    or pg_catalog.jsonb_typeof(p_payload->'products') <> 'array'
    or pg_catalog.jsonb_typeof(p_payload->'modifierGroups') <> 'array'
    or pg_catalog.jsonb_array_length(p_payload->'categories') > 200
    or pg_catalog.jsonb_array_length(p_payload->'products') > 2000
    or pg_catalog.jsonb_array_length(p_payload->'modifierGroups') > 2000
  then return query select 'conflict', null::jsonb; return; end if;

  if not exists (
    select 1 from app.memberships as membership
    join app.membership_role_grants as role_grant
      on role_grant.membership_id = membership.id and role_grant.revoked_at is null
      and role_grant.role_code in ('owner','admin','manager')
    join app.restaurants as restaurant
      on restaurant.id = membership.restaurant_id and restaurant.disabled_at is null
    join app.branches as branch
      on branch.id = membership.branch_id and branch.restaurant_id = membership.restaurant_id and branch.disabled_at is null
    where membership.user_id = p_actor_id and membership.restaurant_id = p_restaurant_id
      and membership.branch_id = p_branch_id and membership.revoked_at is null
  ) then return query select 'forbidden', null::jsonb; return; end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('menu-catalog:' || p_restaurant_id::text, 0));
  select * into existing from app.menu_catalog_drafts where restaurant_id = p_restaurant_id for update;

  if existing.restaurant_id is not null and existing.last_idempotency_key = p_idempotency_key then
    if existing.last_event_id <> p_event_id or existing.catalog_version <> p_catalog_version
      or existing.currency <> p_currency
      or app_private.normalize_menu_catalog_payload(existing.payload) <> app_private.normalize_menu_catalog_payload(p_payload)
    then return query select 'conflict', null::jsonb; return; end if;
    return query select 'replayed', app_private.build_menu_catalog_draft_state(p_restaurant_id, p_branch_id);
    return;
  end if;

  if (existing.restaurant_id is null and p_expected_revision <> 0)
    or (existing.restaurant_id is not null and existing.revision <> p_expected_revision)
  then return query select 'conflict', null::jsonb; return; end if;

  select head.version, head.catalog_id into current_version, current_catalog_id
  from app.menu_catalog_heads as head where head.restaurant_id = p_restaurant_id;
  touched_at := pg_catalog.clock_timestamp();

  if existing.restaurant_id is null then
    next_revision := 1;
    insert into app.menu_catalog_drafts (
      restaurant_id, catalog_version, base_catalog_id, base_version, currency, payload,
      revision, updated_at, updated_by, last_event_id, last_idempotency_key
    ) values (
      p_restaurant_id, p_catalog_version, current_catalog_id, coalesce(current_version, 0), p_currency, p_payload,
      next_revision, touched_at, p_actor_id, p_event_id, p_idempotency_key
    );
  else
    next_revision := existing.revision + 1;
    update app.menu_catalog_drafts set
      catalog_version = p_catalog_version,
      base_catalog_id = current_catalog_id,
      base_version = coalesce(current_version, 0),
      currency = p_currency,
      payload = p_payload,
      revision = next_revision,
      updated_at = touched_at,
      updated_by = p_actor_id,
      last_event_id = p_event_id,
      last_idempotency_key = p_idempotency_key
    where restaurant_id = p_restaurant_id;
  end if;

  return query select 'saved', app_private.build_menu_catalog_draft_state(p_restaurant_id, p_branch_id);
end $function$;

alter function app_private.save_menu_catalog_draft(uuid, uuid, uuid, uuid, uuid, uuid, timestamptz, bigint, uuid, text, jsonb) owner to postgres;
revoke all on function app_private.save_menu_catalog_draft(uuid, uuid, uuid, uuid, uuid, uuid, timestamptz, bigint, uuid, text, jsonb)
  from public, anon, authenticated, service_role, app_api;
grant execute on function app_private.save_menu_catalog_draft(uuid, uuid, uuid, uuid, uuid, uuid, timestamptz, bigint, uuid, text, jsonb) to app_api;

create or replace function app_private.publish_menu_catalog_draft(
  p_actor_id uuid, p_restaurant_id uuid, p_branch_id uuid, p_event_id uuid, p_idempotency_key uuid,
  p_device_id uuid, p_occurred_at timestamptz, p_expected_revision bigint, p_catalog_id uuid
) returns table (status text, state jsonb)
language plpgsql volatile security definer set search_path = '' as $function$
declare
  draft app.menu_catalog_drafts%rowtype;
  existing_audit app.menu_catalog_audit_events%rowtype;
  current_version bigint;
  save_status text;
  save_state jsonb;
begin
  if p_actor_id is null or p_restaurant_id is null or p_branch_id is null or p_event_id is null
    or p_idempotency_key is null or p_device_id is null or p_occurred_at is null or p_catalog_id is null
    or p_expected_revision is null or p_expected_revision < 1
  then return query select 'conflict', null::jsonb; return; end if;

  if not exists (
    select 1 from app.memberships as membership
    join app.membership_role_grants as role_grant
      on role_grant.membership_id = membership.id and role_grant.revoked_at is null
      and role_grant.role_code in ('owner','admin','manager')
    join app.restaurants as restaurant
      on restaurant.id = membership.restaurant_id and restaurant.disabled_at is null
    join app.branches as branch
      on branch.id = membership.branch_id and branch.restaurant_id = membership.restaurant_id and branch.disabled_at is null
    where membership.user_id = p_actor_id and membership.restaurant_id = p_restaurant_id
      and membership.branch_id = p_branch_id and membership.revoked_at is null
  ) then return query select 'forbidden', null::jsonb; return; end if;

  select audit.* into existing_audit from app.menu_catalog_audit_events as audit
  where audit.actor_id = p_actor_id and audit.restaurant_id = p_restaurant_id
    and audit.branch_id = p_branch_id and audit.idempotency_key = p_idempotency_key;
  if found then
    if existing_audit.event_id <> p_event_id or existing_audit.catalog_id <> p_catalog_id
      or existing_audit.device_id <> p_device_id or existing_audit.occurred_at <> p_occurred_at
    then return query select 'conflict', null::jsonb; return; end if;
    return query select 'replayed', app_private.build_menu_catalog_state(
      p_restaurant_id, p_branch_id, existing_audit.catalog_id, true
    );
    return;
  end if;

  select * into draft from app.menu_catalog_drafts
  where restaurant_id = p_restaurant_id and revision = p_expected_revision for update;
  if draft.restaurant_id is null then return query select 'conflict', null::jsonb; return; end if;

  select head.version into current_version from app.menu_catalog_heads as head
  where head.restaurant_id = p_restaurant_id;

  select saved.status, saved.state into save_status, save_state
  from app_private.save_menu_catalog(
    p_actor_id, p_restaurant_id, p_branch_id, p_event_id, p_idempotency_key, p_device_id, p_occurred_at,
    coalesce(current_version, 0), p_catalog_id, draft.currency, draft.payload
  ) as saved;

  if save_status = 'saved' or save_status = 'replayed' then
    delete from app.menu_catalog_drafts
    where restaurant_id = p_restaurant_id and revision = p_expected_revision;
    return query select save_status, save_state;
    return;
  end if;
  return query select coalesce(save_status, 'conflict'), null::jsonb;
end $function$;

alter function app_private.publish_menu_catalog_draft(uuid, uuid, uuid, uuid, uuid, uuid, timestamptz, bigint, uuid) owner to postgres;
revoke all on function app_private.publish_menu_catalog_draft(uuid, uuid, uuid, uuid, uuid, uuid, timestamptz, bigint, uuid)
  from public, anon, authenticated, service_role, app_api;
grant execute on function app_private.publish_menu_catalog_draft(uuid, uuid, uuid, uuid, uuid, uuid, timestamptz, bigint, uuid) to app_api;

create or replace function app_private.delete_menu_catalog_draft(
  p_actor_id uuid, p_restaurant_id uuid, p_branch_id uuid, p_expected_revision bigint
) returns table (status text, state jsonb)
language plpgsql volatile security definer set search_path = '' as $function$
begin
  if p_actor_id is null or p_restaurant_id is null or p_branch_id is null
    or p_expected_revision is null or p_expected_revision < 1
  then return query select 'conflict', null::jsonb; return; end if;
  if not exists (
    select 1 from app.memberships as membership
    join app.membership_role_grants as role_grant
      on role_grant.membership_id = membership.id and role_grant.revoked_at is null
      and role_grant.role_code in ('owner','admin','manager')
    join app.restaurants as restaurant
      on restaurant.id = membership.restaurant_id and restaurant.disabled_at is null
    join app.branches as branch
      on branch.id = membership.branch_id and branch.restaurant_id = membership.restaurant_id and branch.disabled_at is null
    where membership.user_id = p_actor_id and membership.restaurant_id = p_restaurant_id
      and membership.branch_id = p_branch_id and membership.revoked_at is null
  ) then return query select 'forbidden', null::jsonb; return; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('menu-catalog:' || p_restaurant_id::text, 0));
  delete from app.menu_catalog_drafts
  where restaurant_id = p_restaurant_id and revision = p_expected_revision;
  if not found and exists (select 1 from app.menu_catalog_drafts where restaurant_id = p_restaurant_id) then
    return query select 'conflict', null::jsonb; return;
  end if;
  return query select 'saved', app_private.build_menu_catalog_draft_state(p_restaurant_id, p_branch_id);
end $function$;

alter function app_private.delete_menu_catalog_draft(uuid, uuid, uuid, bigint) owner to postgres;
revoke all on function app_private.delete_menu_catalog_draft(uuid, uuid, uuid, bigint)
  from public, anon, authenticated, service_role, app_api;
grant execute on function app_private.delete_menu_catalog_draft(uuid, uuid, uuid, bigint) to app_api;

commit;
