begin;

-- Returns which of the requested product ids already appear in any order of the restaurant
-- (draft, open, cancelled, paid or closed; includes both products of pizza halves).
-- Used by the menu editor/API to block definitive removal and suggest archiving instead.
create or replace function app_private.menu_products_in_orders(p_restaurant_id uuid, p_product_ids uuid[])
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  v_used uuid[];
begin
  if p_restaurant_id is null or p_product_ids is null then
    return pg_catalog.jsonb_build_object('status', 'rejected');
  end if;

  select coalesce(pg_catalog.array_agg(distinct requested.id order by requested.id), '{}'::uuid[])
  into v_used
  from pg_catalog.unnest(p_product_ids) as requested(id)
  where exists (
    select 1
    from app.orders o
    cross join lateral pg_catalog.jsonb_array_elements(
      case when pg_catalog.jsonb_typeof(o.aggregate -> 'items') = 'array'
        then o.aggregate -> 'items' else '[]'::jsonb end
    ) as item(value)
    where o.restaurant_id = p_restaurant_id
      and (
        item.value #>> '{snapshot,productId}' = requested.id::text
        or exists (
          select 1
          from pg_catalog.jsonb_array_elements(
            case when pg_catalog.jsonb_typeof(item.value #> '{snapshot,pizzaHalves,halves}') = 'array'
              then item.value #> '{snapshot,pizzaHalves,halves}' else '[]'::jsonb end
          ) as half(value)
          where half.value ->> 'productId' = requested.id::text
        )
      )
  );

  return pg_catalog.to_jsonb(v_used);
end
$function$;

alter function app_private.menu_products_in_orders(uuid, uuid[]) owner to postgres;
revoke all on function app_private.menu_products_in_orders(uuid, uuid[]) from public, anon, authenticated, service_role, app_api;
grant execute on function app_private.menu_products_in_orders(uuid, uuid[]) to app_api;

comment on function app_private.menu_products_in_orders(uuid, uuid[]) is
  'Read-only product order usage check for definitive catalog removal; returns the requested ids that appear in any order of the restaurant.';

commit;
