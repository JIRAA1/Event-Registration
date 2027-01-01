begin;
set local lock_timeout='4s';
alter table meet.days add column require_gps boolean not null default true,
 add column lock_device boolean not null default true,
 add column allow_cancel boolean not null default true,
 add column allow_walkin boolean not null default true,
 add column match_limit int check(match_limit between 1 and 999),
 add column remind_minutes int not null default 0 check(remind_minutes between 0 and 1440);
alter table event_pass_private.scan_security add column require_gps boolean not null default true;
create table event_pass_private.setting_changes(
 id bigint generated always as identity primary key, at timestamptz not null default now(),
 actor uuid, area text, target text, before_value jsonb, after_value jsonb
);
revoke all on event_pass_private.setting_changes from public,anon,authenticated;
create function event_pass_private.note_setting() returns trigger language plpgsql
security definer set search_path=pg_catalog,pg_temp as $$
declare a jsonb; b jsonb; ref text; ignore_cols text[]:=array['issue_key','updated','revision','created','stamp','full_latched'];
begin
 a:=to_jsonb(old)-ignore_cols;
 b:=to_jsonb(new)-ignore_cols;
 if a is not distinct from b then return null;end if;
 ref:=coalesce(b->>'day',b->>'event_id',b->>'did',b->>'title',b->>'eid',a->>'day',a->>'did','ระบบ');
 insert into event_pass_private.setting_changes(actor,area,target,before_value,after_value)
 values(nullif(current_setting('eventpass.setting_actor',true),'')::uuid,tg_table_name,ref,a,b);
 return null;
end $$;
revoke all on function event_pass_private.note_setting() from public,anon,authenticated;
do $$
declare tbl text;
begin
 foreach tbl in array array['meet.days','meet.events','meet.seat_rules','meet.fixture_caps','meet.quotas','meet.assignments',
  'event_pass_private.registration_settings','event_pass_private.scan_security','event_pass_private.event_policy','event_pass_private.passcode_defaults']
 loop
  execute format('create trigger setting_history after insert or update or delete on %s for each row execute function event_pass_private.note_setting()',tbl);
 end loop;
end $$;

