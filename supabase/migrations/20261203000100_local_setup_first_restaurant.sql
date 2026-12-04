begin;

-- OL-30b: database half of the local welcome wizard. The API role has no table access and is never a
-- system admin, so both entry points are narrow SECURITY DEFINER functions.

create function app_private.local_setup_has_restaurant()
returns boolean language sql stable security definer set search_path = '' as $function$
  select exists (select 1 from app.restaurants);
$function$;

-- Provisions the very first restaurant for an owner already created in Auth. Reuses
-- provision_system_restaurant (no duplicated business rules) by granting the owner a system-admin row
-- inside the same transaction and revoking it before returning, so no privilege survives the call.
-- Fails with SQLSTATE LS409 / LOCAL_SETUP_ALREADY_DONE when any restaurant already exists.
create function app_private.provision_local_first_restaurant(
  p_owner_user_id uuid,
  p_owner_email text,
  p_idempotency_key uuid,
  p_request_hash text,
  p_restaurant_name text,
  p_time_zone text,
  p_currency text,
  p_branch_name text
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  v_result jsonb;
begin
  if p_owner_user_id is null then
    raise exception using errcode = '22023', message = 'LOCAL_SETUP_INVALID_REQUEST';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('local-setup:first-restaurant', 0));

  if exists (select 1 from app.restaurants) then
    raise exception using errcode = 'LS409', message = 'LOCAL_SETUP_ALREADY_DONE';
  end if;
  if not exists (select 1 from auth.users where id = p_owner_user_id and deleted_at is null) then
    raise exception using errcode = '22023', message = 'LOCAL_SETUP_OWNER_NOT_FOUND';
  end if;
  -- A pre-existing grant row (active or revoked) is never reused or resurrected: fail closed.
  if exists (select 1 from app.system_admins where user_id = p_owner_user_id) then
    raise exception using errcode = '22023', message = 'LOCAL_SETUP_OWNER_NOT_ELIGIBLE';
  end if;

  insert into app.system_admins(user_id, granted_by, grant_reason)
    values (p_owner_user_id, null, 'local bootstrap');

  v_result := app_private.provision_system_restaurant(
    p_owner_user_id, p_owner_user_id, p_owner_email, p_idempotency_key, p_request_hash,
    p_restaurant_name, p_time_zone, p_currency, p_branch_name, 'development_minimal_v1'
  );
  if v_result->>'status' is distinct from 'invitation_pending' then
    -- Rolls the temporary grant back together with everything else.
    raise exception using
      errcode = case when v_result->>'status' = 'invalid_request' then '22023' else 'LS500' end,
      message = case when v_result->>'status' = 'invalid_request' then 'LOCAL_SETUP_INVALID_REQUEST' else 'LOCAL_SETUP_FAILED' end;
  end if;

  update app.system_admins
    set revoked_at = pg_catalog.statement_timestamp(), revoked_by = p_owner_user_id,
        revocation_reason = 'local bootstrap completed'
    where user_id = p_owner_user_id and revoked_at is null;
  if app_private.is_system_admin(p_owner_user_id) then
    raise exception using errcode = 'LS500', message = 'LOCAL_SETUP_GRANT_NOT_REVOKED';
  end if;
  return v_result;
end
$function$;

alter function app_private.local_setup_has_restaurant() owner to postgres;
alter function app_private.provision_local_first_restaurant(uuid,text,uuid,text,text,text,text,text) owner to postgres;
revoke all on function app_private.local_setup_has_restaurant(), app_private.provision_local_first_restaurant(uuid,text,uuid,text,text,text,text,text)
  from public, anon, authenticated, service_role;
grant execute on function app_private.local_setup_has_restaurant(), app_private.provision_local_first_restaurant(uuid,text,uuid,text,text,text,text,text) to app_api;

comment on function app_private.provision_local_first_restaurant(uuid,text,uuid,text,text,text,text,text) is 'OL-30b: one-shot first-restaurant provisioning for the local wizard; temporary system-admin grant is revoked before return.';

commit;
