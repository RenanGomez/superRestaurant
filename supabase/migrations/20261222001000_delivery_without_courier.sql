begin;
alter table app.order_deliveries alter column courier_user_id drop not null;
alter table app.order_deliveries drop constraint order_deliveries_assigned_valid;
alter table app.order_deliveries add constraint order_deliveries_assigned_valid check ((courier_user_id is null and assigned_at is null and state <> 'assigned') or (courier_user_id is not null and assigned_at is not null));

create or replace function app_private.apply_delivery_transition(p_actor_id uuid, p_operation text, p_command jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  v_restaurant uuid; v_branch uuid; v_order uuid; v_expected bigint; v_event uuid; v_device uuid;
  v_occurred timestamptz; v_key text; v_courier uuid; v_reason text;
  v_keys text[] := array['schemaVersion','scope','orderId','expectedVersion','eventId','idempotencyKey','deviceId','occurredAt'];
  v_roles text[]; v_manager boolean; v_is_courier boolean;
  v_existing app.order_delivery_events%rowtype;
  v_order_row app.orders%rowtype;
  v_row app.order_deliveries%rowtype;
  v_from text; v_to text; v_event_name text; v_view jsonb;
begin
  if p_operation = 'assign' then v_keys := v_keys || array['courierUserId'];
  elsif p_operation = 'fail' then v_keys := v_keys || array['reason'];
  elsif p_operation not in ('dispatch','complete') then
    return pg_catalog.jsonb_build_object('status','conflict');
  end if;
  if p_actor_id is null or pg_catalog.jsonb_typeof(p_command) <> 'object'
    or not app_private.jsonb_has_exact_keys(p_command, v_keys)
    or p_command -> 'schemaVersion' is distinct from '1'::jsonb
    or pg_catalog.jsonb_typeof(p_command -> 'scope') <> 'object'
    or not app_private.jsonb_has_exact_keys(p_command -> 'scope', array['restaurantId','branchId'])
    or pg_catalog.jsonb_typeof(p_command -> 'expectedVersion') <> 'number'
  then return pg_catalog.jsonb_build_object('status','conflict'); end if;
  begin
    v_restaurant := (p_command #>> '{scope,restaurantId}')::uuid;
    v_branch := (p_command #>> '{scope,branchId}')::uuid;
    v_order := (p_command ->> 'orderId')::uuid;
    v_expected := (p_command ->> 'expectedVersion')::bigint;
    v_event := (p_command ->> 'eventId')::uuid;
    v_device := (p_command ->> 'deviceId')::uuid;
    v_occurred := (p_command ->> 'occurredAt')::timestamptz;
    if p_operation = 'assign' then v_courier := (p_command ->> 'courierUserId')::uuid; end if;
  exception when invalid_text_representation or datetime_field_overflow or numeric_value_out_of_range then
    return pg_catalog.jsonb_build_object('status','conflict');
  end;
  v_key := p_command ->> 'idempotencyKey';
  v_reason := case when p_operation = 'fail' then p_command ->> 'reason' else null end;
  if v_key is null or v_key <> pg_catalog.btrim(v_key) or pg_catalog.char_length(v_key) not between 1 and 200
    or v_key ~ '[[:cntrl:]]' or v_expected < 0
    or (p_operation not in ('assign','dispatch') and v_expected < 1)
    or (p_operation = 'fail' and (v_reason is null or v_reason <> pg_catalog.btrim(v_reason)
      or pg_catalog.char_length(v_reason) not between 1 and 300 or v_reason ~ '[[:cntrl:]]'))
  then return pg_catalog.jsonb_build_object('status','conflict'); end if;

  select m.roles into v_roles from app_private.find_active_branch_membership(p_actor_id, v_restaurant, v_branch) m;
  if v_roles is null then return pg_catalog.jsonb_build_object('status','forbidden'); end if;
  v_manager := v_roles && array['owner','admin','manager','supervisor','cashier'];
  v_is_courier := 'courier' = any(v_roles);
  if not (v_manager or (p_operation <> 'assign' and v_is_courier)) then
    return pg_catalog.jsonb_build_object('status','forbidden');
  end if;

  v_event_name := case p_operation when 'assign' then 'delivery.assigned' when 'dispatch' then 'delivery.dispatched'
    when 'complete' then 'delivery.completed' else 'delivery.failed' end;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('order:' || v_order::text, 0));

  select * into v_existing from app.order_delivery_events
  where actor_id = p_actor_id and restaurant_id = v_restaurant and branch_id = v_branch and idempotency_key = v_key;
  if found then
    if v_existing.operation <> v_event_name or v_existing.command_payload <> p_command
      or v_existing.event_id <> v_event
    then return pg_catalog.jsonb_build_object('status','conflict'); end if;
    return pg_catalog.jsonb_build_object('status','replayed','replayed',true,'delivery',v_existing.result_payload -> 'delivery');
  end if;
  if exists (select 1 from app.order_delivery_events where event_id = v_event) then
    return pg_catalog.jsonb_build_object('status','conflict');
  end if;

  select * into v_order_row from app.orders
  where restaurant_id = v_restaurant and branch_id = v_branch and id = v_order for update;
  if not found or v_order_row.channel <> 'delivery' or v_order_row.status not in ('open','partially_paid','paid') then
    return pg_catalog.jsonb_build_object('status','conflict');
  end if;

  select * into v_row from app.order_deliveries
  where restaurant_id = v_restaurant and branch_id = v_branch and order_id = v_order for update;
  if found then
    if v_row.version <> v_expected then return pg_catalog.jsonb_build_object('status','conflict'); end if;
    v_from := v_row.state;
    -- A courier without a management role may only move deliveries assigned to them.
    if not v_manager and v_row.courier_user_id is distinct from p_actor_id then
      return pg_catalog.jsonb_build_object('status','forbidden');
    end if;
  else
    if not v_manager then return pg_catalog.jsonb_build_object('status','forbidden'); end if;
    if v_expected <> 0 or p_operation not in ('assign','dispatch') then return pg_catalog.jsonb_build_object('status','conflict'); end if;
    v_from := 'pending';
  end if;

  if p_operation = 'assign' then
    if v_from not in ('pending','assigned','failed')
      or (v_from = 'failed' and v_row.attempt_count >= 2)
      or (v_from = 'assigned' and v_row.courier_user_id = v_courier)
      or not exists (
        select 1 from app_private.find_active_branch_membership(v_courier, v_restaurant, v_branch) c
        where 'courier' = any(c.roles))
    then return pg_catalog.jsonb_build_object('status','conflict'); end if;
    v_to := 'assigned';
    if v_from = 'pending' then
      insert into app.order_deliveries (restaurant_id, branch_id, order_id, courier_user_id, state, version,
        attempt_count, assigned_at, created_by, updated_by)
      values (v_restaurant, v_branch, v_order, v_courier, 'assigned', 1, 0, pg_catalog.clock_timestamp(),
        p_actor_id, p_actor_id)
      returning * into v_row;
    else
      update app.order_deliveries set courier_user_id = v_courier, state = 'assigned', failed_reason = null,
        assigned_at = pg_catalog.clock_timestamp(), version = version + 1,
        updated_at = pg_catalog.clock_timestamp(), updated_by = p_actor_id
      where restaurant_id = v_restaurant and branch_id = v_branch and order_id = v_order
      returning * into v_row;
    end if;
  elsif p_operation = 'dispatch' then
    if v_from not in ('pending','assigned','failed')
      or (v_from <> 'pending' and v_row.attempt_count >= 2)
      or (v_from = 'failed' and not v_manager) then
      return pg_catalog.jsonb_build_object('status','conflict'); end if;
    v_to := 'en_route';
    if v_from = 'pending' then
      insert into app.order_deliveries (restaurant_id, branch_id, order_id, courier_user_id, state, version,
        attempt_count, dispatched_at, created_by, updated_by)
      values (v_restaurant, v_branch, v_order, null, 'en_route', 1, 1, pg_catalog.clock_timestamp(), p_actor_id, p_actor_id)
      returning * into v_row;
    else
      update app.order_deliveries set state = 'en_route', attempt_count = attempt_count + 1,
        failed_reason = null, dispatched_at = pg_catalog.clock_timestamp(), version = version + 1,
        updated_at = pg_catalog.clock_timestamp(), updated_by = p_actor_id
      where restaurant_id = v_restaurant and branch_id = v_branch and order_id = v_order
      returning * into v_row;
    end if;
  elsif p_operation = 'complete' then
    if v_from <> 'en_route' then return pg_catalog.jsonb_build_object('status','conflict'); end if;
    v_to := 'delivered';
    update app.order_deliveries set state = 'delivered', delivered_at = pg_catalog.clock_timestamp(),
      version = version + 1, updated_at = pg_catalog.clock_timestamp(), updated_by = p_actor_id
    where restaurant_id = v_restaurant and branch_id = v_branch and order_id = v_order
    returning * into v_row;
  else
    if v_from <> 'en_route' then return pg_catalog.jsonb_build_object('status','conflict'); end if;
    v_to := 'failed';
    update app.order_deliveries set state = 'failed', failed_reason = v_reason,
      version = version + 1, updated_at = pg_catalog.clock_timestamp(), updated_by = p_actor_id
    where restaurant_id = v_restaurant and branch_id = v_branch and order_id = v_order
    returning * into v_row;
  end if;

  v_view := app_private.delivery_view(v_row);
  insert into app.order_delivery_events (event_id, restaurant_id, branch_id, order_id, actor_id, device_id, operation,
    idempotency_key, expected_version, result_version, from_state, to_state, command_payload, result_payload, occurred_at)
  values (v_event, v_restaurant, v_branch, v_order, p_actor_id, v_device, v_event_name, v_key, v_expected,
    v_row.version, v_from, v_to, p_command, pg_catalog.jsonb_build_object('delivery', v_view), v_occurred);

  return pg_catalog.jsonb_build_object('status','saved','replayed',false,'delivery',v_view);
end
$function$;

commit;