-- Only explicitly supplied fields change. Apply under the same event lock as booking.
create function public.admin_day_controls(p_token text,p_event uuid,p_days uuid[],p_changes jsonb)
returns integer language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare actor uuid:=event_pass_private.admin_id(p_token); d meet.days; n int:=0; entry record; prior_start timestamptz; prior_end timestamptz;
begin
 if actor is null then raise insufficient_privilege;end if;
 if coalesce(cardinality(p_days),0) not between 1 and 90 or jsonb_typeof(p_changes) is distinct from 'object'
  or p_changes='{}' then raise exception 'เลือกวันและค่าที่ต้องการเปลี่ยน';end if;
 for entry in select * from jsonb_each(p_changes) loop
   if entry.key in ('require_gps','lock_device','allow_cancel','allow_walkin','require_fixture','allow_fixture_overlap','waitlist','overflow') then
     if jsonb_typeof(entry.value)<>'boolean' then raise exception 'ตรวจสอบตัวเลือก';end if;
   elsif entry.key in ('match_limit','remind_minutes','capacity') then
     if entry.key='match_limit' and entry.value='null' then continue;end if;
     if entry.value::text !~ '^[0-9]{1,7}$' then raise exception 'ตรวจสอบจำนวน';end if;
   elsif entry.key in ('start','end') then
     if coalesce(p_changes->>entry.key,'') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'เวลาไม่ถูกต้อง';end if;
   else raise exception 'ไม่รองรับตัวเลือก';end if;
 end loop;
 perform pg_advisory_xact_lock(hashtextextended(p_event::text,49));
 perform set_config('eventpass.setting_actor',actor::text,true);
 if exists(select from meet.trash where eid=p_event) then raise exception 'กิจกรรมอยู่ในถังขยะ';end if;
 for d in select * from meet.days where eid=p_event and id=any(p_days) order by day for update loop
   n:=n+1; prior_start:=d.starts;prior_end:=d.ends;
   if d.closed or d.ends<=now() or d.scan_extra ? 'transferred' then raise exception 'รอบ % สิ้นสุดแล้ว',d.day;end if;
   if p_changes ?| array['start','end'] and (d.starts<=now() or exists(select from meet.entries x where x.did=d.id and x.state in ('IN','DONE'))) then
     raise exception 'วันที่ % เริ่มสแกนแล้ว',d.day;end if;
   if p_changes ? 'require_fixture' then
     perform public.meet_api(p_token,'require_fixture',jsonb_build_object('event',p_event,'day',d.id,'required',p_changes->'require_fixture'));
   end if;
   if p_changes ? 'allow_fixture_overlap' then
     perform public.meet_api(p_token,'fixture_overlap',jsonb_build_object('event',p_event,'day',d.id,'allow',p_changes->'allow_fixture_overlap'));
   end if;
   if p_changes ? 'capacity' and (p_changes->>'capacity')::integer < (select count(*) from meet.entries where did=d.id and state in ('BOOKED','IN','DONE')) then
     raise exception 'วันที่ % มีผู้ได้ที่นั่งมากกว่าจำนวนรับใหม่',d.day;end if;
   update meet.days set
    require_gps=coalesce((p_changes->>'require_gps')::boolean,require_gps),
    lock_device=coalesce((p_changes->>'lock_device')::boolean,lock_device),
    allow_cancel=coalesce((p_changes->>'allow_cancel')::boolean,allow_cancel),
    allow_walkin=coalesce((p_changes->>'allow_walkin')::boolean,allow_walkin),
    waitlist=coalesce((p_changes->>'waitlist')::boolean,waitlist),
    overflow[1]=coalesce((p_changes->>'overflow')::boolean,overflow[1]),
    cap[1]=coalesce((p_changes->>'capacity')::int,cap[1]),
    match_limit=case when p_changes ? 'match_limit' then (p_changes->>'match_limit')::int else match_limit end,
    remind_minutes=coalesce((p_changes->>'remind_minutes')::int,remind_minutes),
    starts=coalesce((day+(p_changes->>'start')::time) at time zone 'Asia/Bangkok',starts),
    ends=coalesce((day+(p_changes->>'end')::time) at time zone 'Asia/Bangkok',ends),
    updated=clock_timestamp()
    where id=d.id returning * into d;
   if p_changes ?| array['start','end'] then
     if d.starts<=now() then raise exception 'เวลาใหม่ต้องยังไม่เริ่ม';end if;
     -- Follow regular full-day assignments only, never extend a custom shift.
     update meet.assignments a set since=d.starts,until_at=d.ends
      where a.did=d.id and a.enabled and a.since=prior_start and a.until_at=prior_end;
   end if;
   if p_changes ?| array['capacity','overflow'] then perform meet.promote(d);end if;
   insert into meet.log(eid,did,actor,action,detail) values(p_event,d.id,actor,'DAY_CONTROLS',p_changes::text);
 end loop;
 if n<>cardinality(p_days) then raise exception 'ตรวจสอบวันกิจกรรมอีกครั้ง';end if;
 return n;
end $$;
revoke all on function public.admin_day_controls(text,uuid,uuid[],jsonb) from public;
grant execute on function public.admin_day_controls(text,uuid,uuid[],jsonb) to anon,authenticated;

