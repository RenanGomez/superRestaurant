-- Test-only fixtures. Executed inside a rollback transaction by CI (`run_invariant`) and the schema verifier.
-- Exercises app_private.list_customer_segments from 20261201000100_customer_segments.sql:
-- - new (1 order in period, 0 before), recurring (3 orders, spend=100001 -> averageMinor=33334),
--   inactive (>=1 order in [from-180, from), 0 in period), residual (1 order in period + prior history -> excluded)
-- - customer without orders, deleted customer, anonymous order, unpaid order -> excluded
-- - other-restaurant customer absent (tenant isolation)
-- - viewer/auditor (reports.read without customers.read) -> no phone; manager/owner -> phone present
-- - cashier/kitchen -> denied; branch manager with branchId=null -> denied; owner with branchId=null -> aggregates branches
-- - totalsBySegment sums all filtered items across pages; cursor pagination returns exact partition without gaps/dupes
-- - 367-day period -> {status:"rejected", from, to, maxDays:366}
begin;

create function pg_temp.seg_order_link(
  p_restaurant uuid,
  p_branch uuid,
  p_customer uuid,
  p_session uuid,
  p_actor uuid,
  p_channel text,
  p_fulfillment text,
  p_status text,
  p_amount bigint,
  p_tip bigint,
  p_at timestamptz,
  p_folio text
) returns uuid language plpgsql as $f$
declare
  v_order uuid := gen_random_uuid();
  v_capture uuid := gen_random_uuid();
  v_payment uuid := gen_random_uuid();
begin
  insert into app.orders(
    id, restaurant_id, branch_id, channel, status, aggregate, version,
    created_by, updated_by, created_at, updated_at
  ) values (
    v_order, p_restaurant, p_branch, p_channel, p_status,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'orderId', v_order::text, 'restaurantId', p_restaurant::text,
      'branchId', p_branch::text, 'channel', p_channel, 'status', p_status,
      'currency', 'MXN', 'timeZone', 'America/Hermosillo', 'items', '[]'::jsonb
    ),
    1, p_actor, p_actor, p_at, p_at
  );

  insert into app.capture_drafts(
    id, restaurant_id, branch_id, folio, source_channel, fulfillment_channel,
    status, attention_status, recovery_expires_at, confirmed_order_id,
    version, created_at, created_by, updated_at, updated_by
  ) values (
    v_capture, p_restaurant, p_branch, p_folio, 'counter', p_fulfillment,
    'confirmed', 'unclaimed', p_at + interval '1 hour', v_order,
    1, p_at, p_actor, p_at, p_actor
  );

  insert into app.order_fulfillment_snapshots(
    restaurant_id, branch_id, order_id, capture_draft_id, capture_version,
    customer_id, fulfillment_channel, delivery_instructions, snapshot,
    confirmed_at, confirmed_by
  ) values (
    p_restaurant, p_branch, v_order, v_capture, 1,
    p_customer, p_fulfillment, null,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'orderId', v_order::text,
      'captureDraftId', v_capture::text,
      'captureVersion', 1,
      'fulfillmentChannel', p_fulfillment,
      'deliveryInstructions', null
    ),
    p_at, p_actor
  );

  if p_amount is not null then
    insert into app.payments(
      id, restaurant_id, branch_id, order_id, cash_register_session_id,
      method, amount_minor, currency, state, aggregate, captured_at, captured_by, tip_minor
    ) values (
      v_payment, p_restaurant, p_branch, v_order, p_session,
      'cash', p_amount, 'MXN', 'captured',
      pg_catalog.jsonb_build_object(
        'schemaVersion', 1, 'paymentId', v_payment::text, 'restaurantId', p_restaurant::text,
        'branchId', p_branch::text, 'orderId', v_order::text, 'method', 'cash', 'state', 'captured',
        'amount', pg_catalog.jsonb_build_object('amountMinor', p_amount, 'currency', 'MXN')
      ),
      p_at, p_actor, p_tip
    );
  end if;

  return v_order;
end $f$;

