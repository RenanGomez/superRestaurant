begin;

-- Free moves on the /app/deliveries board: any manager role may move an active delivery between
-- the four board columns (assigned/Por asignar, en_route, delivered, failed) in either direction.
-- `settled` is terminal and can never be moved nor reached here. Moving back never deletes the
-- journal, never allows `settled`, and is not blocked by the two-attempt cap (attempt_count is
-- preserved and capped at 2 by its own check; new trips entering en_route get at least 1).
-- Idempotency, expectedVersion, per-move audit event and branch/restaurant isolation match the
-- existing delivery transitions.

-- `assigned` no longer requires a courier: Vittorinos has no couriers and a delivery returned to
-- "Por asignar" is stored as `assigned` with no courier/assigned_at. Courier and assigned_at stay
-- paired (both present or both null).
alter table app.order_deliveries drop constraint order_deliveries_assigned_valid;
alter table app.order_deliveries add constraint order_deliveries_assigned_valid
  check ((courier_user_id is null) = (assigned_at is null));

alter table app.order_delivery_events drop constraint order_delivery_events_operation_valid;
alter table app.order_delivery_events add constraint order_delivery_events_operation_valid check (
  operation in ('delivery.assigned','delivery.dispatched','delivery.completed','delivery.failed',
    'delivery.settled','delivery.moved')
);

create function app_private.move_delivery(p_actor_id uuid, p_command jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  v_restaurant uuid; v_branch uuid; v_order uuid; v_expected bigint; v_event uuid; v_device uuid;
  v_occurred timestamptz; v_key text; v_target text; v_reason text;
  v_keys text[] := array['schemaVersion','scope','orderId','expectedVersion','eventId','idempotencyKey',
    'deviceId','occurredAt','targetState'];
  v_roles text[];
  v_existing app.order_delivery_events%rowtype;
  v_order_row app.orders%rowtype;
  v_row app.order_deliveries%rowtype;
  v_from text; v_view jsonb;
begin
  if p_actor_id is null or pg_catalog.jsonb_typeof(p_command) <> 'object' then
    return pg_catalog.jsonb_build_object('status','conflict'); end if;
  v_target := p_command ->> 'targetState';
  if v_target is null or v_target not in ('assigned','en_route','delivered','failed') then
    return pg_catalog.jsonb_build_object('status','conflict'); end if;
  if v_target = 'failed' then v_keys := v_keys || array['reason']; end if;
  if not app_private.jsonb_has_exact_keys(p_command, v_keys)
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
  exception when invalid_text_representation or invalid_datetime_format
    or datetime_field_overflow or numeric_value_out_of_range then
    return pg_catalog.jsonb_build_object('status','conflict');
  end;
  v_key := p_command ->> 'idempotencyKey';
  v_reason := case when v_target = 'failed' then p_command ->> 'reason' else null end;
  if v_key is null or v_key <> pg_catalog.btrim(v_key) or pg_catalog.char_length(v_key) not between 1 and 200
    or v_key ~ '[[:cntrl:]]' or v_expected < 0
    or (v_target = 'failed' and (v_reason is null or v_reason <> pg_catalog.btrim(v_reason)
      or pg_catalog.char_length(v_reason) not between 1 and 300 or v_reason ~ '[[:cntrl:]]'))
  then return pg_catalog.jsonb_build_object('status','conflict'); end if;

  select m.roles into v_roles from app_private.find_active_branch_membership(p_actor_id, v_restaurant, v_branch) m;
  if v_roles is null or not (v_roles && array['owner','admin','manager','supervisor','cashier']) then
    return pg_catalog.jsonb_build_object('status','forbidden'); end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('order:' || v_order::text, 0));

  select * into v_existing from app.order_delivery_events
  where actor_id = p_actor_id and restaurant_id = v_restaurant and branch_id = v_branch and idempotency_key = v_key;
  if found then
    if v_existing.operation <> 'delivery.moved' or v_existing.command_payload <> p_command
      or v_existing.event_id <> v_event
    then return pg_catalog.jsonb_build_object('status','conflict'); end if;
    return pg_catalog.jsonb_build_object('status','replayed','replayed',true,
      'delivery',v_existing.result_payload -> 'delivery');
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
    if v_row.state = 'settled' or v_row.version <> v_expected or v_row.state = v_target then
      return pg_catalog.jsonb_build_object('status','conflict'); end if;
    v_from := v_row.state;
    update app.order_deliveries set
      state = v_target,
      courier_user_id = case when v_target = 'assigned' then null else courier_user_id end,
      assigned_at = case when v_target = 'assigned' then null else assigned_at end,
      failed_reason = case when v_target = 'failed' then v_reason else null end,
      delivered_at = case when v_target = 'delivered' then coalesce(delivered_at, pg_catalog.clock_timestamp())
        else null end,
      dispatched_at = case when v_target in ('en_route','delivered','failed')
        then coalesce(dispatched_at, pg_catalog.clock_timestamp()) else dispatched_at end,
      attempt_count = case when v_target in ('en_route','delivered','failed')
        then case when attempt_count >= 1 then attempt_count else 1 end else attempt_count end,
      version = version + 1,
      updated_at = pg_catalog.clock_timestamp(),
      updated_by = p_actor_id
    where restaurant_id = v_restaurant and branch_id = v_branch and order_id = v_order
    returning * into v_row;
  else
    -- `pending` and the stored `assigned` row share the first column; a pending Order has no row
    -- to move to `assigned`. Moving it to any other column creates that stored row.
    if v_expected <> 0 or v_target = 'assigned' then
      return pg_catalog.jsonb_build_object('status','conflict'); end if;
    v_from := 'pending';
    insert into app.order_deliveries (restaurant_id, branch_id, order_id, courier_user_id, state, version,
      attempt_count, assigned_at, dispatched_at, delivered_at, failed_reason, created_by, updated_by)
    values (v_restaurant, v_branch, v_order, null, v_target, 1, 1, null,
      pg_catalog.clock_timestamp(),
      case when v_target = 'delivered' then pg_catalog.clock_timestamp() else null end,
      case when v_target = 'failed' then v_reason else null end,
      p_actor_id, p_actor_id)
    returning * into v_row;
  end if;

  v_view := app_private.delivery_view(v_row);
  insert into app.order_delivery_events (event_id, restaurant_id, branch_id, order_id, actor_id, device_id, operation,
    idempotency_key, expected_version, result_version, from_state, to_state, command_payload, result_payload, occurred_at)
  values (v_event, v_restaurant, v_branch, v_order, p_actor_id, v_device, 'delivery.moved', v_key, v_expected,
    v_row.version, v_from, v_target, p_command, pg_catalog.jsonb_build_object('delivery', v_view), v_occurred);

  return pg_catalog.jsonb_build_object('status','saved','replayed',false,'delivery',v_view);
end
$function$;

alter function app_private.move_delivery(uuid,jsonb) owner to postgres;
revoke all on function app_private.move_delivery(uuid,jsonb) from public, anon, authenticated, service_role, app_api;
grant execute on function app_private.move_delivery(uuid,jsonb) to app_api;

comment on function app_private.move_delivery(uuid,jsonb) is
  'Server-only manager move between the four delivery board columns (assigned, en_route, delivered, failed) in either direction; settled is never moved or reached. Journalled per command, idempotent, branch-scoped and not limited by attempt_count.';

commit;
