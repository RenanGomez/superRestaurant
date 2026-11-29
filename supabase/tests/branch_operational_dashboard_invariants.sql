-- Test-only fixtures. Executed inside a rollback transaction by CI (`run_invariant`) and the schema verifier.
-- Exercises app_private.read_branch_operational_dashboard and app_private.read_branch_kitchen_times
-- from 20261130000100_branch_operational_dashboard.sql:
-- - exact parity with read_branch_day_summary (today, cash) and list_inventory_alerts (top 10 of 12, hasMore=true)
-- - openOrders grouped by draft/open/partially_paid in fixed order with total = sum
-- - viewer/auditor moneyVisible=false -> money fields and cash are null, counts preserved
-- - cashier/kitchen/outsider/other-branch -> denied; malformed request -> rejected
-- - kitchen 7-day window: 5m + 20m -> avgSeconds=750, p90Seconds=1200; station without ready -> count=0 & nulls;
--   other branch ticket and out-of-window ticket excluded; dashboard.kitchen matches read_branch_kitchen_times.
begin;

create function pg_temp.dash_order(
  p_restaurant uuid, p_branch uuid, p_order uuid, p_channel text, p_status text
) returns jsonb language sql as $f$
  select pg_catalog.jsonb_build_object(
    'schemaVersion',1,'orderId',p_order::text,'restaurantId',p_restaurant::text,'branchId',p_branch::text,
    'channel',p_channel,'status',p_status,'currency','MXN','timeZone','America/Hermosillo','items','[]'::jsonb
  )
$f$;

create function pg_temp.dash_payment(
  p_restaurant uuid, p_branch uuid, p_order uuid, p_session uuid, p_payment uuid,
  p_amount bigint, p_tip bigint, p_at timestamptz, p_actor uuid
) returns void language plpgsql as $f$
begin
  insert into app.payments(id,restaurant_id,branch_id,order_id,cash_register_session_id,method,amount_minor,currency,state,
    aggregate,captured_at,captured_by,tip_minor)
  values (p_payment,p_restaurant,p_branch,p_order,p_session,'cash',p_amount,'MXN','captured',
    pg_catalog.jsonb_build_object('schemaVersion',1,'paymentId',p_payment::text,'restaurantId',p_restaurant::text,
      'branchId',p_branch::text,'orderId',p_order::text,'method','cash','state','captured',
      'amount',pg_catalog.jsonb_build_object('amountMinor',p_amount,'currency','MXN')),
    p_at,p_actor,p_tip);
end $f$;

create function pg_temp.dash_kds_event(
  p_restaurant uuid, p_branch uuid, p_order uuid, p_item uuid, p_actor uuid,
  p_station text, p_status text, p_cursor bigint, p_at timestamptz
) returns void language plpgsql as $f$
declare
  v_event uuid := gen_random_uuid();
  v_device uuid := gen_random_uuid();
begin
  insert into app.order_audit_events(
    event_id,idempotency_key,restaurant_id,branch_id,order_id,actor_id,device_id,
    operation,entity_type,entity_id,expected_order_version,result_order_version,
    event_payload,result_order,occurred_at,received_at
  ) values (
    v_event,v_event::text,p_restaurant,p_branch,p_order,p_actor,v_device,
    'order_item.state_changed','order_item',p_item,p_cursor - 1,p_cursor,
    pg_catalog.jsonb_build_object(
      'schemaVersion',1,'eventId',v_event::text,'idempotencyKey',v_event::text,
      'restaurantId',p_restaurant::text,'branchId',p_branch::text,'orderId',p_order::text,
      'actorId',p_actor::text,'deviceId',v_device::text,'operation','order_item.state_changed',
      'entityType','order_item','entityId',p_item::text
    ),
    pg_catalog.jsonb_build_object('orderId',p_order::text,'restaurantId',p_restaurant::text,'branchId',p_branch::text),
    p_at,p_at
  );

  insert into app.kds_events(
    event_id,restaurant_id,branch_id,cursor,order_id,order_item_id,
    station_id,operation,status,occurred_at,received_at
  ) values (
    v_event,p_restaurant,p_branch,p_cursor,p_order,p_item,
    p_station,'order_item.status_changed',p_status,p_at,p_at
  );
