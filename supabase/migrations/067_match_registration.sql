begin;
set local lock_timeout='5s';
alter table meet.days add column require_fixture boolean not null default false;
alter table meet.seats add column with_registration boolean not null default false;

create table meet.fixture_caps(
 eid uuid not null, fixture integer not null,
 faculty_id uuid not null references public.academic_faculties(id) on delete cascade,
 cap integer not null check(cap between 0 and 1000000),
 primary key(eid,fixture,faculty_id),
 foreign key(eid,fixture) references meet.seat_rules on delete cascade
);
revoke all on meet.fixture_caps from public,anon,authenticated;

-- Count the same faculty names as the day-level quota. Unknown profiles cannot
-- silently bypass a restricted match. Never return other faculties to students.
create function meet.fixture_limit(ev uuid,game int,student uuid) returns jsonb
language plpgsql stable set search_path=pg_catalog,pg_temp as $$
declare fid uuid; label text; n int; taken int;
begin
 if not exists(select from meet.fixture_caps where eid=ev and fixture=game) then return null;end if;
 select f.id,f.name into fid,label from public.users u
 join public.academic_faculties f on f.name=trim(u.faculty) where u.id=student;
 if fid is null then return '{"unknown":true,"full":true}'::jsonb; end if;
 select cap into n from meet.fixture_caps where eid=ev and fixture=game and faculty_id=fid;
 if n is null then return null;end if;
 select count(*) into taken from meet.seats s join public.users u on s.uid=u.id
 where s.eid=ev and s.fixture=game and trim(u.faculty)=label;
 return jsonb_build_object('cap',n,'used',taken,'full',taken>=n);
end $$;

create function meet.fixture_directory(ev uuid,game int) returns jsonb
language sql stable set search_path=pg_catalog,pg_temp as $$
 with totals as (
   select trim(u.faculty) label,count(*) used from meet.seats s join public.users u on u.id=s.uid
   where s.eid=ev and s.fixture=game group by trim(u.faculty)
 )
 select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'name',f.name,'cap',c.cap,'used',coalesce(t.used,0)) order by f.name),'[]')
 from public.academic_faculties f left join totals t on t.label=f.name
 left join meet.fixture_caps c on c.eid=ev and c.fixture=game and c.faculty_id=f.id
$$;

-- No student data in the picker. Recheck every condition under the event lock at booking time.
create function meet.join_fixtures(b meet.days,student uuid) returns jsonb
language sql stable set search_path=pg_catalog,pg_temp as $$
 select coalesce(jsonb_agg(jsonb_build_object(
   'id',f.id,'sport',f.data->>'sport','start',f.data->>'start','end',f.data->>'end',
   'a',coalesce(nullif(meet.slot_name(b.eid,f.data->>'a'),''),'ผู้ชนะ M'||substr(f.data->>'a',2)),
   'b',coalesce(nullif(meet.slot_name(b.eid,f.data->>'b'),''),'ผู้ชนะ M'||substr(f.data->>'b',2)),
   'active',now()>=r.opens and now()<r.closes and now()<((b.day::text||' '||(f.data->>'start'))::timestamp at time zone 'Asia/Bangkok'),
   'capacity',r.capacity,'total',t.n,'held',coalesce(t.held,false),'audience',r.audience,
   'quota',meet.fixture_limit(b.eid,f.id,student)
 ) order by f.data->>'start',f.id),'[]')
 from meet.seat_rules r join meet.fixtures f on f.eid=r.eid and f.id=r.fixture
 join meet.competitions c on c.eid=f.eid and c.published
 cross join lateral (select count(*) n,bool_or(s.uid=student) held from meet.seats s
   where s.eid=f.eid and s.fixture=f.id) t
 where r.eid=b.eid and f.data->>'day'=b.day::text and not f.removed and f.data->>'status'='planned'
   and r.enabled and r.audience<>'attended' and r.opens<b.closes and r.closes>b.opens
