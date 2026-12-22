-- Opt-in upper bounds for confirmed seats. No rewrites to users, bookings or single-day events.
begin;
set local lock_timeout='4s';
create table meet.quotas (
  did uuid not null references meet.days on delete cascade,
  faculty_id uuid not null references public.academic_faculties on delete cascade,
  program text not null default '', -- empty = entire faculty
  cap integer not null check(cap>=0),
  primary key(did,faculty_id,program)
);
revoke all on meet.quotas from public,anon,authenticated;

-- Imported names include programme lengths, named majors and specializations.
-- Match only explicit labels. Keep any other names available in the admin directory.
create function meet.program(raw text) returns text language sql immutable
set search_path=pg_catalog as $$
 select trim(coalesce(substring(s from '\(วิชาเอก([^()]+)\)$'),
   regexp_replace(s,'\s*\(แขนงวิชา[^()]+\)$','')))
 from (select trim(regexp_replace(coalesce(raw,''),'\s*\([0-9]+\s*ปี\)','', 'g')) s) t
$$;

create function meet.quota_counts(day_id uuid)
returns table(faculty_id uuid, faculty text, program text, cap integer, used bigint)
language sql stable set search_path=pg_catalog as $$
  with seats as materialized (
    select trim(u.faculty) fac, meet.program(u.major) subject
    from meet.entries x join public.users u on x.uid=u.id
    where x.did=day_id and x.state in ('BOOKED','IN','DONE')
  ), totals as (
    select fac,case when grouping(subject)=1 then '' else subject end subject,count(*) n
    from seats group by grouping sets ((fac),(fac,subject))
    having grouping(subject)=1 or subject<>''
  )
  select q.faculty_id,f.name::text,q.program,q.cap,coalesce(t.n,0)
  from meet.quotas q join public.academic_faculties f on f.id=q.faculty_id
  left join totals t on t.fac=f.name and t.subject=q.program where q.did=day_id
$$;

-- For a calendar load aggregate all applicable dates in one pass. During booking
-- request just the locked day, using the same definition of a confirmed seat.
create function meet.my_limits(day_id uuid,student uuid) returns jsonb
language plpgsql stable set search_path=pg_catalog as $$
declare fac uuid; fac_name text; subject text;
begin
 if not exists(select from meet.quotas where day_id is null or did=day_id) then return '{}';end if;
 select f.id,f.name,meet.program(u.major) into fac,fac_name,subject from public.users u
 left join public.academic_faculties f on f.name=trim(u.faculty) where u.id=student;
 return (
   with rules as materialized (
     select q.did,q.program,q.cap,
       fac is null or (q.program<>'' and subject='') as unknown_profile
     from meet.quotas q
     where (day_id is null or q.did=day_id)
       and (fac is null or (q.faculty_id=fac and (subject='' or q.program in ('',subject))))
   ), by_name as materialized (
     select x.did,u.major,count(*) n
     from meet.entries x join public.users u on u.id=x.uid
     where x.state in ('BOOKED','IN','DONE') and x.did in (select did from rules)
       and (day_id is null or x.did=day_id) and trim(u.faculty)=fac_name
     group by x.did,u.major
   ), totals as (
     select did,sum(n) total,sum(n) filter(where meet.program(major)=subject) matching
     from by_name group by did
   ), calendar as (
     select r.did,case when bool_or(r.unknown_profile) then
       '[{"kind":"unknown","cap":0,"used":0,"name":""}]'::jsonb
     else jsonb_agg(jsonb_build_object(
       'kind',case when r.program='' then 'faculty' else 'major' end,
       'name',coalesce(nullif(r.program,''),fac_name),
       'used',coalesce(case when r.program='' then t.total else t.matching end,0),'cap',r.cap
     ) order by r.program) end items
     from rules r left join totals t using(did) group by r.did
   )
   select coalesce(jsonb_object_agg(did,items),'{}') from calendar
 );
end $$;

