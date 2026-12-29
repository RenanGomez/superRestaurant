-- Repeated portions and options that are always charged.
--   * An id repeated in half.ingredientOptionIds or half.extraOptionIds is one more portion of that option (the line
--     keeps its shape). Every portion counts for the free slots, for the group's maximum (per half) and for the
--     option's own maximum. An option is paid max(half-a, half-b) times: one on each half is one, two on the same
--     half are two. A specialty's recipe ingredient asked for again (as an extra, or from an order-choice group) is
--     an additional portion; the base recipe covers only the first one of the other half.
--   * app.menu_modifier_options.always_charged: never free. It takes no free slot, does not decide N, replaces no
--     removed ingredient and stays out of the free quota of any group (packages included). Only a specialty's own
--     recipe includes it. false (every existing row) changes nothing.
--   * Frozen charges stay one per option and role, with the sum of their portions as `amount`, plus `quantities`
--     (portions per half, in the order of `fractions`) only when some half has more than one. `freeAssignmentOrder`
--     repeats an option once per free portion. The frozen modifier reads "Tomato x2". Lines without repeated ids or
--     always charged options price exactly as before, except that more of an ingredient the cheaper half's own recipe
--     brings is now charged also when the base brings it.
-- Same ruleVersion and schemaVersion; stored orders are never repriced. Mirrors packages/domain/src/fraction-pricing.ts
-- and modifiers.ts. The functions are copied whole from their latest definitions: 20261223000200
-- (build_menu_catalog_state, save_menu_catalog, build_pizza_halves_input_v2, pizza_quantities_valid,
-- pizza_halves_price_v2) and 20261221000700 (confirm_capture_draft_v3).

begin;

