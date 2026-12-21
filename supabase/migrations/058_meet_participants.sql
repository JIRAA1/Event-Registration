-- One admission queue, scan policy and code pool per event day.
-- Retain legacy array slots for deployed clients. No QR, attendance, ticket,
-- roster, eligibility, clock, permission window or issued code is regenerated.
begin;
set local lock_timeout='3s';
set local statement_timeout='20s';
lock table meet.events, meet.days, meet.entries, meet.assignments, meet.codes in share row exclusive mode;

-- A sport-specific grant must never silently become a faculty-wide grant.
do $$
begin
 if exists(select from meet.assignments where sport is not null) then
   raise exception 'Review sport-specific grants before converting';
 end if;
 if exists(select from meet.assignments a join public.users u on u.id=a.actor
           where a.cat=2 and a.enabled and (u.role<>'CLUB' or nullif(trim(a.faculty),'') is null)) then
   raise exception 'Review unrestricted scanner grants before converting';
 end if;
end $$;

-- Only sports events had a second usable quota. Keep the original participant
-- minutes and overflow setting. In-progress visits already store their duration.
update meet.days d set
 cap=array[d.cap[1]+case when e.sports then d.cap[2] else 0 end,0],
 minutes=array[d.minutes[1],0], overflow=array[d.overflow[1],false], split=false
from meet.events e where d.eid=e.id and
 (d.cap[2]<>0 or d.minutes[2]<>0 or d.overflow[2] or d.split);
update meet.codes set pool=0 where pool<>0;
update meet.assignments set cat=1 where cat=2;
-- Keep pending rows unconfirmed, including those in the trash. They remain
-- reviewable by an administrator without granting seats or attendance.
update meet.entries set cat=1 where cat=2;

alter table meet.entries add constraint meet_one_participant check (cat=1);
alter table meet.days add constraint meet_shared_day check (
 not split and cap[2] is not distinct from 0 and minutes[2] is not distinct from 0
 and overflow[2] is false and cap[1] is not null and minutes[1] is not null and overflow[1] is not null
);
alter table meet.codes add constraint meet_shared_pool check (pool=0);
alter table meet.assignments add constraint meet_participant_scope check (cat in (0,1) and sport is null);

create or replace function meet.promote(d meet.days) returns void language plpgsql as $$
begin
 if d.closed or clock_timestamp()>=d.ends then return; end if;
 with moved as (
   update meet.entries set state='BOOKED',stamp=clock_timestamp()
   where did=d.id and uid in (
     select uid from meet.entries where did=d.id and state='WAIT' order by stamp,uid
     limit case when d.overflow[1] then null else greatest(0,d.cap[1]-
       (select count(*) from meet.entries where did=d.id and state in ('IN','DONE','BOOKED'))) end
   ) returning uid
 )
 insert into meet.log(eid,did,uid,action,detail)
 select d.eid,d.id,uid,'QUEUE','ได้ที่นั่งจากคิวสำรอง' from moved;
end $$;

-- Patch only the relevant blocks in the 057 routines. Retain all session,
-- scan extension, concurrency, audit, GPS, and trash checks in place.
do $migration$
declare
 src text:=replace(pg_get_functiondef('public.meet_api(text,text,jsonb)'::regprocedure),chr(13),'');
 start_pos int; end_pos int;