-- Rank by major first, then faculty, then global seat order.
create or replace function meet.promote(d meet.days) returns void language plpgsql
set search_path=pg_catalog as $$
declare free bigint;
begin
 if d.closed or clock_timestamp()>=d.ends or not exists(
   select from meet.entries where did=d.id and state='WAIT') then return; end if;
 if not d.overflow[1] then
   free:=d.cap[1]-(select count(*) from meet.entries where did=d.id and state in ('BOOKED','IN','DONE'));
   if free<=0 then return; end if;
 end if;
 with limits as materialized (select * from meet.quota_counts(d.id)),
 waiting as (
   select x.uid,x.stamp,f.id fac,meet.program(u.major) subject
   from meet.entries x join public.users u on u.id=x.uid
   left join public.academic_faculties f on f.name=trim(u.faculty)
   where x.did=d.id and x.state='WAIT'
 ), ranked as (
   select w.*,m.cap-m.used major_left,a.cap-a.used faculty_left,
     row_number() over(partition by w.fac,w.subject order by w.stamp,w.uid) major_n
   from waiting w
   left join limits m on m.faculty_id=w.fac and m.program=w.subject and m.program<>''
   left join limits a on a.faculty_id=w.fac and a.program=''
   where not exists(select from limits) or (w.fac is not null and
     (w.subject<>'' or not exists(select from limits where faculty_id=w.fac and program<>'')))
 ), candidates as (
   select r.*,row_number() over(partition by fac order by stamp,uid) faculty_n
   from ranked r where major_left is null or major_n<=major_left
 ), moved as (
   update meet.entries set state='BOOKED',stamp=clock_timestamp()
   where did=d.id and state='WAIT' and uid in (
     select uid from candidates where faculty_left is null or faculty_n<=faculty_left
     order by stamp,uid limit free
   ) returning uid
 )
 insert into meet.log(eid,did,uid,action,detail)
 select d.eid,d.id,uid,'QUEUE','ได้ที่นั่งจากคิวสำรอง' from moved;
end $$;

-- Called only after meet_api's administrator, trash and event-lock checks.
create function meet.quota_admin(ev uuid,actor_id uuid,p jsonb,writing boolean) returns jsonb
language plpgsql set search_path=pg_catalog as $$
declare catalog jsonb; fac uuid; subject text; quota int; all_days boolean;
  target uuid; prev jsonb; d meet.days; fac_name text;
begin
 with names as (
    select faculty_id id,name raw from public.academic_majors
    union select f.id,trim(u.major) from public.users u join public.academic_faculties f on f.name=trim(u.faculty)
      where u.role='STUDENT' and nullif(trim(u.major),'') is not null
    union select q.faculty_id,q.program from meet.quotas q join meet.days b on b.id=q.did
      where b.eid=ev and q.program<>''
 ), subjects as (
   select id,meet.program(raw) label,array_agg(raw order by raw) filter(where raw<>meet.program(raw)) aliases
   from names group by id,meet.program(raw)
 )
 select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'name',f.name,'majors',
   coalesce((select jsonb_agg(jsonb_build_object('name',s.label,'aliases',s.aliases) order by s.label)
     from subjects s where s.id=f.id and s.label<>''),'[]')) order by f.name),'[]') into catalog
 from public.academic_faculties f;
 if writing then
   fac:=(p->>'faculty')::uuid; subject:=p->>'program'; target:=(p->>'day')::uuid;
   all_days:=coalesce((p->>'all')::boolean,false);
   select name into fac_name from public.academic_faculties where id=fac;
   if fac_name is null or subject is null or (subject<>'' and not exists(
     select from jsonb_array_elements(catalog) f cross join lateral jsonb_array_elements(f->'majors') m
     where f->>'id'=fac::text and m->>'name'=subject
   )) or not exists(select from meet.days where id=target and eid=ev) then
     raise exception 'ตรวจสอบคณะ สาขา และวันกิจกรรม';
   end if;
   if not (p ? 'cap') or (p->'cap'<>'null'::jsonb and
      (jsonb_typeof(p->'cap')<>'number' or p->>'cap'!~'^[0-9]{1,9}$')) then
     raise exception 'ระบุจำนวนเต็มตั้งแต่ 0 ขึ้นไป หรือเลือกไม่จำกัด';
   end if;
   quota:=(p->>'cap')::int;
   select jsonb_object_agg(b.id,q.cap) into prev
   from meet.days b left join meet.quotas q on q.did=b.id and q.faculty_id=fac and q.program=subject
   where b.eid=ev and (all_days or b.id=target);
   if prev is distinct from p->'before' then raise exception 'โควตาเปลี่ยนไปแล้ว กรุณาโหลดใหม่';end if;
   for d in select * from meet.days where eid=ev and (all_days or id=target) order by day for update loop
     if (prev->>d.id::text)::int is not distinct from quota then continue;end if;
     if quota is null then
       delete from meet.quotas where did=d.id and faculty_id=fac and program=subject;
     else
       insert into meet.quotas(did,faculty_id,program,cap) values(d.id,fac,subject,quota)
       on conflict(did,faculty_id,program) do update set cap=excluded.cap;
     end if;
     insert into meet.log(eid,did,actor,action,detail) values(ev,d.id,actor_id,'quota',
       concat_ws(' · ',fac_name,nullif(subject,''),coalesce(prev->>d.id::text,'ไม่จำกัด')||' → '||coalesce(quota::text,'ไม่จำกัด')));
     perform meet.promote(d);
   end loop;
 end if;
 return jsonb_build_object('catalog',catalog,'rules',coalesce((
   select jsonb_agg(to_jsonb(q)||jsonb_build_object('did',b.id) order by b.day,q.faculty,q.program)
   from meet.days b cross join lateral meet.quota_counts(b.id) q where b.eid=ev
 ),'[]'));