end $f$;

create function pg_temp.dash_request(p_restaurant uuid, p_branch uuid, p_date text) returns jsonb language sql as $f$
  select pg_catalog.jsonb_build_object(
    'schemaVersion',1,
    'scope',pg_catalog.jsonb_build_object('restaurantId',p_restaurant::text,'branchId',p_branch::text),
    'date',p_date
  )
$f$;

do $branch_operational_dashboard_tests$
declare
  creator uuid := (select id from auth.users where deleted_at is null order by id limit 1);
  u_manager uuid := gen_random_uuid();
  u_viewer uuid := gen_random_uuid();
  u_auditor uuid := gen_random_uuid();
  u_kitchen uuid := gen_random_uuid();
  u_cashier uuid := gen_random_uuid();
  u_other_branch uuid := gen_random_uuid();

  restaurant uuid := gen_random_uuid();
  branch_a uuid := gen_random_uuid();
  branch_b uuid := gen_random_uuid();

  m_manager uuid := gen_random_uuid();
  m_viewer uuid := gen_random_uuid();
  m_auditor uuid := gen_random_uuid();
  m_kitchen uuid := gen_random_uuid();
  m_cashier uuid := gen_random_uuid();
  m_other uuid := gen_random_uuid();

  shift_open uuid := gen_random_uuid();
  reg_open uuid := gen_random_uuid();
  sess_open uuid := gen_random_uuid();

  wh_a uuid := gen_random_uuid();
  o_paid_1 uuid := gen_random_uuid();
  o_paid_2 uuid := gen_random_uuid();
  o_draft_1 uuid := gen_random_uuid();
  o_open_1 uuid := gen_random_uuid();
  o_open_2 uuid := gen_random_uuid();
  o_part_1 uuid := gen_random_uuid();
  o_closed_1 uuid := gen_random_uuid();
  o_cancelled_1 uuid := gen_random_uuid();
  o_branch_b uuid := gen_random_uuid();

  item_5m uuid := gen_random_uuid();
  item_20m uuid := gen_random_uuid();
  item_bar_only uuid := gen_random_uuid();
  item_old uuid := gen_random_uuid();
  item_branch_b uuid := gen_random_uuid();

  i integer;
  v_item_id uuid;
  v_req jsonb;
  v_day jsonb;
  v_dash jsonb;
  v_viewer_dash jsonb;
  v_auditor_dash jsonb;
  v_kitchen jsonb;
  v_res jsonb;
  v_alerts_expected jsonb;
  v_grill jsonb;
  v_bar jsonb;