do $customer_segments_tests$
declare
  creator uuid := (select id from auth.users where deleted_at is null order by id limit 1);
  u_owner uuid := gen_random_uuid();
  u_manager uuid := gen_random_uuid();
  u_viewer uuid := gen_random_uuid();
  u_auditor uuid := gen_random_uuid();
  u_cashier uuid := gen_random_uuid();

  rest_a uuid := gen_random_uuid();
  rest_b uuid := gen_random_uuid();
  branch_a1 uuid := gen_random_uuid();
  branch_a2 uuid := gen_random_uuid();
  branch_b1 uuid := gen_random_uuid();

  m_owner uuid := gen_random_uuid();
  m_manager uuid := gen_random_uuid();
  m_viewer uuid := gen_random_uuid();
  m_auditor uuid := gen_random_uuid();
  m_cashier uuid := gen_random_uuid();

  shift_a1 uuid := gen_random_uuid();
  shift_a2 uuid := gen_random_uuid();
  shift_b1 uuid := gen_random_uuid();
  reg_a1 uuid := gen_random_uuid();
  reg_a2 uuid := gen_random_uuid();
  reg_b1 uuid := gen_random_uuid();
  sess_a1 uuid := gen_random_uuid();
  sess_a2 uuid := gen_random_uuid();
  sess_b1 uuid := gen_random_uuid();

  c_new uuid := gen_random_uuid();
  c_recurring uuid := gen_random_uuid();
  c_inactive uuid := gen_random_uuid();
  c_residual uuid := gen_random_uuid();
  c_no_orders uuid := gen_random_uuid();
  c_deleted uuid := gen_random_uuid();
  c_branch_a2 uuid := gen_random_uuid();
  c_other_rest uuid := gen_random_uuid();

  v_res jsonb;
  v_viewer_res jsonb;
  v_auditor_res jsonb;
  v_owner_all jsonb;
  v_page1 jsonb;
  v_page2 jsonb;
  v_cursor text;
  v_ids text[];
  v_expected_ids text[];
  v_rec jsonb;
  v_new jsonb;
  v_inact jsonb;
  v_rejected jsonb;