-- Keep authentication, a single current session, staff scope and time checks intact.
do $patch$
declare f record; src text; patched text;
begin
 for f in select p.oid,p.proname name from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public' and p.proname in ('meet_api','admin_set_browser_required','admin_scan_security','admin_event_policy',
 'admin_passcode_defaults','match_seats','redeem_location_qr','meet_assign_days','meet_revoke_club_days')
 or n.nspname='meet' and p.proname='scan'
 loop
  src:=replace(pg_get_functiondef(f.oid),chr(13),'');
  patched:=src;
  if f.name='meet_api' then
   patched:=replace(src,'admin:=role_name=''ADMIN'';', $n$admin:=role_name='ADMIN';
    if admin then perform set_config('eventpass.setting_actor',me::text,true); end if;$n$);
   patched:=replace(patched,'if k=0 then st:=''CANCEL'';', $n$
   if k=0 and not admin and not d.allow_cancel then raise exception 'วันนี้ไม่อนุญาตให้ยกเลิก';end if;
   if admin and k=1 and not d.allow_walkin and z>=d.closes and coalesce(r.state,'CANCEL')='CANCEL' then
     raise exception 'วันนี้ปิดรับเพิ่มหน้างาน';end if;
   if k=0 then st:='CANCEL';$n$);
   if strpos(patched,'วันนี้ไม่อนุญาต')=0 then raise exception 'Unexpected day flow';end if;
  elsif f.name='match_seats' then
   patched:=replace(src,'if meet.time_clash(actor_id', $n$if d.match_limit is not null and (select count(*) from meet.seats where uid=actor_id and did=d.id)>=d.match_limit then
      raise exception 'จองได้สูงสุด % คู่ต่อวัน',d.match_limit;end if;
   if meet.time_clash(actor_id$n$);
   patched:=replace(patched,'if linked then raise exception', $n$if not d.allow_cancel then raise exception 'วันนี้ไม่อนุญาตให้ยกเลิก';end if;
   if linked then raise exception$n$);
   patched:=replace(patched,$o$'allow_overlap',d.allow_fixture_overlap,$o$,$n$'allow_cancel',d.allow_cancel,'match_limit',d.match_limit,
   'reserved_today',(select count(*) from meet.seats where uid=actor_id and did=d.id),'allow_overlap',d.allow_fixture_overlap,$n$);
   patched:=replace(patched,'if p_action=''configure'' and r=''ADMIN'' then',$n$if p_action='configure' and r='ADMIN' then
     perform set_config('eventpass.setting_actor',actor_id::text,true);$n$);
   if strpos(patched,'จองได้สูงสุด')=0 or strpos(patched,'วันนี้ไม่อนุญาต')=0 then raise exception 'Unexpected seats';end if;
  elsif f.name='scan' then
   patched:=replace(src,'if gps is not null then','if not d.require_gps then gps:=null;end if; if gps is not null then');
   patched:=replace(patched,'if problem is null and exists(select from meet.entries','if d.lock_device and problem is null and exists(select from meet.entries');
   if strpos(patched,'d.lock_device')=0 or strpos(patched,'d.require_gps')=0 then raise exception 'Unexpected scan';end if;
  elsif f.name='redeem_location_qr' then
   patched:=replace(src,'if issue is not null and (p_confirm',$n$if exists(select from event_pass_private.scan_security where event_id=p_event_id and not require_gps) then issue:=null;end if;
   if issue is not null and (p_confirm$n$);
  else
   if position('p_token text' in src)=0 then continue;end if;
   patched:=regexp_replace(src,'\mbegin\M',$n$begin
   perform set_config('eventpass.setting_actor',coalesce(event_pass_private.admin_id(p_token)::text,''),true);$n$,'i');
  end if;
  if src=patched then raise exception 'Unexpected definition %',f.name;end if;
  execute patched;
 end loop;
end $patch$;
-- Only add dates explicitly selected by the admin. The original before snapshot
-- still has to match every requested day, otherwise the transaction rolls back.
do $$
declare src text:=pg_get_functiondef('meet.quota_admin(uuid,uuid,jsonb,boolean)'::regprocedure);
begin
 src:=replace(src,'(all_days or b.id=target)', $x$(all_days or b.id=target or (p->'also') ? b.id::text)$x$);
 src:=replace(src,'(all_days or id=target)', $x$(all_days or id=target or (p->'also') ? id::text)$x$);
 if strpos(src,'also')=0 then raise exception 'Unexpected quota selection';end if;
 execute src;
end $$;
notify pgrst,'reload schema';
commit;
