-- Recipe choices of a specialty pizza: "green pepper OR jalapeno", answered when the order is taken.
--   * app.menu_products.recipe_choices: [{optionIds, pick, required}], at most 10; every option belongs to a base
--     group and is neither a fixed recipe ingredient nor an extra. '[]' (every existing row) changes nothing.
--   * The answer travels in half.ingredientOptionIds (the line keeps its shape). Up to `pick` options per choice,
--     the most expensive first, are recipe of that half: included, or charged like the rest of the recipe when
--     that half is not the base and the base does not bring them. The ones beyond `pick` cost their full price.
--     None takes a free slot, decides N or replaces a removed ingredient. All stay listed as `ingredient`
--     charges (0 when included), so kitchen tickets and order details show them.
--   * A required choice needs min(pick, options still active in an active base group) answers; fewer is rejected
--     with `recipe_choice_missing`, and with no active option nothing is required.
-- Same ruleVersion and snapshot shape. Mirrors packages/domain/src/fraction-pricing.ts. The functions are copied
-- whole from their latest definitions: 20261221000300 (normalize_menu_pizza_product, pizza_quantities_valid),
-- 20261221000400 (save_menu_catalog), 20261221000500 (menu_pizza_product_shape_valid, build_menu_catalog_state)
-- and 20261223000100 (build_pizza_halves_input_v2, pizza_halves_price_v2). Drafts store the payload as is and
-- normalize_menu_catalog_payload delegates to normalize_menu_pizza_product, so neither is redefined.

begin;

create function app_private.menu_recipe_choices_shape_valid(p_choices jsonb)
returns boolean language plpgsql immutable set search_path = '' as $function$
declare
  uuid_pattern constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
  recipe_choice jsonb; option_id text; seen_ids text[] := '{}'::text[];
begin
  if p_choices is null or pg_catalog.jsonb_typeof(p_choices) <> 'array' then return false; end if;
  if pg_catalog.jsonb_array_length(p_choices) > 10 then return false; end if;
  for recipe_choice in select entry.value from pg_catalog.jsonb_array_elements(p_choices) as entry(value) loop
    if not app_private.jsonb_has_exact_keys(recipe_choice, array['optionIds', 'pick', 'required']) then return false; end if;
    if pg_catalog.jsonb_typeof(recipe_choice->'optionIds') <> 'array'
      or pg_catalog.jsonb_typeof(recipe_choice->'pick') <> 'number'
      or pg_catalog.jsonb_typeof(recipe_choice->'required') <> 'boolean'
      or (recipe_choice->>'pick') !~ '^[0-9]{1,3}$'
    then return false; end if;
    if pg_catalog.jsonb_array_length(recipe_choice->'optionIds') not between 2 and 200 then return false; end if;
    if (recipe_choice->>'pick')::integer < 1
      or (recipe_choice->>'pick')::integer >= pg_catalog.jsonb_array_length(recipe_choice->'optionIds')
    then return false; end if;
    for option_id in
      select entry.value from pg_catalog.jsonb_array_elements_text(recipe_choice->'optionIds') as entry(value)
    loop
      if option_id is null or option_id !~ uuid_pattern or option_id = any (seen_ids) then return false; end if;
      seen_ids := pg_catalog.array_append(seen_ids, option_id);
    end loop;
  end loop;
  return true;
end $function$;

alter function app_private.menu_recipe_choices_shape_valid(jsonb) owner to postgres;
revoke all on function app_private.menu_recipe_choices_shape_valid(jsonb) from public, anon, authenticated, service_role, app_api;

alter table app.menu_products
  add column recipe_choices jsonb not null default '[]'::jsonb,
  add constraint menu_products_recipe_choices_valid
    check (app_private.menu_recipe_choices_shape_valid(recipe_choices)),
  add constraint menu_products_recipe_choices_mode
    check (recipe_choices = '[]'::jsonb or pizza_mode is not distinct from 'specialty');

