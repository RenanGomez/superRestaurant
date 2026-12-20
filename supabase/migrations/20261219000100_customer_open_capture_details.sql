begin;

-- Customer open-capture table needs the real draft creation time plus the
-- frozen phone and address owned by that draft. Keep the bounded, authorized
-- read and return additive snapshot details for the selected customer only.
create or replace function app_private.list_customer_open_captures(p_actor_id uuid, p_request jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare restaurant uuid; branch uuid; customer uuid; requested_limit integer; items jsonb;
begin
  if p_actor_id is null or not app_private.jsonb_has_exact_keys(p_request,array['schemaVersion','scope','customerId','limit'])
    or not app_private.jsonb_has_exact_keys(p_request->'scope',array['restaurantId','branchId'])
    or p_request->'schemaVersion' is distinct from '1'::jsonb
    or pg_catalog.jsonb_typeof(p_request->'limit') is distinct from 'number'
    or not coalesce(p_request->>'limit' ~ '^[1-9][0-9]*$',false)
  then return pg_catalog.jsonb_build_object('status','rejected'); end if;
  begin
    restaurant := (p_request#>>'{scope,restaurantId}')::uuid;
    branch := (p_request#>>'{scope,branchId}')::uuid;
    customer := (p_request->>'customerId')::uuid;
    requested_limit := (p_request->>'limit')::integer;
  exception when invalid_text_representation or numeric_value_out_of_range then
    return pg_catalog.jsonb_build_object('status','rejected');
  end;
  if restaurant is null or branch is null or customer is null or requested_limit not between 1 and 50
    or p_request#>>'{scope,restaurantId}' is distinct from restaurant::text
    or p_request#>>'{scope,branchId}' is distinct from branch::text
    or p_request->>'customerId' is distinct from customer::text
  then return pg_catalog.jsonb_build_object('status','rejected'); end if;
  if not exists (
    select 1 from app.memberships m
    join app.branches b on b.id=m.branch_id and b.restaurant_id=m.restaurant_id
    join app.restaurants r on r.id=m.restaurant_id
    join app.membership_role_grants g on g.membership_id=m.id
    where m.user_id=p_actor_id and m.restaurant_id=restaurant and m.branch_id=branch
      and m.revoked_at is null and b.disabled_at is null and r.disabled_at is null and g.revoked_at is null
      and g.role_code in ('owner','admin','manager','supervisor','cashier','waiter')
  ) then return pg_catalog.jsonb_build_object('status','denied'); end if;
  select coalesce(pg_catalog.jsonb_agg(summary order by created_at desc,id desc),'[]'::jsonb) into items from (
    select c.created_at,c.id,pg_catalog.jsonb_build_object('schemaVersion',1,
      'scope',pg_catalog.jsonb_build_object('restaurantId',c.restaurant_id::text,'branchId',c.branch_id::text),
      'captureDraftId',c.id::text,'folio',c.folio,'sourceChannel',c.source_channel,'fulfillmentChannel',c.fulfillment_channel,
      'status',c.status,'attentionStatus',c.attention_status,'ownerMembershipId',c.owner_membership_id::text,
      'version',c.version,
      'createdAt',pg_catalog.to_char(c.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'updatedAt',pg_catalog.to_char(c.updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'phoneDisplayValue',party.phone_display_value,
      'address',case when fulfillment.id is null then null else pg_catalog.jsonb_build_object(
        'label',fulfillment.label,'streetLine',fulfillment.street_line,'unit',fulfillment.unit,
        'neighborhood',fulfillment.neighborhood,'locality',fulfillment.locality,'region',fulfillment.region,
        'postalCode',fulfillment.postal_code) end) as summary
    from app.capture_drafts c
    left join app.customer_party_snapshots party
      on party.restaurant_id=c.restaurant_id and party.customer_id=c.customer_id and party.id=c.customer_snapshot_id
    left join app.customer_fulfillment_snapshots fulfillment
      on fulfillment.restaurant_id=c.restaurant_id and fulfillment.branch_id=c.branch_id
      and fulfillment.customer_id=c.customer_id and fulfillment.party_snapshot_id=c.customer_snapshot_id
      and fulfillment.id=c.fulfillment_snapshot_id
    where c.restaurant_id=restaurant and c.branch_id=branch and c.customer_id=customer
      and c.status='draft' and c.recovery_expires_at>pg_catalog.clock_timestamp()
    order by c.created_at desc,c.id desc limit requested_limit
  ) listed;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'items',items);
end
$function$;
alter function app_private.list_customer_open_captures(uuid,jsonb) owner to postgres;
revoke all on function app_private.list_customer_open_captures(uuid,jsonb) from public,anon,authenticated,service_role,app_api;
grant execute on function app_private.list_customer_open_captures(uuid,jsonb) to app_api;
commit;
