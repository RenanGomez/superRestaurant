begin;

-- Enrich the delivery-zone read model with the human-readable settlement facts so the
-- editor can render chips by colonia name instead of internal settlement UUIDs.
-- Keep the existing settlementIds array for matching/quote consumers; settlements is
-- additive and ordered the same way (by settlement id).
create or replace function app_private.delivery_zone_to_jsonb(p_zone app.delivery_zones)
returns jsonb language sql stable security definer set search_path = '' as $function$
  select pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'zoneId', p_zone.id::text,
    'restaurantId', p_zone.restaurant_id::text,
    'branchId', p_zone.branch_id::text,
    'name', p_zone.name,
    'postalCodes', to_jsonb(p_zone.postal_codes),
    'localities', to_jsonb(p_zone.localities),
    'settlementIds', coalesce((
      select pg_catalog.jsonb_agg(claimed.settlement_id::text order by claimed.settlement_id)
      from app.delivery_zone_settlements claimed
      where claimed.restaurant_id = p_zone.restaurant_id
        and claimed.branch_id = p_zone.branch_id
        and claimed.zone_id = p_zone.id
    ), '[]'::jsonb),
    'settlements', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'settlementId', s.id::text,
        'name', s.name,
        'postalCode', s.postal_code,
        'settlementType', s.settlement_type,
        'municipality', s.municipality,
        'state', s.state,
        'countryCode', s.country_code
      ) order by claimed.settlement_id)
      from app.delivery_zone_settlements claimed
      join app.settlements s on s.id = claimed.settlement_id
      where claimed.restaurant_id = p_zone.restaurant_id
        and claimed.branch_id = p_zone.branch_id
        and claimed.zone_id = p_zone.id
    ), '[]'::jsonb),
    'feeMinor', p_zone.fee_minor,
    'currency', p_zone.currency_code,
    'active', p_zone.active,
    'version', p_zone.version,
    'updatedAt', pg_catalog.to_char(p_zone.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  )
$function$;

alter function app_private.delivery_zone_to_jsonb(app.delivery_zones) owner to postgres;
revoke all on function app_private.delivery_zone_to_jsonb(app.delivery_zones) from public, anon, authenticated, service_role, app_api;

comment on function app_private.delivery_zone_to_jsonb(app.delivery_zones) is
  'Shared zone-row-to-wire-shape constructor. Includes settlementIds plus the readable settlements summaries (name, postal code, type, municipality, state, country) used by the zone editor. Server-only: called by list/upsert delivery zone functions.';

commit;