CREATE OR REPLACE FUNCTION app_private.menu_pizza_product_shape_valid(p_payload jsonb, p_product jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  uuid_pattern constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
  mode_value jsonb := coalesce(p_product->'pizzaMode', 'null'::jsonb);
  group_ids jsonb := app_private.menu_product_group_ids(p_payload, p_product);
  base_groups jsonb := coalesce(p_product->'baseGroupIds', '[]'::jsonb);
  base_group jsonb := coalesce(p_product->'baseGroupId', 'null'::jsonb);
  extras jsonb := coalesce(p_product->'extraOptionIds', '[]'::jsonb);
  extra_groups jsonb := coalesce(p_product->'extraGroupIds', '[]'::jsonb);
  defaults jsonb := coalesce(p_product->'defaultIngredientOptionIds', '[]'::jsonb);
  order_choice_groups jsonb := coalesce(p_product->'orderChoiceGroupIds', '[]'::jsonb);
  free_counts jsonb := coalesce(p_product->'freeModifierGroupCounts', '[]'::jsonb);
  recipe_choices jsonb := coalesce(p_product->'recipeChoices', '[]'::jsonb);
begin
  if mode_value = 'null'::jsonb then
    -- Per-group free quotas are valid on every product; every other Pizza V2 field still requires a mode.
    if p_product ?| array['freeIngredientCount','baseGroupIds','baseGroupId','orderChoiceGroupIds',
      'defaultIngredientOptionIds','customizeAtOrder','extraOptionIds','extraGroupIds','recipeChoices'] then
      return false;
    end if;
  elsif pg_catalog.jsonb_typeof(mode_value) <> 'string' or (mode_value #>> '{}') not in ('specialty', 'custom') then
    return false;
  end if;
  if p_product ? 'freeIngredientCount' and not (
    pg_catalog.jsonb_typeof(p_product->'freeIngredientCount') = 'number'
    and case when (p_product->>'freeIngredientCount') ~ '^[0-9]{1,2}$'
      then (p_product->>'freeIngredientCount')::integer <= 40 else false end
  ) then return false; end if;
  if p_product ? 'customizeAtOrder' and pg_catalog.jsonb_typeof(p_product->'customizeAtOrder') <> 'boolean' then
    return false;
  end if;
  -- Canonical base groups: a bounded list of distinct UUIDs assigned to this product; the legacy single
  -- id is read only when the list is absent (emitting both is ambiguous).
  if p_product ? 'baseGroupIds' and p_product ? 'baseGroupId' then return false; end if;
  if p_product ? 'baseGroupIds' and pg_catalog.jsonb_typeof(p_product->'baseGroupIds') <> 'array' then
    return false;
  end if;
  if pg_catalog.jsonb_typeof(base_groups) <> 'array' or pg_catalog.jsonb_array_length(base_groups) > 200 then
    return false;
  end if;
  if exists (
    select 1 from pg_catalog.jsonb_array_elements(base_groups) as entry(value)
    where pg_catalog.jsonb_typeof(entry.value) <> 'string'
      or not ((entry.value #>> '{}') ~* uuid_pattern)
      or not (group_ids @> pg_catalog.jsonb_build_array(entry.value))
  ) or (select pg_catalog.count(distinct entry.value) from pg_catalog.jsonb_array_elements(base_groups) as entry(value))
    <> pg_catalog.jsonb_array_length(base_groups)
  then return false; end if;
  if p_product ? 'orderChoiceGroupIds' and pg_catalog.jsonb_typeof(p_product->'orderChoiceGroupIds') <> 'array' then
    return false;
  end if;
  if pg_catalog.jsonb_typeof(order_choice_groups) <> 'array' or pg_catalog.jsonb_array_length(order_choice_groups) > 200 then
    return false;
  end if;
  if exists (
    select 1 from pg_catalog.jsonb_array_elements(order_choice_groups) as entry(value)
    where pg_catalog.jsonb_typeof(entry.value) <> 'string'
      or not ((entry.value #>> '{}') ~* uuid_pattern)
      or not (group_ids @> pg_catalog.jsonb_build_array(entry.value))
  ) or (select pg_catalog.count(distinct entry.value) from pg_catalog.jsonb_array_elements(order_choice_groups) as entry(value))
    <> pg_catalog.jsonb_array_length(order_choice_groups)
  then return false; end if;
  if (mode_value #>> '{}') = 'custom' and pg_catalog.jsonb_array_length(order_choice_groups) > 0 then return false; end if;
  if p_product ? 'freeModifierGroupCounts' and pg_catalog.jsonb_typeof(p_product->'freeModifierGroupCounts') <> 'array' then
    return false;
  end if;
  if pg_catalog.jsonb_typeof(free_counts) <> 'array' or pg_catalog.jsonb_array_length(free_counts) > 50 then
    return false;
  end if;
  if exists (
    select 1 from pg_catalog.jsonb_array_elements(free_counts) as entry(value)
    where not app_private.jsonb_has_exact_keys(entry.value, array['groupId','freeQuantity'])
      or pg_catalog.jsonb_typeof(entry.value->'groupId') <> 'string'
      or not ((entry.value->>'groupId') ~* uuid_pattern)
      or not (group_ids @> pg_catalog.jsonb_build_array(entry.value->'groupId'))
      or pg_catalog.jsonb_typeof(entry.value->'freeQuantity') <> 'number'
      or not (case when (entry.value->>'freeQuantity') ~ '^[0-9]{1,4}$'
        then (entry.value->>'freeQuantity')::integer <= 1000 else false end)
  ) or (select pg_catalog.count(distinct entry.value->>'groupId') from pg_catalog.jsonb_array_elements(free_counts) as entry(value))
    <> pg_catalog.jsonb_array_length(free_counts)
  then return false; end if;
  if pg_catalog.jsonb_typeof(base_group) not in ('null', 'string') then return false; end if;
  if pg_catalog.jsonb_typeof(base_group) = 'string' and not (
    (base_group #>> '{}') ~* uuid_pattern and group_ids @> pg_catalog.jsonb_build_array(base_group)
  ) then return false; end if;
  if (mode_value #>> '{}') = 'custom' and pg_catalog.jsonb_array_length(base_groups) = 0
    and pg_catalog.jsonb_typeof(base_group) <> 'string' then return false; end if;
  -- Canonical extra options: a bounded list of distinct UUIDs (membership belongs to the release check).
  if p_product ? 'extraOptionIds' and pg_catalog.jsonb_typeof(p_product->'extraOptionIds') <> 'array' then
    return false;
  end if;
  if pg_catalog.jsonb_typeof(extras) <> 'array' or pg_catalog.jsonb_array_length(extras) > 200 then
    return false;
  end if;
  if exists (
    select 1 from pg_catalog.jsonb_array_elements(extras) as entry(value)
    where pg_catalog.jsonb_typeof(entry.value) <> 'string' or not ((entry.value #>> '{}') ~* uuid_pattern)
  ) or (select pg_catalog.count(distinct entry.value) from pg_catalog.jsonb_array_elements(extras) as entry(value))
    <> pg_catalog.jsonb_array_length(extras)
  then return false; end if;
  -- Legacy extra groups: bounded, distinct and assigned to the product; never next to the option list.
  if p_product ? 'extraOptionIds' and p_product ? 'extraGroupIds' then return false; end if;
  if p_product ? 'extraGroupIds' and pg_catalog.jsonb_typeof(p_product->'extraGroupIds') <> 'array' then
    return false;
  end if;
  if pg_catalog.jsonb_typeof(extra_groups) <> 'array' or pg_catalog.jsonb_array_length(extra_groups) > 24 then
    return false;
  end if;
  if exists (
    select 1 from pg_catalog.jsonb_array_elements(extra_groups) as entry(value)
    where pg_catalog.jsonb_typeof(entry.value) <> 'string'
      or not ((entry.value #>> '{}') ~* uuid_pattern)
      or not (group_ids @> pg_catalog.jsonb_build_array(entry.value))
  ) or (select pg_catalog.count(distinct entry.value) from pg_catalog.jsonb_array_elements(extra_groups) as entry(value))
    <> pg_catalog.jsonb_array_length(extra_groups)
  then return false; end if;
  -- Recipe option ids: bounded and distinct; the base-group membership is checked against the release and
  -- an option cannot be both part of the recipe and a charged extra.
  if p_product ? 'defaultIngredientOptionIds'
    and pg_catalog.jsonb_typeof(p_product->'defaultIngredientOptionIds') <> 'array' then return false; end if;
  if pg_catalog.jsonb_typeof(defaults) <> 'array' or pg_catalog.jsonb_array_length(defaults) > 40 then return false; end if;
  if exists (
    select 1 from pg_catalog.jsonb_array_elements(defaults) as entry(value)
    where pg_catalog.jsonb_typeof(entry.value) <> 'string' or not ((entry.value #>> '{}') ~* uuid_pattern)
  ) or (select pg_catalog.count(distinct entry.value) from pg_catalog.jsonb_array_elements(defaults) as entry(value))
    <> pg_catalog.jsonb_array_length(defaults)
  then return false; end if;
  if exists (
    select 1 from pg_catalog.jsonb_array_elements(defaults) as entry(value)
    where extras @> pg_catalog.jsonb_build_array(entry.value)
  ) then return false; end if;
  if pg_catalog.jsonb_array_length(defaults) > 0 and pg_catalog.jsonb_array_length(base_groups) = 0
    and pg_catalog.jsonb_typeof(base_group) <> 'string' then return false; end if;
  -- Recipe choices: specialty only, and no option is also a fixed recipe ingredient or a charged extra. The
  -- base-group membership is checked against the release.
  if not app_private.menu_recipe_choices_shape_valid(recipe_choices) then return false; end if;
  if pg_catalog.jsonb_array_length(recipe_choices) > 0 then
    if (mode_value #>> '{}') is distinct from 'specialty' then return false; end if;
    if exists (
      select 1 from pg_catalog.jsonb_array_elements(recipe_choices) as choice(value)
      cross join lateral pg_catalog.jsonb_array_elements(choice.value->'optionIds') as choice_option(value)
      where defaults @> pg_catalog.jsonb_build_array(choice_option.value)
        or extras @> pg_catalog.jsonb_build_array(choice_option.value)
    ) then return false; end if;
  end if;
  return true;
end $function$;

CREATE OR REPLACE FUNCTION app_private.normalize_menu_pizza_product(p_payload jsonb, p_product jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case when coalesce(p_product->'pizzaMode', 'null'::jsonb) = 'null'::jsonb
    then p_product - 'pizzaMode'
    else pg_catalog.jsonb_build_object(
      'baseGroupIds', case
        when p_product ? 'baseGroupIds' then p_product->'baseGroupIds'
        when coalesce(p_product->'baseGroupId', 'null'::jsonb) <> 'null'::jsonb
          then pg_catalog.jsonb_build_array(p_product->'baseGroupId')
        else '[]'::jsonb end,
      'freeIngredientCount', coalesce(p_product->'freeIngredientCount', '0'::jsonb),
      'orderChoiceGroupIds', coalesce(p_product->'orderChoiceGroupIds', '[]'::jsonb),
      'freeModifierGroupCounts', coalesce(p_product->'freeModifierGroupCounts', '[]'::jsonb),
      'defaultIngredientOptionIds', coalesce(p_product->'defaultIngredientOptionIds', '[]'::jsonb),
      'customizeAtOrder', coalesce(p_product->'customizeAtOrder', 'false'::jsonb),
      'extraOptionIds', case
        when p_product ? 'extraOptionIds' then p_product->'extraOptionIds'
        when p_product ? 'extraGroupIds' then coalesce((
          select pg_catalog.jsonb_agg(option_row.value->'optionId' order by requested_group.ord, option_row.ord)
          from pg_catalog.jsonb_array_elements(p_product->'extraGroupIds') with ordinality as requested_group(value, ord)
          cross join lateral (
            select grp.value from pg_catalog.jsonb_array_elements(p_payload->'modifierGroups') as grp(value)
            where grp.value->>'groupId' = requested_group.value #>> '{}'
          ) as matched_group(value)
          cross join lateral pg_catalog.jsonb_array_elements(matched_group.value->'options')
            with ordinality as option_row(value, ord)
          where coalesce((option_row.value->>'active')::boolean, false)
            -- An option of a recipe choice is never an implicit extra.
            and not exists (
              select 1 from pg_catalog.jsonb_array_elements(
                case when pg_catalog.jsonb_typeof(p_product->'recipeChoices') = 'array'
                  then p_product->'recipeChoices' else '[]'::jsonb end) as choice(value)
              where coalesce(choice.value->'optionIds', '[]'::jsonb) @> pg_catalog.jsonb_build_array(option_row.value->'optionId')
            )
        ), '[]'::jsonb)
        else '[]'::jsonb end
    ) || case when p_product->'recipeChoices' = '[]'::jsonb
      then p_product - 'baseGroupId' - 'extraGroupIds' - 'recipeChoices'
      else p_product - 'baseGroupId' - 'extraGroupIds' end
  end
$function$;

CREATE OR REPLACE FUNCTION app_private.build_menu_catalog_state(p_restaurant_id uuid, p_branch_id uuid, p_catalog_id uuid, p_replayed boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare result jsonb;
begin
  select pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'scope', pg_catalog.jsonb_build_object('restaurantId', p_restaurant_id::text, 'branchId', p_branch_id::text),
    'catalog', case when catalog.id is null then null else pg_catalog.jsonb_build_object(
      'catalogVersion', catalog.id::text,
      'currency', catalog.currency,
      'sizePresets', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', preset.id::text,
          'name', preset.name,
          'displayOrder', preset.display_order,
          'active', preset.active
        ) order by preset.display_order, preset.id::text)
        from app.menu_size_presets as preset
        where preset.restaurant_id = catalog.restaurant_id and preset.catalog_id = catalog.id
      ), '[]'::jsonb),
      'categories', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'categoryId', category.id::text, 'name', category.name, 'active', category.active,
          'displayOrder', category.display_order,
          'color', category.color, 'imagePath', category.image_path
        ) order by category.display_order, category.id::text)
        from app.menu_categories as category
        where category.restaurant_id = catalog.restaurant_id and category.catalog_id = catalog.id
      ), '[]'::jsonb),
      'products', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'productId', product.id::text, 'categoryId', product.category_id::text, 'name', product.name,
          'sku', product.sku, 'active', product.active, 'displayOrder', product.display_order,
          'stationId', product.station_id, 'unit', product.unit, 'unitPriceMinor', product.unit_price_minor,
          'imagePath', product.image_path,
          'modifierGroupIds', coalesce((
            select pg_catalog.jsonb_agg(assignment.group_id::text order by assignment.display_order, assignment.group_id::text)
            from app.menu_product_modifier_groups as assignment
            where assignment.restaurant_id = product.restaurant_id and assignment.catalog_id = product.catalog_id
              and assignment.product_id = product.id
          ), '[]'::jsonb),
          'fraction', case when product.fraction_enabled or product.fraction_flavor_group_id is not null
            or product.fraction_extra_group_id is not null
            or pg_catalog.cardinality(product.fraction_excludable_ingredient_ids) > 0
            or pg_catalog.cardinality(product.fraction_locked_ingredient_option_ids) > 0
          then pg_catalog.jsonb_build_object(
            'enabled', product.fraction_enabled,
            'flavorGroupId', product.fraction_flavor_group_id::text,
            'extraGroupId', product.fraction_extra_group_id::text,
            'lockedIngredientOptionIds', coalesce(pg_catalog.to_jsonb(product.fraction_locked_ingredient_option_ids), '[]'::jsonb),
            'excludableIngredientIds', coalesce(pg_catalog.to_jsonb(product.fraction_excludable_ingredient_ids), '[]'::jsonb)
          ) else null end,
          'variants', coalesce((
            select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
              'variantId', variant.id::text, 'name', variant.name, 'unitPriceMinor', variant.unit_price_minor,
              'active', variant.active, 'displayOrder', variant.display_order, 'sku', variant.sku,
              'sizePresetId', variant.size_preset_id::text,
              'fraction', case when variant.fraction_enabled or variant.fraction_flavor_group_id is not null
                or variant.fraction_extra_group_id is not null
                or pg_catalog.cardinality(variant.fraction_excludable_ingredient_ids) > 0
                or pg_catalog.cardinality(variant.fraction_locked_ingredient_option_ids) > 0
              then pg_catalog.jsonb_build_object(
                'enabled', variant.fraction_enabled,
                'flavorGroupId', variant.fraction_flavor_group_id::text,
                'extraGroupId', variant.fraction_extra_group_id::text,
                'lockedIngredientOptionIds', coalesce(pg_catalog.to_jsonb(variant.fraction_locked_ingredient_option_ids), '[]'::jsonb),
                'excludableIngredientIds', coalesce(pg_catalog.to_jsonb(variant.fraction_excludable_ingredient_ids), '[]'::jsonb)
              ) else null end
            ) order by variant.display_order, variant.id::text)
            from app.menu_product_variants as variant
            where variant.restaurant_id = product.restaurant_id and variant.catalog_id = product.catalog_id
              and variant.product_id = product.id
          ), '[]'::jsonb),
          'tax', case when product.tax_id is null then null else pg_catalog.jsonb_build_object(
            'taxId', product.tax_id, 'name', product.tax_name, 'taxRuleVersion', product.tax_rule_version,
            'rateNumerator', product.tax_rate_numerator, 'rateDenominator', product.tax_rate_denominator,
            'inclusion', product.tax_inclusion
          ) end
        ) || case when product.pizza_mode is null then case
            when product.free_modifier_group_counts is null or product.free_modifier_group_counts = '[]'::jsonb then '{}'::jsonb
            else pg_catalog.jsonb_build_object('freeModifierGroupCounts', product.free_modifier_group_counts)
          end else pg_catalog.jsonb_build_object(
          'pizzaMode', product.pizza_mode,
          'freeIngredientCount', product.free_ingredient_count,
          'baseGroupIds', coalesce(pg_catalog.to_jsonb(product.base_group_ids), '[]'::jsonb),
          'defaultIngredientOptionIds', coalesce(pg_catalog.to_jsonb(product.default_ingredient_option_ids), '[]'::jsonb),
          'customizeAtOrder', product.customize_at_order,
          'extraOptionIds', coalesce(pg_catalog.to_jsonb(product.extra_option_ids), '[]'::jsonb),
          'orderChoiceGroupIds', coalesce(pg_catalog.to_jsonb(product.order_choice_group_ids), '[]'::jsonb),
          'freeModifierGroupCounts', coalesce(product.free_modifier_group_counts, '[]'::jsonb)
        ) end || case when product.package_config is null then '{}'::jsonb
          else pg_catalog.jsonb_build_object('package', product.package_config) end
          || case when product.recipe_choices = '[]'::jsonb then '{}'::jsonb
          else pg_catalog.jsonb_build_object('recipeChoices', product.recipe_choices) end
        order by product.display_order, product.id::text)
        from app.menu_products as product
        where product.restaurant_id = catalog.restaurant_id and product.catalog_id = catalog.id
      ), '[]'::jsonb),
      'modifierGroups', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'groupId', modifier_group.id::text, 'productId', modifier_group.product_id::text, 'imagePath', modifier_group.image_path,
          'name', modifier_group.name, 'active', modifier_group.active,
          'displayOrder', modifier_group.display_order, 'minimumQuantity', modifier_group.minimum_quantity,
          'maximumQuantity', modifier_group.maximum_quantity,
          'options', coalesce((
            select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
              'optionId', modifier_option.id::text, 'name', modifier_option.name,
              'unitPriceMinor', modifier_option.unit_price_minor, 'active', modifier_option.active,
              'maximumQuantity', modifier_option.maximum_quantity, 'imagePath', modifier_option.image_path
            ) order by modifier_option.id::text)
            from app.menu_modifier_options as modifier_option
            where modifier_option.restaurant_id = modifier_group.restaurant_id
              and modifier_option.catalog_id = modifier_group.catalog_id
              and modifier_option.group_id = modifier_group.id
          ), '[]'::jsonb)
        ) order by modifier_group.product_id::text nulls first, modifier_group.display_order, modifier_group.id::text)
        from app.menu_modifier_groups as modifier_group
        where modifier_group.restaurant_id = catalog.restaurant_id and modifier_group.catalog_id = catalog.id
      ), '[]'::jsonb),
      'version', catalog.version,
      'updatedAt', pg_catalog.to_char(catalog.published_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'updatedBy', catalog.published_by::text,
      'replayed', p_replayed
    ) end
  ) into result
  from (select p_restaurant_id as requested_restaurant_id, p_catalog_id as requested_catalog_id) as requested
  left join app.menu_catalogs as catalog
    on catalog.restaurant_id = requested.requested_restaurant_id and catalog.id = requested.requested_catalog_id;
  return result;
end $function$;