begin
  if creator is null then raise exception 'SEGMENTS_TEST_ACTOR_REQUIRED'; end if;

  insert into app.restaurants(id, name, time_zone) values
    (rest_a, 'rollback-only segments A', 'America/Hermosillo'),
    (rest_b, 'rollback-only segments B', 'America/Hermosillo');

  insert into app.branches(id, restaurant_id, name) values
    (branch_a1, rest_a, 'Sucursal A1'),
    (branch_a2, rest_a, 'Sucursal A2'),
    (branch_b1, rest_b, 'Sucursal B1');

  insert into auth.users(id, email) values
    (u_owner, 'seg-owner@invalid.test'),
    (u_manager, 'seg-manager@invalid.test'),
    (u_viewer, 'seg-viewer@invalid.test'),
    (u_auditor, 'seg-auditor@invalid.test'),
    (u_cashier, 'seg-cashier@invalid.test');

  insert into app.memberships(id, user_id, restaurant_id, branch_id, granted_by) values
    (m_owner, u_owner, rest_a, branch_a1, creator),
    (m_manager, u_manager, rest_a, branch_a1, creator),
    (m_viewer, u_viewer, rest_a, branch_a1, creator),
    (m_auditor, u_auditor, rest_a, branch_a1, creator),
    (m_cashier, u_cashier, rest_a, branch_a1, creator);

  insert into app.membership_role_grants(membership_id, role_code, granted_by) values
    (m_owner, 'owner', creator),
    (m_manager, 'manager', creator),
    (m_viewer, 'viewer', creator),
    (m_auditor, 'auditor', creator),
    (m_cashier, 'cashier', creator);

  insert into app.operational_shifts(id, restaurant_id, branch_id, name, status, opened_at, opened_by) values
    (shift_a1, rest_a, branch_a1, 'Turno A1', 'open', '2026-01-01T15:00:00Z', creator),
    (shift_a2, rest_a, branch_a2, 'Turno A2', 'open', '2026-01-01T15:00:00Z', creator),
    (shift_b1, rest_b, branch_b1, 'Turno B1', 'open', '2026-01-01T15:00:00Z', creator);

  insert into app.cash_register_sessions(
    id, restaurant_id, branch_id, register_id, shift_id, cashier_id, currency, status,
    opening_float_minor, aggregate, version, opened_at, opened_by
  ) values
    (sess_a1, rest_a, branch_a1, reg_a1, shift_a1, creator, 'MXN', 'open', 10000,
      pg_catalog.jsonb_build_object('schemaVersion',1,'cashRegisterId',sess_a1::text,'restaurantId',rest_a::text,
        'branchId',branch_a1::text,'registerId',reg_a1::text,'shiftId',shift_a1::text,'cashierId',creator::text,
        'currency','MXN','status','open','movements','[]'::jsonb),
      1, '2026-01-01T15:00:00Z', creator),
    (sess_a2, rest_a, branch_a2, reg_a2, shift_a2, creator, 'MXN', 'open', 10000,
      pg_catalog.jsonb_build_object('schemaVersion',1,'cashRegisterId',sess_a2::text,'restaurantId',rest_a::text,
        'branchId',branch_a2::text,'registerId',reg_a2::text,'shiftId',shift_a2::text,'cashierId',creator::text,
        'currency','MXN','status','open','movements','[]'::jsonb),
      1, '2026-01-01T15:00:00Z', creator),
    (sess_b1, rest_b, branch_b1, reg_b1, shift_b1, creator, 'MXN', 'open', 10000,
      pg_catalog.jsonb_build_object('schemaVersion',1,'cashRegisterId',sess_b1::text,'restaurantId',rest_b::text,
        'branchId',branch_b1::text,'registerId',reg_b1::text,'shiftId',shift_b1::text,'cashierId',creator::text,
        'currency','MXN','status','open','movements','[]'::jsonb),
      1, '2026-01-01T15:00:00Z', creator);

  -- Customers in rest_a and rest_b
  insert into app.customers(id, restaurant_id, display_name, created_by, updated_by, created_at, updated_at, deleted_at, deleted_by) values
    (c_new, rest_a, 'Ana Nueva', creator, creator, '2026-10-01T15:00:00Z', '2026-10-01T15:00:00Z', null, null),
    (c_recurring, rest_a, 'Luis Recurrente', creator, creator, '2026-09-01T15:00:00Z', '2026-09-01T15:00:00Z', null, null),
    (c_inactive, rest_a, 'Marta Inactiva', creator, creator, '2026-06-01T15:00:00Z', '2026-06-01T15:00:00Z', null, null),
    (c_residual, rest_a, 'Pedro Residual', creator, creator, '2026-06-01T15:00:00Z', '2026-06-01T15:00:00Z', null, null),
    (c_no_orders, rest_a, 'Sofia SinPedidos', creator, creator, '2026-10-01T15:00:00Z', '2026-10-01T15:00:00Z', null, null),
    (c_deleted, rest_a, 'Borrado', creator, creator, '2026-10-01T15:00:00Z', '2026-10-02T15:00:00Z', '2026-10-02T15:00:00Z', creator),
    (c_branch_a2, rest_a, 'Carlos Sucursal2', creator, creator, '2026-10-01T15:00:00Z', '2026-10-01T15:00:00Z', null, null),
    (c_other_rest, rest_b, 'Ajeno RestauranteB', creator, creator, '2026-10-01T15:00:00Z', '2026-10-01T15:00:00Z', null, null);

  insert into app.customer_phones(restaurant_id, customer_id, contact_id, label, display_value, normalized_value) values
    (rest_a, c_new, gen_random_uuid(), 'Movil', '+52 662 111 0001', '+526621110001'),
    (rest_a, c_recurring, gen_random_uuid(), 'Movil', '+52 662 111 0002', '+526621110002'),
    (rest_a, c_inactive, gen_random_uuid(), 'Movil', '+52 662 111 0003', '+526621110003'),
    (rest_b, c_other_rest, gen_random_uuid(), 'Movil', '+52 662 999 9999', '+526629999999');

  -- Period under test: [2026-10-01, 2026-10-31] in America/Hermosillo (UTC-7).
  -- 1) c_new: 1 paid order inside period, 0 before.
  perform pg_temp.seg_order_link(rest_a, branch_a1, c_new, sess_a1, creator, 'delivery', 'delivery', 'paid', 15000, 1000, '2026-10-10T18:00:00Z', 'SEG-NEW-1');

  -- 2) c_recurring: 3 paid orders inside period totaling 100001 (tips excluded -> averageMinor = 33334).
  --    Dominant channel: 2 counter, 1 takeout -> 'counter'.
  perform pg_temp.seg_order_link(rest_a, branch_a1, c_recurring, sess_a1, creator, 'counter', 'counter', 'paid', 33334, 500, '2026-10-05T18:00:00Z', 'SEG-REC-1');
  perform pg_temp.seg_order_link(rest_a, branch_a1, c_recurring, sess_a1, creator, 'counter', 'counter', 'closed', 33334, 500, '2026-10-08T18:00:00Z', 'SEG-REC-2');
  perform pg_temp.seg_order_link(rest_a, branch_a1, c_recurring, sess_a1, creator, 'takeout', 'pickup', 'paid', 33333, 500, '2026-10-12T18:00:00Z', 'SEG-REC-3');

  -- 3) c_inactive: 1 paid order in [from - 180, from), 0 inside period.
  perform pg_temp.seg_order_link(rest_a, branch_a1, c_inactive, sess_a1, creator, 'takeout', 'pickup', 'paid', 20000, 0, '2026-08-15T18:00:00Z', 'SEG-INACT-1');

  -- 4) c_residual: 1 paid order before from AND 1 paid order inside period (1..N-1 with history -> must NOT appear).
  perform pg_temp.seg_order_link(rest_a, branch_a1, c_residual, sess_a1, creator, 'counter', 'counter', 'paid', 12000, 0, '2026-09-10T18:00:00Z', 'SEG-RES-0');
  perform pg_temp.seg_order_link(rest_a, branch_a1, c_residual, sess_a1, creator, 'counter', 'counter', 'paid', 14000, 0, '2026-10-15T18:00:00Z', 'SEG-RES-1');

  -- 5) Deleted customer, anonymous order, unpaid order -> must NOT appear.
  perform pg_temp.seg_order_link(rest_a, branch_a1, c_deleted, sess_a1, creator, 'counter', 'counter', 'paid', 10000, 0, '2026-10-11T18:00:00Z', 'SEG-DEL-1');
  perform pg_temp.seg_order_link(rest_a, branch_a1, null, sess_a1, creator, 'counter', 'counter', 'paid', 10000, 0, '2026-10-11T19:00:00Z', 'SEG-ANON-1');
  perform pg_temp.seg_order_link(rest_a, branch_a1, c_no_orders, sess_a1, creator, 'counter', 'counter', 'open', null, 0, '2026-10-11T20:00:00Z', 'SEG-OPEN-1');

  -- 6) Customer in branch_a2 (same restaurant, other branch) -> absent for branch_a1 query, present for branchId=null.
  perform pg_temp.seg_order_link(rest_a, branch_a2, c_branch_a2, sess_a2, creator, 'delivery', 'delivery', 'paid', 22000, 0, '2026-10-14T18:00:00Z', 'SEG-A2-1');

  -- 7) Customer in rest_b (other restaurant) -> must NEVER appear in rest_a queries.
  perform pg_temp.seg_order_link(rest_b, branch_b1, c_other_rest, sess_b1, creator, 'counter', 'counter', 'paid', 50000, 0, '2026-10-13T18:00:00Z', 'SEG-B1-1');

  -- A) Manager on branch_a1 (has reports.read + customers.read): sees 3 customers with phone, residual & other tenant absent.
  v_res := app_private.list_customer_segments(
    u_manager,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'restaurantId', rest_a::text, 'branchId', branch_a1::text,
      'from', '2026-10-01', 'to', '2026-10-31'
    )
  );
  if v_res ? 'status' then raise exception 'SEGMENTS_MANAGER_FAILED: %', v_res; end if;
  if pg_catalog.jsonb_array_length(v_res -> 'items') <> 3 then
    raise exception 'SEGMENTS_COUNT_MISMATCH: expected 3, got %', v_res -> 'items';
  end if;
  if v_res -> 'nextCursor' <> 'null'::jsonb then
    raise exception 'SEGMENTS_UNEXPECTED_CURSOR: %', v_res -> 'nextCursor';
  end if;
  if v_res -> 'totalsBySegment' <> '[
    {"segment":"new","customers":1},
    {"segment":"recurring","customers":1},
    {"segment":"inactive","customers":1}
  ]'::jsonb then
    raise exception 'SEGMENTS_TOTALS_MISMATCH: %', v_res -> 'totalsBySegment';
  end if;

  -- Check exact order: c_recurring (Oct 12), c_new (Oct 10), c_inactive (Aug 15).
  v_rec := v_res -> 'items' -> 0;
  v_new := v_res -> 'items' -> 1;
  v_inact := v_res -> 'items' -> 2;

  if (v_rec ->> 'customerId') <> c_recurring::text
    or (v_rec ->> 'segment') <> 'recurring'
    or (v_rec ->> 'ordersCount')::int <> 3
    or (v_rec ->> 'spentMinor')::bigint <> 100001
    or (v_rec ->> 'averageMinor')::bigint <> 33334
    or (v_rec ->> 'dominantChannel') <> 'counter'
    or (v_rec ->> 'phone') <> '+52 662 111 0002'
  then
    raise exception 'SEGMENTS_RECURRING_MISMATCH: %', v_rec;
  end if;

  if (v_new ->> 'customerId') <> c_new::text
    or (v_new ->> 'segment') <> 'new'
    or (v_new ->> 'ordersCount')::int <> 1
    or (v_new ->> 'spentMinor')::bigint <> 15000
    or (v_new ->> 'averageMinor')::bigint <> 15000
    or (v_new ->> 'dominantChannel') <> 'delivery'
    or (v_new ->> 'phone') <> '+52 662 111 0001'
  then
    raise exception 'SEGMENTS_NEW_MISMATCH: %', v_new;
  end if;

  if (v_inact ->> 'customerId') <> c_inactive::text
    or (v_inact ->> 'segment') <> 'inactive'
    or (v_inact ->> 'ordersCount')::int <> 0
    or (v_inact ->> 'spentMinor')::bigint <> 0
    or (v_inact -> 'averageMinor') <> 'null'::jsonb
    or (v_inact -> 'dominantChannel') <> 'null'::jsonb
    or (v_inact ->> 'phone') <> '+52 662 111 0003'
  then
    raise exception 'SEGMENTS_INACTIVE_MISMATCH: %', v_inact;
  end if;

  -- B) Viewer & Auditor (reports.read without customers.read): phone MUST be absent on all items.
  v_viewer_res := app_private.list_customer_segments(
    u_viewer,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'restaurantId', rest_a::text, 'branchId', branch_a1::text,
      'from', '2026-10-01', 'to', '2026-10-31'
    )
  );
  if exists (
    select 1 from pg_catalog.jsonb_array_elements(v_viewer_res -> 'items') as e(item)
    where e.item ? 'phone'
  ) then
    raise exception 'SEGMENTS_VIEWER_PHONE_LEAK: %', v_viewer_res -> 'items';
  end if;

  v_auditor_res := app_private.list_customer_segments(
    u_auditor,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'restaurantId', rest_a::text, 'branchId', branch_a1::text,
      'from', '2026-10-01', 'to', '2026-10-31'
    )
  );
  if exists (
    select 1 from pg_catalog.jsonb_array_elements(v_auditor_res -> 'items') as e(item)
    where e.item ? 'phone'
  ) then
    raise exception 'SEGMENTS_AUDITOR_PHONE_LEAK: %', v_auditor_res -> 'items';
  end if;

  -- C) Cashier (no reports.read) -> denied.
  if app_private.list_customer_segments(
    u_cashier,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'restaurantId', rest_a::text, 'branchId', branch_a1::text,
      'from', '2026-10-01', 'to', '2026-10-31'
    )
  ) <> '{"status":"denied"}'::jsonb then
    raise exception 'SEGMENTS_CASHIER_NOT_DENIED';
  end if;

  -- D) Branch manager requesting branchId=null -> denied; Owner requesting branchId=null -> sees branch_a1 + branch_a2 (4 customers), never rest_b.
  if app_private.list_customer_segments(
    u_manager,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'restaurantId', rest_a::text, 'branchId', null,
      'from', '2026-10-01', 'to', '2026-10-31'
    )
  ) <> '{"status":"denied"}'::jsonb then
    raise exception 'SEGMENTS_BRANCH_MANAGER_NULL_BRANCH_NOT_DENIED';
  end if;

  v_owner_all := app_private.list_customer_segments(
    u_owner,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'restaurantId', rest_a::text, 'branchId', null,
      'from', '2026-10-01', 'to', '2026-10-31'
    )
  );
  if pg_catalog.jsonb_array_length(v_owner_all -> 'items') <> 4
    or v_owner_all -> 'totalsBySegment' <> '[
      {"segment":"new","customers":2},
      {"segment":"recurring","customers":1},
      {"segment":"inactive","customers":1}
    ]'::jsonb
    or exists (
      select 1 from pg_catalog.jsonb_array_elements(v_owner_all -> 'items') as e(item)
      where (e.item ->> 'customerId') = c_other_rest::text
    )
  then
    raise exception 'SEGMENTS_OWNER_RESTAURANT_SCOPE_MISMATCH: %', v_owner_all;
  end if;

  -- E) Pagination: limit=2 over branch_a1 (3 customers) -> page 1 (2 items + cursor), page 2 (1 item + null cursor), no gaps/dupes.
  v_page1 := app_private.list_customer_segments(
    u_manager,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'restaurantId', rest_a::text, 'branchId', branch_a1::text,
      'from', '2026-10-01', 'to', '2026-10-31', 'limit', 2
    )
  );
  v_cursor := v_page1 ->> 'nextCursor';
  if pg_catalog.jsonb_array_length(v_page1 -> 'items') <> 2
    or v_cursor is null
    or v_page1 -> 'totalsBySegment' <> v_res -> 'totalsBySegment'
  then
    raise exception 'SEGMENTS_PAGE1_MISMATCH: %', v_page1;
  end if;

  v_page2 := app_private.list_customer_segments(
    u_manager,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'restaurantId', rest_a::text, 'branchId', branch_a1::text,
      'from', '2026-10-01', 'to', '2026-10-31', 'limit', 2, 'cursor', v_cursor
    )
  );
  if pg_catalog.jsonb_array_length(v_page2 -> 'items') <> 1
    or v_page2 -> 'nextCursor' <> 'null'::jsonb
    or v_page2 -> 'totalsBySegment' <> v_res -> 'totalsBySegment'
  then
    raise exception 'SEGMENTS_PAGE2_MISMATCH: %', v_page2;
  end if;

  select pg_catalog.array_agg(x.id) into v_ids
  from (
    select e.item ->> 'customerId' as id from pg_catalog.jsonb_array_elements(v_page1 -> 'items') as e(item)
    union all
    select e.item ->> 'customerId' as id from pg_catalog.jsonb_array_elements(v_page2 -> 'items') as e(item)
  ) x;
  select pg_catalog.array_agg(e.item ->> 'customerId') into v_expected_ids
  from pg_catalog.jsonb_array_elements(v_res -> 'items') as e(item);
  if v_ids is distinct from v_expected_ids then
    raise exception 'SEGMENTS_PAGINATION_PARTITION_MISMATCH: got %, expected %', v_ids, v_expected_ids;
  end if;

  -- F) 367 days -> {status:"rejected", from, to, maxDays:366}.
  v_rejected := app_private.list_customer_segments(
    u_manager,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'restaurantId', rest_a::text, 'branchId', branch_a1::text,
      'from', '2026-01-01', 'to', '2027-01-02'
    )
  );
  if v_rejected <> '{"status":"rejected","from":"2026-01-01","to":"2027-01-02","maxDays":366}'::jsonb then
    raise exception 'SEGMENTS_367_DAYS_REJECTED_MISMATCH: %', v_rejected;
  end if;
end $customer_segments_tests$;

commit;
