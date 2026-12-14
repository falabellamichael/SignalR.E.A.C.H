-- Keep the one-time sign-in proof and all account access checks in the existing RPC.
-- Older sessions retain the expiry already delivered to their clients.
alter table reach_accounts.sessions add column absolute_expires bigint;
alter function reach_accounts.token_account_store(text,jsonb) rename to token_account_store_before_persistence;
create function reach_accounts.token_account_store(p_operation text, p_payload jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  now_ms bigint := (p_payload->>'now')::bigint;
  idle_ms constant bigint := 2592000000; -- 30 days
  deadline bigint := now_ms + 31536000000; -- one year
  result jsonb;
begin
  if p_operation = 'authenticate' then
    update reach_accounts.sessions
       set expires = least(absolute_expires, now_ms + idle_ms)
     where hash = p_payload->>'sessionHash' and expires > now_ms
       and expires < absolute_expires and expires <= now_ms + idle_ms - 86400000;
  end if;
  result := reach_accounts.token_account_store_before_persistence(p_operation, p_payload);
  if p_operation = 'exchange' and result->'result'->>'expiresAt' is not null then
    update reach_accounts.sessions set expires = now_ms + idle_ms, absolute_expires = deadline
     where hash = p_payload->>'sessionHash';
    result := jsonb_set(result, '{result,expiresAt}', to_jsonb(reach_accounts.iso_time(deadline)));
  end if;
  return result;
end;
$$;
revoke execute on function reach_accounts.token_account_store(text,jsonb) from public,anon,authenticated;
grant execute on function reach_accounts.token_account_store(text,jsonb) to service_role;
