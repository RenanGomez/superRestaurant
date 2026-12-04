begin;
do $test$
declare
  owner uuid := gen_random_uuid(); intruder uuid := gen_random_uuid();
  result jsonb; restaurants_before bigint; role_name text; fn oid; created_restaurant uuid;
begin
  insert into auth.users(id,email) values (owner,'local-owner@invalid.test'),(intruder,'local-intruder@invalid.test');

  -- Grants: EXECUTE only for app_api, nothing for public/anon/authenticated/service_role.
  foreach fn in array array[
    'app_private.local_setup_has_restaurant()'::regprocedure::oid,
    'app_private.provision_local_first_restaurant(uuid,text,uuid,text,text,text,text,text)'::regprocedure::oid
  ] loop
    if not has_function_privilege('app_api', fn, 'EXECUTE') then raise exception 'LOCAL_SETUP_APP_API_GRANT_MISSING'; end if;
    if exists (select 1 from pg_proc p, aclexplode(p.proacl) a where p.oid = fn and a.grantee = 0) then
      raise exception 'LOCAL_SETUP_PUBLIC_EXECUTE';
    end if;
    foreach role_name in array array['anon','authenticated','service_role'] loop
      if has_function_privilege(role_name, fn, 'EXECUTE') then raise exception 'LOCAL_SETUP_ROLE_EXECUTE: %', role_name; end if;
    end loop;
    if not (select prosecdef and coalesce(pg_catalog.array_to_string(proconfig,','),'') in ('search_path=','search_path=""') from pg_proc where oid = fn) then
      raise exception 'LOCAL_SETUP_NOT_SECURITY_DEFINER_EMPTY_SEARCH_PATH';
    end if;
  end loop;
  -- The API role must keep having no direct table access.
  if has_table_privilege('app_api', 'app.restaurants', 'SELECT') or has_table_privilege('app_api', 'app.system_admins', 'SELECT') then
    raise exception 'LOCAL_SETUP_APP_API_TABLE_ACCESS';
  end if;

  if app_private.local_setup_has_restaurant() then
    raise notice 'LOCAL_SETUP_TEST: restaurants already exist; first-alta path skipped, refusal path only';
  else
    result := app_private.provision_local_first_restaurant(owner,'local-owner@invalid.test',gen_random_uuid(),repeat('a',64),
      'Casa Local','America/Mexico_City','MXN','Centro');
    if result->>'status' is distinct from 'invitation_pending' then raise exception 'LOCAL_SETUP_FIRST_ALTA'; end if;
    created_restaurant := (result->>'restaurantId')::uuid;
    if not app_private.local_setup_has_restaurant() then raise exception 'LOCAL_SETUP_PROBE_AFTER'; end if;
    if (select count(*) from app.restaurants) <> 1 or (select count(*) from app.branches where restaurant_id = created_restaurant) <> 1 then
      raise exception 'LOCAL_SETUP_FIRST_ALTA_SHAPE';
    end if;
    if not exists (select 1 from app.memberships m join app.membership_role_grants g on g.membership_id = m.id
      where m.user_id = owner and m.restaurant_id = created_restaurant and g.role_code = 'manager') then
      raise exception 'LOCAL_SETUP_OWNER_MEMBERSHIP';
    end if;
    -- The temporary system-admin grant is revoked, with evidence, before the call returns.
    if app_private.is_system_admin(owner) then raise exception 'LOCAL_SETUP_GRANT_SURVIVED'; end if;
    if not exists (select 1 from app.system_admins where user_id = owner and grant_reason = 'local bootstrap'
      and revoked_at is not null and revoked_by = owner and revocation_reason = 'local bootstrap completed') then
      raise exception 'LOCAL_SETUP_GRANT_EVIDENCE';
    end if;
  end if;

  -- Second alta, with another owner or the same one, is refused and changes nothing.
  select count(*) into restaurants_before from app.restaurants;
  begin
    perform app_private.provision_local_first_restaurant(intruder,'local-intruder@invalid.test',gen_random_uuid(),repeat('b',64),
      'Segunda Casa','America/Mexico_City','MXN','Sucursal');
    raise exception 'LOCAL_SETUP_SECOND_ALTA_SUCCEEDED';
  exception when sqlstate 'LS409' then null; end;
  begin
    perform app_private.provision_local_first_restaurant(owner,'local-owner@invalid.test',gen_random_uuid(),repeat('c',64),
      'Tercera Casa','America/Mexico_City','MXN','Sucursal');
    raise exception 'LOCAL_SETUP_REPEAT_ALTA_SUCCEEDED';
  exception when sqlstate 'LS409' then null; end;
  if (select count(*) from app.restaurants) <> restaurants_before then raise exception 'LOCAL_SETUP_RESTAURANT_COUNT_CHANGED'; end if;

  -- No tenant leak or privilege escalation for the refused user.
  if exists (select 1 from app.memberships where user_id = intruder)
    or exists (select 1 from app.system_admins where user_id = intruder)
    or app_private.is_system_admin(intruder)
  then raise exception 'LOCAL_SETUP_INTRUDER_ACCESS'; end if;
end $test$;
commit;
