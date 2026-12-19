begin;

-- A specialty may now carry charged extras (the implicit extras configured from the product's
-- assigned modifier groups, stored in extra_option_ids by the editor). Only removing recipe
-- ingredients remains gated by customize_at_order.
create or replace function app_private.build_pizza_halves_input_v2(
  p_restaurant uuid, p_catalog uuid, p_currency text, p_line jsonb
) returns jsonb language plpgsql stable set search_path = '' as $function$
declare
  pizza jsonb := p_line->'pizza';
  half jsonb; half_product app.menu_products%rowtype; half_variant app.menu_product_variants%rowtype;
  ingredients jsonb; extras jsonb; matched integer;
  halves_out jsonb := '[]'::jsonb;
  size_keys text[] := '{}'::text[]; tax_keys text[] := '{}'::text[];
begin
  if pizza is null or pg_catalog.jsonb_typeof(pizza->'halves') is distinct from 'array'
    or pg_catalog.jsonb_array_length(pizza->'halves') <> 2
  then return null; end if;
  for half in select entry.value from pg_catalog.jsonb_array_elements(pizza->'halves') as entry(value) loop
    select product_record.* into half_product
    from app.menu_products product_record
    join app.menu_categories category on category.restaurant_id = product_record.restaurant_id
      and category.catalog_id = product_record.catalog_id and category.id = product_record.category_id
    where product_record.restaurant_id = p_restaurant and product_record.catalog_id = p_catalog
      and product_record.id = (half->>'productId')::uuid
      and product_record.active and category.active and product_record.pizza_mode is not null;
    if not found then return null; end if;

    half_variant := null;
    if pg_catalog.jsonb_typeof(half->'variantId') = 'string' then
      select variant_row.* into half_variant from app.menu_product_variants variant_row
      where variant_row.restaurant_id = p_restaurant and variant_row.catalog_id = p_catalog
        and variant_row.product_id = half_product.id and variant_row.id = (half->>'variantId')::uuid
        and variant_row.active;
      if not found then return null; end if;
    elsif exists (
      select 1 from app.menu_product_variants variant_row
      where variant_row.restaurant_id = p_restaurant and variant_row.catalog_id = p_catalog
        and variant_row.product_id = half_product.id and variant_row.active
    ) then return null; end if;

    if half->>'fraction' = 'half-a' and (
      half_product.id::text is distinct from p_line->>'productId'
      or half_variant.id::text is distinct from p_line->>'variantId'
    ) then return null; end if;
    size_keys := size_keys || coalesce(pg_catalog.lower(pg_catalog.btrim(half_variant.name)), '');
    tax_keys := tax_keys || pg_catalog.concat_ws('|', half_product.tax_id, half_product.tax_rule_version,
      half_product.tax_rate_numerator::text, half_product.tax_rate_denominator::text, half_product.tax_inclusion);

    -- A specialty only removes recipe ingredients when the product allows customizing at order time;
    -- charged extras are always allowed.
    if half_product.pizza_mode = 'specialty' and not half_product.customize_at_order and (
      pg_catalog.jsonb_array_length(half->'removedIngredientOptionIds') > 0
    ) then return null; end if;
    if exists (
      select 1 from pg_catalog.jsonb_array_elements_text(half->'removedIngredientOptionIds') as removed(id)
      where not (removed.id::uuid = any (half_product.default_ingredient_option_ids))
    ) then return null; end if;

    -- Chosen ingredients come from any base group of the half's own product; a request that does not
    -- resolve to exactly one active option of an active group is a conflict (duplicates stay visible
    -- to the pricing rules).
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'optionId', option_record.id::text, 'groupId', option_record.group_id::text,
        'name', option_record.name, 'priceMinor', option_record.unit_price_minor
      ) order by requested.ordinality), '[]'::jsonb), pg_catalog.count(*)
    into ingredients, matched
    from pg_catalog.jsonb_array_elements_text(half->'ingredientOptionIds') with ordinality as requested(id, ordinality)
    join app.menu_modifier_options option_record on option_record.restaurant_id = p_restaurant
      and option_record.catalog_id = p_catalog
      and option_record.group_id = any (half_product.base_group_ids)
      and option_record.id = requested.id::uuid and option_record.active
    join app.menu_modifier_groups option_group on option_group.restaurant_id = option_record.restaurant_id
      and option_group.catalog_id = option_record.catalog_id and option_group.id = option_record.group_id
      and option_group.active;
    if matched <> pg_catalog.jsonb_array_length(half->'ingredientOptionIds') then return null; end if;

    -- Extras are the product's own loose charged options (extraOptionIds), whatever group offers them:
    -- the role is decided by the list the id arrives in, never by the group.
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'optionId', option_record.id::text, 'groupId', option_record.group_id::text,
        'name', option_record.name, 'priceMinor', option_record.unit_price_minor
      ) order by requested.ordinality), '[]'::jsonb), pg_catalog.count(*)
    into extras, matched
    from pg_catalog.jsonb_array_elements_text(half->'extraOptionIds') with ordinality as requested(id, ordinality)
    join app.menu_modifier_options option_record on option_record.restaurant_id = p_restaurant
      and option_record.catalog_id = p_catalog
      and option_record.id = any (half_product.extra_option_ids)
      and option_record.id = requested.id::uuid and option_record.active
    join app.menu_modifier_groups option_group on option_group.restaurant_id = option_record.restaurant_id
      and option_group.catalog_id = option_record.catalog_id and option_group.id = option_record.group_id
      and option_group.active;
    if matched <> pg_catalog.jsonb_array_length(half->'extraOptionIds') then return null; end if;

    halves_out := halves_out || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'fraction', half->>'fraction',
      'productId', half_product.id::text,
      'productName', half_product.name,
      'stationId', half_product.station_id,
      'sizeId', coalesce(half_variant.id, half_product.id)::text,
      'sizeName', coalesce(half_variant.name, 'Única'),
      'kind', half_product.pizza_mode,
      'basePriceMinor', coalesce(half_variant.unit_price_minor, half_product.unit_price_minor),
      'freeIngredientCount', half_product.free_ingredient_count,
      'ingredients', ingredients,
      'extras', extras,
      'removedIngredientOptionIds', half->'removedIngredientOptionIds'
    ));
  end loop;
  -- Both halves are the same physical pizza: same size and the same fiscal treatment.
  if size_keys[1] is distinct from size_keys[2] or tax_keys[1] is distinct from tax_keys[2] then return null; end if;
  return pg_catalog.jsonb_build_object(
    'ruleVersion', pizza->>'ruleVersion', 'currency', p_currency, 'halves', halves_out);
exception when invalid_text_representation or invalid_parameter_value or numeric_value_out_of_range then
  return null;
end $function$;

alter function app_private.build_pizza_halves_input_v2(uuid, uuid, text, jsonb) owner to postgres;
revoke all on function app_private.build_pizza_halves_input_v2(uuid, uuid, text, jsonb) from public, anon, authenticated, service_role, app_api;

commit;
