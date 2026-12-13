begin;
grant delete on reach_accounts.api_keys to service_role;
create function public.reach_delete_revoked_key(p_operation text,p_payload jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
begin
  if p_operation is distinct from 'delete' then perform reach_accounts.fail('invalid_operation'); end if;
  delete from reach_accounts.api_keys
    where id = p_payload->>'id' and account_id = p_payload->>'accountId' and revoked is not null;
  if not found then perform reach_accounts.fail('api_key_missing'); end if;
  return jsonb_build_object('result',jsonb_build_object('deleted',true));
end;
$$;
revoke execute on function public.reach_delete_revoked_key(text,jsonb) from public,anon,authenticated;
grant execute on function public.reach_delete_revoked_key(text,jsonb) to service_role;
commit;
