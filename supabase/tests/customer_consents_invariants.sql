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
  role_name text; role_actor uuid; role_membership uuid;
  page_query jsonb; event jsonb; cursor_value text;
  actual_ids uuid[] := array[]::uuid[]; expected_ids uuid[];
  previous_ts timestamptz; previous_id uuid; event_ts timestamptz; event_id uuid;
  page_count integer := 0;
begin
  if creator is null then raise exception 'CONSENT_TEST_ACTOR_REQUIRED'; end if;
  insert into auth.users(id,email) values (actor,'consent-a@invalid.test'), (outsider,'consent-b@invalid.test');
  insert into app.restaurants(id,name,time_zone) values (ra,'Consent A','America/Hermosillo'),(rb,'Consent B','America/Hermosillo');
  insert into app.branches(id,restaurant_id,name) values (ba,ra,'A'),(bb,rb,'B');
  insert into app.memberships(id,user_id,restaurant_id,branch_id,granted_by) values (ma,actor,ra,ba,creator),(mb,outsider,rb,bb,creator);
  insert into app.membership_role_grants(membership_id,role_code,granted_by) values (ma,'owner',creator),(mb,'owner',creator);
  insert into app.customers(id,restaurant_id,display_name,created_by,updated_by) values
    (customer,ra,'Consent customer',creator,creator),(empty_customer,ra,'Empty customer',creator,creator);
  -- From 20261228000100 on, new grants require the restaurant switch (off by default). This file also
  -- runs right after 20261202000100, when the column does not exist yet.
  if exists (select 1 from pg_catalog.pg_attribute where attrelid='app.restaurants'::regclass and attname='marketing_consent_enabled' and not attisdropped) then
    execute 'update app.restaurants set marketing_consent_enabled=true where id=$1' using ra;
  end if;
  query := jsonb_build_object('schemaVersion',1,'restaurantId',ra,'customerId',empty_customer);
  result := app_private.read_customer_consent_state(actor,query);
  if result->>'status' <> 'ok' or jsonb_array_length(result->'channels') <> 3 or
    exists(select 1 from jsonb_array_elements(result->'channels') c where c->'allowed' <> 'false'::jsonb or c->'state' <> 'null'::jsonb)
  then raise exception 'CONSENT_EMPTY_STATE'; end if;
  query := jsonb_set(query,'{customerId}',to_jsonb(customer));
  request := jsonb_build_object('schemaVersion',1,'restaurantId',ra,'customerId',customer,'channel','marketing_email',
    'state','granted','deviceId',gen_random_uuid(),'occurredAt','2026-12-01T12:00:00Z',
    'idempotencyKey',gen_random_uuid(),'textVersion','1','textHash',repeat('a',64));
  foreach role_name in array array['viewer','kitchen','courier'] loop
    role_actor := gen_random_uuid(); role_membership := gen_random_uuid();
    insert into auth.users(id,email) values (role_actor,role_name || '-consent@invalid.test');
    insert into app.memberships(id,user_id,restaurant_id,branch_id,granted_by) values (role_membership,role_actor,ra,ba,creator);
    insert into app.membership_role_grants(membership_id,role_code,granted_by) values (role_membership,role_name,creator);
    if app_private.record_customer_consent(role_actor,request)->>'status' is distinct from 'denied' then raise exception 'CONSENT_ROLE_RECORD_DENIED: %', role_name; end if;
    if app_private.read_customer_consent_state(role_actor,query)->>'status' is distinct from 'denied' then raise exception 'CONSENT_ROLE_READ_DENIED: %', role_name; end if;
  end loop;
  if app_private.record_customer_consent(actor,request || jsonb_build_object('extra',true))->>'status' is distinct from 'rejected' then raise exception 'CONSENT_RECORD_EXTRA_KEY'; end if;
  if app_private.read_customer_consent_state(actor,query || jsonb_build_object('extra',true))->>'status' is distinct from 'rejected' then raise exception 'CONSENT_READ_EXTRA_KEY'; end if;
  if app_private.read_customer_consent_state(actor,query || jsonb_build_object('limit',0))->>'status' is distinct from 'rejected' then raise exception 'CONSENT_LIMIT_ZERO'; end if;
  if app_private.read_customer_consent_state(actor,query || jsonb_build_object('limit',-1))->>'status' is distinct from 'rejected' then raise exception 'CONSENT_LIMIT_NEGATIVE'; end if;
  if app_private.read_customer_consent_state(actor,query || jsonb_build_object('limit',51))->>'status' is distinct from 'rejected' then raise exception 'CONSENT_LIMIT_TOO_HIGH'; end if;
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
  for i in 1..5 loop
    result := app_private.record_customer_consent(actor, request || jsonb_build_object(
      'customerId',empty_customer,'idempotencyKey',gen_random_uuid(),
      'state',case when i % 2 = 0 then 'revoked' else 'granted' end,'reason','Pagination test'));
    if result->>'status' is distinct from 'ok' then raise exception 'CONSENT_PAGINATION_INSERT'; end if;
  end loop;
  select array_agg(id order by received_at desc,id desc) into expected_ids
    from app.customer_consents where restaurant_id=ra and customer_id=empty_customer;
  if cardinality(expected_ids) <> 5 then raise exception 'CONSENT_PAGINATION_FIXTURE'; end if;
  page_query := jsonb_build_object('schemaVersion',1,'restaurantId',ra,'customerId',empty_customer,'limit',2);
  loop
    page_count := page_count + 1;
    if page_count > 3 then raise exception 'CONSENT_PAGINATION_TOO_MANY_PAGES'; end if;
    result := app_private.read_customer_consent_state(actor,page_query);
    if result->>'status' is distinct from 'ok' then raise exception 'CONSENT_PAGINATION_STATUS'; end if;
    if jsonb_typeof(result->'events') is distinct from 'array' or jsonb_array_length(result->'events') <> (case when page_count < 3 then 2 else 1 end) then raise exception 'CONSENT_PAGINATION_PAGE_SIZE'; end if;
    for event in select value from jsonb_array_elements(result->'events') loop
      event_id := (event->>'id')::uuid; event_ts := (event->>'receivedAt')::timestamptz;
      if event_id is null or event_ts is null then raise exception 'CONSENT_PAGINATION_EVENT'; end if;
      if event_id = any(actual_ids) then raise exception 'CONSENT_PAGINATION_OVERLAP'; end if;
      if previous_ts is not null and (previous_ts,previous_id) <= (event_ts,event_id) then raise exception 'CONSENT_PAGINATION_ORDER'; end if;
      actual_ids := array_append(actual_ids,event_id); previous_ts := event_ts; previous_id := event_id;
    end loop;
    cursor_value := result->>'nextCursor';
    if page_count < 3 and cursor_value is null then raise exception 'CONSENT_PAGINATION_EARLY_END'; end if;
    if page_count = 3 and (result->'nextCursor' is distinct from 'null'::jsonb) then raise exception 'CONSENT_PAGINATION_FINAL_CURSOR'; end if;
    exit when cursor_value is null;
    page_query := page_query || jsonb_build_object('cursor',cursor_value);
  end loop;
  if actual_ids is distinct from expected_ids then raise exception 'CONSENT_PAGINATION_GAPS_OR_TOTAL'; end if;
  begin
    truncate app.customer_consents;
    raise exception 'CONSENT_TRUNCATE_SUCCEEDED';
  exception when insufficient_privilege then null; end;
  set local session_replication_role = replica;
  begin
    update app.customer_consents set state='revoked' where restaurant_id=ra;
    raise exception 'CONSENT_REPLICA_UPDATE_SUCCEEDED';
  exception when insufficient_privilege then null; end;
  begin
    delete from app.customer_consents where restaurant_id=ra;
    raise exception 'CONSENT_REPLICA_DELETE_SUCCEEDED';
  exception when insufficient_privilege then null; end;
  set local session_replication_role = origin;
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
