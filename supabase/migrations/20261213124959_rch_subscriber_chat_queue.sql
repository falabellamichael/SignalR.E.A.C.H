-- Billing-period output priority. The existing RPC remains authoritative for
-- authentication, entitlements, replay, release and settlement. No wallet grants.
alter table reach_accounts.plus_requests add column chat_period_end bigint;
create table reach_accounts.chat_period_outputs (
  account_id text not null references reach_accounts.accounts(id),
  plan_version text not null,
  period_end bigint not null,
  output_tokens bigint not null default 0 check (output_tokens >= 0),
  primary key(account_id,plan_version,period_end)
);
alter table reach_accounts.chat_period_outputs enable row level security;
revoke all on reach_accounts.chat_period_outputs from public,anon,authenticated;
grant select,insert,update on reach_accounts.chat_period_outputs to service_role;

create function public.reach_chat_store(p_operation text, p_payload jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $function$
declare
  a reach_accounts.accounts%rowtype;
  r reach_accounts.plus_requests%rowtype;
  v_now bigint := (extract(epoch from statement_timestamp())*1000)::bigint;
  policy_state jsonb;
  allowance jsonb;
  reply jsonb;
  period_version text;
  period_end_ms bigint;
  used bigint := 0;
  generated bigint;
  rid text;
  basic boolean;
begin
  if p_operation='settle_request' then
    select * into r from reach_accounts.plus_requests where id=p_payload->>'reservationId';
    if r.chat_period_end is null then
      return public.reach_request_store(p_operation,p_payload);
    end if;
    -- Same lock order as the existing ledger. Only the first settlement counts.
    perform 1 from reach_accounts.accounts where id=r.account_id for update;
    select * into r from reach_accounts.plus_requests where id=r.id for update;
    if r.status='settled' then return jsonb_build_object('result',null); end if;
    generated := (p_payload->>'completionTokens')::bigint;
    if generated is null or generated < 0 then perform reach_accounts.fail('invalid_reservation'); end if;
    reply := public.reach_request_store(p_operation,p_payload);
    insert into reach_accounts.chat_period_outputs as counter(account_id,plan_version,period_end,output_tokens)
      values (r.account_id,r.plan_version,r.chat_period_end,generated)
      on conflict(account_id,plan_version,period_end) do update
        set output_tokens=counter.output_tokens+excluded.output_tokens;
    return reply;
  end if;

  if p_operation is null or p_operation not in ('request_allowance','reserve_request') then
    perform reach_accounts.fail('invalid_operation');
  end if;
  p_payload := p_payload || jsonb_build_object('now',v_now);
  select * into a from reach_accounts.accounts where id=p_payload->>'accountId' for update;
  if not found then perform reach_accounts.fail('account_missing'); end if;
  policy_state := public.reach_request_store('request_allowance',p_payload);
  allowance := policy_state#>'{result,allowance}';
  basic := coalesce((allowance->>'basicActive')::boolean,false);
  if a.role='admin' or not (basic or coalesce((allowance->>'plusActive')::boolean,false)) then
    if p_operation='request_allowance' then return policy_state; end if;
    return public.reach_request_store(p_operation,p_payload);
  end if;
  if (allowance->>'trialActive')::boolean then
    period_version := 'trial_'||a.id;
    period_end_ms := a.trial_ends_at;
  else
    period_version := a.plan_version;
    period_end_ms := a.plan_expires;
  end if;
  if period_version is null or period_end_ms is null or period_end_ms<=v_now then
    perform reach_accounts.fail('subscription_expired');
  end if;
  select coalesce(max(output_tokens),0) into used from reach_accounts.chat_period_outputs
    where account_id=a.id and plan_version=period_version and period_end=period_end_ms;
  if p_operation='request_allowance' then
    return jsonb_set(policy_state,'{result,allowance,chatOutputTokens}',to_jsonb(used));
  end if;
  if (p_payload->>'model') is null or p_payload->>'model' not in ('qwen4-35b','qwen4-35b-petpig') then
    perform reach_accounts.fail('model_not_entitled');
  end if;
  if basic then
    -- Basic chat now uses the same zero-charge reservation table as Plus.
    -- Other Basic services keep the existing request/overage ledger.
    if (p_payload->>'modelQualified')::boolean is distinct from true then
      perform reach_accounts.fail('model_not_entitled');
    end if;
    if coalesce(p_payload->>'requestId','') !~ '^[a-zA-Z0-9._:-]{1,128}$'
      or coalesce(length(p_payload->>'fingerprint'),0) not between 1 and 128
      or coalesce(p_payload->>'reservationId','') !~ '^[a-f0-9]{64}$'
      then perform reach_accounts.fail('invalid_reservation'); end if;
    if exists(select 1 from reach_accounts.request_reservations where account_id=a.id and request_id=p_payload->>'requestId' and status<>'released') then
      return public.reach_request_store(p_operation,p_payload);
    end if;
    if exists(select 1 from reach_accounts.reservations where account_id=a.id and request_id=p_payload->>'requestId')
      or exists(select 1 from reach_accounts.request_reservations where account_id=a.id and request_id=p_payload->>'requestId')
      then perform reach_accounts.fail('idempotency_conflict'); end if;
    select * into r from reach_accounts.plus_requests where account_id=a.id and request_id=p_payload->>'requestId' for update;
    if found then
      if r.model is distinct from p_payload->>'model' or r.fingerprint is distinct from p_payload->>'fingerprint'
        then perform reach_accounts.fail('idempotency_conflict'); end if;
      if r.status<>'released' then
        return jsonb_build_object('result',jsonb_build_object('id',r.id,'status',r.status,'fresh',false,'replay',r.replay::jsonb));
      end if;
    end if;
    if a.usd_debt>0 then perform reach_accounts.fail('usage_debt'); end if;
    if r.id is null then
      rid:=p_payload->>'reservationId';
      insert into reach_accounts.plus_requests(id,account_id,request_id,model,fingerprint,plan_version,status,created)
        values(rid,a.id,p_payload->>'requestId',p_payload->>'model',p_payload->>'fingerprint',period_version,'reserved',v_now);
    else
      rid:=r.id;
      update reach_accounts.plus_requests set plan_version=period_version,status='reserved',replay=null,reason=null,created=v_now where id=rid;
    end if;
    reply:=jsonb_build_object('result',jsonb_build_object('id',rid,'status','reserved','fresh',true,'replay',null));
  else
    reply:=public.reach_request_store(p_operation,p_payload);
  end if;
  if (reply#>>'{result,fresh}')::boolean then
    update reach_accounts.plus_requests set chat_period_end=period_end_ms
      where id=reply#>>'{result,id}' and account_id=a.id and plan_version=period_version;
    if not found then perform reach_accounts.fail('invalid_reservation'); end if;
    reply:=jsonb_set(reply,'{result,chatOutputTokens}',to_jsonb(used));
    reply:=jsonb_set(reply,'{result,chatPeriodEnd}',to_jsonb(period_end_ms));
  end if;
  return reply;
end;
$function$;
revoke all on function public.reach_chat_store(text,jsonb) from public,anon,authenticated;
grant execute on function public.reach_chat_store(text,jsonb) to service_role;
