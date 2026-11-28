begin;

-- Read-only range summary (up to 31 inclusive calendar days) of one Branch.
-- Aggregates app_private.read_branch_day_summary day by day without recalculating.

create or replace function app_private.read_branch_range_summary(p_actor_id uuid, p_request jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  v_restaurant uuid;
  v_branch uuid;
  v_from date;
  v_to date;
  v_day date;
  v_day_result jsonb;
  v_days jsonb := '[]'::jsonb;
  v_tz text;
  v_currency text;
  v_sales numeric := 0;
  v_tips numeric := 0;
  v_cash_tips numeric := 0;
  v_payment_count numeric := 0;
  v_orders_paid numeric := 0;
  v_orders_paid_amount numeric := 0;
  v_average bigint;
begin
  if p_actor_id is null
    or not app_private.jsonb_has_exact_keys(p_request, array['schemaVersion','scope','from','to'])
    or not app_private.jsonb_has_exact_keys(p_request -> 'scope', array['restaurantId','branchId'])
    or p_request -> 'schemaVersion' is distinct from '1'::jsonb
    or pg_catalog.jsonb_typeof(p_request -> 'from') is distinct from 'string'
    or pg_catalog.jsonb_typeof(p_request -> 'to') is distinct from 'string'
    or not coalesce(p_request ->> 'from' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$', false)
    or not coalesce(p_request ->> 'to' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$', false)
  then return pg_catalog.jsonb_build_object('status','rejected'); end if;

  begin
    v_restaurant := (p_request #>> '{scope,restaurantId}')::uuid;
    v_branch := (p_request #>> '{scope,branchId}')::uuid;
    v_from := (p_request ->> 'from')::date;
    v_to := (p_request ->> 'to')::date;
  exception when invalid_text_representation or numeric_value_out_of_range
    or datetime_field_overflow or invalid_datetime_format then
    return pg_catalog.jsonb_build_object('status','rejected');
  end;

  if v_restaurant is null or v_branch is null or v_from is null or v_to is null
    or v_from::text is distinct from p_request ->> 'from'
    or v_to::text is distinct from p_request ->> 'to'
    or v_from < date '2000-01-01' or v_from > date '2100-01-01'
    or v_to < date '2000-01-01' or v_to > date '2100-01-01'
    or v_from > v_to
    or (v_to - v_from) >= 31
  then return pg_catalog.jsonb_build_object('status','rejected'); end if;

  v_day := v_from;
  while v_day <= v_to loop
    v_day_result := app_private.read_branch_day_summary(
      p_actor_id,
      pg_catalog.jsonb_build_object(
        'schemaVersion', 1,
        'scope', pg_catalog.jsonb_build_object('restaurantId', v_restaurant::text, 'branchId', v_branch::text),
        'date', v_day::text
      )
    );

    if v_day_result is null then
      return pg_catalog.jsonb_build_object('status','conflict');
    end if;
    if v_day_result ? 'status' then
      return v_day_result;
    end if;

    if v_tz is null then
      v_tz := v_day_result ->> 'timeZone';
      v_currency := v_day_result ->> 'currency';
    elsif (v_day_result ->> 'timeZone') is distinct from v_tz
      or (v_day_result ->> 'currency') is distinct from v_currency then
      return pg_catalog.jsonb_build_object('status','conflict');
    end if;

    v_sales := v_sales + (v_day_result #>> '{totals,salesMinor}')::numeric;
    v_tips := v_tips + (v_day_result #>> '{totals,tipsMinor}')::numeric;
    v_cash_tips := v_cash_tips + (v_day_result #>> '{totals,cashTipsMinor}')::numeric;
    v_payment_count := v_payment_count + (v_day_result #>> '{totals,paymentCount}')::numeric;
    v_orders_paid := v_orders_paid + (v_day_result #>> '{ordersPaid,count}')::numeric;
    v_orders_paid_amount := v_orders_paid_amount + (v_day_result #>> '{ordersPaid,amountMinor}')::numeric;
    v_days := v_days || pg_catalog.jsonb_build_array(v_day_result);
    v_day := v_day + 1;
  end loop;

  if v_sales > 9007199254740991
    or v_tips > 9007199254740991
    or v_cash_tips > 9007199254740991
    or (v_sales + v_tips) > 9007199254740991
    or v_payment_count > 9007199254740991
    or v_orders_paid > 9007199254740991
    or v_orders_paid_amount > 9007199254740991
  then return pg_catalog.jsonb_build_object('status','conflict'); end if;

  if v_orders_paid = 0 then
    v_average := null;
  else
    v_average := (((v_orders_paid_amount::bigint * 2) + v_orders_paid::bigint) / (2 * v_orders_paid::bigint));
  end if;

  return pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'scope', pg_catalog.jsonb_build_object('restaurantId', v_restaurant::text, 'branchId', v_branch::text),
    'from', v_from::text,
    'to', v_to::text,
    'timeZone', v_tz,
    'currency', v_currency,
    'days', v_days,
    'totals', pg_catalog.jsonb_build_object(
      'salesMinor', v_sales::bigint,
      'tipsMinor', v_tips::bigint,
      'cashTipsMinor', v_cash_tips::bigint,
      'paymentCount', v_payment_count::bigint,
      'ordersPaid', v_orders_paid::bigint,
      'ordersPaidAmountMinor', v_orders_paid_amount::bigint,
      'averageMinor', v_average
    )
  );
end $function$;

alter function app_private.read_branch_range_summary(uuid,jsonb) owner to postgres;
revoke all on function app_private.read_branch_range_summary(uuid,jsonb)
  from public, anon, authenticated, service_role, app_api;
grant execute on function app_private.read_branch_range_summary(uuid,jsonb) to app_api;
comment on function app_private.read_branch_range_summary(uuid,jsonb) is
  'Read-only range summary (up to 31 inclusive calendar days) of one Branch, aggregating app_private.read_branch_day_summary without recalculating; reports.read roles only.';

commit;