end $$;

revoke all on function meet.program(text),meet.quota_counts(uuid),meet.my_limits(uuid,uuid),
 meet.quota_admin(uuid,uuid,jsonb,boolean),meet.promote(meet.days) from public,anon,authenticated;

-- Patch only the multi-day calendar and the pre-admission step inside its existing lock.
do $migration$
declare
 src text:=replace(pg_get_functiondef('public.meet_api(text,text,jsonb)'::regprocedure),chr(13),'');
 info text:=pg_get_functiondef('public.meet_registration_info(uuid,text)'::regprocedure);
begin
 if strpos(src,'meet.trash')=0 or strpos(src,'pg_advisory_xact_lock(')=0 or
   strpos(src,'if k is null or k not in (0,1)')=0 then raise exception 'Expected meet 058';end if;
 src:=replace(src,$old$if p_action='list' then$old$,
  $new$if p_action='list' then
    if role_name='STUDENT' then v:=meet.my_limits(null,me);end if;$new$);
 src:=replace(src,$old$'counts',array[counts.viewers,counts.players],$old$,
  $new$'counts',array[counts.viewers,counts.players],
   'limits',case when role_name='STUDENT' then coalesce(v->b.id::text,'[]'::jsonb) end,$new$);
 src:=replace(src,$old$if p_action='report' and admin then$old$,
  $new$if p_action in ('quota_view','quota_set') and admin then
    return meet.quota_admin(ev,me,p,p_action='quota_set');
  end if;
  if p_action='report' and admin then$new$);
 src:=replace(src,$old$if k=0 then st:='CANCEL';$old$,
  $new$if k=1 and coalesce(r.state,'')<>'BOOKED' then
    select value into v from jsonb_array_elements(meet.my_limits(d.id,who.id)->d.id::text)
    where (value->>'used')::bigint >= (value->>'cap')::bigint limit 1;
    if found then
      if v->>'kind'='unknown' then raise exception 'กรุณาติดต่อสตาฟเพื่อตรวจสอบคณะและสาขา';end if;
      raise exception 'โควตา% % เต็มแล้ว วันที่ %',case when v->>'kind'='major' then 'สาขา' else 'คณะ' end,v->>'name',d.day;
    end if;
  end if;
  if k=0 then st:='CANCEL';$new$);
 info:=replace(info,$old$'waitlist',b.waitlist,$old$,
  $new$'waitlist',b.waitlist,'has_limits',exists(select from meet.quotas q where q.did=b.id),$new$);
 if strpos(src,'v->b.id::text')=0 or strpos(src,'meet.my_limits(null,me)')=0 or strpos(src,'meet.quota_admin(ev,me')=0 or
    strpos(src,'meet.my_limits(d.id,who.id)')=0 or strpos(info,'has_limits')=0 then
   raise exception 'Unexpected registration routines';
 end if;
 execute src;
 execute info;
end $migration$;
notify pgrst,'reload schema';
commit;