CREATE OR REPLACE FUNCTION app_private.save_menu_catalog(p_actor_id uuid, p_restaurant_id uuid, p_branch_id uuid, p_event_id uuid, p_idempotency_key uuid, p_device_id uuid, p_occurred_at timestamp with time zone, p_expected_version bigint, p_catalog_id uuid, p_currency text, p_payload jsonb)
 RETURNS TABLE(status text, state jsonb)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  category jsonb;
  product jsonb;
  product_variant jsonb;
  preset jsonb;
  modifier_group jsonb;
  modifier_option jsonb;
  canonical_product jsonb;
  existing_audit app.menu_catalog_audit_events%rowtype;
  current_version bigint;
  next_version bigint;
  published_at timestamptz;
  catalog_lock bigint;
  event_lock bigint;
begin
  if p_actor_id is null or p_restaurant_id is null or p_branch_id is null or p_event_id is null
    or p_idempotency_key is null or p_device_id is null or p_occurred_at is null or p_catalog_id is null
    or p_expected_version is null or p_expected_version < 0 or p_currency is null or p_currency !~ '^[A-Z]{3}$'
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

  if (p_payload ? 'sizePresets' and exists (
    select 1 from pg_catalog.jsonb_array_elements(p_payload->'sizePresets') as preset_entry(value)
    where not app_private.jsonb_has_exact_keys(
      preset_entry.value, array['id','name','displayOrder','active']
    )
    or pg_catalog.jsonb_typeof(preset_entry.value->'id') <> 'string'
    or not coalesce((preset_entry.value#>>'{id}') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$', false)
    or pg_catalog.jsonb_typeof(preset_entry.value->'name') <> 'string'
    or pg_catalog.char_length(pg_catalog.btrim(preset_entry.value->>'name')) not between 1 and 80
    or (preset_entry.value->>'name') ~ '[\u0000-\u001f\u007f-\u009f]'
    or pg_catalog.jsonb_typeof(preset_entry.value->'displayOrder') <> 'number'
    or (preset_entry.value->>'displayOrder')::integer < 0
    or pg_catalog.jsonb_typeof(preset_entry.value->'active') <> 'boolean'
  )) or (p_payload ? 'sizePresets' and (
    (select pg_catalog.count(distinct preset_entry.value->>'id')
     from pg_catalog.jsonb_array_elements(p_payload->'sizePresets') as preset_entry(value))
      <> pg_catalog.jsonb_array_length(p_payload->'sizePresets')
    or
    (select pg_catalog.count(distinct pg_catalog.lower(preset_entry.value->>'name'))
     from pg_catalog.jsonb_array_elements(p_payload->'sizePresets') as preset_entry(value))
      <> pg_catalog.jsonb_array_length(p_payload->'sizePresets')
  )) then return query select 'conflict', null::jsonb; return; end if;

  if exists (
    select 1 from pg_catalog.jsonb_array_elements(p_payload->'categories') as entry(value)
    where not app_private.jsonb_has_exact_keys(entry.value - 'color' - 'imagePath', array['categoryId','name','active','displayOrder'])
      or (entry.value ? 'color' and pg_catalog.jsonb_typeof(entry.value->'color') not in ('string', 'null'))
      or (entry.value ? 'imagePath' and pg_catalog.jsonb_typeof(entry.value->'imagePath') not in ('string', 'null'))
  ) or exists (
    select 1 from pg_catalog.jsonb_array_elements(p_payload->'products') as entry(value)
    where not app_private.jsonb_has_exact_keys(
      entry.value - 'imagePath' - 'variants' - 'fraction' - 'modifierGroupIds'
        - 'package'
        - 'pizzaMode' - 'freeIngredientCount' - 'baseGroupIds' - 'baseGroupId'
        - 'orderChoiceGroupIds' - 'freeModifierGroupCounts'
        - 'defaultIngredientOptionIds' - 'customizeAtOrder' - 'extraOptionIds' - 'extraGroupIds' - 'recipeChoices',
      array['productId','categoryId','name','sku','active','displayOrder','stationId','unit','unitPriceMinor','tax']
    ) or not app_private.menu_package_config_shape_valid(coalesce(entry.value->'package', 'null'::jsonb))
    or (entry.value ? 'package' and entry.value->'package' <> 'null'::jsonb and (
      exists (
        select 1 from pg_catalog.jsonb_array_elements(entry.value->'package'->'slots') as slot(value)
        cross join lateral pg_catalog.jsonb_array_elements_text(slot.value->'productIds') as product_ref(value)
        where product_ref.value = entry.value->>'productId'
          or not exists (
            select 1 from pg_catalog.jsonb_array_elements(p_payload->'products') as other(value)
            where other.value->>'productId' = product_ref.value
          )
      )
    ))
    or not app_private.menu_pizza_product_shape_valid(p_payload, entry.value)
      or (entry.value ? 'modifierGroupIds' and not (
      pg_catalog.jsonb_typeof(entry.value->'modifierGroupIds') = 'array'
      and pg_catalog.jsonb_array_length(entry.value->'modifierGroupIds') <= 200
      and not exists (
        select 1 from pg_catalog.jsonb_array_elements(entry.value->'modifierGroupIds') as group_ref(value)
        where pg_catalog.jsonb_typeof(group_ref.value) <> 'string'
      )
      and (select pg_catalog.count(distinct group_ref.value) from pg_catalog.jsonb_array_elements(entry.value->'modifierGroupIds') as group_ref(value))
        = pg_catalog.jsonb_array_length(entry.value->'modifierGroupIds')
    )) or (entry.value ? 'fraction' and entry.value->'fraction' <> 'null'::jsonb and not (
      app_private.jsonb_has_exact_keys(
        ((entry.value->'fraction') - 'lockedIngredientOptionIds'::text) - 'excludableIngredientIds'::text,
        array['enabled','flavorGroupId','extraGroupId']
      )
      and pg_catalog.jsonb_typeof(entry.value->'fraction'->'enabled') = 'boolean'
      and pg_catalog.jsonb_typeof(entry.value->'fraction'->'flavorGroupId') in ('string','null')
      and pg_catalog.jsonb_typeof(entry.value->'fraction'->'extraGroupId') in ('string','null')
      and (
        not (entry.value->'fraction' ? 'excludableIngredientIds') or (
          pg_catalog.jsonb_typeof(entry.value->'fraction'->'excludableIngredientIds') = 'array'
          and pg_catalog.jsonb_array_length(entry.value->'fraction'->'excludableIngredientIds') <= 40
          and not exists (
            select 1 from pg_catalog.jsonb_array_elements(entry.value->'fraction'->'excludableIngredientIds') as label(value)
            where pg_catalog.jsonb_typeof(label.value) <> 'string'
          )
        )
      )
      and (
        not (entry.value->'fraction' ? 'lockedIngredientOptionIds') or (
          pg_catalog.jsonb_typeof(entry.value->'fraction'->'lockedIngredientOptionIds') = 'array'
          and pg_catalog.jsonb_array_length(entry.value->'fraction'->'lockedIngredientOptionIds') <= 40
          and not exists (
            select 1 from pg_catalog.jsonb_array_elements(entry.value->'fraction'->'lockedIngredientOptionIds') as opt(value)
            where pg_catalog.jsonb_typeof(opt.value) <> 'string'
              or not coalesce((opt.value #>> '{}') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', false)
          )
          and (
            select pg_catalog.count(distinct opt.value)
            from pg_catalog.jsonb_array_elements(entry.value->'fraction'->'lockedIngredientOptionIds') as opt(value)
          ) = pg_catalog.jsonb_array_length(entry.value->'fraction'->'lockedIngredientOptionIds')
        )
      )
    )) or (entry.value->'tax' <> 'null'::jsonb and not app_private.jsonb_has_exact_keys(
      entry.value->'tax', array['taxId','name','taxRuleVersion','rateNumerator','rateDenominator','inclusion']
    )) or (entry.value->'imagePath' <> 'null'::jsonb and pg_catalog.jsonb_typeof(entry.value->'imagePath') <> 'string')
      or (entry.value ? 'variants' and (case when pg_catalog.jsonb_typeof(entry.value->'variants') = 'array' then (
        pg_catalog.jsonb_array_length(entry.value->'variants') > 12 or exists (
          select 1 from pg_catalog.jsonb_array_elements(entry.value->'variants') as variant_entry(value)
          where not app_private.jsonb_has_exact_keys(
            variant_entry.value - 'fraction' - 'sizePresetId',
            array['variantId','name','unitPriceMinor','active','displayOrder','sku']
          ) or (
            variant_entry.value ? 'sizePresetId'
            and pg_catalog.jsonb_typeof(variant_entry.value->'sizePresetId') not in ('string', 'null')
          ) or (
            variant_entry.value ? 'sizePresetId'
            and pg_catalog.jsonb_typeof(variant_entry.value->'sizePresetId') = 'string'
            and not coalesce((variant_entry.value#>>'{sizePresetId}') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$', false)
          ) or (variant_entry.value ? 'fraction' and variant_entry.value->'fraction' <> 'null'::jsonb and not (
            app_private.jsonb_has_exact_keys(
              ((variant_entry.value->'fraction') - 'lockedIngredientOptionIds'::text) - 'excludableIngredientIds'::text,
              array['enabled','flavorGroupId','extraGroupId']
            )
            and pg_catalog.jsonb_typeof(variant_entry.value->'fraction'->'enabled') = 'boolean'
            and pg_catalog.jsonb_typeof(variant_entry.value->'fraction'->'flavorGroupId') in ('string','null')
            and pg_catalog.jsonb_typeof(variant_entry.value->'fraction'->'extraGroupId') in ('string','null')
            and (
              not (variant_entry.value->'fraction' ? 'excludableIngredientIds') or (
                pg_catalog.jsonb_typeof(variant_entry.value->'fraction'->'excludableIngredientIds') = 'array'
                and pg_catalog.jsonb_array_length(variant_entry.value->'fraction'->'excludableIngredientIds') <= 40
                and not exists (
                  select 1 from pg_catalog.jsonb_array_elements(variant_entry.value->'fraction'->'excludableIngredientIds') as label(value)
                  where pg_catalog.jsonb_typeof(label.value) <> 'string'
                )
              )
            )
            and (
              not (variant_entry.value->'fraction' ? 'lockedIngredientOptionIds') or (
                pg_catalog.jsonb_typeof(variant_entry.value->'fraction'->'lockedIngredientOptionIds') = 'array'
                and pg_catalog.jsonb_array_length(variant_entry.value->'fraction'->'lockedIngredientOptionIds') <= 40
                and not exists (
                  select 1 from pg_catalog.jsonb_array_elements(variant_entry.value->'fraction'->'lockedIngredientOptionIds') as opt(value)
                  where pg_catalog.jsonb_typeof(opt.value) <> 'string'
                    or not coalesce((opt.value #>> '{}') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', false)
                )
                and (
                  select pg_catalog.count(distinct opt.value)
                  from pg_catalog.jsonb_array_elements(variant_entry.value->'fraction'->'lockedIngredientOptionIds') as opt(value)
                ) = pg_catalog.jsonb_array_length(variant_entry.value->'fraction'->'lockedIngredientOptionIds')
              )
            )
          ))
        )
      ) else true end))
  ) or exists (
    select 1 from pg_catalog.jsonb_array_elements(p_payload->'modifierGroups') as entry(value)
    where not app_private.jsonb_has_exact_keys(
      entry.value - 'productId' - 'imagePath', array['groupId','name','active','displayOrder','minimumQuantity','maximumQuantity','options']
    ) or (entry.value ? 'productId' and pg_catalog.jsonb_typeof(entry.value->'productId') not in ('string', 'null'))
      or (entry.value ? 'imagePath' and pg_catalog.jsonb_typeof(entry.value->'imagePath') not in ('string', 'null'))
      or pg_catalog.jsonb_typeof(entry.value->'options') <> 'array'
      or pg_catalog.jsonb_array_length(entry.value->'options') not between 1 and 200
      or exists (
        select 1 from pg_catalog.jsonb_array_elements(entry.value->'options') as option_entry(value)
        where not (app_private.jsonb_has_exact_keys(
          option_entry.value, array['optionId','name','unitPriceMinor','active','maximumQuantity','imagePath']
        ) or app_private.jsonb_has_exact_keys(
          option_entry.value, array['optionId','name','unitPriceMinor','active','maximumQuantity']
        )) or (option_entry.value->'imagePath' <> 'null'::jsonb and pg_catalog.jsonb_typeof(option_entry.value->'imagePath') <> 'string')
      )
  ) then return query select 'conflict', null::jsonb; return; end if;

  -- A legacy owner must list its own group and no other product may list it (sharing needs a null owner).
  if exists (
    select 1 from pg_catalog.jsonb_array_elements(p_payload->'modifierGroups') as grp(value)
    where grp.value->>'productId' is not null and (
      not exists (
        select 1 from pg_catalog.jsonb_array_elements(p_payload->'products') as prod(value)
        where prod.value->>'productId' = grp.value->>'productId'
          and app_private.menu_product_group_ids(p_payload, prod.value) @> pg_catalog.jsonb_build_array(grp.value->'groupId')
      ) or exists (
        select 1 from pg_catalog.jsonb_array_elements(p_payload->'products') as prod(value)
        where prod.value->>'productId' <> grp.value->>'productId'
          and app_private.menu_product_group_ids(p_payload, prod.value) @> pg_catalog.jsonb_build_array(grp.value->'groupId')
      )
    )
  ) then return query select 'conflict', null::jsonb; return; end if;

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

  catalog_lock := pg_catalog.hashtextextended('menu-catalog:' || p_restaurant_id::text, 0);
  event_lock := pg_catalog.hashtextextended('menu-catalog-event:' || p_event_id::text, 0);
  if catalog_lock <= event_lock then
    perform pg_catalog.pg_advisory_xact_lock(catalog_lock);
    if catalog_lock <> event_lock then perform pg_catalog.pg_advisory_xact_lock(event_lock); end if;
  else
    perform pg_catalog.pg_advisory_xact_lock(event_lock);
    perform pg_catalog.pg_advisory_xact_lock(catalog_lock);
  end if;
  select audit.* into existing_audit from app.menu_catalog_audit_events as audit
  where audit.actor_id = p_actor_id and audit.restaurant_id = p_restaurant_id
    and audit.branch_id = p_branch_id and audit.idempotency_key = p_idempotency_key;
  if found then
    if existing_audit.event_id <> p_event_id or existing_audit.catalog_id <> p_catalog_id
      or existing_audit.device_id <> p_device_id or existing_audit.expected_version <> p_expected_version
      or existing_audit.currency <> p_currency or app_private.normalize_menu_catalog_payload(existing_audit.payload_snapshot)
      <> app_private.normalize_menu_catalog_payload(p_payload)
      or existing_audit.occurred_at <> p_occurred_at
    then return query select 'conflict', null::jsonb; return; end if;
    return query select 'replayed', app_private.build_menu_catalog_state(
      p_restaurant_id, p_branch_id, existing_audit.catalog_id, true
    );
    return;
  end if;
  if exists (select 1 from app.menu_catalog_audit_events as audit where audit.event_id = p_event_id)
  then return query select 'conflict', null::jsonb; return; end if;

  select head.version into current_version from app.menu_catalog_heads as head
  where head.restaurant_id = p_restaurant_id;
  if (current_version is null and p_expected_version <> 0)
    or (current_version is not null and current_version <> p_expected_version)
  then return query select 'conflict', null::jsonb; return; end if;
  next_version := p_expected_version + 1;
  published_at := pg_catalog.clock_timestamp();

  begin
    insert into app.menu_catalogs (id, restaurant_id, version, currency, published_at, published_by)
    values (p_catalog_id, p_restaurant_id, next_version, p_currency, published_at, p_actor_id);

    if p_payload ? 'sizePresets' and p_payload->'sizePresets' <> 'null'::jsonb then
      for preset in select value from pg_catalog.jsonb_array_elements(p_payload->'sizePresets') loop
        insert into app.menu_size_presets (restaurant_id, catalog_id, id, name, display_order, active)
        values (p_restaurant_id, p_catalog_id, (preset->>'id')::uuid, preset->>'name',
          (preset->>'displayOrder')::integer, (preset->>'active')::boolean);
      end loop;
    end if;

    for category in select value from pg_catalog.jsonb_array_elements(p_payload->'categories') loop
      insert into app.menu_categories (restaurant_id, catalog_id, id, name, active, display_order, color, image_path)
      values (p_restaurant_id, p_catalog_id, (category->>'categoryId')::uuid, category->>'name',
        (category->>'active')::boolean, (category->>'displayOrder')::integer,
        category->>'color', category->>'imagePath');
    end loop;

    for product in select value from pg_catalog.jsonb_array_elements(p_payload->'products') loop
      -- Canonical Pizza V2 fields: a legacy payload is rewritten to baseGroupIds/extraOptionIds before it is
      -- stored, so the round-trip never depends on the input form.
      canonical_product := app_private.normalize_menu_pizza_product(p_payload, product);
      insert into app.menu_products (
        restaurant_id, catalog_id, id, category_id, name, sku, active, display_order, station_id, unit,
        unit_price_minor, tax_id, tax_name, tax_rule_version, tax_rate_numerator, tax_rate_denominator, tax_inclusion,
        image_path, fraction_enabled, fraction_flavor_group_id, fraction_extra_group_id,
        fraction_excludable_ingredient_ids, fraction_locked_ingredient_option_ids,
        pizza_mode, free_ingredient_count, base_group_ids, default_ingredient_option_ids,
        customize_at_order, extra_option_ids, order_choice_group_ids, free_modifier_group_counts, package_config,
        recipe_choices
      ) values (
        p_restaurant_id, p_catalog_id, (product->>'productId')::uuid, (product->>'categoryId')::uuid,
        product->>'name', product->>'sku', (product->>'active')::boolean, (product->>'displayOrder')::integer,
        product->>'stationId', product->>'unit', (product->>'unitPriceMinor')::bigint,
        product->'tax'->>'taxId', product->'tax'->>'name', product->'tax'->>'taxRuleVersion',
        (product->'tax'->>'rateNumerator')::integer, (product->'tax'->>'rateDenominator')::integer,
        product->'tax'->>'inclusion', product->>'imagePath',
        coalesce((product->'fraction'->>'enabled')::boolean, false),
        (product->'fraction'->>'flavorGroupId')::uuid,
        (product->'fraction'->>'extraGroupId')::uuid,
        coalesce((
          select pg_catalog.array_agg(label.value order by label.ordinality)
          from pg_catalog.jsonb_array_elements_text(product->'fraction'->'excludableIngredientIds')
            with ordinality as label(value, ordinality)
        ), '{}'::text[]),
        coalesce((
          select pg_catalog.array_agg(opt_id.value::uuid order by opt_id.ordinality)
          from pg_catalog.jsonb_array_elements_text(product->'fraction'->'lockedIngredientOptionIds')
            with ordinality as opt_id(value, ordinality)
        ), '{}'::uuid[]),
        canonical_product->>'pizzaMode',
        coalesce((canonical_product->>'freeIngredientCount')::integer, 0),
        coalesce((
          select pg_catalog.array_agg(base_id.value::uuid order by base_id.ordinality)
          from pg_catalog.jsonb_array_elements_text(coalesce(canonical_product->'baseGroupIds', '[]'::jsonb))
            with ordinality as base_id(value, ordinality)
        ), '{}'::uuid[]),
        coalesce((
          select pg_catalog.array_agg(default_id.value::uuid order by default_id.ordinality)
          from pg_catalog.jsonb_array_elements_text(coalesce(canonical_product->'defaultIngredientOptionIds', '[]'::jsonb))
            with ordinality as default_id(value, ordinality)
        ), '{}'::uuid[]),
        coalesce((canonical_product->>'customizeAtOrder')::boolean, false),
        coalesce((
          select pg_catalog.array_agg(extra_id.value::uuid order by extra_id.ordinality)
          from pg_catalog.jsonb_array_elements_text(coalesce(canonical_product->'extraOptionIds', '[]'::jsonb))
            with ordinality as extra_id(value, ordinality)
        ), '{}'::uuid[]),
        coalesce((
          select pg_catalog.array_agg(choice_id.value::uuid order by choice_id.ordinality)
          from pg_catalog.jsonb_array_elements_text(coalesce(canonical_product->'orderChoiceGroupIds', '[]'::jsonb))
            with ordinality as choice_id(value, ordinality)
        ), '{}'::uuid[]),
        coalesce(canonical_product->'freeModifierGroupCounts', '[]'::jsonb),
        case when canonical_product ? 'package' and canonical_product->'package' <> 'null'::jsonb
          then canonical_product->'package' else null end,
        coalesce(canonical_product->'recipeChoices', '[]'::jsonb)
      );
      if product ? 'variants' then
        for product_variant in select value from pg_catalog.jsonb_array_elements(product->'variants') loop
          insert into app.menu_product_variants (
            restaurant_id, catalog_id, product_id, id, name, sku, unit_price_minor, active, display_order,
            size_preset_id,
            fraction_enabled, fraction_flavor_group_id, fraction_extra_group_id, fraction_excludable_ingredient_ids, fraction_locked_ingredient_option_ids
          ) values (
            p_restaurant_id, p_catalog_id, (product->>'productId')::uuid, (product_variant->>'variantId')::uuid,
            coalesce(
              (select size_preset.name from app.menu_size_presets as size_preset
               where size_preset.restaurant_id = p_restaurant_id and size_preset.catalog_id = p_catalog_id
                 and size_preset.id = (product_variant->>'sizePresetId')::uuid),
              product_variant->>'name'
            ),
            product_variant->>'sku', (product_variant->>'unitPriceMinor')::bigint,
            (product_variant->>'active')::boolean, (product_variant->>'displayOrder')::integer,
            (product_variant->>'sizePresetId')::uuid,
            coalesce((product_variant->'fraction'->>'enabled')::boolean, false),
            (product_variant->'fraction'->>'flavorGroupId')::uuid,
            (product_variant->'fraction'->>'extraGroupId')::uuid,
            coalesce((
              select pg_catalog.array_agg(label.value order by label.ordinality)
              from pg_catalog.jsonb_array_elements_text(product_variant->'fraction'->'excludableIngredientIds')
                with ordinality as label(value, ordinality)
            ), '{}'::text[]),
            coalesce((
              select pg_catalog.array_agg(opt_id.value::uuid order by opt_id.ordinality)
              from pg_catalog.jsonb_array_elements_text(product_variant->'fraction'->'lockedIngredientOptionIds')
                with ordinality as opt_id(value, ordinality)
            ), '{}'::uuid[])
          );
        end loop;
      end if;
    end loop;

    for modifier_group in select value from pg_catalog.jsonb_array_elements(p_payload->'modifierGroups') loop
      insert into app.menu_modifier_groups (
        restaurant_id, catalog_id, id, product_id, name, active, display_order, minimum_quantity, maximum_quantity, image_path
      ) values (
        p_restaurant_id, p_catalog_id, (modifier_group->>'groupId')::uuid,
        (modifier_group->>'productId')::uuid, modifier_group->>'name', (modifier_group->>'active')::boolean,
        (modifier_group->>'displayOrder')::integer, (modifier_group->>'minimumQuantity')::integer,
        (modifier_group->>'maximumQuantity')::integer, modifier_group->>'imagePath'
      );
      for modifier_option in select value from pg_catalog.jsonb_array_elements(modifier_group->'options') loop
        insert into app.menu_modifier_options (
          restaurant_id, catalog_id, group_id, id, name, unit_price_minor, active, maximum_quantity, image_path
        ) values (
          p_restaurant_id, p_catalog_id, (modifier_group->>'groupId')::uuid,
          (modifier_option->>'optionId')::uuid, modifier_option->>'name',
          (modifier_option->>'unitPriceMinor')::bigint, (modifier_option->>'active')::boolean,
          (modifier_option->>'maximumQuantity')::integer, modifier_option->>'imagePath'
        );
      end loop;
    end loop;
    for product in select value from pg_catalog.jsonb_array_elements(p_payload->'products') loop
      insert into app.menu_product_modifier_groups (restaurant_id, catalog_id, product_id, group_id, display_order)
      select p_restaurant_id, p_catalog_id, (product->>'productId')::uuid, (group_ref.value #>> '{}')::uuid,
        (group_ref.ordinality - 1)::integer
      from pg_catalog.jsonb_array_elements(app_private.menu_product_group_ids(p_payload, product))
        with ordinality as group_ref(value, ordinality)
      on conflict (restaurant_id, catalog_id, product_id, group_id)
      do update set display_order = excluded.display_order;
    end loop;

    -- Backfill locked from legacy excludable ONLY when locked was omitted from the payload (old producer):
    update app.menu_products as product set
      fraction_locked_ingredient_option_ids = coalesce((
        select pg_catalog.array_agg(opt.id order by opt.id)
        from app.menu_modifier_options as opt
        where opt.restaurant_id = product.restaurant_id and opt.catalog_id = product.catalog_id
          and opt.group_id = product.fraction_extra_group_id
          and not exists (
            select 1 from pg_catalog.unnest(product.fraction_excludable_ingredient_ids) as ex(lbl)
            where pg_catalog.lower(pg_catalog.btrim(opt.name)) = pg_catalog.lower(pg_catalog.btrim(ex.lbl))
          )
      ), '{}'::uuid[])
    where product.restaurant_id = p_restaurant_id and product.catalog_id = p_catalog_id
      and product.fraction_extra_group_id is not null
      and exists (
        select 1 from pg_catalog.jsonb_array_elements(p_payload->'products') as prod(value)
        where (prod.value->>'productId')::uuid = product.id
          and prod.value ? 'fraction'
          and prod.value->'fraction' <> 'null'::jsonb
          and not (prod.value->'fraction' ? 'lockedIngredientOptionIds')
      );

    update app.menu_product_variants as variant set
      fraction_locked_ingredient_option_ids = coalesce((
        select pg_catalog.array_agg(opt.id order by opt.id)
        from app.menu_modifier_options as opt
        where opt.restaurant_id = variant.restaurant_id and opt.catalog_id = variant.catalog_id
          and opt.group_id = variant.fraction_extra_group_id
          and not exists (
            select 1 from pg_catalog.unnest(variant.fraction_excludable_ingredient_ids) as ex(lbl)
            where pg_catalog.lower(pg_catalog.btrim(opt.name)) = pg_catalog.lower(pg_catalog.btrim(ex.lbl))
          )
      ), '{}'::uuid[])
    where variant.restaurant_id = p_restaurant_id and variant.catalog_id = p_catalog_id
      and variant.fraction_extra_group_id is not null
      and exists (
        select 1
        from pg_catalog.jsonb_array_elements(p_payload->'products') as prod(value),
             pg_catalog.jsonb_array_elements(prod.value->'variants') as v(value)
        where (v.value->>'variantId')::uuid = variant.id
          and v.value ? 'fraction'
          and v.value->'fraction' <> 'null'::jsonb
          and not (v.value->'fraction' ? 'lockedIngredientOptionIds')
      );

    -- Presets check: no variant can reference an inactive preset.
    if exists (
      select 1 from app.menu_product_variants as variant
      join app.menu_size_presets as preset
        on preset.restaurant_id = variant.restaurant_id
       and preset.catalog_id = variant.catalog_id
       and preset.id = variant.size_preset_id
      where variant.restaurant_id = p_restaurant_id and variant.catalog_id = p_catalog_id
        and not preset.active
    ) then raise exception using errcode = '23514', message = 'MENU_SIZE_PRESET_INACTIVE'; end if;

    -- Half-and-half groups are modifier groups assigned to the very same product in this release.
    if exists (
      select 1 from app.menu_product_variants as variant
      where variant.restaurant_id = p_restaurant_id and variant.catalog_id = p_catalog_id
        and ((variant.fraction_flavor_group_id is not null and not exists (
            select 1 from app.menu_modifier_groups as fraction_group
            where fraction_group.restaurant_id = variant.restaurant_id and fraction_group.catalog_id = variant.catalog_id
              and fraction_group.id = variant.fraction_flavor_group_id and exists (
                select 1 from app.menu_product_modifier_groups as fraction_assignment
                where fraction_assignment.restaurant_id = fraction_group.restaurant_id
                  and fraction_assignment.catalog_id = fraction_group.catalog_id
                  and fraction_assignment.group_id = fraction_group.id
                  and fraction_assignment.product_id = variant.product_id)
          )) or (variant.fraction_extra_group_id is not null and not exists (
            select 1 from app.menu_modifier_groups as fraction_group
            where fraction_group.restaurant_id = variant.restaurant_id and fraction_group.catalog_id = variant.catalog_id
              and fraction_group.id = variant.fraction_extra_group_id and exists (
                select 1 from app.menu_product_modifier_groups as fraction_assignment
                where fraction_assignment.restaurant_id = fraction_group.restaurant_id
                  and fraction_assignment.catalog_id = fraction_group.catalog_id
                  and fraction_assignment.group_id = fraction_group.id
                  and fraction_assignment.product_id = variant.product_id)
          )))
    ) then raise exception using errcode = '23514', message = 'MENU_FRACTION_GROUP_FOREIGN'; end if;
    if exists (
      select 1 from app.menu_product_variants as variant
      where variant.restaurant_id = p_restaurant_id and variant.catalog_id = p_catalog_id
        and (select pg_catalog.count(distinct label.value) from pg_catalog.unnest(variant.fraction_excludable_ingredient_ids) as label(value))
          <> pg_catalog.cardinality(variant.fraction_excludable_ingredient_ids)
    ) then raise exception using errcode = '23514', message = 'MENU_FRACTION_LABEL_DUPLICATE'; end if;
    if exists (
      select 1 from app.menu_product_variants as variant
      where variant.restaurant_id = p_restaurant_id and variant.catalog_id = p_catalog_id
        and (select pg_catalog.count(distinct opt.value) from pg_catalog.unnest(variant.fraction_locked_ingredient_option_ids) as opt(value))
          <> pg_catalog.cardinality(variant.fraction_locked_ingredient_option_ids)
    ) then raise exception using errcode = '23514', message = 'MENU_FRACTION_LOCKED_OPTION_DUPLICATE'; end if;
    if exists (
      select 1 from app.menu_product_variants as variant
      cross join lateral pg_catalog.unnest(variant.fraction_locked_ingredient_option_ids) as opt(id)
      where variant.restaurant_id = p_restaurant_id and variant.catalog_id = p_catalog_id
        and (
          variant.fraction_extra_group_id is null
          or not exists (
            select 1 from app.menu_modifier_options as modifier_option
            where modifier_option.restaurant_id = variant.restaurant_id
              and modifier_option.catalog_id = variant.catalog_id
              and modifier_option.group_id = variant.fraction_extra_group_id
              and modifier_option.id = opt.id
          )
        )
    ) then raise exception using errcode = '23514', message = 'MENU_FRACTION_LOCKED_OPTION_FOREIGN'; end if;
    -- The same checks for the product-level setup, plus one source of truth: a product whose own
    -- setup is enabled cannot also have a size with an enabled legacy setup.
    if exists (
      select 1 from app.menu_products as product
      where product.restaurant_id = p_restaurant_id and product.catalog_id = p_catalog_id
        and ((product.fraction_flavor_group_id is not null and not exists (
            select 1 from app.menu_modifier_groups as fraction_group
            where fraction_group.restaurant_id = product.restaurant_id and fraction_group.catalog_id = product.catalog_id
              and fraction_group.id = product.fraction_flavor_group_id and exists (
                select 1 from app.menu_product_modifier_groups as fraction_assignment
                where fraction_assignment.restaurant_id = fraction_group.restaurant_id
                  and fraction_assignment.catalog_id = fraction_group.catalog_id
                  and fraction_assignment.group_id = fraction_group.id
                  and fraction_assignment.product_id = product.id)
          )) or (product.fraction_extra_group_id is not null and not exists (
            select 1 from app.menu_modifier_groups as fraction_group
            where fraction_group.restaurant_id = product.restaurant_id and fraction_group.catalog_id = product.catalog_id
              and fraction_group.id = product.fraction_extra_group_id and exists (
                select 1 from app.menu_product_modifier_groups as fraction_assignment
                where fraction_assignment.restaurant_id = fraction_group.restaurant_id
                  and fraction_assignment.catalog_id = fraction_group.catalog_id
                  and fraction_assignment.group_id = fraction_group.id
                  and fraction_assignment.product_id = product.id)
          )))
    ) then raise exception using errcode = '23514', message = 'MENU_FRACTION_GROUP_FOREIGN'; end if;
    if exists (
      select 1 from app.menu_products as product
      where product.restaurant_id = p_restaurant_id and product.catalog_id = p_catalog_id
        and (select pg_catalog.count(distinct label.value) from pg_catalog.unnest(product.fraction_excludable_ingredient_ids) as label(value))
          <> pg_catalog.cardinality(product.fraction_excludable_ingredient_ids)
    ) then raise exception using errcode = '23514', message = 'MENU_FRACTION_LABEL_DUPLICATE'; end if;
    if exists (
      select 1 from app.menu_products as product
      where product.restaurant_id = p_restaurant_id and product.catalog_id = p_catalog_id
        and (select pg_catalog.count(distinct opt.value) from pg_catalog.unnest(product.fraction_locked_ingredient_option_ids) as opt(value))
          <> pg_catalog.cardinality(product.fraction_locked_ingredient_option_ids)
    ) then raise exception using errcode = '23514', message = 'MENU_FRACTION_LOCKED_OPTION_DUPLICATE'; end if;
    if exists (
      select 1 from app.menu_products as product
      cross join lateral pg_catalog.unnest(product.fraction_locked_ingredient_option_ids) as opt(id)
      where product.restaurant_id = p_restaurant_id and product.catalog_id = p_catalog_id
        and (
          product.fraction_extra_group_id is null
          or not exists (
            select 1 from app.menu_modifier_options as modifier_option
            where modifier_option.restaurant_id = product.restaurant_id
              and modifier_option.catalog_id = product.catalog_id
              and modifier_option.group_id = product.fraction_extra_group_id
              and modifier_option.id = opt.id
          )
        )
    ) then raise exception using errcode = '23514', message = 'MENU_FRACTION_LOCKED_OPTION_FOREIGN'; end if;
    if exists (
      select 1 from app.menu_products as product
      join app.menu_product_variants as variant on variant.restaurant_id = product.restaurant_id
        and variant.catalog_id = product.catalog_id and variant.product_id = product.id
      where product.restaurant_id = p_restaurant_id and product.catalog_id = p_catalog_id
        and product.fraction_enabled and variant.fraction_enabled
    ) then raise exception using errcode = '23514', message = 'MENU_FRACTION_DUPLICATE_SOURCE'; end if;

    -- Pizza V2: every base group belongs to this restaurant and catalog release and is assigned to the
    -- very same product; every extra option is offered by a group assigned to the product; every recipe
    -- option belongs to any of the base groups; no option is both recipe and extra (table CHECK); V2 and
    -- the legacy half-and-half setup are mutually exclusive on a product (one source of truth).
    if exists (
      select 1 from app.menu_products as product
      cross join lateral pg_catalog.unnest(product.base_group_ids) as base_group(id)
      where product.restaurant_id = p_restaurant_id and product.catalog_id = p_catalog_id
        and not exists (
          select 1 from app.menu_modifier_groups as pizza_group
          join app.menu_product_modifier_groups as pizza_assignment
            on pizza_assignment.restaurant_id = pizza_group.restaurant_id
           and pizza_assignment.catalog_id = pizza_group.catalog_id
           and pizza_assignment.group_id = pizza_group.id
          where pizza_group.restaurant_id = product.restaurant_id and pizza_group.catalog_id = product.catalog_id
            and pizza_group.id = base_group.id and pizza_assignment.product_id = product.id)
    ) then raise exception using errcode = '23514', message = 'MENU_PIZZA_BASE_GROUP_FOREIGN'; end if;
    if exists (
      select 1 from app.menu_products as product
      cross join lateral pg_catalog.unnest(product.order_choice_group_ids) as choice_group(id)
      where product.restaurant_id = p_restaurant_id and product.catalog_id = p_catalog_id
        and not exists (
          select 1 from app.menu_product_modifier_groups as assignment
          where assignment.restaurant_id = product.restaurant_id and assignment.catalog_id = product.catalog_id
            and assignment.product_id = product.id and assignment.group_id = choice_group.id)
    ) then raise exception using errcode = '23514', message = 'MENU_PIZZA_ORDER_CHOICE_GROUP_FOREIGN'; end if;
    if exists (
      select 1 from app.menu_products as product
      cross join lateral pg_catalog.jsonb_array_elements(product.free_modifier_group_counts) as free_entry(value)
      where product.restaurant_id = p_restaurant_id and product.catalog_id = p_catalog_id
        and not exists (
          select 1 from app.menu_product_modifier_groups as assignment
          where assignment.restaurant_id = product.restaurant_id and assignment.catalog_id = product.catalog_id
            and assignment.product_id = product.id and assignment.group_id = (free_entry.value->>'groupId')::uuid)
    ) then raise exception using errcode = '23514', message = 'MENU_PIZZA_FREE_MODIFIER_GROUP_FOREIGN'; end if;
    if exists (
      select 1 from app.menu_products as product
      cross join lateral (
        select slot.value->>'groupId' as group_id from pg_catalog.jsonb_array_elements(coalesce(product.package_config->'slots', '[]'::jsonb)) as slot(value)
        union all
        select free_entry.value->>'groupId' as group_id from pg_catalog.jsonb_array_elements(coalesce(product.package_config->'freeGroups', '[]'::jsonb)) as free_entry(value)
      ) as package_group
      where product.restaurant_id = p_restaurant_id and product.catalog_id = p_catalog_id
        and product.package_config is not null
        and not exists (
          select 1 from app.menu_product_modifier_groups as assignment
          where assignment.restaurant_id = product.restaurant_id and assignment.catalog_id = product.catalog_id
            and assignment.product_id = product.id and assignment.group_id = package_group.group_id::uuid)
    ) then raise exception using errcode = '23514', message = 'MENU_PACKAGE_GROUP_FOREIGN'; end if;
    if exists (
      select 1 from app.menu_products as product
      cross join lateral pg_catalog.unnest(product.extra_option_ids) as extra_option(id)
      where product.restaurant_id = p_restaurant_id and product.catalog_id = p_catalog_id
        and not exists (
          select 1 from app.menu_modifier_options as extra_catalog_option
          join app.menu_product_modifier_groups as pizza_assignment
            on pizza_assignment.restaurant_id = extra_catalog_option.restaurant_id
           and pizza_assignment.catalog_id = extra_catalog_option.catalog_id
           and pizza_assignment.group_id = extra_catalog_option.group_id
          where extra_catalog_option.restaurant_id = product.restaurant_id
            and extra_catalog_option.catalog_id = product.catalog_id
            and extra_catalog_option.id = extra_option.id and pizza_assignment.product_id = product.id)
    ) then raise exception using errcode = '23514', message = 'MENU_PIZZA_EXTRA_OPTION_FOREIGN'; end if;
    if exists (
      select 1 from app.menu_products as product
      cross join lateral pg_catalog.unnest(product.default_ingredient_option_ids) as default_option(id)
      where product.restaurant_id = p_restaurant_id and product.catalog_id = p_catalog_id
        and not exists (
          select 1 from app.menu_modifier_options as recipe_catalog_option
          where recipe_catalog_option.restaurant_id = product.restaurant_id
            and recipe_catalog_option.catalog_id = product.catalog_id
            and recipe_catalog_option.group_id = any (product.base_group_ids)
            and recipe_catalog_option.id = default_option.id)
    ) then raise exception using errcode = '23514', message = 'MENU_PIZZA_DEFAULT_FOREIGN'; end if;
    -- Recipe choices: every option belongs to a base group and is neither a fixed ingredient nor an extra.
    if exists (
      select 1 from app.menu_products as product
      cross join lateral pg_catalog.jsonb_array_elements(product.recipe_choices) as recipe_choice(value)
      cross join lateral pg_catalog.jsonb_array_elements_text(recipe_choice.value->'optionIds') as choice_option(id)
      where product.restaurant_id = p_restaurant_id and product.catalog_id = p_catalog_id
        and (
          choice_option.id::uuid = any (product.default_ingredient_option_ids)
          or choice_option.id::uuid = any (product.extra_option_ids)
          or not exists (
            select 1 from app.menu_modifier_options as choice_catalog_option
            where choice_catalog_option.restaurant_id = product.restaurant_id
              and choice_catalog_option.catalog_id = product.catalog_id
              and choice_catalog_option.group_id = any (product.base_group_ids)
              and choice_catalog_option.id = choice_option.id::uuid))
    ) then raise exception using errcode = '23514', message = 'MENU_PIZZA_RECIPE_CHOICE_FOREIGN'; end if;
    if exists (
      select 1 from app.menu_products as product
      where product.restaurant_id = p_restaurant_id and product.catalog_id = p_catalog_id
        and product.pizza_mode is not null and (
          product.fraction_enabled or product.fraction_flavor_group_id is not null
          or product.fraction_extra_group_id is not null
          or exists (
            select 1 from app.menu_product_variants as variant
            where variant.restaurant_id = product.restaurant_id and variant.catalog_id = product.catalog_id
              and variant.product_id = product.id and (
                variant.fraction_enabled or variant.fraction_flavor_group_id is not null
                or variant.fraction_extra_group_id is not null)))
    ) then raise exception using errcode = '23514', message = 'MENU_PIZZA_FRACTION_CONFLICT'; end if;
  exception
    when check_violation or foreign_key_violation or unique_violation or not_null_violation
      or invalid_text_representation or numeric_value_out_of_range then
      return query select 'conflict', null::jsonb; return;
  end;

  insert into app.menu_catalog_heads (restaurant_id, catalog_id, version, updated_at, updated_by)
  values (p_restaurant_id, p_catalog_id, next_version, published_at, p_actor_id)
  on conflict (restaurant_id) do update set
    catalog_id = excluded.catalog_id, version = excluded.version,
    updated_at = excluded.updated_at, updated_by = excluded.updated_by;
  insert into app.menu_catalog_audit_events (
    event_id, idempotency_key, restaurant_id, branch_id, catalog_id, actor_id, device_id,
    expected_version, result_version, currency, payload_snapshot, occurred_at, result_updated_at
  ) values (
    p_event_id, p_idempotency_key, p_restaurant_id, p_branch_id, p_catalog_id, p_actor_id, p_device_id,
    p_expected_version, next_version, p_currency, p_payload, p_occurred_at, published_at
  );
  return query select 'saved', app_private.build_menu_catalog_state(p_restaurant_id, p_branch_id, p_catalog_id, false);
end $function$;

CREATE OR REPLACE FUNCTION app_private.build_pizza_halves_input_v2(p_restaurant uuid, p_catalog uuid, p_currency text, p_line jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  pizza jsonb := p_line->'pizza';
  half jsonb; half_product app.menu_products%rowtype; half_variant app.menu_product_variants%rowtype;
  ingredients jsonb; extras jsonb; recipe jsonb; matched integer;
  halves_out jsonb := '[]'::jsonb;
  size_keys text[] := '{}'::text[]; tax_keys text[] := '{}'::text[];
  recipe_choice_ids uuid[]; available_choices jsonb;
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

    -- Any specialty may remove its own recipe ingredients.
    if exists (
      select 1 from pg_catalog.jsonb_array_elements_text(half->'removedIngredientOptionIds') as removed(id)
      where not (removed.id::uuid = any (half_product.default_ingredient_option_ids))
    ) then return null; end if;

    -- Chosen ingredients come from any base group of a custom product or from the order-choice groups of a
    -- specialty; an option of a recipe choice comes from the first active base group that offers it. A request
    -- that does not resolve to exactly one active option of an active group is a conflict (duplicates stay
    -- visible to the pricing rules).
    select coalesce(pg_catalog.array_agg(choice_option.id::uuid), '{}'::uuid[]) into recipe_choice_ids
    from pg_catalog.jsonb_array_elements(half_product.recipe_choices) as recipe_choice(value)
    cross join lateral pg_catalog.jsonb_array_elements_text(recipe_choice.value->'optionIds') as choice_option(id);
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'optionId', option_record.id::text, 'groupId', option_record.group_id::text,
        'name', option_record.name, 'priceMinor', option_record.unit_price_minor
      ) order by requested.ordinality), '[]'::jsonb), pg_catalog.count(*)
    into ingredients, matched
    from pg_catalog.jsonb_array_elements_text(half->'ingredientOptionIds') with ordinality as requested(id, ordinality)
    join app.menu_modifier_options option_record on option_record.restaurant_id = p_restaurant
      and option_record.catalog_id = p_catalog
      and option_record.group_id = any (case
        when half_product.pizza_mode = 'custom' then half_product.base_group_ids
        when requested.id::uuid = any (recipe_choice_ids) then array[(
          select choice_record.group_id
          from app.menu_modifier_options choice_record
          join app.menu_modifier_groups choice_group on choice_group.restaurant_id = choice_record.restaurant_id
            and choice_group.catalog_id = choice_record.catalog_id and choice_group.id = choice_record.group_id
            and choice_group.active
          where choice_record.restaurant_id = p_restaurant and choice_record.catalog_id = p_catalog
            and choice_record.group_id = any (half_product.base_group_ids)
            and choice_record.id = requested.id::uuid and choice_record.active
          order by pg_catalog.array_position(half_product.base_group_ids, choice_record.group_id)
          limit 1
        )]
        else half_product.order_choice_group_ids end)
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

    -- Options of the recipe choices that can be chosen today: a required choice never asks for more than these.
    select coalesce(pg_catalog.jsonb_agg(distinct option_record.id::text), '[]'::jsonb) into available_choices
    from app.menu_modifier_options option_record
    join app.menu_modifier_groups option_group on option_group.restaurant_id = option_record.restaurant_id
      and option_group.catalog_id = option_record.catalog_id and option_group.id = option_record.group_id
      and option_group.active
    where option_record.restaurant_id = p_restaurant and option_record.catalog_id = p_catalog
      and option_record.group_id = any (half_product.base_group_ids)
      and option_record.id = any (recipe_choice_ids) and option_record.active;

    -- Recipe with prices; an option retired from the catalog is neither included, charged nor replaceable.
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'optionId', recipe_option.id::text, 'groupId', recipe_option.group_id::text,
        'name', recipe_option.name, 'priceMinor', recipe_option.unit_price_minor
      ) order by recipe_option.id), '[]'::jsonb)
    into recipe
    from (
      select distinct on (option_record.id) option_record.id, option_record.group_id, option_record.name, option_record.unit_price_minor
      from app.menu_modifier_options option_record
      join app.menu_modifier_groups option_group on option_group.restaurant_id = option_record.restaurant_id
        and option_group.catalog_id = option_record.catalog_id and option_group.id = option_record.group_id
        and option_group.active
      where option_record.restaurant_id = p_restaurant and option_record.catalog_id = p_catalog
        and option_record.group_id = any (half_product.base_group_ids)
        and option_record.id = any (half_product.default_ingredient_option_ids) and option_record.active
      order by option_record.id, pg_catalog.array_position(half_product.base_group_ids, option_record.group_id)
    ) as recipe_option;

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
      'freeModifierGroupCounts', coalesce(half_product.free_modifier_group_counts, '[]'::jsonb),
      'ingredients', ingredients,
      'extras', extras,
      'recipeIngredients', recipe,
      'recipeChoices', half_product.recipe_choices,
      'availableChoiceOptionIds', available_choices,
      'ingredientGroupIds', pg_catalog.to_jsonb(half_product.base_group_ids),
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

CREATE OR REPLACE FUNCTION app_private.pizza_quantities_valid(p_restaurant uuid, p_catalog uuid, p_line jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  half jsonb; half_product app.menu_products%rowtype; group_record app.menu_modifier_groups%rowtype;
  chosen integer; base_group_id uuid; extra_group_id uuid; recipe_choice_ids uuid[];
begin
  if p_line is null or pg_catalog.jsonb_typeof(p_line->'pizza'->'halves') is distinct from 'array' then return false; end if;
  for half in select entry.value from pg_catalog.jsonb_array_elements(p_line->'pizza'->'halves') as entry(value) loop
    select product_record.* into half_product from app.menu_products product_record
    where product_record.restaurant_id = p_restaurant and product_record.catalog_id = p_catalog
      and product_record.id = (half->>'productId')::uuid;
    if not found or half_product.pizza_mode is null then return false; end if;
    -- A group's limits are about what is added: the options of a recipe choice do not count.
    select coalesce(pg_catalog.array_agg(choice_option.id::uuid), '{}'::uuid[]) into recipe_choice_ids
    from pg_catalog.jsonb_array_elements(half_product.recipe_choices) as recipe_choice(value)
    cross join lateral pg_catalog.jsonb_array_elements_text(recipe_choice.value->'optionIds') as choice_option(id);

    foreach base_group_id in array half_product.base_group_ids loop
      select g.* into group_record from app.menu_modifier_groups g
      where g.restaurant_id = p_restaurant and g.catalog_id = p_catalog and g.id = base_group_id;
      if not found then return false; end if;
      select pg_catalog.count(*)::integer into chosen
      from pg_catalog.jsonb_array_elements_text(half->'ingredientOptionIds') as requested(id)
      join app.menu_modifier_options option_record on option_record.restaurant_id = p_restaurant
        and option_record.catalog_id = p_catalog and option_record.group_id = base_group_id
        and option_record.id = requested.id::uuid
        and not (option_record.id = any (recipe_choice_ids));
      if group_record.maximum_quantity > 0 and chosen > group_record.maximum_quantity
        or (half_product.pizza_mode = 'custom' and chosen < group_record.minimum_quantity)
      then return false; end if;
    end loop;

    foreach base_group_id in array half_product.order_choice_group_ids loop
      select g.* into group_record from app.menu_modifier_groups g
      where g.restaurant_id = p_restaurant and g.catalog_id = p_catalog and g.id = base_group_id;
      if not found then return false; end if;
      select pg_catalog.count(*)::integer into chosen
      from pg_catalog.jsonb_array_elements_text(half->'ingredientOptionIds') as requested(id)
      join app.menu_modifier_options option_record on option_record.restaurant_id = p_restaurant
        and option_record.catalog_id = p_catalog and option_record.group_id = base_group_id
        and option_record.id = requested.id::uuid
        and not (option_record.id = any (recipe_choice_ids));
      if (group_record.maximum_quantity > 0 and chosen > group_record.maximum_quantity)
        or chosen < group_record.minimum_quantity
      then return false; end if;
    end loop;

    for extra_group_id in
      select distinct option_record.group_id from app.menu_modifier_options option_record
      where option_record.restaurant_id = p_restaurant and option_record.catalog_id = p_catalog
        and option_record.id = any (half_product.extra_option_ids)
    loop
      select g.* into group_record from app.menu_modifier_groups g
      where g.restaurant_id = p_restaurant and g.catalog_id = p_catalog and g.id = extra_group_id;
      if not found then return false; end if;
      select pg_catalog.count(*)::integer into chosen
      from pg_catalog.jsonb_array_elements_text(half->'extraOptionIds') as requested(id)
      join app.menu_modifier_options option_record on option_record.restaurant_id = p_restaurant
        and option_record.catalog_id = p_catalog and option_record.group_id = extra_group_id
        and option_record.id = requested.id::uuid;
      if group_record.maximum_quantity > 0 and chosen > group_record.maximum_quantity
        or ((half_product.pizza_mode = 'custom' or half_product.customize_at_order)
          and chosen < group_record.minimum_quantity)
      then return false; end if;
    end loop;
  end loop;
  return true;
exception when invalid_text_representation or invalid_parameter_value or numeric_value_out_of_range then
  return false;
end $function$;

CREATE OR REPLACE FUNCTION app_private.pizza_halves_price_v2(p_input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  currency text := p_input->>'currency';
  halves jsonb; half jsonb; issues jsonb := '[]'::jsonb; opts jsonb; found_issues jsonb;
  base_price bigint; base_fraction text; free_count integer := 0; free_fraction text;
  charges jsonb; free_order jsonb; charges_total bigint; halves_out jsonb;
  free_quotas jsonb := '[]'::jsonb; per_group_mode boolean := false;
  whole_pizza boolean; recipes jsonb;
  candidate record; candidate_recipe jsonb; candidate_brings jsonb;
  candidate_charges jsonb; candidate_free_order jsonb; candidate_total bigint;
begin
  if p_input is null or currency is null or currency !~ '^[A-Z]{3}$'
    or pg_catalog.jsonb_typeof(p_input->'halves') is distinct from 'array'
  then
    return pg_catalog.jsonb_build_object('issues', pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('code', 'input_malformed')));
  end if;
  halves := p_input->'halves';
  if pg_catalog.jsonb_array_length(halves) <> 2 or (
    select pg_catalog.count(distinct entry.value->>'fraction')
    from pg_catalog.jsonb_array_elements(halves) as entry(value)
    where entry.value->>'fraction' in ('half-a', 'half-b')
  ) <> 2 then
    return pg_catalog.jsonb_build_object('issues', pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('code', 'halves_mismatch')));
  end if;
  if p_input->>'ruleVersion' = 'pizza-halves-v1' then
    return pg_catalog.jsonb_build_object('issues', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'code', case when (select pg_catalog.count(*) from pg_catalog.jsonb_array_elements(halves) as entry(value)
          where entry.value->>'kind' = 'custom') = 2 then 'fraction_both_custom' else 'rule_version_legacy' end)));
  elsif p_input->>'ruleVersion' is distinct from 'pizza-halves-v2' then
    return pg_catalog.jsonb_build_object('issues', pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('code', 'rule_version_unknown')));
  end if;

  for half in
    select entry.value from pg_catalog.jsonb_array_elements(halves) with ordinality as entry(value, ordinality)
    order by entry.ordinality
  loop
    if half->>'kind' = 'custom' and pg_catalog.jsonb_array_length(half->'removedIngredientOptionIds') > 0 then
      issues := issues || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'code', 'removal_not_allowed', 'fraction', half->>'fraction'));
    end if;
    if (select pg_catalog.count(distinct entry.value->>'optionId')
        from pg_catalog.jsonb_array_elements(half->'ingredients') as entry(value))
      <> pg_catalog.jsonb_array_length(half->'ingredients')
      or (select pg_catalog.count(distinct entry.value->>'optionId')
        from pg_catalog.jsonb_array_elements(half->'extras') as entry(value))
      <> pg_catalog.jsonb_array_length(half->'extras')
    then
      issues := issues || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'code', 'option_duplicate', 'fraction', half->>'fraction'));
    end if;
    -- A required recipe choice needs `pick` of its options, or as many as are still available (absent list: all).
    if exists (
      select 1 from pg_catalog.jsonb_array_elements(coalesce(half->'recipeChoices', '[]'::jsonb)) as recipe_choice(value)
      where (recipe_choice.value->>'required')::boolean and (
        select pg_catalog.count(*) from pg_catalog.jsonb_array_elements(half->'ingredients') as chosen(value)
        where (recipe_choice.value->'optionIds') ? (chosen.value->>'optionId')
      ) < least((recipe_choice.value->>'pick')::bigint, (
        select pg_catalog.count(*) from pg_catalog.jsonb_array_elements_text(recipe_choice.value->'optionIds') as choice_option(id)
        where not (half ? 'availableChoiceOptionIds') or (half->'availableChoiceOptionIds') ? choice_option.id))
    ) then
      issues := issues || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'code', 'recipe_choice_missing', 'fraction', half->>'fraction'));
    end if;
  end loop;

  -- Two identical halves are how a whole pizza is sent: nothing is covered and prices are full.
  select coalesce(first_half.value->>'productId' = second_half.value->>'productId'
    and first_half.value->>'sizeId' = second_half.value->>'sizeId'
    and first_half.value->>'kind' = second_half.value->>'kind'
    and (first_half.value->'ingredients') @> (second_half.value->'ingredients')
    and (second_half.value->'ingredients') @> (first_half.value->'ingredients')
    and (first_half.value->'extras') @> (second_half.value->'extras')
    and (second_half.value->'extras') @> (first_half.value->'extras')
    and (first_half.value->'removedIngredientOptionIds') @> (second_half.value->'removedIngredientOptionIds')
    and (second_half.value->'removedIngredientOptionIds') @> (first_half.value->'removedIngredientOptionIds'), false)
  into whole_pizza
  from (select halves->0 as value) as first_half
  cross join (select halves->1 as value) as second_half;

  -- Flat list of every selected option with its role and half, in input order. `swappable`: it may
  -- replace a recipe ingredient removed from its own half. `choice`: the option answers a recipe choice of its
  -- half: 'pick' when it is one of the `pick` most expensive (part of the recipe), 'over' beyond them.
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'role', role_entry.role, 'optionId', option_entry.value->>'optionId',
      'groupId', option_entry.value->>'groupId', 'name', option_entry.value->>'name',
      'priceMinor', (option_entry.value->>'priceMinor')::bigint, 'fraction', half_entry.value->>'fraction',
      'swappable', coalesce(half_entry.value->'ingredientGroupIds', '[]'::jsonb) ? (option_entry.value->>'groupId')
        and not ((half_entry.value->'removedIngredientOptionIds') ? (option_entry.value->>'optionId')),
      'choice', case when role_entry.role = 'ingredients' then (
        select case when (
          select pg_catalog.count(*) from pg_catalog.jsonb_array_elements(half_entry.value->'ingredients') as peer(value)
          where (recipe_choice.value->'optionIds') ? (peer.value->>'optionId') and (
            (peer.value->>'priceMinor')::bigint > (option_entry.value->>'priceMinor')::bigint
            or ((peer.value->>'priceMinor')::bigint = (option_entry.value->>'priceMinor')::bigint
              and (peer.value->>'optionId') collate "C" < (option_entry.value->>'optionId') collate "C"))
        ) < (recipe_choice.value->>'pick')::integer then 'pick'::text else 'over'::text end
        from pg_catalog.jsonb_array_elements(coalesce(half_entry.value->'recipeChoices', '[]'::jsonb)) as recipe_choice(value)
        where (recipe_choice.value->'optionIds') ? (option_entry.value->>'optionId')
        limit 1
      ) end,
      'seq', (half_entry.ordinality * 10 + role_entry.ord) * 1000 + option_entry.ordinality
    ) order by half_entry.ordinality, role_entry.ord, option_entry.ordinality), '[]'::jsonb)
  into opts
  from pg_catalog.jsonb_array_elements(halves) with ordinality as half_entry(value, ordinality)
  cross join (values ('ingredients', 1), ('extras', 2)) as role_entry(role, ord)
  cross join lateral pg_catalog.jsonb_array_elements(half_entry.value->role_entry.role)
    with ordinality as option_entry(value, ordinality);

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'code', case conflict.role when 'ingredients' then 'pizza_ingredient_price_conflict' else 'pizza_extra_price_conflict' end,
    'optionId', conflict.option_id) order by case conflict.role when 'ingredients' then 0 else 1 end, conflict.option_id), '[]'::jsonb)
  into found_issues
  from (
    select o.role, o."optionId" as option_id
    from pg_catalog.jsonb_to_recordset(opts) as o(role text, "optionId" text, "groupId" text, name text, "priceMinor" bigint, fraction text, seq bigint)
    group by o.role, o."optionId"
    having pg_catalog.count(distinct o."groupId") > 1 or pg_catalog.count(distinct o."priceMinor") > 1
  ) as conflict;
  issues := issues || found_issues;

  -- One option in both roles is only ambiguous on the same half (or with drifting prices); across
  -- halves the extra pays it once, in full, and the ingredient is not charged.
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'code', 'option_role_conflict', 'optionId', clash.option_id) order by clash.option_id), '[]'::jsonb)
  into found_issues
  from (
    select distinct o."optionId" as option_id
    from pg_catalog.jsonb_to_recordset(opts) as o(role text, "optionId" text, "groupId" text, name text, "priceMinor" bigint, fraction text, seq bigint)
    where o.role = 'ingredients' and exists (
      select 1 from pg_catalog.jsonb_to_recordset(opts) as e(role text, "optionId" text, "groupId" text, name text, "priceMinor" bigint, fraction text, seq bigint)
      where e.role = 'extras' and e."optionId" = o."optionId"
        and (e.fraction = o.fraction or e."priceMinor" <> o."priceMinor" or e."groupId" <> o."groupId"))
  ) as clash;
  issues := issues || found_issues;
  if pg_catalog.jsonb_array_length(issues) > 0 then
    return pg_catalog.jsonb_build_object('issues', issues);
  end if;

  -- N: from the most expensive custom or order-choice half; equal prices fall to the smaller
  -- productId, then half-a. Per-group quotas (when present) replace the global N. Answering a recipe
  -- choice does not make a specialty an order-choice half.
  select (entry.value->>'freeIngredientCount')::integer, entry.value->>'fraction',
    coalesce(entry.value->'freeModifierGroupCounts', '[]'::jsonb)
  into free_count, free_fraction, free_quotas
  from pg_catalog.jsonb_array_elements(halves) as entry(value)
  where entry.value->>'kind' = 'custom'
    or exists (
      select 1 from pg_catalog.jsonb_array_elements(coalesce(entry.value->'ingredients', '[]'::jsonb)) as chosen(value)
      where not exists (
        select 1 from pg_catalog.jsonb_array_elements(coalesce(entry.value->'recipeChoices', '[]'::jsonb)) as recipe_choice(value)
        where (recipe_choice.value->'optionIds') ? (chosen.value->>'optionId')))
  order by (entry.value->>'basePriceMinor')::bigint desc, (entry.value->>'productId') collate "C",
    (entry.value->>'fraction') collate "C"
  limit 1;
  if not found then free_count := 0; free_fraction := null; free_quotas := '[]'::jsonb; end if;
  per_group_mode := pg_catalog.jsonb_typeof(free_quotas) = 'array' and pg_catalog.jsonb_array_length(free_quotas) > 0;

  -- Every specialty recipe ingredient, removed or not.
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'fraction', half_entry.value->>'fraction', 'optionId', recipe_entry.value->>'optionId',
    'groupId', recipe_entry.value->>'groupId', 'name', recipe_entry.value->>'name',
    'priceMinor', (recipe_entry.value->>'priceMinor')::bigint,
    'removed', (half_entry.value->'removedIngredientOptionIds') ? (recipe_entry.value->>'optionId'))), '[]'::jsonb)
  into recipes
  from pg_catalog.jsonb_array_elements(halves) as half_entry(value)
  cross join lateral pg_catalog.jsonb_array_elements(coalesce(half_entry.value->'recipeIngredients', '[]'::jsonb)) as recipe_entry(value)
  where half_entry.value->>'kind' = 'specialty';

  -- Base: the most expensive whole-pizza price; equal prices keep the smaller total, then half-a.
  for candidate in
    select ranked_half.fraction, ranked_half.price from (
      select entry.value->>'fraction' as fraction, (entry.value->>'basePriceMinor')::bigint as price,
        pg_catalog.max((entry.value->>'basePriceMinor')::bigint) over () as top_price
      from pg_catalog.jsonb_array_elements(halves) as entry(value)
    ) as ranked_half
    where ranked_half.price = ranked_half.top_price
    order by ranked_half.fraction collate "C"
  loop
    select coalesce(pg_catalog.jsonb_agg(r."optionId"), '[]'::jsonb) into candidate_recipe
    from pg_catalog.jsonb_to_recordset(recipes) as r(fraction text, "optionId" text, removed boolean)
    where r.fraction = candidate.fraction and not r.removed;
    select candidate_recipe || coalesce(pg_catalog.jsonb_agg(o."optionId"), '[]'::jsonb) into candidate_recipe
    from pg_catalog.jsonb_to_recordset(opts) as o("optionId" text, fraction text, choice text)
    where o.fraction = candidate.fraction and o.choice = 'pick';
    select candidate_recipe || coalesce(pg_catalog.jsonb_agg(o."optionId"), '[]'::jsonb) into candidate_brings
    from pg_catalog.jsonb_to_recordset(opts) as o("optionId" text, fraction text)
    where o.fraction = candidate.fraction;

    with recipe_rows as (
      select r.* from pg_catalog.jsonb_to_recordset(recipes)
        as r(fraction text, "optionId" text, "groupId" text, name text, "priceMinor" bigint, removed boolean)
    ), picks as (
      select o.*, (not whole_pizza and o.fraction <> candidate.fraction and candidate_recipe ? o."optionId") as covered,
        -- A chosen part of the recipe is included like the rest of its half's recipe.
        coalesce(o.choice = 'pick', false)
          and (whole_pizza or o.fraction = candidate.fraction or candidate_brings ? o."optionId") as included
      from pg_catalog.jsonb_to_recordset(opts)
        as o(role text, "optionId" text, "groupId" text, name text, "priceMinor" bigint, fraction text, swappable boolean, choice text, seq bigint)
    ), originals as (
      -- What each removed recipe ingredient would have cost: 0 when it was included.
      select removed_row.fraction, removed_row.cap,
        pg_catalog.row_number() over (partition by removed_row.fraction order by removed_row.cap) as swap_rn
      from (
        select r.fraction, case when whole_pizza or r.fraction = candidate.fraction or candidate_brings ? r."optionId"
          then 0::bigint else r."priceMinor" end as cap
        from recipe_rows as r where r.removed
      ) as removed_row
    ), swaps as (
      select p.role, p.fraction, p."optionId" as option_id, p."priceMinor" as own_price,
        pg_catalog.row_number() over (partition by p.fraction order by p."priceMinor" desc, p."optionId" collate "C") as swap_rn
      from picks as p where p.swappable and not p.covered and p.choice is null
        -- An option the other half pays anyway is not worth a swap, unless that half may swap it too.
        and not exists (select 1 from picks as other
          where other."optionId" = p."optionId" and other.fraction <> p.fraction and not other.covered
            and other.choice is distinct from 'pick'
            and (coalesce(other.choice = 'over', false)
              or not exists (select 1 from recipe_rows as r where r.fraction = other.fraction and r.removed)))
    ), replaced as (
      select swaps.role, swaps.fraction, swaps.option_id, originals.cap
      from swaps join originals on originals.fraction = swaps.fraction and originals.swap_rn = swaps.swap_rn
      where originals.cap < swaps.own_price
    ), merged as (
      select p.role,
        case p.role when 'ingredients' then 1 else 2 end as role_ord,
        case p.role when 'ingredients' then 'ingredient' else 'extra' end as role_name,
        p."optionId" as option_id,
        (pg_catalog.array_agg(p."groupId" order by p.seq))[1] as group_id,
        (pg_catalog.array_agg(p.name order by p.seq))[1] as name,
        (pg_catalog.array_agg(p."priceMinor" order by p.seq))[1] as price,
        pg_catalog.array_agg(distinct p.fraction order by p.fraction) as fractions,
        pg_catalog.count(*) filter (where not p.covered and not p.included and replaced.cap is null) > 0 as is_paid,
        -- What a recipe choice still has to pay is never forgiven by a free slot.
        pg_catalog.count(*) filter (where p.choice is not null and not p.covered and not p.included) > 0 as slotless,
        coalesce(pg_catalog.sum(replaced.cap), 0)::bigint as swapped
      from picks as p
      left join replaced on replaced.role = p.role and replaced.fraction = p.fraction and replaced.option_id = p."optionId"
      group by p.role, p."optionId"
    ), shared as (
      -- An option is charged once at its own price while any half that chose it neither gets it from the
      -- base recipe nor swaps it; between an ingredient and the same extra on the other half, the extra pays.
      select m.*, m.is_paid and not (m.role = 'ingredients' and coalesce(twin.is_paid, false)) as pays,
        case when m.is_paid or coalesce(twin.is_paid, false) then 0::bigint else m.swapped end as swap_amount
      from merged as m
      left join merged as twin on twin.option_id = m.option_id and twin.role <> m.role
    ), ranked as (
      select m.*, pg_catalog.row_number() over (
        partition by m.role
        order by case when m.role = 'ingredients' then m.price else 0 end,
          (case when m.role = 'ingredients' then m.group_id else '' end) collate "C",
          m.option_id collate "C"
      ) as rn,
      -- Free slots are only taken by options that still have something to pay.
      pg_catalog.row_number() over (
        partition by m.role, m.pays, m.slotless
        order by m.price, m.group_id collate "C", m.option_id collate "C"
      ) as quota_rn,
      pg_catalog.row_number() over (
        partition by m.role, m.group_id, m.pays, m.slotless
        order by m.price, m.option_id collate "C"
      ) as group_rn
      from shared as m
    ), quotas as (
      select q.value->>'groupId' as group_id, (q.value->>'freeQuantity')::integer as free_quantity
      from pg_catalog.jsonb_array_elements(case when per_group_mode then free_quotas else '[]'::jsonb end) as q(value)
    ), decided as (
      select r.*, (r.role_ord = 1 and r.pays and not r.slotless and (
        case when per_group_mode then r.group_rn <= coalesce((select quotas.free_quantity from quotas where quotas.group_id = r.group_id), 0)
          else r.quota_rn <= free_count end
      )) as took_slot
      from ranked as r
    ), charged as (
      select d.role_ord, d.rn, d.option_id, d.group_id, d.name, d.role_name, pg_catalog.to_jsonb(d.fractions) as fractions, d.took_slot,
        (d.took_slot or not d.pays) and d.swap_amount = 0 as is_free,
        case when d.pays and not d.took_slot then d.price else d.swap_amount end as amount
      from decided as d
      union all
      -- The other half's own recipe: whatever the base half does not bring, at its full price.
      select 3, pg_catalog.row_number() over (order by r."optionId" collate "C"), r."optionId", r."groupId", r.name, 'recipe',
        pg_catalog.jsonb_build_array(r.fraction), false, false, r."priceMinor"
      from recipe_rows as r
      where not whole_pizza and not r.removed and r.fraction <> candidate.fraction and not (candidate_brings ? r."optionId")
    )
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'optionId', c.option_id, 'groupId', c.group_id, 'name', c.name, 'role', c.role_name,
        'fractions', c.fractions, 'free', c.is_free,
        'amount', pg_catalog.jsonb_build_object('amountMinor', c.amount, 'currency', currency)
      ) order by c.role_ord, c.rn), '[]'::jsonb),
      coalesce(pg_catalog.jsonb_agg(c.option_id order by c.rn) filter (where c.took_slot), '[]'::jsonb),
      coalesce(pg_catalog.sum(c.amount), 0)::bigint
    into candidate_charges, candidate_free_order, candidate_total
    from charged as c;

    if charges_total is null or candidate_total < charges_total then
      base_price := candidate.price; base_fraction := candidate.fraction;
      charges := candidate_charges; free_order := candidate_free_order; charges_total := candidate_total;
    end if;
  end loop;

  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'basePriceMinor', (entry.value->>'basePriceMinor')::bigint,
    'fraction', entry.value->>'fraction',
    'freeIngredientCount', (entry.value->>'freeIngredientCount')::integer,
    'kind', entry.value->>'kind',
    'productId', entry.value->>'productId',
    'productName', entry.value->>'productName',
    'removedIngredientOptionIds', entry.value->'removedIngredientOptionIds',
    'sizeId', entry.value->>'sizeId',
    'sizeName', entry.value->>'sizeName',
    'stationId', entry.value->>'stationId'
  ) order by (entry.value->>'fraction') collate "C") into halves_out
  from pg_catalog.jsonb_array_elements(halves) as entry(value);

  return pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'ruleVersion', 'pizza-halves-v2',
    'currency', currency,
    'basePrice', pg_catalog.jsonb_build_object('amountMinor', base_price, 'currency', currency),
    'baseFraction', base_fraction,
    'freeIngredientCount', case when per_group_mode then pg_catalog.jsonb_array_length(free_order) else free_count end,
    'freeIngredientCountFraction', free_fraction,
    'freeAssignmentOrder', free_order,
    'charges', charges,
    'halves', halves_out,
    'total', pg_catalog.jsonb_build_object('amountMinor', base_price + charges_total, 'currency', currency)
  );
