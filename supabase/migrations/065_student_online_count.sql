begin;
-- Match admin_system_presence's two-minute window without returning any roster or staff data.
create function public.student_online_count(p_token text) returns integer
language plpgsql stable security definer set search_path=pg_catalog,extensions,public,pg_temp as $$
declare cutoff timestamptz:=statement_timestamp();
begin
 if not exists (
  select from public.app_sessions s join public.users u on u.id=s.user_id
  where s.token_hash=encode(digest(p_token,'sha256'),'hex') and s.expires_at>cutoff and u.role='STUDENT'
 ) then raise exception 'กรุณาเข้าสู่ระบบด้วยบัญชีนักศึกษา' using errcode='42501'; end if;
 return (select count(distinct s.user_id)::integer
  from public.app_sessions s join public.users u on u.id=s.user_id
  where u.role='STUDENT' and s.expires_at>cutoff and s.last_seen_at>=cutoff-interval '2 minutes');
end $$;
revoke all on function public.student_online_count(text) from public;
grant execute on function public.student_online_count(text) to anon,authenticated;
notify pgrst,'reload schema';
commit;
