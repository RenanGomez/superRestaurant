-- Pizza halves V2 (rules of 2026-12-23):
--   * base = the more expensive half, recipe included; from the other half, each recipe ingredient (not
--     removed) the base does not bring costs its full price. Equal prices: the base with the smaller total;
--   * an option chosen on the other half that the base recipe brings costs 0. None of these take a free slot;
--   * any specialty may remove recipe ingredients, also without customize_at_order; each removal lets that
--     half swap in one option of an ingredient group priced like the original (the most expensive first);
--   * an ingredient of one half that is an extra of the other is charged once, in full, by the extra.
-- Every charged option costs its full price once, on one half or on both: there are no half portions;
-- two identical halves (a whole pizza) keep their total. Same ruleVersion and snapshot shape: stored
-- orders are frozen and never repriced. Mirrors packages/domain/src/fraction-pricing.ts.

begin;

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
      and option_record.group_id = any (case when half_product.pizza_mode = 'custom'
        then half_product.base_group_ids else half_product.order_choice_group_ids end)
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
  -- replace a recipe ingredient removed from its own half.
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'role', role_entry.role, 'optionId', option_entry.value->>'optionId',
      'groupId', option_entry.value->>'groupId', 'name', option_entry.value->>'name',
      'priceMinor', (option_entry.value->>'priceMinor')::bigint, 'fraction', half_entry.value->>'fraction',
      'swappable', coalesce(half_entry.value->'ingredientGroupIds', '[]'::jsonb) ? (option_entry.value->>'groupId')
        and not ((half_entry.value->'removedIngredientOptionIds') ? (option_entry.value->>'optionId')),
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
  -- productId, then half-a. Per-group quotas (when present) replace the global N.
  select (entry.value->>'freeIngredientCount')::integer, entry.value->>'fraction',
    coalesce(entry.value->'freeModifierGroupCounts', '[]'::jsonb)
  into free_count, free_fraction, free_quotas
  from pg_catalog.jsonb_array_elements(halves) as entry(value)
  where entry.value->>'kind' = 'custom'
    or pg_catalog.jsonb_array_length(coalesce(entry.value->'ingredients', '[]'::jsonb)) > 0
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
    select candidate_recipe || coalesce(pg_catalog.jsonb_agg(o."optionId"), '[]'::jsonb) into candidate_brings
    from pg_catalog.jsonb_to_recordset(opts) as o("optionId" text, fraction text)
    where o.fraction = candidate.fraction;

    with recipe_rows as (
      select r.* from pg_catalog.jsonb_to_recordset(recipes)
        as r(fraction text, "optionId" text, "groupId" text, name text, "priceMinor" bigint, removed boolean)
    ), picks as (
      select o.*, (not whole_pizza and o.fraction <> candidate.fraction and candidate_recipe ? o."optionId") as covered
      from pg_catalog.jsonb_to_recordset(opts)
        as o(role text, "optionId" text, "groupId" text, name text, "priceMinor" bigint, fraction text, swappable boolean, seq bigint)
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
      from picks as p where p.swappable and not p.covered
        -- An option the other half pays anyway is not worth a swap, unless that half may swap it too.
        and not exists (select 1 from picks as other
          where other."optionId" = p."optionId" and other.fraction <> p.fraction and not other.covered
            and not exists (select 1 from recipe_rows as r where r.fraction = other.fraction and r.removed))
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
        pg_catalog.count(*) filter (where not p.covered and replaced.cap is null) > 0 as is_paid,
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
        partition by m.role, m.pays
        order by m.price, m.group_id collate "C", m.option_id collate "C"
      ) as quota_rn,
      pg_catalog.row_number() over (
        partition by m.role, m.group_id, m.pays
        order by m.price, m.option_id collate "C"
      ) as group_rn
      from shared as m
    ), quotas as (
      select q.value->>'groupId' as group_id, (q.value->>'freeQuantity')::integer as free_quantity
      from pg_catalog.jsonb_array_elements(case when per_group_mode then free_quotas else '[]'::jsonb end) as q(value)
    ), decided as (
      select r.*, (r.role_ord = 1 and r.pays and (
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

alter function app_private.build_pizza_halves_input_v2(uuid, uuid, text, jsonb) owner to postgres;
alter function app_private.pizza_halves_price_v2(jsonb) owner to postgres;
revoke all on function app_private.build_pizza_halves_input_v2(uuid, uuid, text, jsonb) from public, anon, authenticated, service_role, app_api;
revoke all on function app_private.pizza_halves_price_v2(jsonb) from public, anon, authenticated, service_role, app_api;

commit;
