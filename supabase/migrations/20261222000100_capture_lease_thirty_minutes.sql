-- Extends the attention-lease heartbeat to 30 minutes (was 5 minutes).
-- The web workspace renews immediately on mount and every minute while visible, including idle pauses.

begin;

create or replace function app_private.renew_capture_lease(p_actor_id uuid,p_command jsonb)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare
  restaurant uuid;branch uuid;capture uuid;requested_lease uuid;member uuid;
  observed timestamptz;expires timestamptz;
  current_capture app.capture_drafts%rowtype;
begin
  if p_actor_id is null
    or not app_private.jsonb_has_exact_keys(p_command,array['schemaVersion','scope','captureDraftId','attentionLeaseId'])
    or not app_private.jsonb_has_exact_keys(p_command->'scope',array['restaurantId','branchId'])
    or p_command->'schemaVersion' is distinct from '1'::jsonb
  then return jsonb_build_object('status','rejected');end if;
  begin
    restaurant:=(p_command#>>'{scope,restaurantId}')::uuid;branch:=(p_command#>>'{scope,branchId}')::uuid;
    capture:=(p_command->>'captureDraftId')::uuid;requested_lease:=(p_command->>'attentionLeaseId')::uuid;
  exception when invalid_text_representation then return jsonb_build_object('status','rejected');end;
  if restaurant is null or branch is null or capture is null or requested_lease is null
  then return jsonb_build_object('status','rejected');end if;
  select m.id into member from app.memberships m join app.branches b on b.id=m.branch_id and b.restaurant_id=m.restaurant_id
    join app.restaurants r on r.id=m.restaurant_id join app.membership_role_grants g on g.membership_id=m.id
    where m.user_id=p_actor_id and m.restaurant_id=restaurant and m.branch_id=branch and m.revoked_at is null
      and b.disabled_at is null and r.disabled_at is null and g.revoked_at is null
      and g.role_code in ('owner','admin','manager','supervisor','cashier','waiter') order by g.role_code limit 1 for share of m,b,r,g;
  if member is null then return jsonb_build_object('status','denied');end if;
  select * into current_capture from app.capture_drafts
    where restaurant_id=restaurant and branch_id=branch and id=capture for update;
  if not found then return jsonb_build_object('status','missing');end if;
  -- Observe after the row lock so lock wait time counts toward the lease.
  observed:=greatest(date_trunc('milliseconds',clock_timestamp()),current_capture.updated_at);
  if current_capture.status<>'draft' or current_capture.attention_status<>'claimed'
    or current_capture.recovery_expires_at<=observed
  then return jsonb_build_object('status','conflict','reason','not_active');end if;
  -- Another station owns the capture (claimed/taken over/transferred rotate the lease id or owner).
  if current_capture.owner_membership_id is distinct from member
    or current_capture.attention_lease_id is distinct from requested_lease
  then return jsonb_build_object('status','conflict','reason','taken');end if;
  -- Heartbeat: only moves the expiry forward (idempotent under replay/retry), never changes
  -- version, updated_at, owner or lease id, so it cannot race an autosave's expectedVersion.
  expires:=greatest(current_capture.attention_lease_expires_at,observed+interval '30 minutes');
  update app.capture_drafts set attention_lease_expires_at=expires
    where restaurant_id=restaurant and branch_id=branch and id=capture;
  return jsonb_build_object('status','applied','record',jsonb_build_object('schemaVersion',1,
    'captureDraftId',capture::text,'attentionLeaseId',requested_lease::text,
    'attentionLeaseExpiresAt',to_char(expires at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'version',current_capture.version));
end
$function$;
alter function app_private.renew_capture_lease(uuid,jsonb) owner to postgres;
revoke all on function app_private.renew_capture_lease(uuid,jsonb) from public,anon,authenticated,service_role,app_api;
grant execute on function app_private.renew_capture_lease(uuid,jsonb) to app_api;
comment on function app_private.renew_capture_lease(uuid,jsonb) is
  'Server-only attention-lease heartbeat for the owner of a claimed draft; extends expiry by 30 minutes, no version bump, conflict(taken|not_active) otherwise.';

commit;