alter table app.menu_modifier_options
  add column always_charged boolean not null default false;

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
            ) || case when modifier_option.always_charged then pg_catalog.jsonb_build_object('alwaysCharged', true)
              else '{}'::jsonb end order by modifier_option.id::text)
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
          option_entry.value - 'alwaysCharged', array['optionId','name','unitPriceMinor','active','maximumQuantity','imagePath']
        ) or app_private.jsonb_has_exact_keys(
          option_entry.value - 'alwaysCharged', array['optionId','name','unitPriceMinor','active','maximumQuantity']
        )) or (option_entry.value ? 'alwaysCharged' and pg_catalog.jsonb_typeof(option_entry.value->'alwaysCharged') <> 'boolean')
          or (option_entry.value->'imagePath' <> 'null'::jsonb and pg_catalog.jsonb_typeof(option_entry.value->'imagePath') <> 'string')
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
          restaurant_id, catalog_id, group_id, id, name, unit_price_minor, active, maximum_quantity, image_path, always_charged
        ) values (
          p_restaurant_id, p_catalog_id, (modifier_group->>'groupId')::uuid,
          (modifier_option->>'optionId')::uuid, modifier_option->>'name',
          (modifier_option->>'unitPriceMinor')::bigint, (modifier_option->>'active')::boolean,
          (modifier_option->>'maximumQuantity')::integer, modifier_option->>'imagePath',
          coalesce((modifier_option->>'alwaysCharged')::boolean, false)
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
    -- that does not resolve to exactly one active option of an active group is a conflict. A repeated id is one
    -- more portion and yields one more entry.
    select coalesce(pg_catalog.array_agg(choice_option.id::uuid), '{}'::uuid[]) into recipe_choice_ids
    from pg_catalog.jsonb_array_elements(half_product.recipe_choices) as recipe_choice(value)
    cross join lateral pg_catalog.jsonb_array_elements_text(recipe_choice.value->'optionIds') as choice_option(id);
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'optionId', option_record.id::text, 'groupId', option_record.group_id::text,
        'name', option_record.name, 'priceMinor', option_record.unit_price_minor,
        'alwaysCharged', option_record.always_charged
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
    -- the role is decided by the list the id arrives in, never by the group. A specialty also sells one more
    -- portion of an ingredient its recipe keeps, from the first active base group that offers it.
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'optionId', option_record.id::text, 'groupId', option_record.group_id::text,
        'name', option_record.name, 'priceMinor', option_record.unit_price_minor,
        'alwaysCharged', option_record.always_charged
      ) order by requested.ordinality), '[]'::jsonb), pg_catalog.count(*)
    into extras, matched
    from pg_catalog.jsonb_array_elements_text(half->'extraOptionIds') with ordinality as requested(id, ordinality)
    join app.menu_modifier_options option_record on option_record.restaurant_id = p_restaurant
      and option_record.catalog_id = p_catalog
      and (option_record.id = any (half_product.extra_option_ids) or (
        half_product.pizza_mode = 'specialty'
        and option_record.id = any (half_product.default_ingredient_option_ids)
        and not ((half->'removedIngredientOptionIds') ? requested.id)
        and option_record.group_id = (
          select recipe_record.group_id
          from app.menu_modifier_options recipe_record
          join app.menu_modifier_groups recipe_group on recipe_group.restaurant_id = recipe_record.restaurant_id
            and recipe_group.catalog_id = recipe_record.catalog_id and recipe_group.id = recipe_record.group_id
            and recipe_group.active
          where recipe_record.restaurant_id = p_restaurant and recipe_record.catalog_id = p_catalog
            and recipe_record.group_id = any (half_product.base_group_ids)
            and recipe_record.id = requested.id::uuid and recipe_record.active
          order by pg_catalog.array_position(half_product.base_group_ids, recipe_record.group_id)
          limit 1
        )))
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
        'name', recipe_option.name, 'priceMinor', recipe_option.unit_price_minor,
        'alwaysCharged', recipe_option.always_charged
      ) order by recipe_option.id), '[]'::jsonb)
    into recipe
    from (
      select distinct on (option_record.id) option_record.id, option_record.group_id, option_record.name, option_record.unit_price_minor,
        option_record.always_charged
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

    -- Portions of one option (repeated ids) never exceed the option's own maximum, in either role.
    if exists (
      select 1
      from (
        select picked.role, picked.id, pg_catalog.count(*) as portions
        from (
          select 'ingredient'::text as role, chosen_id.id
          from pg_catalog.jsonb_array_elements_text(half->'ingredientOptionIds') as chosen_id(id)
          union all
          select 'extra'::text, extra_id.id
          from pg_catalog.jsonb_array_elements_text(half->'extraOptionIds') as extra_id(id)
        ) as picked
        group by picked.role, picked.id
      ) as repeated
      join app.menu_modifier_options option_record on option_record.restaurant_id = p_restaurant
        and option_record.catalog_id = p_catalog and option_record.id = repeated.id::uuid
        and (option_record.group_id = any (half_product.base_group_ids)
          or option_record.group_id = any (half_product.order_choice_group_ids)
          or option_record.id = any (half_product.extra_option_ids))
      where option_record.maximum_quantity is not null and repeated.portions > option_record.maximum_quantity
    ) then return false; end if;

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
      -- More of the recipe's own ingredients arrive as extras: the group's maximum also limits those.
      select pg_catalog.count(*)::integer into chosen
      from pg_catalog.jsonb_array_elements_text(half->'extraOptionIds') as requested(id)
      join app.menu_modifier_options option_record on option_record.restaurant_id = p_restaurant
        and option_record.catalog_id = p_catalog and option_record.group_id = base_group_id
        and option_record.id = requested.id::uuid;
      if group_record.maximum_quantity > 0 and chosen > group_record.maximum_quantity then return false; end if;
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
  whole_pizza boolean; recipes jsonb; always_ids jsonb;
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

  -- Two identical halves (same portions too) are how a whole pizza is sent: nothing is covered and prices are full.
  select coalesce(first_half.value->>'productId' = second_half.value->>'productId'
    and first_half.value->>'sizeId' = second_half.value->>'sizeId'
    and first_half.value->>'kind' = second_half.value->>'kind'
    and (select pg_catalog.array_agg(entry.value->>'optionId' order by (entry.value->>'optionId') collate "C")
        from pg_catalog.jsonb_array_elements(first_half.value->'ingredients') as entry(value))
      is not distinct from (select pg_catalog.array_agg(entry.value->>'optionId' order by (entry.value->>'optionId') collate "C")
        from pg_catalog.jsonb_array_elements(second_half.value->'ingredients') as entry(value))
    and (select pg_catalog.array_agg(entry.value->>'optionId' order by (entry.value->>'optionId') collate "C")
        from pg_catalog.jsonb_array_elements(first_half.value->'extras') as entry(value))
      is not distinct from (select pg_catalog.array_agg(entry.value->>'optionId' order by (entry.value->>'optionId') collate "C")
        from pg_catalog.jsonb_array_elements(second_half.value->'extras') as entry(value))
    and (first_half.value->'removedIngredientOptionIds') @> (second_half.value->'removedIngredientOptionIds')
    and (second_half.value->'removedIngredientOptionIds') @> (first_half.value->'removedIngredientOptionIds'), false)
  into whole_pizza
  from (select halves->0 as value) as first_half
  cross join (select halves->1 as value) as second_half;

  -- Options that are always charged: they take no free slot, do not decide N and replace nothing.
  select coalesce(pg_catalog.jsonb_agg(distinct option_entry.value->>'optionId'), '[]'::jsonb) into always_ids
  from pg_catalog.jsonb_array_elements(halves) as half_entry(value)
  cross join lateral pg_catalog.jsonb_array_elements((half_entry.value->'ingredients') || (half_entry.value->'extras')) as option_entry(value)
  where coalesce((option_entry.value->>'alwaysCharged')::boolean, false);

  -- Flat list of every selected portion with its role and half, in input order. `portion` numbers the portions of
  -- an option on its half, after the one its own kept recipe brings; the same portion of both halves is paid once.
  -- `swappable`: it may replace a recipe ingredient removed from its own half. `choice`: it answers a recipe choice
  -- of its half: 'pick' when it is one of the `pick` most expensive (part of the recipe), 'over' beyond them.
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'role', role_entry.role, 'optionId', option_entry.value->>'optionId',
      'groupId', option_entry.value->>'groupId', 'name', option_entry.value->>'name',
      'priceMinor', (option_entry.value->>'priceMinor')::bigint, 'fraction', half_entry.value->>'fraction',
      'swappable', coalesce(half_entry.value->'ingredientGroupIds', '[]'::jsonb) ? (option_entry.value->>'groupId')
        and not ((half_entry.value->'removedIngredientOptionIds') ? (option_entry.value->>'optionId'))
        and not (always_ids ? (option_entry.value->>'optionId')),
      'portion', (
        select pg_catalog.count(*) from pg_catalog.jsonb_array_elements(half_entry.value->role_entry.role)
          with ordinality as earlier(value, ordinality)
        where earlier.value->>'optionId' = option_entry.value->>'optionId' and earlier.ordinality <= option_entry.ordinality
      ) + case when half_entry.value->>'kind' = 'specialty'
          and not ((half_entry.value->'removedIngredientOptionIds') ? (option_entry.value->>'optionId'))
          and exists (
            select 1 from pg_catalog.jsonb_array_elements(coalesce(half_entry.value->'recipeIngredients', '[]'::jsonb)) as own_recipe(value)
            where own_recipe.value->>'optionId' = option_entry.value->>'optionId')
        then 1 else 0 end,
      'choice', case when role_entry.role = 'ingredients' then (
        select case when (
          select pg_catalog.count(*) from pg_catalog.jsonb_array_elements(half_entry.value->'ingredients')
            with ordinality as peer(value, ordinality)
          where (recipe_choice.value->'optionIds') ? (peer.value->>'optionId') and (
            (peer.value->>'priceMinor')::bigint > (option_entry.value->>'priceMinor')::bigint
            or ((peer.value->>'priceMinor')::bigint = (option_entry.value->>'priceMinor')::bigint
              and (peer.value->>'optionId') collate "C" < (option_entry.value->>'optionId') collate "C")
            or (peer.value->>'optionId' = option_entry.value->>'optionId' and peer.ordinality < option_entry.ordinality))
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
  -- choice, or picking only always charged options, does not make a specialty an order-choice half.
  select (entry.value->>'freeIngredientCount')::integer, entry.value->>'fraction',
    coalesce(entry.value->'freeModifierGroupCounts', '[]'::jsonb)
  into free_count, free_fraction, free_quotas
  from pg_catalog.jsonb_array_elements(halves) as entry(value)
  where entry.value->>'kind' = 'custom'
    or exists (
      select 1 from pg_catalog.jsonb_array_elements(coalesce(entry.value->'ingredients', '[]'::jsonb)) as chosen(value)
      where not (always_ids ? (chosen.value->>'optionId')) and not exists (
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
    -- What the base recipe and the whole base half bring, as 'optionId:portion'.
    select coalesce(pg_catalog.jsonb_agg(r."optionId" || ':1'), '[]'::jsonb) into candidate_recipe
    from pg_catalog.jsonb_to_recordset(recipes) as r(fraction text, "optionId" text, removed boolean)
    where r.fraction = candidate.fraction and not r.removed;
    select candidate_recipe || coalesce(pg_catalog.jsonb_agg(o."optionId" || ':' || o.portion::text), '[]'::jsonb) into candidate_recipe
    from pg_catalog.jsonb_to_recordset(opts) as o("optionId" text, fraction text, choice text, portion bigint)
    where o.fraction = candidate.fraction and o.choice = 'pick';
    select candidate_recipe || coalesce(pg_catalog.jsonb_agg(o."optionId" || ':' || o.portion::text), '[]'::jsonb) into candidate_brings
    from pg_catalog.jsonb_to_recordset(opts) as o("optionId" text, fraction text, portion bigint)
    where o.fraction = candidate.fraction;

    with recipe_rows as (
      select r.* from pg_catalog.jsonb_to_recordset(recipes)
        as r(fraction text, "optionId" text, "groupId" text, name text, "priceMinor" bigint, removed boolean)
    ), picks as (
      select o.*, (not whole_pizza and o.fraction <> candidate.fraction and candidate_recipe ? (o."optionId" || ':' || o.portion::text)) as covered,
        -- A chosen part of the recipe is included like the rest of its half's recipe.
        coalesce(o.choice = 'pick', false)
          and (whole_pizza or o.fraction = candidate.fraction or candidate_brings ? (o."optionId" || ':' || o.portion::text)) as included
      from pg_catalog.jsonb_to_recordset(opts)
        as o(role text, "optionId" text, "groupId" text, name text, "priceMinor" bigint, fraction text, swappable boolean, choice text, portion bigint, seq bigint)
    ), originals as (
      -- What each removed recipe ingredient would have cost: 0 when it was included.
      select removed_row.fraction, removed_row.cap,
        pg_catalog.row_number() over (partition by removed_row.fraction order by removed_row.cap) as swap_rn
      from (
        select r.fraction, case when whole_pizza or r.fraction = candidate.fraction or candidate_brings ? (r."optionId" || ':1')
          then 0::bigint else r."priceMinor" end as cap
        from recipe_rows as r where r.removed
      ) as removed_row
    ), swaps as (
      select p.role, p.fraction, p."optionId" as option_id, p.portion, p."priceMinor" as own_price,
        pg_catalog.row_number() over (partition by p.fraction order by p."priceMinor" desc, p."optionId" collate "C", p.portion) as swap_rn
      from picks as p where p.swappable and not p.covered and p.choice is null
        -- A portion the other half pays anyway is not worth a swap, unless that half may swap it too.
        and not exists (select 1 from picks as other
          where other."optionId" = p."optionId" and other.portion = p.portion and other.fraction <> p.fraction and not other.covered
            and other.choice is distinct from 'pick'
            and (coalesce(other.choice = 'over', false)
              or not exists (select 1 from recipe_rows as r where r.fraction = other.fraction and r.removed)))
    ), replaced as (
      select swaps.role, swaps.fraction, swaps.option_id, swaps.portion, originals.cap
      from swaps join originals on originals.fraction = swaps.fraction and originals.swap_rn = swaps.swap_rn
      where originals.cap < swaps.own_price
    ), merged as (
      select p.role,
        case p.role when 'ingredients' then 1 else 2 end as role_ord,
        case p.role when 'ingredients' then 'ingredient' else 'extra' end as role_name,
        p."optionId" as option_id, p.portion,
        (pg_catalog.array_agg(p."groupId" order by p.seq))[1] as group_id,
        (pg_catalog.array_agg(p.name order by p.seq))[1] as name,
        (pg_catalog.array_agg(p."priceMinor" order by p.seq))[1] as price,
        pg_catalog.count(*) filter (where not p.covered and not p.included and replaced.cap is null) > 0 as is_paid,
        -- What a recipe choice still has to pay, or an option that is always charged, is never forgiven by a free slot.
        pg_catalog.count(*) filter (where p.choice is not null and not p.covered and not p.included) > 0
          or always_ids ? p."optionId" as slotless,
        coalesce(pg_catalog.sum(replaced.cap), 0)::bigint as swapped
      from picks as p
      left join replaced on replaced.role = p.role and replaced.fraction = p.fraction
        and replaced.option_id = p."optionId" and replaced.portion = p.portion
      group by p.role, p."optionId", p.portion
    ), shared as (
      -- A portion is charged once at its own price while any half that chose it neither gets it from the
      -- base recipe nor swaps it; between an ingredient and the same extra on the other half, the extra pays.
      select m.*, m.is_paid and not (m.role = 'ingredients' and coalesce(twin.is_paid, false)) as pays,
        case when m.is_paid or coalesce(twin.is_paid, false) then 0::bigint else m.swapped end as swap_amount
      from merged as m
      left join merged as twin on twin.option_id = m.option_id and twin.portion = m.portion and twin.role <> m.role
    ), ranked as (
      select m.*,
      -- Free slots are only taken by portions that still have something to pay.
      pg_catalog.row_number() over (
        partition by m.role, m.pays, m.slotless
        order by m.price, m.group_id collate "C", m.option_id collate "C", m.portion
      ) as quota_rn,
      pg_catalog.row_number() over (
        partition by m.role, m.group_id, m.pays, m.slotless
        order by m.price, m.option_id collate "C", m.portion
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
    ), settled as (
      select d.*, (d.took_slot or not d.pays) and d.swap_amount = 0 as portion_free,
        case when d.pays and not d.took_slot then d.price else d.swap_amount end as portion_amount
      from decided as d
    ), per_half as (
      select p.role, p."optionId" as option_id, p.fraction, pg_catalog.count(*) as portions
      from picks as p
      group by p.role, p."optionId", p.fraction
    ), chosen_portions as (
      select h.role, h.option_id, pg_catalog.array_agg(h.fraction order by h.fraction) as fractions,
        pg_catalog.array_agg(h.portions order by h.fraction) as quantities, pg_catalog.max(h.portions) as most
      from per_half as h
      group by h.role, h.option_id
    ), charged as (
      -- One entry per option and role: it adds up what each of its portions costs.
      select s.role_ord, pg_catalog.row_number() over (
          partition by s.role_ord
          order by case when s.role_ord = 1 then s.price else 0 end,
            (case when s.role_ord = 1 then s.group_id else '' end) collate "C", s.option_id collate "C"
        ) as rn,
        s.option_id, s.group_id, s.name, s.role_name, pg_catalog.to_jsonb(c.fractions) as fractions,
        case when c.most > 1 then pg_catalog.to_jsonb(c.quantities) end as quantities,
        pg_catalog.bool_and(s.portion_free) as is_free, pg_catalog.sum(s.portion_amount)::bigint as amount
      from settled as s
      join chosen_portions as c on c.role = s.role and c.option_id = s.option_id
      group by s.role_ord, s.option_id, s.group_id, s.name, s.role_name, s.price, c.fractions, c.quantities, c.most
      union all
      -- The other half's own recipe: whatever the base half does not bring, at its full price.
      select 3, pg_catalog.row_number() over (order by r."optionId" collate "C"), r."optionId", r."groupId", r.name, 'recipe',
        pg_catalog.jsonb_build_array(r.fraction), null::jsonb, false, r."priceMinor"
      from recipe_rows as r
      where not whole_pizza and not r.removed and r.fraction <> candidate.fraction
        and not (candidate_brings ? (r."optionId" || ':1'))
    )
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'optionId', c.option_id, 'groupId', c.group_id, 'name', c.name, 'role', c.role_name,
        'fractions', c.fractions, 'free', c.is_free,
        'amount', pg_catalog.jsonb_build_object('amountMinor', c.amount, 'currency', currency)
      ) || case when c.quantities is null then '{}'::jsonb else pg_catalog.jsonb_build_object('quantities', c.quantities) end
        order by c.role_ord, c.rn), '[]'::jsonb),
      -- One entry per free portion.
      (select coalesce(pg_catalog.jsonb_agg(s.option_id
          order by s.price, s.group_id collate "C", s.option_id collate "C", s.portion), '[]'::jsonb)
        from settled as s where s.took_slot),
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

CREATE OR REPLACE FUNCTION app_private.confirm_capture_draft_v3(p_actor_id uuid, p_command jsonb, p_order jsonb, p_order_audits jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  restaurant uuid; branch uuid; capture uuid; requested_order_id uuid; member uuid;
  expected bigint; fingerprint text; catalog uuid; catalog_currency text;
  stored app.capture_command_events%rowtype;
  repeat_plan app.capture_repeat_order_plans%rowtype;
  stored_quote app.capture_delivery_quotes%rowtype;
  stored_intent app.capture_payment_intents%rowtype;
  current_fulfillment_snapshot uuid; current_channel text;
  fulfillment_change_version bigint; plan_change_version bigint;
  frozen_quote jsonb; frozen_intent jsonb;
  old_result jsonb; mutation_result jsonb; result_record jsonb; base_order jsonb;
  line_record record; item jsonb; expected_snapshot jsonb; expected_modifiers jsonb; expected_note jsonb;
  product app.menu_products%rowtype; line_variant_id uuid; variant_record app.menu_product_variants%rowtype;
  line_index bigint; item_count integer; write_status text;
  line_fraction jsonb; fraction_group_ids uuid[]; fraction_modifiers jsonb; fraction_breakdown jsonb;
  fraction_price bigint; slot_price bigint; slot_index integer; slot_value jsonb; fraction_name text;
  flavor_option app.menu_modifier_options%rowtype; extra_option app.menu_modifier_options%rowtype;
  extra_text text; label_text text;
  fr_enabled boolean; fr_flavor_group uuid; fr_extra_group uuid; fr_labels text[]; fr_locked uuid[]; fr_base bigint;
  line_pizza jsonb; pizza_input jsonb; pizza_result jsonb; pizza_modifiers jsonb; effective_groups jsonb;
  v_manual_fee app.capture_delivery_manual_fees%rowtype;
  v_effective_fee bigint;
  v_settlement_id uuid;
  v_settlement_outside boolean;
begin
  if p_actor_id is null
    or not app_private.jsonb_has_exact_keys(p_command,array[
      'schemaVersion','scope','captureDraftId','expectedVersion','eventId','idempotencyKey','deviceId','occurredAt',
      'attentionLeaseId','orderId','shiftId','tableId','currency','timeZone'
    ])
    or not app_private.jsonb_has_exact_keys(p_command->'scope',array['restaurantId','branchId'])
    or p_command->'schemaVersion' is distinct from '2'::jsonb
    or not coalesce(p_command->>'expectedVersion' ~ '^[1-9][0-9]*$',false)
    or not coalesce(p_command->>'idempotencyKey' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',false)
    or not coalesce(p_command->>'currency' ~ '^[A-Z]{3}$',false)
    or pg_catalog.char_length(p_command->>'timeZone') not between 1 and 100
    or (p_order is null) is distinct from (p_order_audits is null)
  then return pg_catalog.jsonb_build_object('status','rejected'); end if;

  begin
    restaurant := (p_command#>>'{scope,restaurantId}')::uuid;
    branch := (p_command#>>'{scope,branchId}')::uuid;
    capture := (p_command->>'captureDraftId')::uuid;
    requested_order_id := (p_command->>'orderId')::uuid;
    expected := (p_command->>'expectedVersion')::bigint;
  exception when invalid_text_representation or numeric_value_out_of_range then
    return pg_catalog.jsonb_build_object('status','rejected');
  end;
  if restaurant is null or branch is null or capture is null or requested_order_id is null
    or expected not between 1 and 9007199254740990
    or p_command#>>'{scope,restaurantId}' is distinct from restaurant::text
    or p_command#>>'{scope,branchId}' is distinct from branch::text
  then return pg_catalog.jsonb_build_object('status','rejected'); end if;

  select membership.id into member
  from app.memberships membership
  join app.branches b on b.id=membership.branch_id and b.restaurant_id=membership.restaurant_id
  join app.restaurants r on r.id=membership.restaurant_id
  join app.membership_role_grants grant_record on grant_record.membership_id=membership.id
  where membership.user_id=p_actor_id and membership.restaurant_id=restaurant and membership.branch_id=branch
    and membership.revoked_at is null and b.disabled_at is null and r.disabled_at is null
    and grant_record.revoked_at is null
    and grant_record.role_code in ('owner','admin','manager','supervisor','cashier','waiter')
  order by grant_record.role_code limit 1 for share of membership,b,r,grant_record;
  if member is null then return pg_catalog.jsonb_build_object('status','denied'); end if;

  fingerprint := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    'capture.confirmed.v3:'||p_command::text||':'||p_actor_id::text
  ,'UTF8'
  )),'hex');
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'capture-command:'||p_actor_id::text||':'||restaurant::text||':'||branch::text||':'||(p_command->>'idempotencyKey'),0
  ));
  select * into stored from app.capture_command_events
  where actor_id=p_actor_id and restaurant_id=restaurant and branch_id=branch
    and idempotency_key=p_command->>'idempotencyKey';
  if found then
    if stored.operation<>'capture.confirmed' or stored.command_fingerprint<>fingerprint
      or stored.capture_draft_id<>capture or stored.expected_version<>expected
      or stored.result_capture#>>'{detail,confirmedOrderId}' is distinct from requested_order_id::text
      or not exists (
        select 1 from app.orders confirmed
        join app.order_operational_shifts shift_link on shift_link.restaurant_id=confirmed.restaurant_id
          and shift_link.branch_id=confirmed.branch_id and shift_link.order_id=confirmed.id
        join app.order_fulfillment_snapshots frozen on frozen.restaurant_id=confirmed.restaurant_id
          and frozen.branch_id=confirmed.branch_id and frozen.order_id=confirmed.id
          and frozen.capture_draft_id=capture
        where confirmed.restaurant_id=restaurant and confirmed.branch_id=branch and confirmed.id=requested_order_id
          and shift_link.shift_id=(p_command->>'shiftId')::uuid
      )
    then return pg_catalog.jsonb_build_object('status','conflict'); end if;
    return pg_catalog.jsonb_build_object('status','replayed','record',stored.result_capture);
  end if;
  if p_order is null then return pg_catalog.jsonb_build_object('status','pending'); end if;

  -- H23: deliveryCharge is an optional key here, exactly like tableId -- the codec omits it
  -- entirely when null (same optional-key convention as orderDiscount/tip) rather than always
  -- writing an explicit null, because persist_order_mutation's later item-add/state-change
  -- mutations require the persisted aggregate outside items/status to stay byte-for-byte
  -- identical; always re-adding the key here would break that equality against every order
  -- persisted without it (every non-delivery order, and every order confirmed before H13).
  if pg_catalog.jsonb_typeof(p_order)<>'object' or pg_catalog.jsonb_typeof(p_order_audits)<>'array'
    or not (
      app_private.jsonb_has_exact_keys(p_order,array[
        'schemaVersion','orderId','restaurantId','branchId','channel','currency','timeZone','status','items'
      ])
      or app_private.jsonb_has_exact_keys(p_order,array[
        'schemaVersion','orderId','restaurantId','branchId','channel','currency','timeZone','status','items','deliveryCharge'
      ])
      or app_private.jsonb_has_exact_keys(p_order,array[
        'schemaVersion','orderId','restaurantId','branchId','channel','tableId','currency','timeZone','status','items'
      ])
      or app_private.jsonb_has_exact_keys(p_order,array[
        'schemaVersion','orderId','restaurantId','branchId','channel','tableId','currency','timeZone','status','items','deliveryCharge'
      ])
    )
    or p_order->>'schemaVersion'<>'1'
    or p_order->>'restaurantId' is distinct from restaurant::text
    or p_order->>'branchId' is distinct from branch::text
    or p_order->>'orderId' is distinct from requested_order_id::text
    or p_order->>'currency' is distinct from p_command->>'currency'
    or p_order->>'timeZone' is distinct from p_command->>'timeZone'
    or p_order->>'status'<>'draft'
    or pg_catalog.jsonb_typeof(p_order->'items')<>'array'
  then return pg_catalog.jsonb_build_object('status','rejected'); end if;

  item_count := pg_catalog.jsonb_array_length(p_order->'items');
  if pg_catalog.jsonb_array_length(p_order_audits)<>item_count+1
    or p_order_audits->0->>'operation'<>'order.created'
  then return pg_catalog.jsonb_build_object('status','rejected'); end if;

  select * into repeat_plan from app.capture_repeat_order_plans plan
  where plan.restaurant_id=restaurant and plan.branch_id=branch and plan.capture_draft_id=capture for update;

  if not found then
    if item_count<>0 then return pg_catalog.jsonb_build_object('status','conflict'); end if;
  else
    if (repeat_plan.plan_kind='repeat' and repeat_plan.applied_capture_version<>expected)
      or (repeat_plan.plan_kind='repeat' and repeat_plan.customer_id::text is distinct from repeat_plan.selection_plan->>'customerId')
      or pg_catalog.jsonb_array_length(repeat_plan.selection_plan->'lines')<>item_count
    then return pg_catalog.jsonb_build_object('status','conflict'); end if;

    select head.catalog_id,catalog_record.currency into catalog,catalog_currency
    from app.menu_catalog_heads head
    join app.menu_catalogs catalog_record on catalog_record.restaurant_id=head.restaurant_id
      and catalog_record.id=head.catalog_id and catalog_record.version=head.version
    where head.restaurant_id=restaurant for share of head,catalog_record;
    if not found or catalog_currency is distinct from p_command->>'currency' then
      return pg_catalog.jsonb_build_object('status','conflict');
    end if;

    for line_record in
      select line.value, line.ordinality
      from pg_catalog.jsonb_array_elements(repeat_plan.selection_plan->'lines') with ordinality line(value,ordinality)
      order by line.ordinality
    loop
      begin
        select product_record.* into product
        from app.menu_products product_record
        join app.menu_categories category on category.restaurant_id=product_record.restaurant_id
          and category.catalog_id=product_record.catalog_id and category.id=product_record.category_id
        where product_record.restaurant_id=restaurant and product_record.catalog_id=catalog
          and product_record.id=(line_record.value->>'productId')::uuid
          and product_record.active and category.active;
      exception when invalid_text_representation then
        return pg_catalog.jsonb_build_object('status','conflict');
      end;
      if not found then return pg_catalog.jsonb_build_object('status','conflict'); end if;

      -- Catalog sizes: a sized product must name one active variant of this exact catalog release;
      -- a variant on a product without it, an inactive one, or a missing one on a sized product is
      -- a conflict. The frozen unit price below always comes from this catalog row, never the client.
      line_variant_id := null;
      variant_record := null;
      if pg_catalog.jsonb_typeof(line_record.value->'variantId')='string' then
        begin
          line_variant_id := (line_record.value->>'variantId')::uuid;
        exception when invalid_text_representation then
          return pg_catalog.jsonb_build_object('status','conflict');
        end;
        select variant_row.* into variant_record from app.menu_product_variants variant_row
        where variant_row.restaurant_id=restaurant and variant_row.catalog_id=catalog
          and variant_row.product_id=product.id and variant_row.id=line_variant_id and variant_row.active;
        if not found then return pg_catalog.jsonb_build_object('status','conflict'); end if;
      elsif exists (
        select 1 from app.menu_product_variants variant_row
        where variant_row.restaurant_id=restaurant and variant_row.catalog_id=catalog
          and variant_row.product_id=product.id and variant_row.active
      ) then return pg_catalog.jsonb_build_object('status','conflict');
      end if;

      -- Half-and-half: only a product with fractions enabled may be split. The setup is the
      -- product's own when it has one (any size, or no size), otherwise the legacy one of the chosen
      -- size. Its flavor and ingredient groups are priced by the fraction rules below and must
      -- arrive with empty selections.
      line_fraction := null;
      fraction_group_ids := '{}'::uuid[];
      if line_record.value ? 'fraction' then
        line_fraction := line_record.value->'fraction';
        if product.fraction_enabled or product.fraction_flavor_group_id is not null
          or product.fraction_extra_group_id is not null
          or pg_catalog.cardinality(product.fraction_excludable_ingredient_ids)>0
          or pg_catalog.cardinality(product.fraction_locked_ingredient_option_ids)>0
        then
          fr_enabled := product.fraction_enabled;
          fr_flavor_group := product.fraction_flavor_group_id;
          fr_extra_group := product.fraction_extra_group_id;
          fr_labels := product.fraction_excludable_ingredient_ids;
          fr_locked := product.fraction_locked_ingredient_option_ids;
        else
          fr_enabled := coalesce(variant_record.fraction_enabled,false);
          fr_flavor_group := variant_record.fraction_flavor_group_id;
          fr_extra_group := variant_record.fraction_extra_group_id;
          fr_labels := coalesce(variant_record.fraction_excludable_ingredient_ids,'{}'::text[]);
          fr_locked := coalesce(variant_record.fraction_locked_ingredient_option_ids,'{}'::uuid[]);
        end if;
        -- Base price of a half: the size price, or the product price without sizes.
        fr_base := coalesce(variant_record.unit_price_minor,product.unit_price_minor);
        if not fr_enabled or fr_flavor_group is null
          or not app_private.jsonb_has_exact_keys(line_fraction,array['geometry','slots'])
          or line_fraction->>'geometry' is distinct from 'halves'
          or pg_catalog.jsonb_typeof(line_fraction->'slots') is distinct from 'array'
          or pg_catalog.jsonb_array_length(line_fraction->'slots')<>2
          or (line_fraction->'slots'->0->'flavorOptionId'='null'::jsonb
            and line_fraction->'slots'->1->'flavorOptionId'='null'::jsonb)
        then return pg_catalog.jsonb_build_object('status','conflict'); end if;
        fraction_group_ids := pg_catalog.array_remove(array[fr_flavor_group,fr_extra_group],null);
      end if;

      -- Pizza V2 (plan schemaVersion 2): priced by the versioned halves rule from the catalog release.
      -- The line names half-a's product and size; the base groups of that product and the groups holding
      -- its extra options are priced by the rule and must arrive with empty selections, exactly like the
      -- legacy fraction groups.
      line_pizza := null;
      pizza_modifiers := '[]'::jsonb;
      if line_record.value ? 'pizza' then
        if line_record.value ? 'fraction' or product.pizza_mode is null
        then return pg_catalog.jsonb_build_object('status','conflict'); end if;
        line_pizza := line_record.value->'pizza';
        if line_pizza->>'ruleVersion' = 'pizza-halves-v1' then
          return pg_catalog.jsonb_build_object('status','conflict','reason','rule_version_legacy');
        elsif line_pizza->>'ruleVersion' is distinct from 'pizza-halves-v2' then
          return pg_catalog.jsonb_build_object('status','conflict','reason','rule_version_unknown');
        end if;
        fraction_group_ids := pg_catalog.array_remove(product.base_group_ids || product.order_choice_group_ids || coalesce((
          select pg_catalog.array_agg(distinct pizza_extra_option.group_id)
          from app.menu_modifier_options pizza_extra_option
          where pizza_extra_option.restaurant_id=restaurant and pizza_extra_option.catalog_id=catalog
            and pizza_extra_option.id = any (product.extra_option_ids)
        ), '{}'::uuid[]), null);
        pizza_input := app_private.build_pizza_halves_input_v2(restaurant,catalog,catalog_currency,line_record.value);
        if pizza_input is null then return pg_catalog.jsonb_build_object('status','conflict'); end if;
        if not app_private.pizza_quantities_valid(restaurant,catalog,line_record.value)
        then return pg_catalog.jsonb_build_object('status','conflict','reason','pizza_quantity_invalid'); end if;
        pizza_result := app_private.pizza_halves_price_v2(pizza_input);
        if pizza_result ? 'issues' then
          return pg_catalog.jsonb_build_object('status','conflict','reason',pizza_result->'issues'->0->>'code');
        end if;
        -- Every charge (free ones at zero) and every removal becomes a frozen modifier; the line total is
        -- the base price plus these amounts, which equals the rule's total. An amount already adds up every
        -- portion of its option (some may be free), so more than one portion is told in the name.
        select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'modifierId','pizza-'||(charge.value->>'role')||':'
            ||(case when pg_catalog.jsonb_array_length(charge.value->'fractions')=2 then 'both'
               else charge.value->'fractions'->>0 end)||':'||(charge.value->>'optionId'),
          'name',(charge.value->>'name')||case when charge.value ? 'quantities' then ' x'||(
            select pg_catalog.max(portion.value::integer)::text
            from pg_catalog.jsonb_array_elements_text(charge.value->'quantities') portion(value)
          ) else '' end,
          'groupId',case charge.value->>'role' when 'ingredient' then 'pizza-ingredient' else 'pizza-extra' end,
          'groupName',(charge.value->>'role')||':'
            ||(case when pg_catalog.jsonb_array_length(charge.value->'fractions')=2 then 'both'
               else charge.value->'fractions'->>0 end),
          'groupCatalogVersion',catalog::text,
          'unitPrice',charge.value->'amount',
          'quantity',1
        ) order by charge.ordinality),'[]'::jsonb) into pizza_modifiers
        from pg_catalog.jsonb_array_elements(pizza_result->'charges') with ordinality charge(value,ordinality);
        pizza_modifiers := pizza_modifiers||coalesce((
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'modifierId','exclude:'||(pizza_half.value->>'fraction')||':'||removed.value,
            'name','Sin '||removed_option.name,
            'groupId','fraction-exclusion','groupName','exclude:'||(pizza_half.value->>'fraction'),
            'groupCatalogVersion',catalog::text,
            'unitPrice',pg_catalog.jsonb_build_object('amountMinor',0,'currency',catalog_currency),
            'quantity',1
          ) order by pizza_half.ordinality,removed.ordinality)
          from pg_catalog.jsonb_array_elements(pizza_result->'halves') with ordinality pizza_half(value,ordinality)
          cross join lateral pg_catalog.jsonb_array_elements_text(pizza_half.value->'removedIngredientOptionIds')
            with ordinality removed(value,ordinality)
          join app.menu_products removed_product on removed_product.restaurant_id=restaurant
            and removed_product.catalog_id=catalog and removed_product.id=(pizza_half.value->>'productId')::uuid
          join app.menu_modifier_options removed_option on removed_option.restaurant_id=restaurant
            and removed_option.catalog_id=catalog and removed_option.group_id = any (removed_product.base_group_ids)
            and removed_option.id=removed.value::uuid
        ),'[]'::jsonb);
      end if;

      select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'groupId', effective.group_id::text,
        'groupOrder', effective.group_order,
        'freeQuantity', effective.free_quantity,
        'isPackageGroup', effective.is_package_group
      ) order by effective.group_order), '[]'::jsonb)
      into effective_groups
      from app_private.capture_line_effective_groups(restaurant, catalog, product.id, line_record.value->'modifierGroups') effective;
      -- Effective groups: the product's own assigned groups plus the groups configured on the
      -- component products selected through its package slots. Inactive assigned groups fail closed;
      -- optional groups may be omitted, while every required group (min > 0) must be present.
      if exists (
        select 1
        from pg_catalog.jsonb_array_elements(effective_groups) eg(value)
        join app.menu_modifier_groups catalog_group on catalog_group.restaurant_id=restaurant
          and catalog_group.catalog_id=catalog
          and catalog_group.id=(eg.value->>'groupId')::uuid
        where not (catalog_group.id = any(fraction_group_ids))
          and (
            not catalog_group.active
            or (
              catalog_group.minimum_quantity > 0
              and not exists (
                select 1 from pg_catalog.jsonb_array_elements(line_record.value->'modifierGroups') requested_group(value)
                where requested_group.value->>'groupId' = catalog_group.id::text
              )
            )
          )
      ) or exists (
        select 1 from pg_catalog.jsonb_array_elements(line_record.value->'modifierGroups') requested_group(value)
        where (
          (requested_group.value->>'groupId')::uuid = any(fraction_group_ids)
          and pg_catalog.jsonb_array_length(requested_group.value->'selections') <> 0
        ) or (
          not ((requested_group.value->>'groupId')::uuid = any(fraction_group_ids))
          and not exists (
            select 1 from pg_catalog.jsonb_array_elements(effective_groups) eg(value)
            where eg.value->>'groupId' = requested_group.value->>'groupId'
          )
        )
      ) or exists (
        select 1
        from pg_catalog.jsonb_array_elements(line_record.value->'modifierGroups') requested_group(value)
        join app.menu_modifier_groups catalog_group on catalog_group.restaurant_id=restaurant
          and catalog_group.catalog_id=catalog
          and catalog_group.id=(requested_group.value->>'groupId')::uuid
        where not (catalog_group.id = any(fraction_group_ids))
          and (not catalog_group.active
            or (select coalesce(pg_catalog.sum((selection.value->>'quantity')::integer),0)
                from pg_catalog.jsonb_array_elements(requested_group.value->'selections') selection(value))
              not between catalog_group.minimum_quantity and (case when catalog_group.maximum_quantity = 0 then 2147483647 else catalog_group.maximum_quantity end))
      ) or exists (
        select 1 from pg_catalog.jsonb_array_elements(line_record.value->'modifierGroups') requested_group(value)
        cross join lateral pg_catalog.jsonb_array_elements(requested_group.value->'selections') selection(value)
        left join app.menu_modifier_options option_record on option_record.restaurant_id=restaurant
          and option_record.catalog_id=catalog and option_record.group_id=(requested_group.value->>'groupId')::uuid
          and option_record.id=(selection.value->>'optionId')::uuid
        where option_record.id is null or not option_record.active
          or (option_record.maximum_quantity is not null
            and (selection.value->>'quantity')::integer>option_record.maximum_quantity)
      ) then return pg_catalog.jsonb_build_object('status','conflict'); end if;

      with requested as (
        select (eg.value->>'groupOrder')::integer as group_order,
          catalog_group.id as group_id, catalog_group.name as group_name,
          option_record.id as option_id, option_record.name as option_name,
          option_record.unit_price_minor as option_price,
          option_record.always_charged,
          (selection.value->>'quantity')::integer as quantity
        from pg_catalog.jsonb_array_elements(line_record.value->'modifierGroups') requested_group(value)
        cross join lateral pg_catalog.jsonb_array_elements(requested_group.value->'selections') selection(value)
        join pg_catalog.jsonb_array_elements(effective_groups) eg(value)
          on eg.value->>'groupId' = requested_group.value->>'groupId'
        join app.menu_modifier_groups catalog_group on catalog_group.restaurant_id=restaurant
          and catalog_group.catalog_id=catalog
          and catalog_group.id=(requested_group.value->>'groupId')::uuid
        join app.menu_modifier_options option_record on option_record.restaurant_id=restaurant
          and option_record.catalog_id=catalog
          and option_record.group_id=catalog_group.id
          and option_record.id=(selection.value->>'optionId')::uuid
        where not (catalog_group.id = any(fraction_group_ids))
      ),
      quotas as (
        select (eg.value->>'groupId')::uuid as group_id,
          (eg.value->>'freeQuantity')::integer as free_quantity
        from pg_catalog.jsonb_array_elements(effective_groups) eg(value)
      ),
      ranked as (
        -- An always charged option neither receives nor uses the group's free quota.
        select requested.*,
          case when requested.always_charged then 0 else coalesce(quotas.free_quantity, 0) end as free_quantity,
          coalesce(pg_catalog.sum(case when requested.always_charged then 0 else requested.quantity end) over (
            partition by requested.group_id
            order by requested.option_price, requested.option_id::text collate "C"
            rows between unbounded preceding and 1 preceding
          ), 0) as prior_quantity
        from requested
        left join quotas on quotas.group_id = requested.group_id
      ),
      split as (
        select ranked.*,
          greatest(0, least(ranked.quantity, ranked.free_quantity - ranked.prior_quantity)) as free_quantity_used
        from ranked
      ),
      parts as (
        select split.group_order, split.group_id, split.group_name, split.option_id, split.option_name,
          0 as part_order,
          case when split.option_price = 0 then split.quantity
            when split.free_quantity_used > 0 then split.free_quantity_used
            else split.quantity - split.free_quantity_used end as part_quantity,
          case when split.option_price = 0 or split.free_quantity_used > 0 then 0 else split.option_price end as part_price
        from split
        where split.option_price = 0 or split.free_quantity_used > 0
        union all
        select split.group_order, split.group_id, split.group_name, split.option_id, split.option_name,
          1 as part_order,
          split.quantity - split.free_quantity_used,
          split.option_price
        from split
        where split.option_price > 0 and split.quantity > split.free_quantity_used
      )
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'modifierId', parts.option_id::text,
        'name', parts.option_name,
        'groupId', parts.group_id::text,
        'groupName', parts.group_name,
        'groupCatalogVersion', catalog::text,
        'unitPrice', pg_catalog.jsonb_build_object('amountMinor', parts.part_price, 'currency', catalog_currency),
        'quantity', parts.part_quantity
      ) order by parts.group_order, parts.group_id, parts.option_id::text collate "C", parts.part_order), '[]'::jsonb)
      into expected_modifiers
      from parts;

      fraction_modifiers := '[]'::jsonb;
      fraction_breakdown := '[]'::jsonb;
      fraction_price := 0;
      if line_fraction is not null then
        begin
          for slot_index in 0..1 loop
            slot_value := line_fraction->'slots'->slot_index;
            fraction_name := case slot_index when 0 then 'half-a' else 'half-b' end;
            if not app_private.jsonb_has_exact_keys(slot_value,array['fraction','flavorOptionId','extraOptionIds','excludedIngredientIds'])
              or slot_value->>'fraction' is distinct from fraction_name
              or pg_catalog.jsonb_typeof(slot_value->'extraOptionIds') is distinct from 'array'
              or pg_catalog.jsonb_typeof(slot_value->'excludedIngredientIds') is distinct from 'array'
              or pg_catalog.jsonb_array_length(slot_value->'extraOptionIds')>5
              or (pg_catalog.jsonb_array_length(slot_value->'extraOptionIds')>0 and fr_extra_group is null)
              or (slot_value->'flavorOptionId'='null'::jsonb and fr_extra_group is null)
              or (select pg_catalog.count(distinct extra_value.value)<>pg_catalog.count(*)
                  from pg_catalog.jsonb_array_elements_text(slot_value->'extraOptionIds') extra_value(value))
              or (select pg_catalog.count(distinct label_value.value)<>pg_catalog.count(*)
                  from pg_catalog.jsonb_array_elements_text(slot_value->'excludedIngredientIds') label_value(value))
            then return pg_catalog.jsonb_build_object('status','conflict'); end if;

            if slot_value->'flavorOptionId'='null'::jsonb then
              -- A half built ingredient by ingredient costs the base price and is frozen without a flavor.
              slot_price := fr_base;
              fraction_price := greatest(fraction_price,slot_price);
              fraction_breakdown := fraction_breakdown||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
                'fraction',fraction_name,'flavorOptionId','custom',
                'flavorName','Armada','amountMinor',slot_price
              ));
            else
              select option_record.* into flavor_option
              from app.menu_modifier_options option_record
              join app.menu_modifier_groups option_group on option_group.restaurant_id=option_record.restaurant_id
                and option_group.catalog_id=option_record.catalog_id and option_group.id=option_record.group_id
              where option_record.restaurant_id=restaurant and option_record.catalog_id=catalog
                and option_record.group_id=fr_flavor_group
                and option_record.id=(slot_value->>'flavorOptionId')::uuid
                and option_record.active and option_group.active;
              if not found then return pg_catalog.jsonb_build_object('status','conflict'); end if;
              -- A flavor priced at zero takes the base price; the greater half sets the unit price.
              slot_price := case when flavor_option.unit_price_minor=0 then fr_base
                else flavor_option.unit_price_minor end;
              fraction_price := greatest(fraction_price,slot_price);
              fraction_breakdown := fraction_breakdown||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
                'fraction',fraction_name,'flavorOptionId',flavor_option.id::text,
                'flavorName',flavor_option.name,'amountMinor',slot_price
              ));
            end if;

            for extra_text in
              select extra_value.value from pg_catalog.jsonb_array_elements_text(slot_value->'extraOptionIds')
                with ordinality extra_value(value,ordinality) order by extra_value.ordinality
            loop
              select option_record.* into extra_option
              from app.menu_modifier_options option_record
              join app.menu_modifier_groups option_group on option_group.restaurant_id=option_record.restaurant_id
                and option_group.catalog_id=option_record.catalog_id and option_group.id=option_record.group_id
              where option_record.restaurant_id=restaurant and option_record.catalog_id=catalog
                and option_record.group_id=fr_extra_group
                and option_record.id=extra_text::uuid
                and option_record.active and option_group.active;
              if not found then return pg_catalog.jsonb_build_object('status','conflict'); end if;
              -- A half carries half the extra's price, rounded up to the minor unit.
              fraction_modifiers := fraction_modifiers||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
                'modifierId','extra:'||fraction_name||':'||extra_option.id::text,
                'name',extra_option.name,'groupId','fraction-extra','groupName','extra:'||fraction_name,
                'groupCatalogVersion',catalog::text,
                'unitPrice',pg_catalog.jsonb_build_object(
                  'amountMinor',(extra_option.unit_price_minor+1)/2,'currency',catalog_currency
                ),
                'quantity',1
              ));
            end loop;

            for label_text in
              select label_value.value from pg_catalog.jsonb_array_elements_text(slot_value->'excludedIngredientIds')
                with ordinality label_value(value,ordinality) order by label_value.ordinality
            loop
              if label_text ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
                select * into extra_option
                from app.menu_modifier_options
                where restaurant_id = restaurant and catalog_id = catalog
                  and group_id = fr_extra_group and id = label_text::uuid
                  and active;
                if not found or (label_text::uuid = any(fr_locked)) then
                  return pg_catalog.jsonb_build_object('status','conflict');
                end if;
                fraction_modifiers := fraction_modifiers||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
                  'modifierId','exclude:'||fraction_name||':'||label_text,
                  'name','Sin '||extra_option.name,'groupId','fraction-exclusion','groupName','exclude:'||fraction_name,
                  'groupCatalogVersion',catalog::text,
                  'unitPrice',pg_catalog.jsonb_build_object('amountMinor',0,'currency',catalog_currency),
                  'quantity',1
                ));
              else
                if not (label_text = any(fr_labels))
                then return pg_catalog.jsonb_build_object('status','conflict'); end if;
                fraction_modifiers := fraction_modifiers||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
                  'modifierId','exclude:'||fraction_name||':'||label_text,
                  'name','Sin '||label_text,'groupId','fraction-exclusion','groupName','exclude:'||fraction_name,
                  'groupCatalogVersion',catalog::text,
                  'unitPrice',pg_catalog.jsonb_build_object('amountMinor',0,'currency',catalog_currency),
                  'quantity',1
                ));
              end if;
            end loop;
          end loop;
        exception when invalid_text_representation or invalid_parameter_value then
          return pg_catalog.jsonb_build_object('status','conflict');
        end;
      end if;

      expected_snapshot := pg_catalog.jsonb_build_object(
        'catalogVersion',catalog::text,'productId',product.id::text,'name',product.name,
        'stationId',product.station_id,'unit',product.unit,
        'unitPrice',pg_catalog.jsonb_build_object(
          'amountMinor',case when line_pizza is not null then (pizza_result#>>'{basePrice,amountMinor}')::bigint
            when line_fraction is not null then fraction_price
            else coalesce(variant_record.unit_price_minor,product.unit_price_minor) end,
          'currency',catalog_currency
        ),
        'modifiers',expected_modifiers||fraction_modifiers||pizza_modifiers
      );
      if line_fraction is not null then
        expected_snapshot := expected_snapshot||pg_catalog.jsonb_build_object(
          'geometry','halves','fractionBreakdown',fraction_breakdown
        );
      end if;
      if line_pizza is not null then
        expected_snapshot := expected_snapshot||pg_catalog.jsonb_build_object(
          'geometry','halves','pizzaHalves',pizza_result
        );
      end if;
      if coalesce(variant_record.sku,product.sku) is not null then
        expected_snapshot := expected_snapshot||pg_catalog.jsonb_build_object('sku',coalesce(variant_record.sku,product.sku));
      end if;
      if variant_record.id is not null then
        expected_snapshot := expected_snapshot||pg_catalog.jsonb_build_object(
          'variantId',variant_record.id::text,'variantName',variant_record.name
        );
      end if;
      if product.tax_id is not null then
        expected_snapshot := expected_snapshot||pg_catalog.jsonb_build_object('tax',pg_catalog.jsonb_build_object(
          'taxId',product.tax_id,'name',product.tax_name,'taxRuleVersion',product.tax_rule_version,
          'rate',pg_catalog.jsonb_build_object(
            'numerator',product.tax_rate_numerator::text,'denominator',product.tax_rate_denominator::text
          ),'inclusion',product.tax_inclusion
        ));
      end if;

      if line_record.value ? 'note' then
        expected_note := line_record.value->'note';
      else
        expected_note := 'null'::jsonb;
      end if;

      item := p_order#>array['items',(line_record.ordinality-1)::text];
      if item is null
        or not app_private.jsonb_has_exact_keys(item,array[
          'orderItemId','snapshot','quantity','restaurantId','branchId','status','note'
        ])
        or not coalesce(item->>'orderItemId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',false)
        or item->>'quantity' is distinct from line_record.value->>'quantity'
        or item->>'restaurantId' is distinct from restaurant::text
        or item->>'branchId' is distinct from branch::text
        or item->>'status'<>'pending'
        or item->'snapshot' is distinct from expected_snapshot
        or item->'note' is distinct from expected_note
      then return pg_catalog.jsonb_build_object('status','conflict'); end if;
    end loop;
  end if;

  -- Freeze the delivery quote and payment intent, if any.
  select fulfillment_snapshot_id, fulfillment_channel into current_fulfillment_snapshot, current_channel
  from app.capture_drafts
  where restaurant_id=restaurant and branch_id=branch and id=capture for share;

  select * into stored_quote from app.capture_delivery_quotes
  where restaurant_id=restaurant and branch_id=branch and capture_draft_id=capture for share;
  -- Defense in depth: clear_capture_delivery_quote_for_channel already deletes this row the
  -- instant fulfillment_snapshot_id changes, so this should never actually find a mismatch; it
  -- exists purely to fail closed rather than freeze an inconsistent quote/address pairing.
  if found and stored_quote.quote->>'addressSnapshotRef' is distinct from current_fulfillment_snapshot::text then
    return pg_catalog.jsonb_build_object('status','conflict','reason','delivery_quote_stale');
  end if;
  frozen_quote := case when found then stored_quote.quote else null end;

  -- K0-B: delivery always requires a linked customer before confirmation.
  if current_channel = 'delivery' and not exists (
    select 1 from app.capture_drafts
    where restaurant_id=restaurant and branch_id=branch and id=capture and customer_id is not null
  ) then
    return pg_catalog.jsonb_build_object('status','conflict','reason','delivery_customer_required');
  end if;

  -- H10: a delivery capture can never confirm without a live, coverage-eligible quote. This is
  -- deliberately stricter than the staleness check above, which only guards against an
  -- address/snapshot mismatch; here we also require the frozen quote to still be in-date and
  -- either cover the address or carry a live supervisor manual-fee authorization. H14: expiry is
  -- judged against the server's own clock (clock_timestamp()), not the client-supplied occurredAt.
  if current_channel = 'delivery' then
    if frozen_quote is null then
      return pg_catalog.jsonb_build_object('status','conflict','reason','delivery_quote_missing');
    end if;
    if frozen_quote->>'coverageStatus' = 'not_covered' then
      if pg_catalog.jsonb_typeof(frozen_quote->'override') is distinct from 'object'
        or (frozen_quote->'override' ? 'kind' and frozen_quote#>>'{override,kind}' is distinct from 'manual_fee') then
        return pg_catalog.jsonb_build_object('status','conflict','reason','delivery_quote_not_covered');
      end if;
      select * into v_manual_fee from app.capture_delivery_manual_fees
      where restaurant_id=restaurant and branch_id=branch and capture_draft_id=capture
        and address_snapshot_ref=current_fulfillment_snapshot for share;
      if not found
        or v_manual_fee.fee_minor is distinct from (frozen_quote#>>'{override,feeMinor}')::bigint
        or v_manual_fee.reason is distinct from frozen_quote#>>'{override,reason}'
        or v_manual_fee.role_code is distinct from frozen_quote#>>'{override,role}'
        or v_manual_fee.actor_id::text is distinct from frozen_quote#>>'{override,actorId}'
        or pg_catalog.to_char(v_manual_fee.authorized_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
          is distinct from frozen_quote#>>'{override,overriddenAt}'
        or (frozen_quote->'override' ? 'eventId'
          and v_manual_fee.authorization_event_id::text is distinct from frozen_quote#>>'{override,eventId}')
        or (frozen_quote->'override' ? 'currency'
          and v_manual_fee.currency_code is distinct from frozen_quote#>>'{override,currency}')
      then
        return pg_catalog.jsonb_build_object('status','conflict','reason','delivery_manual_fee_stale');
      end if;
    elsif pg_catalog.jsonb_typeof(frozen_quote->'override')='object' then
      return pg_catalog.jsonb_build_object('status','conflict','reason','delivery_quote_override_not_authorized');
    end if;
    if (frozen_quote->>'expiresAt')::timestamptz <= clock_timestamp() then
      return pg_catalog.jsonb_build_object('status','conflict','reason','delivery_quote_expired');
    end if;
    -- H13: the Order's frozen delivery charge must be exactly the server's own frozen quote --
    -- never relaxed to "close enough", and never trusted from the client without this check. The
    -- API is expected to materialize it from this same quote, but a stale API read (the quote
    -- moved between the API's workspace read and this transaction) must surface as a conflict,
    -- not silently persist a mismatched charge.
    v_effective_fee := case when pg_catalog.jsonb_typeof(frozen_quote->'override')='object'
      then (frozen_quote#>>'{override,feeMinor}')::bigint else (frozen_quote->>'feeMinor')::bigint end;
    if p_order->'deliveryCharge' is null or pg_catalog.jsonb_typeof(p_order->'deliveryCharge')<>'object'
      or not (
        app_private.jsonb_has_exact_keys(p_order->'deliveryCharge',array['amount','quoteId'])
        or app_private.jsonb_has_exact_keys(p_order->'deliveryCharge',array['amount','quoteId','manualFee'])
      )
      or pg_catalog.jsonb_typeof(p_order#>'{deliveryCharge,amount}')<>'object'
      or not app_private.jsonb_has_exact_keys(p_order#>'{deliveryCharge,amount}',array['amountMinor','currency'])
      or (p_order#>'{deliveryCharge,amount,amountMinor}')::text::numeric is distinct from v_effective_fee::numeric
      or p_order#>>'{deliveryCharge,amount,currency}' is distinct from p_order->>'currency'
      or p_order#>>'{deliveryCharge,quoteId}' is distinct from frozen_quote->>'quoteId'
    then
      return pg_catalog.jsonb_build_object('status','conflict','reason','delivery_charge_mismatch');
    end if;
    if pg_catalog.jsonb_typeof(frozen_quote->'override')='object' then
      if p_order#>'{deliveryCharge,manualFee}' is distinct from pg_catalog.jsonb_build_object(
        'eventId', v_manual_fee.authorization_event_id::text,
        'actorId', v_manual_fee.actor_id::text,
        'role', v_manual_fee.role_code,
        'reason', v_manual_fee.reason,
        'authorizedAt', pg_catalog.to_char(v_manual_fee.authorized_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      ) then
        return pg_catalog.jsonb_build_object('status','conflict','reason','delivery_manual_fee_stale');
      end if;
    elsif p_order#>'{deliveryCharge,manualFee}' is not null
      and p_order#>'{deliveryCharge,manualFee}' <> 'null'::jsonb then
      return pg_catalog.jsonb_build_object('status','conflict','reason','delivery_manual_fee_stale');
    end if;
  -- H23: the key is optional (see the shape check above), so a non-delivery order may omit it
  -- entirely -- that must be accepted exactly like an explicit null, never rejected.
  elsif (p_order ? 'deliveryCharge') and p_order->'deliveryCharge' is distinct from 'null'::jsonb then
    return pg_catalog.jsonb_build_object('status','rejected');
  end if;

  -- Staleness is decided from the actual facts that could have invalidated the intent since it
  -- was set, not from whether ANY unrelated mutation (e.g. delivery instructions) advanced the
  -- draft's version: the selection/repeat plan's change history (H16: read from the command
  -- journal, not repeat_plan.applied_capture_version -- that row is shared by both plan kinds,
  -- but replace_capture_selection_plan DELETES it outright when the selection is cleared to zero
  -- lines, which would otherwise silently reset "the plan's version" to null/0 and hide a real,
  -- intent-invalidating change; capture.selection_replaced/capture.order_repeated are logged
  -- unconditionally, including on that clearing delete, so this is immune to it), the frozen
  -- quote's applied_capture_version, and the version at which the fulfillment/address snapshot
  -- itself last changed (capture.fulfillment_changed). A payment intent set before any of those
  -- moved on is still valid, even if the draft's overall version advanced for an unrelated
  -- reason in between.
  select max(events.result_version) into fulfillment_change_version
  from app.capture_command_events events
  where events.restaurant_id=restaurant and events.branch_id=branch and events.capture_draft_id=capture
    and events.operation='capture.fulfillment_changed';

  select max(events.result_version) into plan_change_version
  from app.capture_command_events events
  where events.restaurant_id=restaurant and events.branch_id=branch and events.capture_draft_id=capture
    and events.operation in ('capture.selection_replaced','capture.order_repeated');

  select * into stored_intent from app.capture_payment_intents
  where restaurant_id=restaurant and branch_id=branch and capture_draft_id=capture for share;
  if not found then
    frozen_intent := null;
  elsif coalesce(plan_change_version,0) > stored_intent.applied_capture_version
    or coalesce(stored_quote.applied_capture_version,0) > stored_intent.applied_capture_version
    or coalesce(fulfillment_change_version,0) > stored_intent.applied_capture_version
  then
    return pg_catalog.jsonb_build_object('status','conflict','reason','payment_intent_stale');
  else
    frozen_intent := stored_intent.intent;
  end if;

  begin
    base_order := pg_catalog.jsonb_set(p_order,'{items}','[]'::jsonb,false);
    old_result := app_private.confirm_capture_draft(p_actor_id,p_command,base_order,p_order_audits->0);
    if old_result->>'status'='denied' then
      write_status := 'denied';
      raise exception using errcode='P5100',message='CAPTURE_CONFIRMATION_ATOMIC_ABORT';
    end if;
    if old_result->>'status'<>'applied' then
      write_status := 'conflict';
      raise exception using errcode='P5100',message='CAPTURE_CONFIRMATION_ATOMIC_ABORT';
    end if;
    result_record := old_result->'record';

    if item_count>0 then
      for line_index in 1..item_count loop
        mutation_result := app_private.persist_order_mutation(
          p_actor_id,
          line_index,
          pg_catalog.jsonb_set(p_order,'{items}',(
            select pg_catalog.jsonb_agg(prefix.value order by prefix.ordinality)
            from pg_catalog.jsonb_array_elements(p_order->'items') with ordinality prefix(value,ordinality)
            where prefix.ordinality<=line_index
          ),false),
          p_order_audits->line_index::integer
        );
        if mutation_result->>'status'='forbidden' then
          write_status := 'denied';
          raise exception using errcode='P5100',message='CAPTURE_CONFIRMATION_ATOMIC_ABORT';
        end if;
        if mutation_result->>'status'<>'saved' then
          write_status := 'conflict';
          raise exception using errcode='P5100',message='CAPTURE_CONFIRMATION_ATOMIC_ABORT';
        end if;
      end loop;
    end if;

    -- Additive: the stored snapshot is written as schemaVersion 1 (parseOrderFulfillmentSnapshotV1's
    -- exact key set). Merging deliveryQuote/paymentIntent without also bumping schemaVersion to 2
    -- would leave an object with 12 keys claiming to be schemaVersion 1, which every V1 parser
    -- (an exact-keys match) then rejects outright. schemaVersion 2 is parseOrderFulfillmentSnapshotV2's
    -- contract (shared-types): identical to V1 plus these two nullable fields, nothing else changes.
    select settlement_id, settlement_outside_catalog into v_settlement_id, v_settlement_outside
    from app.customer_fulfillment_snapshots
    where restaurant_id=restaurant and branch_id=branch and id=current_fulfillment_snapshot;

    update app.order_fulfillment_snapshots
    set snapshot = pg_catalog.jsonb_set(
      snapshot || pg_catalog.jsonb_build_object(
        'schemaVersion', 2, 'deliveryQuote', frozen_quote, 'paymentIntent', frozen_intent
      ),
      '{fulfillmentSnapshot}',
      case when pg_catalog.jsonb_typeof(snapshot->'fulfillmentSnapshot')='object'
        then (snapshot->'fulfillmentSnapshot') || pg_catalog.jsonb_build_object(
          'settlementId', v_settlement_id::text,
          'settlementOutsideCatalog', coalesce(v_settlement_outside, false)
        )
        else snapshot->'fulfillmentSnapshot' end
    )
    where restaurant_id=restaurant and branch_id=branch and order_id=requested_order_id
      and capture_draft_id=capture;
    if not found then raise exception using errcode='55000',message='CAPTURE_CONFIRMATION_SNAPSHOT_MISSING'; end if;

    update app.capture_command_events set command_fingerprint=fingerprint
    where actor_id=p_actor_id and restaurant_id=restaurant and branch_id=branch
      and idempotency_key=p_command->>'idempotencyKey' and operation='capture.confirmed'
      and capture_draft_id=capture and expected_version=expected;
    if not found then raise exception using errcode='55000',message='CAPTURE_CONFIRMATION_EVENT_MISSING'; end if;
  exception when sqlstate 'P5100' then
    return pg_catalog.jsonb_build_object('status',write_status);
  end;

  return pg_catalog.jsonb_build_object('status','applied','record',result_record);
end
$function$;

alter function app_private.build_menu_catalog_state(uuid, uuid, uuid, boolean) owner to postgres;
alter function app_private.save_menu_catalog(uuid, uuid, uuid, uuid, uuid, uuid, timestamptz, bigint, uuid, text, jsonb) owner to postgres;
alter function app_private.build_pizza_halves_input_v2(uuid, uuid, text, jsonb) owner to postgres;
alter function app_private.pizza_quantities_valid(uuid, uuid, jsonb) owner to postgres;
alter function app_private.pizza_halves_price_v2(jsonb) owner to postgres;
alter function app_private.confirm_capture_draft_v3(uuid, jsonb, jsonb, jsonb) owner to postgres;
revoke all on function app_private.build_menu_catalog_state(uuid, uuid, uuid, boolean) from public, anon, authenticated, service_role, app_api;
revoke all on function app_private.save_menu_catalog(uuid, uuid, uuid, uuid, uuid, uuid, timestamptz, bigint, uuid, text, jsonb) from public, anon, authenticated, service_role, app_api;
revoke all on function app_private.build_pizza_halves_input_v2(uuid, uuid, text, jsonb) from public, anon, authenticated, service_role, app_api;
revoke all on function app_private.pizza_quantities_valid(uuid, uuid, jsonb) from public, anon, authenticated, service_role, app_api;
revoke all on function app_private.pizza_halves_price_v2(jsonb) from public, anon, authenticated, service_role, app_api;
revoke all on function app_private.confirm_capture_draft_v3(uuid, jsonb, jsonb, jsonb) from public, anon, authenticated, service_role, app_api;
grant execute on function app_private.save_menu_catalog(uuid, uuid, uuid, uuid, uuid, uuid, timestamptz, bigint, uuid, text, jsonb) to app_api;
grant execute on function app_private.confirm_capture_draft_v3(uuid, jsonb, jsonb, jsonb) to app_api;

commit;
