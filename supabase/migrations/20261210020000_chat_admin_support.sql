begin;

-- System support is available in both directions between active Admin accounts
-- and active employees. Other employee pairs still require an explicit grant.
-- Company Owner accounts remain hidden and unavailable under either rule.
-- Replacing the existing helper preserves its private function ACL and applies
-- the same rule to searches, conversation creation, sends and attachment writes.
create or replace function public.chat_pair_allowed(p_first uuid,p_second uuid) returns boolean
language sql stable security definer set search_path=public as $$
  select p_first<>p_second
    and exists(select 1 from public.profiles where id=p_first and is_active and status='Active' and role::text<>'Company Owner')
    and exists(select 1 from public.profiles where id=p_second and is_active and status='Active' and role::text<>'Company Owner')
    and (
      exists(select 1 from public.profiles where id in(p_first,p_second) and role::text='Admin')
      or exists(select 1 from public.chat_contacts_allowed where user_low=least(p_first,p_second) and user_high=greatest(p_first,p_second))
    );
$$;

commit;
