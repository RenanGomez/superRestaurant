-- Test-only fixtures. Executed inside a rollback transaction by CI (`run_invariant`) and the schema verifier.
-- Exercises app_private.read_branch_range_summary from 20261129000100_branch_range_summary.sql:
-- 3-day range (2026-10-07..2026-10-09) with split payments across days, empty middle day,
-- salesMinor <> ordersPaidAmountMinor proving averageMinor uses ordersPaidAmountMinor (53333, not 60000),
-- half-up rounding (100001 / 3 -> 33334), 32-day rejection, from > to / invalid date rejection,
-- unauthorized actor denial, and 1-day equivalence with read_branch_day_summary.
begin;
create function pg_temp.rs_order(
  p_restaurant uuid, p_branch uuid, p_order uuid, p_channel text, p_status text
) returns jsonb language sql as $f$
  select pg_catalog.jsonb_build_object(
    'schemaVersion',1,'orderId',p_order::text,'restaurantId',p_restaurant::text,'branchId',p_branch::text,
    'channel',p_channel,'status',p_status,'currency','MXN','timeZone','America/Hermosillo','items','[]'::jsonb
  )
$f$;
create function pg_temp.rs_payment(
  p_restaurant uuid, p_branch uuid, p_order uuid, p_session uuid, p_payment uuid,
  p_amount bigint, p_at timestamptz, p_actor uuid
) returns void language plpgsql as $f$
begin
  insert into app.payments(id,restaurant_id,branch_id,order_id,cash_register_session_id,method,amount_minor,currency,state,
    aggregate,captured_at,captured_by,tip_minor)
  values (p_payment,p_restaurant,p_branch,p_order,p_session,'cash',p_amount,'MXN','captured',
    pg_catalog.jsonb_build_object('schemaVersion',1,'paymentId',p_payment::text,'restaurantId',p_restaurant::text,
      'branchId',p_branch::text,'orderId',p_order::text,'method','cash','state','captured',
      'amount',pg_catalog.jsonb_build_object('amountMinor',p_amount,'currency','MXN')),
    p_at,p_actor,0);
end $f$;
create function pg_temp.rs_session(
  p_restaurant uuid, p_branch uuid, p_session uuid, p_register uuid, p_shift uuid, p_actor uuid, p_opened timestamptz
) returns void language plpgsql as $f$
begin
  insert into app.cash_register_sessions(id,restaurant_id,branch_id,register_id,shift_id,cashier_id,currency,status,
    opening_float_minor,aggregate,version,opened_at,opened_by)
  values (p_session,p_restaurant,p_branch,p_register,p_shift,p_actor,'MXN','open',5000,
    pg_catalog.jsonb_build_object('schemaVersion',1,'cashRegisterId',p_session::text,'restaurantId',p_restaurant::text,
      'branchId',p_branch::text,'registerId',p_register::text,'shiftId',p_shift::text,'cashierId',p_actor::text,
      'currency','MXN','status','open','movements','[]'::jsonb),
    1,p_opened,p_actor);
end $f$;
create function pg_temp.rs_day_request(p_restaurant uuid, p_branch uuid, p_date text) returns jsonb language sql as $f$
  select pg_catalog.jsonb_build_object('schemaVersion',1,
    'scope',pg_catalog.jsonb_build_object('restaurantId',p_restaurant::text,'branchId',p_branch::text),'date',p_date)
$f$;
create function pg_temp.rs_range_request(p_restaurant uuid, p_branch uuid, p_from text, p_to text) returns jsonb language sql as $f$
  select pg_catalog.jsonb_build_object('schemaVersion',1,
    'scope',pg_catalog.jsonb_build_object('restaurantId',p_restaurant::text,'branchId',p_branch::text),
    'from',p_from,'to',p_to)
$f$;

