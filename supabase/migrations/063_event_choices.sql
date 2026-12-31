-- Existing days keep their hours, year lists, scans and codes.
begin;
set local lock_timeout='4s';
set local statement_timeout='25s';
alter table meet.events add column competition boolean not null default false,
 add column code_limit integer check(code_limit between 1 and 90);
alter table meet.entries add column limit_reached boolean not null default false;

-- Freeze eligibility on entry. A finished visit waiting for a code already
-- consumes a slot. Serialize two simultaneous finishes on different days.
create function meet.finish_entitlement() returns trigger language plpgsql
set search_path=pg_catalog,pg_temp as $$
declare ev uuid; lim int;
begin
 if old.state='IN' then new.eligible:=coalesce(old.eligible,new.eligible); end if;
 if new.state='DONE' and old.state<>'DONE' and new.eligible is true then
  select d.eid,e.code_limit into ev,lim from meet.days d join meet.events e on e.id=d.eid where d.id=new.did;
  if lim is not null then
   perform pg_advisory_xact_lock(hashtextextended(ev::text||new.uid::text,63));
   if (select count(*) from meet.entries x join meet.days d on d.id=x.did
       where d.eid=ev and x.uid=new.uid and x.state='DONE' and x.eligible)>=lim then
    new.eligible:=false;
    new.limit_reached:=true;
   end if;
  end if;
 end if;
 return new;
end $$;
create trigger finish_entitlement before update of state on meet.entries
 for each row execute function meet.finish_entitlement();

-- Restrict edits to the intended days. A preview fingerprint prevents applying
-- a stale confirmation if the roster or another admin's settings changed.
create function meet.year_policy(ev uuid,actor_id uuid,p jsonb) returns jsonb
language plpgsql set search_path=pg_catalog,extensions,public,pg_temp as $$
declare yrs int[]; target uuid:=(p->>'day')::uuid; lim int:=(p->>'limit')::int;
 counts jsonb; rev text; current_limit integer; versions text; n int;
begin
 if jsonb_typeof(p->'years') is distinct from 'array' or not (p?'limit') then raise exception 'กรุณาเลือกสิทธิ์';end if;
 yrs:=array(select distinct value::int from jsonb_array_elements_text(p->'years') order by 1);
 if exists(select from unnest(yrs) y where y is null or y not between 1 and 8) or lim not between 1 and 90 then
  raise exception 'ตรวจชั้นปีและจำนวนครั้ง';
 end if;
 select code_limit into strict current_limit from meet.events where id=ev;
 perform 1 from meet.days where eid=ev order by day for update;
 get diagnostics n=row_count;
 if lim>n or (target is not null and (current_limit is distinct from lim or
   not exists(select from meet.days where eid=ev and id=target))) then raise exception 'ตรวจวันที่และจำนวนสิทธิ์ต่อกิจกรรม';end if;
 if current_limit is distinct from lim and exists(select from meet.entries x join meet.days d on x.did=d.id
   where d.eid=ev and x.state in ('IN','DONE')) then raise exception 'เริ่มสแกนแล้ว เปลี่ยนจำนวนครั้งต่อกิจกรรมไม่ได้';end if;
 select string_agg(id::text||updated::text,',' order by day) into versions from meet.days where eid=ev;
 select jsonb_build_object(
  'days',count(distinct d.id),
  'changed',count(*) filter(where x.state in ('BOOKED','WAIT','PENDING') and (u.study_year=any(d.years)) is distinct from (u.study_year=any(yrs))),
  'preserved',count(*) filter(where x.state in ('IN','DONE')),
  'issued',count(c.uid)) into counts
 from meet.days d left join meet.entries x on d.id=x.did left join public.users u on u.id=x.uid
 left join meet.codes c on c.did=x.did and c.uid=x.uid
 where d.eid=ev and (target is null or d.id=target);
 rev:=encode(digest(jsonb_build_array(actor_id,ev,target,yrs,lim,current_limit,versions,counts)::text,'sha256'),'hex');
 if not p?'confirm' then return counts||jsonb_build_object('revision',rev);end if;
 if p->>'confirm' is distinct from rev then raise exception 'ข้อมูลเปลี่ยนแล้ว กรุณาตรวจสอบใหม่';end if;
 update meet.events set code_limit=lim where id=ev and code_limit is distinct from lim;
 update meet.days set years=yrs,updated=clock_timestamp() where eid=ev and (target is null or id=target);
 insert into meet.log(eid,did,actor,action,detail) values(ev,target,actor_id,'PASSCODE_POLICY',
  (counts||jsonb_build_object('years',yrs,'limit',lim))::text);
 return counts;