$$;
revoke all on function meet.fixture_limit(uuid,int,uuid),meet.fixture_directory(uuid,int),
 meet.join_fixtures(meet.days,uuid) from public,anon,authenticated;

-- Keep the existing scanner, payment and booking logic. Fail closed on schema drift.
do $patch$
declare
 src text:=replace(pg_get_functiondef('public.match_seats(text,uuid,integer,text,jsonb)'::regprocedure),chr(13),'');
 sync_src text:=replace(pg_get_functiondef('meet.sync_seats()'::regprocedure),chr(13),'');
 api text:=replace(pg_get_functiondef('public.meet_api(text,text,jsonb)'::regprocedure),chr(13),'');
 info text:=replace(pg_get_functiondef('public.meet_registration_info(uuid,text)'::regprocedure),chr(13),'');
begin
 sync_src:=replace(sync_src,$old$and audience<>'all'$old$,$new$and (audience<>'all' or with_registration)$new$);
 if strpos(sync_src,'or with_registration)')=0 then raise exception 'Unexpected sync_seats';end if;
 execute sync_src;
 src:=replace(src,'audience_choice text;', 'audience_choice text; limits jsonb; pair record; linked boolean;');
 src:=replace(src,$old$ z:=clock_timestamp();$old$,$new$
 if r='STUDENT' then
  limits:=meet.fixture_limit(p_event,p_match,actor_id);
  linked:=d.require_fixture and exists(select from meet.seats s where s.eid=p_event and s.fixture=p_match and s.uid=actor_id and s.with_registration);
 end if;
 z:=clock_timestamp();$new$);
 src:=replace(src,$old$returning * into rule;$old$,$new$returning * into rule;
  if p_data ? 'faculty_caps' then
   for pair in select * from jsonb_each_text(p_data->'faculty_caps') loop
    if pair.value is null then
     delete from meet.fixture_caps where eid=p_event and fixture=p_match and faculty_id=pair.key::uuid;
    else
     if pair.value !~ '^[0-9]{1,7}$' or pair.value::int>1000000 then raise exception 'โควตาคณะต้องเป็นจำนวนเต็มตั้งแต่ 0 ถึง 1000000';end if;
     insert into meet.fixture_caps(eid,fixture,faculty_id,cap) values(p_event,p_match,pair.key::uuid,pair.value::int)
     on conflict(eid,fixture,faculty_id) do update set cap=excluded.cap;
    end if;
   end loop;
  end if;$new$);
 src:=replace(src,$old$if seats_taken>=rule.capacity then$old$,$new$
   if (limits->>'unknown')::boolean then raise exception 'กรุณาติดต่อสตาฟเพื่อตรวจสอบคณะ';end if;
   if (limits->>'full')::boolean then raise exception 'โควตาคณะสำหรับคู่นี้เต็มแล้ว';end if;
   if seats_taken>=rule.capacity then$new$);
 src:=replace(src,$old$elsif p_action='cancel' and held then$old$,$new$elsif p_action='cancel' and held then
   if linked then raise exception 'คู่นี้ผูกกับการสมัครรายวัน กรุณายกเลิกจากหน้าลงทะเบียน'; end if;$new$);
 src:=replace(src,$old$'audience',audience_choice,'eligible'$old$,$new$
  'faculties',case when r='ADMIN' then meet.fixture_directory(p_event,p_match) end,
  'quota',case when r='STUDENT' then meet.fixture_limit(p_event,p_match,actor_id) end,
  'linked',coalesce(linked,false),'audience',audience_choice,'eligible'$new$);
 if strpos(src,'pair record')=0 or strpos(src,'linked:=d.require_fixture')=0 or strpos(src,'jsonb_each_text')=0
 or strpos(src,'if linked then')=0 or strpos(src,'โควตาคณะสำหรับคู่นี้เต็มแล้ว')=0 or strpos(src,'meet.fixture_directory')=0
 then raise exception 'Unexpected match_seats';end if;
 execute src;

 api:=replace(api,$old$'counts',array[counts.viewers,counts.players],$old$,$new$
 'join_fixtures',case when h.competition and role_name='STUDENT' and not b.closed and b.closes>z
  then meet.join_fixtures(b,me) end,
 'counts',array[counts.viewers,counts.players],$new$);
 api:=replace(api,$old$if p_action='year_policy' and admin then$old$,$new$
 if p_action='require_fixture' and admin then
  select * into strict d from meet.days where eid=ev and id=(p->>'day')::uuid for update;
  if not e.competition or d.closed then raise exception 'เลือกวันกีฬาที่ยังไม่ปิดรอบ';end if;
  if (p->>'required')::boolean and not exists(
    select from meet.seat_rules sr join meet.fixtures f on f.eid=sr.eid and f.id=sr.fixture
    join meet.competitions c on c.eid=f.eid and c.published
    where sr.eid=ev and not f.removed and f.data->>'day'=d.day::text and f.data->>'status'='planned'
      and sr.enabled and sr.audience<>'attended' and greatest(sr.opens,d.opens,z)<least(sr.closes,d.closes)
  ) then raise exception 'เผยแพร่ตารางและเปิดจองอย่างน้อย 1 คู่ในช่วงรับสมัครก่อน โดยไม่ใช้เงื่อนไขสแกนเข้าแล้ว';end if;
  update meet.days set require_fixture=(p->>'required')::boolean where id=d.id;
  insert into meet.log(eid,did,actor,action,detail) values(ev,d.id,me,'require_fixture',p->>'required');
  return '{"ok":true}'::jsonb;
 end if;
 if p_action='year_policy' and admin then$new$);
 api:=replace(api,$old$  delete from meet.tickets where did=d.id and uid=who.id;$old$,$new$
  if p_action='book' and k=1 then
    if d.require_fixture and item->>'fixture' is null then
     raise exception 'กรุณาเลือกคู่แข่งขันของวันที่ %',d.day;
    end if;
    if item->>'fixture' is not null then
     if not e.competition or not exists(
       select from meet.fixtures f join meet.seat_rules sr on sr.eid=f.eid and sr.fixture=f.id
       where f.eid=ev and f.id=(item->>'fixture')::int and f.data->>'day'=d.day::text
         and not f.removed and f.data->>'status'='planned' and sr.enabled and sr.audience<>'attended'
     ) then raise exception 'คู่แข่งขันไม่ตรงวันหรือไม่เปิดรับจอง';end if;
     if st='WAIT' and exists(select from meet.seat_rules sr where sr.eid=ev and sr.fixture=(item->>'fixture')::int and sr.audience='confirmed') then
       raise exception 'ที่นั่งรายวันเต็มแล้ว คู่นี้ไม่รับคิวสำรอง';
     end if;
     perform public.match_seats(p_token,ev,(item->>'fixture')::int,'reserve');
     update meet.seats s set with_registration=true where s.eid=ev and s.fixture=(item->>'fixture')::int and s.uid=me and s.did=d.id;
     if not found then raise exception 'จองคู่แข่งขันไม่สำเร็จ';end if;
    end if;
  end if;
  delete from meet.tickets where did=d.id and uid=who.id;$new$);
 if strpos(api,'meet.join_fixtures(b,me)')=0 or strpos(api,'set require_fixture=')=0 or
   split_part(api,'elsif (p_action=''book'' and role_name=',1) like '%perform public.match_seats%' or
   regexp_count(api,'perform public[.]match_seats')<>1 then raise exception 'Unexpected meet_api';end if;
 execute api;
 info:=replace(info,$old$'waitlist',b.waitlist,'has_limits'$old$,$new$'require_fixture',b.require_fixture,'waitlist',b.waitlist,'has_limits'$new$);
 if strpos(info,'b.require_fixture')=0 then raise exception 'Unexpected meet_registration_info';end if;
 execute info;
end $patch$;
notify pgrst,'reload schema';
commit;
