-- One read-only snapshot per export. Keep student details out of the polling API.
begin;
set local lock_timeout='4s';

create function public.meet_daily_roster(
  p_token text, p_event uuid, p_day uuid, p_phone boolean default false
) returns jsonb language plpgsql stable security definer
set search_path=pg_catalog,extensions,public,pg_temp as $$
declare
  result jsonb;
  as_of timestamptz := statement_timestamp();
begin
  if not exists (
    select from public.app_sessions s join public.users u on u.id=s.user_id
    where s.token_hash=encode(digest(p_token,'sha256'),'hex')
      and s.expires_at>as_of and u.role='ADMIN'
  ) then
    raise exception 'กรุณาเข้าสู่ระบบด้วยบัญชีแอดมิน';
  end if;

  select jsonb_build_object(
    'id',e.id,'title',e.title,'generated',as_of,
    'days',jsonb_agg(jsonb_build_object(
      'id',d.id,'day',d.day,'venue',d.venue,'hours',d.hours,
      'cap',d.cap[1],'overflow',d.overflow[1],
      'starts',d.starts,'ends',d.ends,
      'closed',d.closed or as_of>=meet.scan_edge(d,'ALL','late'),
      'students',coalesce((
        select jsonb_agg(jsonb_build_object(
          'sid',u.student_id,'name',u.full_name,'faculty',u.faculty,'major',u.major,
          'group',u.class_group,'year',u.study_year,'enrollment',u.enrollment_year,
          'stamp',x.stamp,'state',x.state,'arrived',x.arrived,'finished',x.finished,
          'eligible',coalesce(x.eligible,u.study_year=any(d.years),false),
          'issued',c.issued
        ) || case when p_phone then jsonb_build_object('phone',u.phone) else '{}'::jsonb end
        order by x.stamp,u.student_id)
        from meet.entries x join public.users u on u.id=x.uid
        left join meet.codes c on c.did=x.did and c.uid=x.uid
        where x.did=d.id and x.state in ('BOOKED','IN','DONE')
      ),'[]'::jsonb)
    ) order by d.day)
  ) into result
  from meet.events e join meet.days d on d.eid=e.id
  where e.id=p_event and (p_day is null or d.id=p_day)
    and not exists (select from meet.trash t where t.eid=e.id)
  group by e.id;
  if result is null then raise exception 'ไม่พบกิจกรรมหรือวันที่เลือก'; end if;
  return result;
end $$;

revoke all on function public.meet_daily_roster(text,uuid,uuid,boolean) from public;
grant execute on function public.meet_daily_roster(text,uuid,uuid,boolean) to anon,authenticated;
notify pgrst,'reload schema';
commit;