begin
  if creator is null then raise exception 'DASHBOARD_TEST_ACTOR_REQUIRED'; end if;

  insert into app.restaurants(id,name,time_zone)
  values (restaurant,'rollback-only dashboard','America/Hermosillo');
  insert into app.branches(id,restaurant_id,name)
  values
    (branch_a,restaurant,'Sucursal Norte'),
    (branch_b,restaurant,'Sucursal Sur');

  insert into auth.users(id,email) values
    (u_manager,'dash-manager@invalid.test'),
    (u_viewer,'dash-viewer@invalid.test'),
    (u_auditor,'dash-auditor@invalid.test'),
    (u_kitchen,'dash-kitchen@invalid.test'),
    (u_cashier,'dash-cashier@invalid.test'),
    (u_other_branch,'dash-other@invalid.test');

  insert into app.memberships(id,user_id,restaurant_id,branch_id,granted_by) values
    (m_manager,u_manager,restaurant,branch_a,creator),
    (m_viewer,u_viewer,restaurant,branch_a,creator),
    (m_auditor,u_auditor,restaurant,branch_a,creator),
    (m_kitchen,u_kitchen,restaurant,branch_a,creator),
    (m_cashier,u_cashier,restaurant,branch_a,creator),
    (m_other,u_other_branch,restaurant,branch_b,creator);

  insert into app.membership_role_grants(membership_id,role_code,granted_by) values
    (m_manager,'manager',creator),
    (m_viewer,'viewer',creator),
    (m_auditor,'auditor',creator),
    (m_kitchen,'kitchen',creator),
    (m_cashier,'cashier',creator),
    (m_other,'manager',creator);

  -- Open shift and register session with cash movement on 2026-10-07 (local America/Hermosillo = UTC-7).
  insert into app.operational_shifts(id,restaurant_id,branch_id,name,status,opened_at,opened_by)
  values (shift_open,restaurant,branch_a,'Turno Dia','open','2026-10-07T15:00:00Z',creator);

  insert into app.cash_register_sessions(id,restaurant_id,branch_id,register_id,shift_id,cashier_id,currency,status,
    opening_float_minor,aggregate,version,opened_at,opened_by)
  values (sess_open,restaurant,branch_a,reg_open,shift_open,creator,'MXN','open',10000,
    pg_catalog.jsonb_build_object('schemaVersion',1,'cashRegisterId',sess_open::text,'restaurantId',restaurant::text,
      'branchId',branch_a::text,'registerId',reg_open::text,'shiftId',shift_open::text,'cashierId',creator::text,
      'currency','MXN','status','open','movements','[]'::jsonb),
    1,'2026-10-07T15:00:00Z',creator);

  -- Orders: 2 paid, 1 draft, 2 open, 1 partially_paid, 1 closed, 1 cancelled, plus 1 in branch_b.
  insert into app.orders(id,restaurant_id,branch_id,channel,status,aggregate,version,created_by,updated_by,created_at,updated_at)
  values
    (o_paid_1,restaurant,branch_a,'counter','paid',pg_temp.dash_order(restaurant,branch_a,o_paid_1,'counter','paid'),1,creator,creator,'2026-10-07T17:00:00Z','2026-10-07T17:00:00Z'),
    (o_paid_2,restaurant,branch_a,'takeout','paid',pg_temp.dash_order(restaurant,branch_a,o_paid_2,'takeout','paid'),1,creator,creator,'2026-10-07T17:10:00Z','2026-10-07T17:10:00Z'),
    (o_draft_1,restaurant,branch_a,'counter','draft',pg_temp.dash_order(restaurant,branch_a,o_draft_1,'counter','draft'),1,creator,creator,'2026-10-07T17:20:00Z','2026-10-07T17:20:00Z'),
    (o_open_1,restaurant,branch_a,'counter','open',pg_temp.dash_order(restaurant,branch_a,o_open_1,'counter','open'),1,creator,creator,'2026-10-07T17:21:00Z','2026-10-07T17:21:00Z'),
    (o_open_2,restaurant,branch_a,'takeout','open',pg_temp.dash_order(restaurant,branch_a,o_open_2,'takeout','open'),1,creator,creator,'2026-10-07T17:22:00Z','2026-10-07T17:22:00Z'),
    (o_part_1,restaurant,branch_a,'delivery','partially_paid',pg_temp.dash_order(restaurant,branch_a,o_part_1,'delivery','partially_paid'),1,creator,creator,'2026-10-07T17:23:00Z','2026-10-07T17:23:00Z'),
    (o_closed_1,restaurant,branch_a,'counter','closed',pg_temp.dash_order(restaurant,branch_a,o_closed_1,'counter','closed'),1,creator,creator,'2026-10-07T17:24:00Z','2026-10-07T17:24:00Z'),
    (o_cancelled_1,restaurant,branch_a,'counter','cancelled',pg_temp.dash_order(restaurant,branch_a,o_cancelled_1,'counter','cancelled'),1,creator,creator,'2026-10-07T17:25:00Z','2026-10-07T17:25:00Z'),
    (o_branch_b,restaurant,branch_b,'counter','open',pg_temp.dash_order(restaurant,branch_b,o_branch_b,'counter','open'),1,creator,creator,'2026-10-07T17:26:00Z','2026-10-07T17:26:00Z');

  perform pg_temp.dash_payment(restaurant,branch_a,o_paid_1,sess_open,gen_random_uuid(),25000,500,'2026-10-07T17:05:00Z',creator);
  perform pg_temp.dash_payment(restaurant,branch_a,o_paid_2,sess_open,gen_random_uuid(),35000,700,'2026-10-07T17:15:00Z',creator);

  -- 12 stock alerts in branch_a (deficits 1..12).
  insert into app.inventory_warehouses(id,restaurant_id,branch_id,name,active)
  values (wh_a,restaurant,branch_a,'Bodega A',true);

  for i in 1..12 loop
    v_item_id := gen_random_uuid();
    insert into app.inventory_items(id,restaurant_id,name,unit_code,purchase_unit_factor,min_quantity,active)
    values (v_item_id,restaurant,'Insumo ' || lpad(i::text,2,'0'),'piece',1,i + 5,true);
    insert into app.inventory_balances(warehouse_id,item_id,quantity)
    values (wh_a,v_item_id,5);
  end loop;

  -- Kitchen KDS events in 7-day window ending 2026-10-07 (2026-10-01..2026-10-07):
  -- grill: item_5m -> sent 17:00, ready 17:05 (300s) + later ready 17:09 (ignored)
  -- grill: item_20m -> sent 17:00, sent 17:02 (ignored), ready 17:20 (1200s)
  -- bar: item_bar_only -> sent 17:00, no ready -> count=0, avgSeconds=null, p90Seconds=null
  -- grill: item_old on 2026-09-29 (outside 7-day window) -> ignored
  -- grill: item_branch_b on branch_b -> never enters branch_a
  perform pg_temp.dash_kds_event(restaurant,branch_a,o_paid_1,item_5m,creator,'grill','sent',1,'2026-10-07T17:00:00Z');
  perform pg_temp.dash_kds_event(restaurant,branch_a,o_paid_1,item_5m,creator,'grill','ready',2,'2026-10-07T17:05:00Z');
  perform pg_temp.dash_kds_event(restaurant,branch_a,o_paid_1,item_5m,creator,'grill','ready',3,'2026-10-07T17:09:00Z');

  perform pg_temp.dash_kds_event(restaurant,branch_a,o_paid_2,item_20m,creator,'grill','sent',4,'2026-10-05T17:00:00Z');
  perform pg_temp.dash_kds_event(restaurant,branch_a,o_paid_2,item_20m,creator,'grill','sent',5,'2026-10-05T17:02:00Z');
  perform pg_temp.dash_kds_event(restaurant,branch_a,o_paid_2,item_20m,creator,'grill','ready',6,'2026-10-05T17:20:00Z');

  perform pg_temp.dash_kds_event(restaurant,branch_a,o_open_1,item_bar_only,creator,'bar','sent',7,'2026-10-07T17:30:00Z');

  perform pg_temp.dash_kds_event(restaurant,branch_a,o_closed_1,item_old,creator,'grill','sent',8,'2026-09-29T17:00:00Z');
  perform pg_temp.dash_kds_event(restaurant,branch_a,o_closed_1,item_old,creator,'grill','ready',9,'2026-09-29T17:01:00Z');

  perform pg_temp.dash_kds_event(restaurant,branch_b,o_branch_b,item_branch_b,creator,'grill','sent',1,'2026-10-07T17:00:00Z');
  perform pg_temp.dash_kds_event(restaurant,branch_b,o_branch_b,item_branch_b,creator,'grill','ready',2,'2026-10-07T17:01:00Z');

  execute 'set local role app_api';

  v_req := pg_temp.dash_request(restaurant,branch_a,'2026-10-07');
  v_day := app_private.read_branch_day_summary(u_manager,v_req);
  v_dash := app_private.read_branch_operational_dashboard(u_manager,v_req);
  v_kitchen := app_private.read_branch_kitchen_times(u_manager,v_req);

  -- 1) Top-level envelope and exact parity with read_branch_day_summary.
  if (v_dash->>'schemaVersion')::int <> 1
    or v_dash->>'restaurantId' is distinct from restaurant::text
    or v_dash->>'branchId' is distinct from branch_a::text
    or v_dash->>'date' is distinct from '2026-10-07'
    or v_dash->>'timeZone' is distinct from v_day->>'timeZone'
    or v_dash->>'currency' is distinct from v_day->>'currency'
    or (v_dash->>'moneyVisible')::boolean is distinct from true
    or not coalesce(v_dash->>'generatedAt' ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$', false)
  then raise exception 'DASHBOARD_ENVELOPE_WRONG %', v_dash; end if;

  if (v_dash->'today'->'salesMinor') is distinct from (v_day->'totals'->'salesMinor')
    or (v_dash->'today'->'tipsMinor') is distinct from (v_day->'totals'->'tipsMinor')
    or (v_dash->'today'->'paymentCount') is distinct from (v_day->'totals'->'paymentCount')
    or (v_dash->'today'->'ordersPaid') is distinct from (v_day->'ordersPaid')
    or (v_dash->'today'->'cancellations') is distinct from (v_day->'cancellations')
  then raise exception 'DASHBOARD_TODAY_DRIFT % vs %', v_dash->'today', v_day; end if;

  -- 2) openOrders exact counts in fixed order, excluding paid/closed/cancelled and branch_b.
  if v_dash->'openOrders' is distinct from pg_catalog.jsonb_build_object(
    'byStatus', pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('status','draft','count',1),
      pg_catalog.jsonb_build_object('status','open','count',2),
      pg_catalog.jsonb_build_object('status','partially_paid','count',1)
    ),
    'total', 4
  ) then raise exception 'DASHBOARD_OPEN_ORDERS_WRONG %', v_dash->'openOrders'; end if;

  -- 3) stockAlerts: 12 alerts -> count=12, items.length=10, hasMore=true, exact match with list_inventory_alerts top 10.
  select pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'itemId', a.item_id::text,
      'itemName', a.item_name,
      'unitCode', a.unit_code,
      'warehouseId', a.warehouse_id::text,
      'warehouseName', a.warehouse_name,
      'quantity', a.quantity,
      'minQuantity', a.min_quantity,
      'deficit', a.deficit
    ) order by a.ord
  )
  into v_alerts_expected
  from app_private.list_inventory_alerts(u_manager,restaurant,branch_a) with ordinality as a(
    item_id,item_name,unit_code,warehouse_id,warehouse_name,quantity,min_quantity,deficit,ord
  )
  where a.ord <= 10;

  if (v_dash#>>'{stockAlerts,count}')::int <> 12
    or pg_catalog.jsonb_array_length(v_dash->'stockAlerts'->'items') <> 10
    or (v_dash#>>'{stockAlerts,hasMore}')::boolean is distinct from true
    or (v_dash->'stockAlerts'->'items') is distinct from v_alerts_expected
  then raise exception 'DASHBOARD_STOCK_ALERTS_WRONG %', v_dash->'stockAlerts'; end if;

  -- 4) cash matches open shift & register from day summary.
  if v_dash->'cash' is distinct from pg_catalog.jsonb_build_object(
    'openShifts', 1,
    'registers', pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('registerId', reg_open::text, 'expectedCashBalanceMinor', 10000)
    )
  ) then raise exception 'DASHBOARD_CASH_WRONG %', v_dash->'cash'; end if;

  -- 5) kitchen times: 7-day window, 5m + 20m -> avgSeconds=750, p90Seconds=1200; bar -> count=0 & nulls;
  --    other branch & out-of-window excluded; dashboard.kitchen === read_branch_kitchen_times.
  if v_dash->'kitchen' is distinct from v_kitchen
    or (v_kitchen->>'windowDays')::int <> 7
    or v_kitchen->>'from' is distinct from '2026-10-01'
    or v_kitchen->>'to' is distinct from '2026-10-07'
    or pg_catalog.jsonb_array_length(v_kitchen->'stations') <> 2
  then raise exception 'DASHBOARD_KITCHEN_ENVELOPE_WRONG %', v_kitchen; end if;

  v_bar := v_kitchen->'stations'->0;
  v_grill := v_kitchen->'stations'->1;
  if v_bar is distinct from pg_catalog.jsonb_build_object('stationId','bar','count',0,'avgSeconds',null,'p90Seconds',null)
    or v_grill is distinct from pg_catalog.jsonb_build_object('stationId','grill','count',2,'avgSeconds',750,'p90Seconds',1200)
  then raise exception 'DASHBOARD_KITCHEN_STATIONS_WRONG bar=% grill=%', v_bar, v_grill; end if;

  -- 6) viewer & auditor: moneyVisible=false, all money fields and cash are null, counts preserved.
  v_viewer_dash := app_private.read_branch_operational_dashboard(u_viewer,v_req);
  v_auditor_dash := app_private.read_branch_operational_dashboard(u_auditor,v_req);
  for v_res in select unnest(array[v_viewer_dash, v_auditor_dash]) loop
    if (v_res->>'moneyVisible')::boolean is distinct from false
      or pg_catalog.jsonb_typeof(v_res->'cash') is distinct from 'null'
      or pg_catalog.jsonb_typeof(v_res->'today'->'salesMinor') is distinct from 'null'
      or pg_catalog.jsonb_typeof(v_res->'today'->'tipsMinor') is distinct from 'null'
      or pg_catalog.jsonb_typeof(v_res->'today'->'ordersPaid'->'amountMinor') is distinct from 'null'
      or pg_catalog.jsonb_typeof(v_res->'today'->'ordersPaid'->'averageMinor') is distinct from 'null'
      or pg_catalog.jsonb_typeof(v_res->'today'->'cancellations'->'refundPendingMinor') is distinct from 'null'
      or (v_res#>>'{today,paymentCount}')::int <> 2
      or (v_res#>>'{today,ordersPaid,count}')::int <> 2
      or (v_res#>>'{openOrders,total}')::int <> 4
      or (v_res#>>'{stockAlerts,count}')::int <> 12
    then raise exception 'DASHBOARD_VIEWER_AUDITOR_LEAK %', v_res; end if;
  end loop;

  -- 7) Authorization boundaries: kitchen (no reports.read / no catalog.read), cashier (no reports.read),
  --    and manager of branch_b (foreign branch) are all denied on both functions.
  for v_res in
    select app_private.read_branch_operational_dashboard(u_id, v_req)
    from unnest(array[u_kitchen, u_cashier, u_other_branch]) as u_id
    union all
    select app_private.read_branch_kitchen_times(u_id, v_req)
    from unnest(array[u_kitchen, u_cashier, u_other_branch]) as u_id
  loop
    if v_res is distinct from '{"status":"denied"}'::jsonb
    then raise exception 'DASHBOARD_UNAUTHORIZED_NOT_DENIED %', v_res; end if;
  end loop;

  -- 8) Malformed request rejected.
  if app_private.read_branch_operational_dashboard(u_manager, pg_temp.dash_request(restaurant,branch_a,'2026-02-30'))
     is distinct from '{"status":"rejected"}'::jsonb
    or app_private.read_branch_kitchen_times(u_manager, pg_temp.dash_request(restaurant,branch_a,'2026-02-30'))
       is distinct from '{"status":"rejected"}'::jsonb
  then raise exception 'DASHBOARD_INVALID_DATE_NOT_REJECTED'; end if;

  execute 'reset role';
end
$branch_operational_dashboard_tests$;

commit;