end $$;
revoke all on function meet.year_policy(uuid,uuid,jsonb),meet.finish_entitlement() from public,anon,authenticated;

-- Keep the existing authentication, lock ordering, quotas and public API.
do $migration$
declare src text:=replace(pg_get_functiondef('public.meet_api(text,text,jsonb)'::regprocedure),chr(13),'');
 open_src text:=pg_get_functiondef('public.student_open_events(text)'::regprocedure);
 scan_src text:=replace(pg_get_functiondef('meet.scan(uuid,text,jsonb)'::regprocedure),chr(13),'');
begin
 src:=replace(src,$old$if p_action in ('quota_view','quota_set') and admin then$old$,
 $new$if p_action='year_policy' and admin then return meet.year_policy(ev,me,p); end if;
 if p_action in ('quota_view','quota_set') and admin then$new$);
 src:=replace(src,'insert into meet.events(title,sports,max_days,daily_feedback) values(',
 $new$insert into meet.events(competition,title,sports,max_days,daily_feedback) values(coalesce((p->>'competition')::boolean,false),$new$);
 src:=replace(src,$old$'counts',array[counts.viewers,counts.players],$old$,
  $new$'counts',array[counts.viewers,counts.players],
   'year_allowed',case when role_name='STUDENT' then coalesce((select u.study_year=any(b.years) from public.users u where u.id=me),false) end,$new$);
 src:=replace(src,$old$'eligible',x.eligible,'arrived'$old$,$new$'eligible',x.eligible,'limit_reached',x.limit_reached,'arrived'$new$);
 -- Don't allow editing hours or quotas to silently overwrite a separate policy change.
 src:=replace(src,'years=excluded.years,waitlist=excluded.waitlist','years=meet.days.years,waitlist=excluded.waitlist');
 scan_src:=replace(scan_src,$old$when not coalesce(person.study_year=any(d.years),false) then$old$,
 $new$when exists(select from meet.entries where did=d.id and uid=t.uid and limit_reached) then 'สำเร็จ · รับสิทธิ์ครบจำนวนครั้งแล้ว'
 when not exists(select from meet.entries where did=d.id and uid=t.uid and eligible) then$new$);
 if strpos(src,'year_allowed')=0 or strpos(src,'meet.year_policy(ev,me,p)')=0 or strpos(src,'competition,title')=0 or strpos(src,'years=meet.days.years')=0 or
 strpos(src,'x.limit_reached')=0 or strpos(scan_src,'and limit_reached')=0 then raise exception 'Unexpected meet API version';end if;
 open_src:=replace(open_src,$old$'admission',event_pass_private.capacity_info(e.id)$old$,
  $new$'passcode_eligible',event_pass_private.passcode_eligible(e.id,student.id),'admission',event_pass_private.capacity_info(e.id)$new$);
 if strpos(open_src,'passcode_eligible(e.id,student.id)')=0 then raise exception 'Unexpected event list';end if;
 execute open_src;
 execute src;
 execute scan_src;
end $migration$;

-- One index for both import paths, including concurrent imports.
-- Only a fingerprint remains after deletion of a previously assigned code.
create table event_pass_private.code_history (
 fingerprint bytea primary key, assigned boolean not null
);
revoke all on event_pass_private.code_history from public,anon,authenticated;
lock table public.event_passcodes,meet.codes in share row exclusive mode;
insert into event_pass_private.code_history
 select sha256(convert_to(lower(trim(code)),'UTF8')),assigned_to is not null from public.event_passcodes
 union all select sha256(convert_to(lower(trim(code)),'UTF8')),uid is not null from meet.codes;
create function event_pass_private.code_history_guard() returns trigger
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare fp bytea; held boolean;
begin
 if tg_op='UPDATE' and lower(trim(old.code)) is distinct from lower(trim(new.code)) then
  raise exception 'กรุณาลบรหัสที่ยังไม่ใช้แล้วนำเข้าใหม่';
 end if;
 if tg_op='DELETE' then
  delete from event_pass_private.code_history where fingerprint=sha256(convert_to(lower(trim(old.code)),'UTF8')) and not assigned;
  return old;
 end if;
 fp:=sha256(convert_to(lower(trim(new.code)),'UTF8'));
 held:=case when tg_table_schema='meet' then (to_jsonb(new)->>'uid') is not null
            else (to_jsonb(new)->>'assigned_to') is not null end;
 if tg_op='INSERT' then
  insert into event_pass_private.code_history values(fp,held) on conflict do nothing;
  if not found then raise exception 'พบ Passcode ซ้ำกับรหัสเดิมหรือรหัสที่เคยจับคู่แล้ว';end if;
 elsif held then
  update event_pass_private.code_history set assigned=true where fingerprint=fp and not assigned;
 end if;
 return new;
end $$;
revoke all on function event_pass_private.code_history_guard() from public,anon,authenticated;
create trigger remember_passcode after insert or delete or update of code,assigned_to on public.event_passcodes
 for each row execute function event_pass_private.code_history_guard();
create trigger remember_passcode after insert or delete or update of code,uid on meet.codes
 for each row execute function event_pass_private.code_history_guard();

-- Match reservations are optional, subordinate to a confirmed day entry.
-- They cannot create attendance, grant codes, or overbook a faculty quota.
create table meet.seat_rules(
 eid uuid not null, fixture int not null, enabled boolean not null, capacity int check(capacity between 1 and 1000000),
 opens timestamptz not null, closes timestamptz not null check(closes>opens),
 primary key(eid,fixture),foreign key(eid,fixture) references meet.fixtures on delete cascade
);
create table meet.seats(
 eid uuid not null,fixture int not null,did uuid not null,uid uuid not null,booked_at timestamptz not null default clock_timestamp(),
 primary key(eid,fixture,uid),foreign key(eid,fixture) references meet.seat_rules on delete cascade,
 foreign key(did,uid) references meet.entries on delete cascade
);
create index seats_user on meet.seats(uid,did);
revoke all on meet.seats,meet.seat_rules from public,anon,authenticated;
create function meet.sync_seats() returns trigger language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
 if tg_table_name='entries' then
  if new.state in ('CANCEL','WAIT','PENDING') then delete from meet.seats where did=new.did and uid=new.uid;end if;
 elsif new.removed or new.data->>'status'='cancel' then
  delete from meet.seat_rules where eid=new.eid and fixture=new.id;
 elsif (old.data->>'day',old.data->>'start',old.data->>'end') is distinct from
       (new.data->>'day',new.data->>'start',new.data->>'end') then
  if exists(select from meet.seats where eid=new.eid and fixture=new.id) then
   raise exception 'มีผู้จองคู่ M% แล้ว กรุณาตรวจสอบก่อนเปลี่ยนเวลา',new.id;
  end if;
  delete from meet.seat_rules where eid=new.eid and fixture=new.id;
 end if;
 return new;
end $$;
create trigger entry_seats after update of state on meet.entries for each row execute function meet.sync_seats();
create trigger fixture_seats after update on meet.fixtures for each row execute function meet.sync_seats();
revoke all on function meet.sync_seats() from public,anon,authenticated;

create function public.match_seats(p_token text,p_event uuid,p_match int,p_action text default 'read',p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path=pg_catalog,extensions,public,pg_temp as $$
declare actor_id uuid; r text; g jsonb; d meet.days; rule meet.seat_rules; seats_taken int; held boolean;
 start_at timestamptz; entry_state text; z timestamptz; available boolean;
begin
 select u.id,u.role into actor_id,r from public.app_sessions s join public.users u on u.id=s.user_id
 where s.token_hash=encode(digest(p_token,'sha256'),'hex') and s.expires_at>clock_timestamp();
 if r is null or r not in ('ADMIN','STUDENT','STAFF','CLUB') then raise exception 'กรุณาเข้าสู่ระบบใหม่';end if;
 if p_action='read' then perform pg_advisory_xact_lock_shared(hashtextextended(p_event::text,49));
 else perform pg_advisory_xact_lock(hashtextextended(p_event::text,49));end if;
 select f.data into g from meet.fixtures f join meet.events e on e.id=f.eid join meet.competitions b on b.eid=e.id
 where e.id=p_event and f.id=p_match and not f.removed and f.data->>'status'<>'cancel'
 and not exists(select from meet.trash t where t.eid=e.id) and (r in ('ADMIN','STAFF') or (e.published and b.published));
 if g is null then raise exception 'ไม่พบคู่แข่งขันที่เปิดให้ดู';end if;
 select * into strict d from meet.days where eid=p_event and day=(g->>'day')::date;
 start_at:=((g->>'day')||' '||(g->>'start'))::timestamp at time zone 'Asia/Bangkok';
 select * into rule from meet.seat_rules where eid=p_event and fixture=p_match;
 select count(*),coalesce(bool_or(uid=actor_id),false) into seats_taken,held from meet.seats where eid=p_event and fixture=p_match;
 select state into entry_state from meet.entries where did=d.id and uid=actor_id;
 z:=clock_timestamp();
 if p_action='configure' and r='ADMIN' then
  if (p_data->>'capacity')::int<seats_taken or (p_data->>'closes')::timestamptz>start_at then raise exception 'จำนวนรับต่ำกว่ายอดจอง หรือปิดรับหลังเริ่มแข่ง';end if;
  insert into meet.seat_rules values(p_event,p_match,(p_data->>'enabled')::boolean,(p_data->>'capacity')::int,
   (p_data->>'opens')::timestamptz,(p_data->>'closes')::timestamptz)
   on conflict(eid,fixture) do update set enabled=excluded.enabled,capacity=excluded.capacity,opens=excluded.opens,closes=excluded.closes
   returning * into rule;
 elsif p_action in ('reserve','cancel') and r='STUDENT' then
  if d.closed or g->>'status'<>'planned' or z>=start_at or rule.enabled is null or z<rule.opens or z>=rule.closes then raise exception 'อยู่นอกเวลาจอง';end if;
  if p_action='reserve' and not held then
   if rule.enabled is not true or entry_state is null or entry_state not in ('BOOKED','IN') then raise exception 'ต้องมีสิทธิ์เข้าร่วมวันนี้ก่อน';end if;
   if seats_taken>=rule.capacity then raise exception 'ที่นั่งเต็มแล้ว';end if;
   perform pg_advisory_xact_lock(hashtextextended(actor_id::text,64));
   if exists(select from meet.seats s join meet.fixtures f on f.eid=s.eid and f.id=s.fixture
     where s.uid=actor_id and f.data->>'day'=g->>'day' and f.data->>'start'<g->>'end' and f.data->>'end'>g->>'start') then
    raise exception 'เวลาซ้อนกับคู่ที่จองไว้';end if;
   insert into meet.seats(eid,fixture,did,uid) values(p_event,p_match,d.id,actor_id);
   held:=true;seats_taken:=seats_taken+1;
  elsif p_action='cancel' and held then
   delete from meet.seats where eid=p_event and fixture=p_match and uid=actor_id;
   held:=false;seats_taken:=seats_taken-1;
  end if;
 elsif p_action is distinct from 'read' then raise exception 'ไม่มีสิทธิ์ทำรายการ';end if;
 if p_action<>'read' then
  insert into meet.log(eid,did,actor,action,detail) values(p_event,d.id,actor_id,'SEAT_'||upper(p_action),'M'||p_match);
 end if;
 available:=not d.closed and g->>'status'='planned' and z<start_at and z>=rule.opens and z<rule.closes;
 return jsonb_build_object('enabled',coalesce(rule.enabled,false),'opens',coalesce(rule.opens,d.opens),'closes',coalesce(rule.closes,start_at),
  'total',seats_taken,'capacity',rule.capacity,'mine',held,'enrolled',coalesce(entry_state in ('BOOKED','IN'),false),
  'in_window',coalesce(available,false),'day',d.day);
end $$;
revoke all on function public.match_seats(text,uuid,int,text,jsonb) from public;
grant execute on function public.match_seats(text,uuid,int,text,jsonb) to anon,authenticated;
notify pgrst,'reload schema';
commit;