end $function$;

alter function app_private.menu_pizza_product_shape_valid(jsonb, jsonb) owner to postgres;
alter function app_private.normalize_menu_pizza_product(jsonb, jsonb) owner to postgres;
alter function app_private.build_menu_catalog_state(uuid, uuid, uuid, boolean) owner to postgres;
alter function app_private.save_menu_catalog(uuid, uuid, uuid, uuid, uuid, uuid, timestamptz, bigint, uuid, text, jsonb) owner to postgres;
alter function app_private.build_pizza_halves_input_v2(uuid, uuid, text, jsonb) owner to postgres;
alter function app_private.pizza_quantities_valid(uuid, uuid, jsonb) owner to postgres;
alter function app_private.pizza_halves_price_v2(jsonb) owner to postgres;
revoke all on function app_private.menu_pizza_product_shape_valid(jsonb, jsonb) from public, anon, authenticated, service_role, app_api;
revoke all on function app_private.normalize_menu_pizza_product(jsonb, jsonb) from public, anon, authenticated, service_role, app_api;
revoke all on function app_private.build_menu_catalog_state(uuid, uuid, uuid, boolean) from public, anon, authenticated, service_role, app_api;
revoke all on function app_private.save_menu_catalog(uuid, uuid, uuid, uuid, uuid, uuid, timestamptz, bigint, uuid, text, jsonb) from public, anon, authenticated, service_role, app_api;
revoke all on function app_private.build_pizza_halves_input_v2(uuid, uuid, text, jsonb) from public, anon, authenticated, service_role, app_api;
revoke all on function app_private.pizza_quantities_valid(uuid, uuid, jsonb) from public, anon, authenticated, service_role, app_api;
revoke all on function app_private.pizza_halves_price_v2(jsonb) from public, anon, authenticated, service_role, app_api;
grant execute on function app_private.save_menu_catalog(uuid, uuid, uuid, uuid, uuid, uuid, timestamptz, bigint, uuid, text, jsonb) to app_api;

commit;