begin
 if strpos(src,'scan_hours')=0 or strpos(src,'meet.roster')=0 or strpos(src,'meet.trash')=0
   or strpos(src,'pg_advisory_xact_lock')=0 then raise exception 'Expected meet API 057'; end if;
 src:=replace(src,$old$to_jsonb(h)||coalesce$old$,$new$to_jsonb(h)||'{"sports":false}'::jsonb||coalesce$new$);
 src:=replace(src,$old$'approved',array(select sport from meet.roster where did=b.id and uid=me),$old$,'');
 src:=replace(src,$old$(p->>'sports')::boolean$old$,'false');
 src:=replace(src,$old$p_action in ('roster','edit')$old$,$new$p_action='edit'$new$);
 src:=replace(src,$old$picks:=array(select distinct jsonb_array_elements_text(item->'sports'));$old$,
              $new$picks:='{}';$new$);
 start_pos:=strpos(src,'if k=2 and (not e.sports');
 end_pos:=strpos(src,'elsif (r.cat=k and r.state=');
 if start_pos=0 or end_pos<=start_pos then raise exception 'Unexpected registration logic'; end if;
 src:=left(src,start_pos-1)||$new$if k is null or k not in (0,1) then raise exception 'กรุณาโหลดหน้าใหม่และลงทะเบียนเป็นผู้เข้าร่วม';end if;
  if k=0 then st:='CANCEL';
  $new$||substr(src,end_pos);
 src:=replace(src,'approved boolean;','');
 start_pos:=strpos(src,'if d.id is not null and (d.split<>');
 end_pos:=strpos(src,'insert into meet.days(eid,day,venue');
 if start_pos=0 or end_pos<=start_pos then raise exception 'Unexpected day settings'; end if;
 src:=left(src,start_pos-1)||$new$if (item->>'split')::boolean or (item#>>'{cap,1}')::int<>0 then
    raise exception 'ใช้จำนวนรับรวมต่อวัน กรุณาโหลดหน้าใหม่';
  end if;
  $new$||substr(src,end_pos);
 -- Leave historical sport names in storage when an admin edits a time or capacity.
 src:=replace(src,'venue=excluded.venue,sports=excluded.sports,opens=', 'venue=excluded.venue,opens=');
 src:=replace(src,$old$insert into meet.assignments(did,actor,faculty,sport,cat,since,until_at)$old$,
   $new$if coalesce((p->>'cat')::int,-1) not in (0,1) or nullif(trim(p->>'sport'),'') is not null then
    raise exception 'กรุณามอบหมายผู้สแกนสำหรับผู้เข้าร่วม';
   end if;
   insert into meet.assignments(did,actor,faculty,sport,cat,since,until_at)$new$);
 if strpos(src,'meet.roster')<>0 or strpos(src,$q$p_action in ('roster'$q$)<>0
    or strpos(src,'กรุณามอบหมายผู้สแกน')=0 or strpos(src,'{"sports":false}')=0
    or strpos(src,'picks:=array')<>0 then raise exception 'Unexpected meet API structure'; end if;
 execute src;

 src:=replace(pg_get_functiondef('public.meet_assign_days(text,uuid,uuid[],uuid[],integer,text,text,boolean)'::regprocedure),chr(13),'');
 start_pos:=strpos(src,'if p_cat is null or p_cat not in');
 end_pos:=strpos(src,$q$raise exception 'ตรวจสอบกลุ่มผู้เข้าร่วมและประเภทกีฬา'$q$);
 if start_pos=0 or end_pos<=start_pos then raise exception 'Unexpected bulk grant logic'; end if;
 src:=left(src,start_pos-1)||$new$if p_cat is distinct from 1 or game is not null then
     raise exception 'กรุณามอบหมายผู้สแกนสำหรับผู้เข้าร่วม'$new$||substr(src,end_pos+length($q$raise exception 'ตรวจสอบกลุ่มผู้เข้าร่วมและประเภทกีฬา'$q$));
 src:=replace(src,'is_sports boolean;','');
 src:=replace(src,'select e.sports into is_sports from meet.events e','perform 1 from meet.events e');
 start_pos:=strpos(src,'if game is not null and (game=any(d.sports))');
 end_pos:=strpos(src,'for person in select u.id,u.student_id,u.role,u.faculty');
 if start_pos=0 or end_pos<=start_pos then raise exception 'Unexpected bulk assignment loop'; end if;
 src:=left(src,start_pos-1)||substr(src,end_pos);
 execute src;

 src:=pg_get_functiondef('public.meet_registration_info(uuid,text)'::regprocedure);
 src:=replace(src,$old$'sports',h.sports$old$,$new$'sports',false$new$);
 if strpos(src,$q$'sports',false$q$)=0 then raise exception 'Unexpected public registration API'; end if;
 execute src;

 src:=pg_get_functiondef('meet.scan(uuid,text,jsonb)'::regprocedure);
 if strpos(src,'d.minutes[r.cat]')=0 or strpos(src,'a.faculty is distinct from person.faculty')=0
   then raise exception 'Unexpected scanner function'; end if;
 src:=replace(src,'d.minutes[r.cat]','d.minutes[1]');
 src:=replace(src,'อยู่นอกขอบเขตคณะ กีฬา หรือกลุ่มที่ได้รับมอบหมาย','อยู่นอกคณะที่ได้รับมอบหมาย');
 execute src;
end $migration$;
notify pgrst,'reload schema';
commit;