do $branch_range_summary_tests$
declare
  creator uuid := (select id from auth.users where deleted_at is null order by id limit 1);
  u_manager uuid := gen_random_uuid();
  u_outsider uuid := gen_random_uuid();
  restaurant uuid := gen_random_uuid();
  branch uuid := gen_random_uuid();
  mem uuid := gen_random_uuid();
  shift_id uuid := gen_random_uuid();
  reg_id uuid := gen_random_uuid();
  sess_id uuid := gen_random_uuid();
  o1 uuid := gen_random_uuid();
  o2 uuid := gen_random_uuid();
  o3 uuid := gen_random_uuid();
  o4 uuid := gen_random_uuid();
  o5 uuid := gen_random_uuid();
  o6 uuid := gen_random_uuid();
  o7 uuid := gen_random_uuid();
  res jsonb;
  day_single jsonb;
  day_0 jsonb;
  day_1 jsonb;
  day_2 jsonb;
begin
  if creator is null then raise exception 'RANGE_SUMMARY_TEST_ACTOR_REQUIRED'; end if;

  insert into app.restaurants(id,name,time_zone)
  values (restaurant,'rollback-only range summary','America/Hermosillo');
  insert into app.branches(id,restaurant_id,name)
  values (branch,restaurant,'rollback-only range summary branch');
  insert into auth.users(id,email) values (u_manager,'rs-manager@invalid.test');
  insert into auth.users(id,email) values (u_outsider,'rs-outsider@invalid.test');
  insert into app.memberships(id,user_id,restaurant_id,branch_id,granted_by)
  values (mem,u_manager,restaurant,branch,creator);
  insert into app.membership_role_grants(membership_id,role_code,granted_by)
  values (mem,'manager',creator);

  insert into app.operational_shifts(id,restaurant_id,branch_id,name,status,opened_at,opened_by)
  values (shift_id,restaurant,branch,'Turno rango','open','2026-10-07T08:00:00Z',creator);
  perform pg_temp.rs_session(restaurant,branch,sess_id,reg_id,shift_id,creator,'2026-10-07T08:00:00Z');

  -- Main scenario (2026-10-07..2026-10-09):
  -- O1, O2: paid 30000 each on 10-07.
  -- O3: 50000 on 10-07 + 50000 on 10-09 (closes on 10-09 with total 100000).
  -- O4: 20000 on 10-07 + 20000 on 10-11 (closes outside range).
  -- Extra half-up scenario (2026-10-12..2026-10-13): O5 (33334), O6 (33334), O7 (33333) -> 100001 / 3 = 33334.
  insert into app.orders(id,restaurant_id,branch_id,channel,status,aggregate,version,created_by,updated_by,created_at,updated_at)
  select t.o,restaurant,branch,'counter','paid',pg_temp.rs_order(restaurant,branch,t.o,'counter','paid'),1,
    creator,creator,t.at_ts,t.at_ts
  from (values
    (o1,'2026-10-07T18:00:00Z'::timestamptz),
    (o2,'2026-10-07T18:05:00Z'),
    (o3,'2026-10-07T18:10:00Z'),
    (o4,'2026-10-07T18:15:00Z'),
    (o5,'2026-10-12T18:00:00Z'),
    (o6,'2026-10-12T18:05:00Z'),
    (o7,'2026-10-13T18:00:00Z')
  ) as t(o,at_ts);

  perform pg_temp.rs_payment(restaurant,branch,o1,sess_id,gen_random_uuid(),30000,'2026-10-07T18:00:00Z',creator);
  perform pg_temp.rs_payment(restaurant,branch,o2,sess_id,gen_random_uuid(),30000,'2026-10-07T18:05:00Z',creator);
  perform pg_temp.rs_payment(restaurant,branch,o3,sess_id,gen_random_uuid(),50000,'2026-10-07T18:10:00Z',creator);
  perform pg_temp.rs_payment(restaurant,branch,o4,sess_id,gen_random_uuid(),20000,'2026-10-07T18:15:00Z',creator);
  perform pg_temp.rs_payment(restaurant,branch,o3,sess_id,gen_random_uuid(),50000,'2026-10-09T18:10:00Z',creator);
  perform pg_temp.rs_payment(restaurant,branch,o4,sess_id,gen_random_uuid(),20000,'2026-10-11T18:15:00Z',creator);

  perform pg_temp.rs_payment(restaurant,branch,o5,sess_id,gen_random_uuid(),33334,'2026-10-12T18:00:00Z',creator);
  perform pg_temp.rs_payment(restaurant,branch,o6,sess_id,gen_random_uuid(),33334,'2026-10-12T18:05:00Z',creator);
  perform pg_temp.rs_payment(restaurant,branch,o7,sess_id,gen_random_uuid(),33333,'2026-10-13T18:00:00Z',creator);

  execute 'set local role app_api';

  res := app_private.read_branch_range_summary(u_manager,pg_temp.rs_range_request(restaurant,branch,'2026-10-07','2026-10-09'));

  -- 1) 3 days ascending and exact echo of from/to/scope/timeZone/currency, no truncated key.
  if (res->>'schemaVersion')::int <> 1
    or res->>'from' is distinct from '2026-10-07'
    or res->>'to' is distinct from '2026-10-09'
    or res->'scope' is distinct from pg_catalog.jsonb_build_object('restaurantId',restaurant::text,'branchId',branch::text)
    or res->>'timeZone' is distinct from 'America/Hermosillo'
    or res->>'currency' is distinct from 'MXN'
    or res ? 'truncated'
    or pg_catalog.jsonb_array_length(res->'days') <> 3
    or res->'days'->0->>'date' is distinct from '2026-10-07'
    or res->'days'->1->>'date' is distinct from '2026-10-08'
    or res->'days'->2->>'date' is distinct from '2026-10-09'
  then raise exception 'RANGE_SUMMARY_ENVELOPE_WRONG %', res; end if;

  day_0 := res->'days'->0;
  day_1 := res->'days'->1;
  day_2 := res->'days'->2;

  -- 2) Day 10-07 exact figures; day 10-08 all zeros with null averageMinor.
  if (day_0#>>'{totals,salesMinor}')::bigint <> 130000
    or (day_0#>>'{totals,paymentCount}')::bigint <> 4
    or (day_0#>>'{ordersPaid,count}')::bigint <> 2
    or (day_0#>>'{ordersPaid,amountMinor}')::bigint <> 60000
  then raise exception 'RANGE_SUMMARY_DAY1_WRONG %', day_0; end if;

  if (day_1#>>'{totals,salesMinor}')::bigint <> 0
    or (day_1#>>'{totals,tipsMinor}')::bigint <> 0
    or (day_1#>>'{totals,cashTipsMinor}')::bigint <> 0
    or (day_1#>>'{totals,paymentCount}')::bigint <> 0
    or (day_1#>>'{ordersPaid,count}')::bigint <> 0
    or (day_1#>>'{ordersPaid,amountMinor}')::bigint <> 0
    or pg_catalog.jsonb_typeof(day_1->'ordersPaid'->'averageMinor') is distinct from 'null'
  then raise exception 'RANGE_SUMMARY_EMPTY_DAY_WRONG %', day_1; end if;

  -- 3 & 4) Range totals without tolerance; averageMinor = 53333 (from ordersPaidAmountMinor=160000/3, NOT salesMinor=180000/3=60000).
  if res->'totals' is distinct from pg_catalog.jsonb_build_object(
    'salesMinor', 180000,
    'tipsMinor', 0,
    'cashTipsMinor', 0,
    'paymentCount', 5,
    'ordersPaid', 3,
    'ordersPaidAmountMinor', 160000,
    'averageMinor', 53333
  ) then raise exception 'RANGE_SUMMARY_TOTALS_WRONG %', res->'totals'; end if;

  -- 5) Day 10-09: salesMinor (50000) <> ordersPaid.amountMinor (100000) and averageMinor = 100000.
  if (day_2#>>'{totals,salesMinor}')::bigint <> 50000
    or (day_2#>>'{totals,paymentCount}')::bigint <> 1
    or (day_2#>>'{ordersPaid,count}')::bigint <> 1
    or (day_2#>>'{ordersPaid,amountMinor}')::bigint <> 100000
    or (day_2#>>'{ordersPaid,averageMinor}')::bigint <> 100000
  then raise exception 'RANGE_SUMMARY_DAY3_WRONG %', day_2; end if;

  -- Half-up rounding across days: 3 orders totaling 100001 -> averageMinor = 33334.
  res := app_private.read_branch_range_summary(u_manager,pg_temp.rs_range_request(restaurant,branch,'2026-10-12','2026-10-13'));
  if (res#>>'{totals,ordersPaid}')::bigint <> 3
    or (res#>>'{totals,ordersPaidAmountMinor}')::bigint <> 100001
    or (res#>>'{totals,averageMinor}')::bigint <> 33334
  then raise exception 'RANGE_SUMMARY_HALF_UP_WRONG %', res->'totals'; end if;

  -- 6) 32 inclusive days rejected; 31 inclusive days accepted.
  res := app_private.read_branch_range_summary(u_manager,pg_temp.rs_range_request(restaurant,branch,'2026-10-01','2026-11-01'));
  if res is distinct from '{"status":"rejected"}'::jsonb
  then raise exception 'RANGE_SUMMARY_32_DAYS_NOT_REJECTED %', res; end if;

  res := app_private.read_branch_range_summary(u_manager,pg_temp.rs_range_request(restaurant,branch,'2026-10-01','2026-10-31'));
  if res ? 'status' or pg_catalog.jsonb_array_length(res->'days') <> 31
  then raise exception 'RANGE_SUMMARY_31_DAYS_FAILED %', res; end if;

  -- 7) from > to and invalid calendar date rejected.
  res := app_private.read_branch_range_summary(u_manager,pg_temp.rs_range_request(restaurant,branch,'2026-10-09','2026-10-07'));
  if res is distinct from '{"status":"rejected"}'::jsonb
  then raise exception 'RANGE_SUMMARY_REVERSED_NOT_REJECTED %', res; end if;

  res := app_private.read_branch_range_summary(u_manager,pg_temp.rs_range_request(restaurant,branch,'2026-02-30','2026-03-01'));
  if res is distinct from '{"status":"rejected"}'::jsonb
  then raise exception 'RANGE_SUMMARY_INVALID_DATE_NOT_REJECTED %', res; end if;

  -- 8) Actor without membership denied.
  res := app_private.read_branch_range_summary(u_outsider,pg_temp.rs_range_request(restaurant,branch,'2026-10-07','2026-10-09'));
  if res is distinct from '{"status":"denied"}'::jsonb
  then raise exception 'RANGE_SUMMARY_OUTSIDER_NOT_DENIED %', res; end if;

  -- 9) 1-day range matches read_branch_day_summary exactly.
  day_single := app_private.read_branch_day_summary(u_manager,pg_temp.rs_day_request(restaurant,branch,'2026-10-07'));
  res := app_private.read_branch_range_summary(u_manager,pg_temp.rs_range_request(restaurant,branch,'2026-10-07','2026-10-07'));
  if pg_catalog.jsonb_array_length(res->'days') <> 1
    or res->'days'->0 is distinct from day_single
    or (res#>>'{totals,salesMinor}')::bigint <> (day_single#>>'{totals,salesMinor}')::bigint
    or (res#>>'{totals,tipsMinor}')::bigint <> (day_single#>>'{totals,tipsMinor}')::bigint
    or (res#>>'{totals,cashTipsMinor}')::bigint <> (day_single#>>'{totals,cashTipsMinor}')::bigint
    or (res#>>'{totals,paymentCount}')::bigint <> (day_single#>>'{totals,paymentCount}')::bigint
    or (res#>>'{totals,ordersPaid}')::bigint <> (day_single#>>'{ordersPaid,count}')::bigint
    or (res#>>'{totals,ordersPaidAmountMinor}')::bigint <> (day_single#>>'{ordersPaid,amountMinor}')::bigint
    or (res->'totals'->'averageMinor') is distinct from (day_single->'ordersPaid'->'averageMinor')
  then raise exception 'RANGE_SUMMARY_SINGLE_DAY_DRIFT % vs %', res, day_single; end if;

  execute 'reset role';
end
$branch_range_summary_tests$;
commit;
