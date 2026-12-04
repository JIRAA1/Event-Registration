begin;
create or replace function public.admin_system_presence(p_token text) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if event_pass_private.admin_id(p_token) is null then raise exception 'สงวนสิทธิ์เฉพาะแอดมิน'; end if;
 return (select jsonb_build_object(
  'students',count(*) filter(where role='STUDENT'),
  'staff',count(*) filter(where role='STAFF'),
  'admins',count(*) filter(where role='ADMIN'))
  from public.users u where exists(select 1 from public.app_sessions s where s.user_id=u.id
   and s.expires_at>now() and s.last_seen_at>=clock_timestamp()-interval '2 minutes'));
end $$;
revoke all on function public.admin_system_presence(text) from public;
grant execute on function public.admin_system_presence(text) to anon,authenticated;
notify pgrst,'reload schema';
commit;
