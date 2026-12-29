-- Test-only fixtures. Executed inside a rollback transaction by CI (`run_invariant`) and the schema verifier.
-- Exercises 20261228000100_marketing_consent_setting.sql: default off, shared by every branch of the
-- restaurant, isolated between restaurants, role matrix, replay/conflict and the grant gate.
begin;
do $test$
declare
  creator uuid := (select id from auth.users where deleted_at is null order by id limit 1);
  owner_a uuid := gen_random_uuid(); manager_a2 uuid := gen_random_uuid(); owner_b uuid := gen_random_uuid();
  ra uuid := gen_random_uuid(); rb uuid := gen_random_uuid();
  ba uuid := gen_random_uuid(); ba2 uuid := gen_random_uuid(); bb uuid := gen_random_uuid();
  member uuid; role_name text; role_actor uuid;
  customer uuid := gen_random_uuid();
  read_a jsonb; read_a2 jsonb; read_b jsonb; command jsonb; command_b jsonb; first_command jsonb; result jsonb;
  consent jsonb; granted jsonb; events_before integer;
begin
  if creator is null then raise exception 'SETTING_TEST_ACTOR_REQUIRED'; end if;
  insert into auth.users(id,email) values (owner_a,'setting-a@invalid.test'),(manager_a2,'setting-a2@invalid.test'),(owner_b,'setting-b@invalid.test');
  insert into app.restaurants(id,name,time_zone) values (ra,'Setting A','America/Hermosillo'),(rb,'Setting B','America/Hermosillo');
  insert into app.branches(id,restaurant_id,name) values (ba,ra,'A1'),(ba2,ra,'A2'),(bb,rb,'B1');
  member := gen_random_uuid();
  insert into app.memberships(id,user_id,restaurant_id,branch_id,granted_by) values (member,owner_a,ra,ba,creator);
  insert into app.membership_role_grants(membership_id,role_code,granted_by) values (member,'owner',creator);
  member := gen_random_uuid();
  insert into app.memberships(id,user_id,restaurant_id,branch_id,granted_by) values (member,manager_a2,ra,ba2,creator);
  insert into app.membership_role_grants(membership_id,role_code,granted_by) values (member,'manager',creator);
  member := gen_random_uuid();
  insert into app.memberships(id,user_id,restaurant_id,branch_id,granted_by) values (member,owner_b,rb,bb,creator);
  insert into app.membership_role_grants(membership_id,role_code,granted_by) values (member,'owner',creator);
  insert into app.customers(id,restaurant_id,display_name,created_by,updated_by) values (customer,ra,'Setting customer',creator,creator);

  read_a := jsonb_build_object('schemaVersion',1,'scope',jsonb_build_object('restaurantId',ra,'branchId',ba));
  read_a2 := jsonb_build_object('schemaVersion',1,'scope',jsonb_build_object('restaurantId',ra,'branchId',ba2));
  read_b := jsonb_build_object('schemaVersion',1,'scope',jsonb_build_object('restaurantId',rb,'branchId',bb));
  command := read_a || jsonb_build_object('enabled',true,'eventId',gen_random_uuid(),'idempotencyKey',gen_random_uuid(),
    'deviceId',gen_random_uuid(),'occurredAt','2026-12-28T10:00:00.000Z');
  first_command := command;
  consent := jsonb_build_object('schemaVersion',1,'restaurantId',ra,'customerId',customer,'channel','marketing_email',
    'state','granted','deviceId',gen_random_uuid(),'occurredAt','2026-12-28T10:00:00Z',
    'idempotencyKey',gen_random_uuid(),'textVersion','1','textHash',repeat('a',64));

  -- Default off, exact response shape.
  if app_private.read_marketing_consent_setting(owner_a,read_a) is distinct from (read_a || '{"enabled":false}'::jsonb)
    then raise exception 'SETTING_DEFAULT_OFF'; end if;

  -- Role matrix: six roles read, only owner/admin/manager set; the rest get nothing.
  foreach role_name in array array['owner','admin','manager','supervisor','cashier','waiter','viewer','kitchen','courier','auditor'] loop
    role_actor := gen_random_uuid(); member := gen_random_uuid();
    insert into auth.users(id,email) values (role_actor,role_name || '-setting@invalid.test');
    insert into app.memberships(id,user_id,restaurant_id,branch_id,granted_by) values (member,role_actor,ra,ba,creator);
    insert into app.membership_role_grants(membership_id,role_code,granted_by) values (member,role_name,creator);
    result := app_private.read_marketing_consent_setting(role_actor,read_a);
    if role_name in ('owner','admin','manager','supervisor','cashier','waiter') then
      if result->'enabled' is distinct from 'false'::jsonb then raise exception 'SETTING_ROLE_READ: %', role_name; end if;
    elsif result is distinct from '{"status":"denied"}'::jsonb then raise exception 'SETTING_ROLE_READ_DENIED: %', role_name; end if;
    result := app_private.set_marketing_consent_setting(role_actor,command || jsonb_build_object(
      'enabled',false,'eventId',gen_random_uuid(),'idempotencyKey',gen_random_uuid()));
    if role_name in ('owner','admin','manager') then
      if result->'replayed' is distinct from 'false'::jsonb then raise exception 'SETTING_ROLE_SET: %', role_name; end if;
    elsif result is distinct from '{"status":"denied"}'::jsonb then raise exception 'SETTING_ROLE_SET_DENIED: %', role_name; end if;
  end loop;

  -- Tenancy: other restaurants, and branches without membership, are denied.
  if app_private.read_marketing_consent_setting(owner_b,read_a)->>'status' is distinct from 'denied'
    or app_private.set_marketing_consent_setting(owner_b,command)->>'status' is distinct from 'denied'
    or app_private.read_marketing_consent_setting(owner_a,read_a2)->>'status' is distinct from 'denied'
    or app_private.set_marketing_consent_setting(owner_a,command || jsonb_build_object('scope',
      jsonb_build_object('restaurantId',rb,'branchId',ba)))->>'status' is distinct from 'denied'
    then raise exception 'SETTING_TENANCY'; end if;

  -- Strict shape.
  if app_private.read_marketing_consent_setting(owner_a,read_a || '{"extra":true}'::jsonb)->>'status' is distinct from 'rejected'
    or app_private.read_marketing_consent_setting(owner_a,null)->>'status' is distinct from 'rejected'
    or app_private.set_marketing_consent_setting(owner_a,command || '{"extra":true}'::jsonb)->>'status' is distinct from 'rejected'
    or app_private.set_marketing_consent_setting(owner_a,command - 'deviceId')->>'status' is distinct from 'rejected'
    or app_private.set_marketing_consent_setting(owner_a,command || '{"enabled":"true"}'::jsonb)->>'status' is distinct from 'rejected'
    or app_private.set_marketing_consent_setting(owner_a,command || '{"occurredAt":"2026-13-28T10:00:00.000Z"}'::jsonb)->>'status' is distinct from 'rejected'
    then raise exception 'SETTING_SHAPE'; end if;

  -- Off: new grants are rejected without leaving evidence; revocations are accepted.
  if app_private.record_customer_consent(owner_a,consent) is distinct from '{"status":"disabled"}'::jsonb
    then raise exception 'SETTING_GRANT_WHILE_OFF'; end if;
  if exists (select 1 from app.customer_consents where restaurant_id=ra) then raise exception 'SETTING_GRANT_LEFT_EVIDENCE'; end if;
  if app_private.record_customer_consent(owner_a,consent || jsonb_build_object('state','revoked','reason','Solicitud del cliente',
    'idempotencyKey',gen_random_uuid()))->>'status' is distinct from 'ok' then raise exception 'SETTING_REVOKE_WHILE_OFF'; end if;

  -- On: visible from every branch of the restaurant, never from another restaurant.
  if app_private.set_marketing_consent_setting(owner_a,command) is distinct from (read_a || '{"enabled":true,"replayed":false}'::jsonb)
    then raise exception 'SETTING_ENABLE'; end if;
  if app_private.read_marketing_consent_setting(manager_a2,read_a2)->'enabled' is distinct from 'true'::jsonb
    then raise exception 'SETTING_SHARED_BETWEEN_BRANCHES'; end if;
  if app_private.read_marketing_consent_setting(owner_b,read_b)->'enabled' is distinct from 'false'::jsonb
    then raise exception 'SETTING_RESTAURANT_ISOLATION'; end if;
  -- The key rejected while off was never consumed: it is a new grant now.
  granted := app_private.record_customer_consent(owner_a,consent);
  if granted->>'status' is distinct from 'ok' then raise exception 'SETTING_GRANT_WHILE_ON'; end if;

  -- Replay and conflicts never change the value nor the journal.
  select count(*) into events_before from app.marketing_consent_setting_events where restaurant_id=ra;
  if app_private.set_marketing_consent_setting(owner_a,command)->'replayed' is distinct from 'true'::jsonb then raise exception 'SETTING_REPLAY'; end if;
  if app_private.set_marketing_consent_setting(owner_a,command || '{"enabled":false}'::jsonb)->>'status' is distinct from 'conflict'
    then raise exception 'SETTING_KEY_CONFLICT'; end if;
  if app_private.set_marketing_consent_setting(owner_a,command || jsonb_build_object('enabled',false,'idempotencyKey',gen_random_uuid()))->>'status' is distinct from 'conflict'
    then raise exception 'SETTING_EVENT_CONFLICT'; end if;
  command_b := read_b || jsonb_build_object('enabled',true,'eventId',command->'eventId','idempotencyKey',gen_random_uuid(),
    'deviceId',gen_random_uuid(),'occurredAt','2026-12-28T10:00:00.000Z');
  if app_private.set_marketing_consent_setting(owner_b,command_b)->>'status' is distinct from 'conflict'
    or app_private.read_marketing_consent_setting(owner_b,read_b)->'enabled' is distinct from 'false'::jsonb
    then raise exception 'SETTING_CROSS_RESTAURANT_EVENT_CONFLICT'; end if;
  if (select count(*) from app.marketing_consent_setting_events where restaurant_id=ra) <> events_before
    or app_private.read_marketing_consent_setting(owner_a,read_a)->'enabled' is distinct from 'true'::jsonb
    then raise exception 'SETTING_CONFLICT_SIDE_EFFECT'; end if;

  -- Off again, from the other branch: old replays keep their result, history is untouched.
  result := app_private.read_customer_consent_state(owner_a,jsonb_build_object('schemaVersion',1,'restaurantId',ra,'customerId',customer));
  if app_private.set_marketing_consent_setting(manager_a2,command || read_a2 || jsonb_build_object(
    'enabled',false,'eventId',gen_random_uuid(),'idempotencyKey',gen_random_uuid()))->'enabled' is distinct from 'false'::jsonb
    then raise exception 'SETTING_DISABLE'; end if;
  if app_private.read_marketing_consent_setting(owner_a,read_a)->'enabled' is distinct from 'false'::jsonb then raise exception 'SETTING_DISABLE_SHARED'; end if;
  if app_private.read_customer_consent_state(owner_a,jsonb_build_object('schemaVersion',1,'restaurantId',ra,'customerId',customer)) is distinct from result
    then raise exception 'SETTING_HISTORY_CHANGED'; end if;
  if app_private.record_customer_consent(owner_a,consent) is distinct from (granted || '{"status":"replayed"}'::jsonb)
    then raise exception 'SETTING_CONSENT_REPLAY_WHILE_OFF'; end if;
  if app_private.record_customer_consent(owner_a,consent || jsonb_build_object('idempotencyKey',gen_random_uuid()))->>'status' is distinct from 'disabled'
    then raise exception 'SETTING_REGRANT_WHILE_OFF'; end if;
  -- Replaying the old "enable" command reports its own result but does not turn the switch back on.
  if app_private.set_marketing_consent_setting(owner_a,first_command) is distinct from (read_a || '{"enabled":true,"replayed":true}'::jsonb)
    or app_private.read_marketing_consent_setting(owner_a,read_a)->'enabled' is distinct from 'false'::jsonb
    then raise exception 'SETTING_REPLAY_REAPPLIED'; end if;

  -- Append-only journal.
  begin
    update app.marketing_consent_setting_events set enabled=true where restaurant_id=ra;
    raise exception 'SETTING_EVENTS_UPDATE_SUCCEEDED';
  exception when insufficient_privilege then null; end;
  begin
    delete from app.marketing_consent_setting_events where restaurant_id=ra;
    raise exception 'SETTING_EVENTS_DELETE_SUCCEEDED';
  exception when insufficient_privilege then null; end;
  begin
    truncate app.marketing_consent_setting_events;
    raise exception 'SETTING_EVENTS_TRUNCATE_SUCCEEDED';
  exception when insufficient_privilege then null; end;
end $test$;
commit;
