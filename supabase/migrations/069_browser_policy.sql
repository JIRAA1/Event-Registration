begin;
set local lock_timeout = '5s';

alter table event_pass_private.registration_settings
  add column require_chrome_safari boolean not null default true;

-- The gate runs before login. Never expose the settings row or its issue key.
create function public.browser_required() returns boolean
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select require_chrome_safari from event_pass_private.registration_settings where singleton
$$;

create function public.admin_set_browser_required(p_token text, p_required boolean) returns boolean
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare uid uuid := event_pass_private.admin_id(p_token);
begin
  if uid is null then raise exception 'สงวนสิทธิ์เฉพาะแอดมิน'; end if;
  if p_required is null then raise exception 'กรุณาระบุการใช้งานเบราว์เซอร์'; end if;
  update event_pass_private.registration_settings set require_chrome_safari=p_required
    where singleton and require_chrome_safari is distinct from p_required;
  if found then
    insert into event_pass_private.security_audit(actor,action,reason)
    values(uid,'UPDATE_BROWSER_POLICY',case when p_required then 'Chrome/Safari' else 'Any' end);
  elsif not exists(select from event_pass_private.registration_settings where singleton) then
    raise exception 'ไม่พบการตั้งค่าระบบ';
  end if;
  return p_required;
end $$;

revoke all on function public.browser_required(), public.admin_set_browser_required(text,boolean) from public;
grant execute on function public.browser_required(), public.admin_set_browser_required(text,boolean) to anon,authenticated;
notify pgrst,'reload schema';
commit;
