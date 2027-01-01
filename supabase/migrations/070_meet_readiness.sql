-- Admin-only aggregate snapshot. No impersonation, QR generation or reservations.
begin;
set local lock_timeout='4s';
create function public.admin_meet_readiness(p_token text,p_event uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$
declare actor uuid:=event_pass_private.admin_id(p_token); result jsonb;
begin
 if actor is null then raise insufficient_privilege using message='เฉพาะผู้ดูแลระบบ'; end if;
 if not exists(select from meet.events e where e.id=p_event and not exists(select from meet.trash where eid=e.id))
 then raise exception 'ไม่พบกิจกรรม';end if;
 with earned as (
   select x.uid,count(*) n from meet.entries x join meet.days b on b.id=x.did
   where b.eid=p_event and x.state='DONE' and x.eligible group by x.uid
 )
 select jsonb_agg(jsonb_build_object(
   'id',d.id,
   'assigned',(select count(*) from meet.assignments a join public.users u on u.id=a.actor
      where a.did=d.id and a.enabled and a.since<d.ends and a.until_at>d.starts and u.role in ('CLUB','STUDENT','STAFF')),
   'free',(select count(*) from meet.codes where did=d.id and uid is null),
   'need',(select count(*) from meet.entries x join public.users u on u.id=x.uid
      left join earned n on n.uid=x.uid
      where x.did=d.id and not exists(select from meet.codes c where c.did=d.id and c.uid=x.uid)
      and ((x.state='DONE' and x.eligible) or
       (x.state in ('BOOKED','IN') and coalesce(x.eligible,u.study_year=any(d.years),false)
        and (e.code_limit is null or coalesce(n.n,0)<e.code_limit)))),
   'games',coalesce((
     select jsonb_agg((g-'quota')||jsonb_build_object(
       'from',greatest(d.opens,r.opens),'until',least(d.closes,r.closes,
          (d.day+(g->>'start')::time) at time zone 'Asia/Bangkok'),
       'limits',case when exists(select from meet.fixture_caps fc where fc.eid=d.eid and fc.fixture=r.fixture)
          then meet.fixture_directory(d.eid,r.fixture) else '[]'::jsonb end)
       order by g->>'start',r.fixture)
     from jsonb_array_elements(meet.join_fixtures(d,null)) g
     join meet.seat_rules r on r.eid=d.eid and r.fixture=(g->>'id')::integer
   ),'[]'::jsonb)
 ) order by d.day) into result from meet.days d join meet.events e on e.id=d.eid where d.eid=p_event;
 return jsonb_build_object('time',now(),'days',coalesce(result,'[]'::jsonb))
   || meet.quota_admin(p_event,actor,'{}'::jsonb,false);
end $$;
revoke all on function public.admin_meet_readiness(text,uuid) from public;
grant execute on function public.admin_meet_readiness(text,uuid) to anon,authenticated;
notify pgrst,'reload schema';
commit;
