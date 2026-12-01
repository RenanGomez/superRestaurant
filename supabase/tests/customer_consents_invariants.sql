begin;
do $test$
declare
  creator uuid := (select id from auth.users where deleted_at is null order by id limit 1);
  actor uuid := gen_random_uuid(); outsider uuid := gen_random_uuid();
  ra uuid := gen_random_uuid(); rb uuid := gen_random_uuid();
  ba uuid := gen_random_uuid(); bb uuid := gen_random_uuid();
  ma uuid := gen_random_uuid(); mb uuid := gen_random_uuid();
  customer uuid := gen_random_uuid(); empty_customer uuid := gen_random_uuid();
  request jsonb; query jsonb; result jsonb; replay_request jsonb;
begin
  if creator is null then raise exception 'CONSENT_TEST_ACTOR_REQUIRED'; end if;
  insert into auth.users(id,email) values (actor,'consent-a@invalid.test'), (outsider,'consent-b@invalid.test');
  insert into app.restaurants(id,name,time_zone) values (ra,'Consent A','America/Hermosillo'),(rb,'Consent B','America/Hermosillo');
  insert into app.branches(id,restaurant_id,name) values (ba,ra,'A'),(bb,rb,'B');
  insert into app.memberships(id,user_id,restaurant_id,branch_id,granted_by) values (ma,actor,ra,ba,creator),(mb,outsider,rb,bb,creator);
  insert into app.membership_role_grants(membership_id,role_code,granted_by) values (ma,'owner',creator),(mb,'owner',creator);
  insert into app.customers(id,restaurant_id,display_name,created_by,updated_by) values
    (customer,ra,'Consent customer',creator,creator),(empty_customer,ra,'Empty customer',creator,creator);
  query := jsonb_build_object('schemaVersion',1,'restaurantId',ra,'customerId',empty_customer);
  result := app_private.read_customer_consent_state(actor,query);
  if result->>'status' <> 'ok' or jsonb_array_length(result->'channels') <> 3 or
    exists(select 1 from jsonb_array_elements(result->'channels') c where c->'allowed' <> 'false'::jsonb or c->'state' <> 'null'::jsonb)
  then raise exception 'CONSENT_EMPTY_STATE'; end if;
  query := jsonb_set(query,'{customerId}',to_jsonb(customer));
  request := jsonb_build_object('schemaVersion',1,'restaurantId',ra,'customerId',customer,'channel','marketing_email',
    'state','granted','deviceId',gen_random_uuid(),'occurredAt','2026-12-01T12:00:00Z',
    'idempotencyKey',gen_random_uuid(),'textVersion','1','textHash',repeat('a',64));
  if app_private.record_customer_consent(outsider,request)->>'status' <> 'denied'
    or app_private.read_customer_consent_state(outsider,query)->>'status' <> 'denied' then raise exception 'CONSENT_TENANCY'; end if;
  if app_private.record_customer_consent(actor,request)->>'status' <> 'ok' then raise exception 'CONSENT_GRANT'; end if;
  request := request || jsonb_build_object('state','revoked','idempotencyKey',gen_random_uuid());
  if app_private.record_customer_consent(actor,request)->>'status' <> 'rejected' then raise exception 'CONSENT_REASON'; end if;
  request := request || jsonb_build_object('reason','Solicitud del cliente');
  if app_private.record_customer_consent(actor,request)->>'status' <> 'ok' then raise exception 'CONSENT_REVOKE'; end if;
  request := (request - 'reason') || jsonb_build_object('state','granted','idempotencyKey',gen_random_uuid());
  replay_request := request;
  if app_private.record_customer_consent(actor,request)->>'status' <> 'ok' then raise exception 'CONSENT_REGRANT'; end if;
  if app_private.record_customer_consent(actor,replay_request)->>'status' <> 'replayed' then raise exception 'CONSENT_REPLAY'; end if;
  if app_private.record_customer_consent(actor,replay_request || jsonb_build_object('state','revoked','reason','Cambio'))->>'status' <> 'conflict' then raise exception 'CONSENT_CONFLICT'; end if;
  if (select count(*) from app.customer_consents where restaurant_id=ra and customer_id=customer) <> 3 then raise exception 'CONSENT_COUNT'; end if;
  result := app_private.read_customer_consent_state(actor,query);
  if result->'channels'->0->>'state' <> 'granted' or result->'channels'->0->'allowed' <> 'true'::jsonb then raise exception 'CONSENT_CURRENT'; end if;
  begin
    update app.customer_consents set state='revoked' where restaurant_id=ra;
    raise exception 'CONSENT_UPDATE_SUCCEEDED';
  exception when insufficient_privilege then null; end;
  begin
    delete from app.customer_consents where restaurant_id=ra;
    raise exception 'CONSENT_DELETE_SUCCEEDED';
  exception when insufficient_privilege then null; end;
end $test$;
commit;
