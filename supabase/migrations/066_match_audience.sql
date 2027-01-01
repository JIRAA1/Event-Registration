begin;
set local lock_timeout='5s';

-- Keep the day and student references for every ticket. Only open-access
-- reservations may exist independently of a daily registration.
alter table meet.seat_rules add column audience text not null default 'confirmed'
 check (audience in ('confirmed','waitlist','attended','all'));
alter table meet.seats add column audience text not null default 'confirmed'
 check (audience in ('confirmed','waitlist','attended','all'));
alter table meet.seats add column entry_day uuid generated always as
 (case when audience <> 'all' then did end) stored;
alter table meet.seats
 add foreign key (did) references meet.days(id) on delete cascade,
 add foreign key (uid) references public.users(id) on delete cascade,
 add foreign key (entry_day,uid) references meet.entries(did,uid) on delete cascade,
 drop constraint seats_did_uid_fkey;

-- A change to the rule only applies to future reservations.
create or replace function meet.sync_seats() returns trigger language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
 if tg_table_name='entries' then
  if new.state in ('CANCEL','WAIT','PENDING') then
   delete from meet.seats where did=new.did and uid=new.uid and audience<>'all'
    and not (audience='waitlist' and new.state='WAIT');
  end if;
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
revoke all on function meet.sync_seats() from public,anon,authenticated;

create or replace function public.match_seats(p_token text,p_event uuid,p_match int,p_action text default 'read',p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path=pg_catalog,extensions,public,pg_temp as $$
declare actor_id uuid; r text; g jsonb; d meet.days; rule meet.seat_rules; seats_taken int; held boolean;
 start_at timestamptz; entry_state text; z timestamptz; available boolean; allowed boolean; audience_choice text;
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
 if p_action='reserve' and r='STUDENT' then
  select state into entry_state from meet.entries where did=d.id and uid=actor_id for share;
 else
  select state into entry_state from meet.entries where did=d.id and uid=actor_id;
 end if;
 audience_choice:=coalesce(rule.audience,'confirmed');
 allowed:=coalesce(case audience_choice
  when 'confirmed' then entry_state in ('BOOKED','IN')
  when 'waitlist' then entry_state in ('BOOKED','IN','WAIT')
  when 'attended' then entry_state in ('IN','DONE')
  when 'all' then true
  else false end,false);
 z:=clock_timestamp();
 if p_action='configure' and r='ADMIN' then
  if (p_data->>'capacity')::int<seats_taken or (p_data->>'closes')::timestamptz>start_at then raise exception 'จำนวนรับต่ำกว่ายอดจอง หรือปิดรับหลังเริ่มแข่ง';end if;
  audience_choice:=coalesce(p_data->>'audience',audience_choice);
  if audience_choice not in ('confirmed','waitlist','attended','all') then raise exception 'ตัวเลือกผู้มีสิทธิ์จองไม่ถูกต้อง';end if;
  if (p_data->>'opens')::timestamptz >= (p_data->>'closes')::timestamptz then raise exception 'เวลาเปิดจองต้องมาก่อนเวลาปิดจอง';end if;
  insert into meet.seat_rules(eid,fixture,enabled,capacity,opens,closes,audience) values(p_event,p_match,(p_data->>'enabled')::boolean,(p_data->>'capacity')::int,
   (p_data->>'opens')::timestamptz,(p_data->>'closes')::timestamptz,audience_choice)
   on conflict(eid,fixture) do update set enabled=excluded.enabled,capacity=excluded.capacity,opens=excluded.opens,closes=excluded.closes,audience=excluded.audience
   returning * into rule;
 elsif p_action in ('reserve','cancel') and r='STUDENT' then
  if d.closed or g->>'status'<>'planned' or z>=start_at or rule.enabled is null or z<rule.opens or z>=rule.closes then raise exception 'อยู่นอกเวลาจอง';end if;
  if p_action='reserve' and not held then
   if rule.enabled is not true then raise exception 'ปิดรับจองแล้ว';end if;
   if not allowed then
    if audience_choice='attended' then raise exception 'ต้องสแกนเข้ากิจกรรมของวันนี้ก่อน';end if;
    if audience_choice='waitlist' then raise exception 'ต้องได้ที่นั่งหรืออยู่ในคิวสำรองของวันนี้ก่อน';end if;
    raise exception 'ต้องมีสิทธิ์เข้าร่วมวันนี้ก่อน';
   end if;
   if seats_taken>=rule.capacity then raise exception 'ที่นั่งเต็มแล้ว';end if;
   perform pg_advisory_xact_lock(hashtextextended(actor_id::text,64));
   if exists(select from meet.seats s join meet.fixtures f on f.eid=s.eid and f.id=s.fixture
     where s.uid=actor_id and f.data->>'day'=g->>'day' and f.data->>'start'<g->>'end' and f.data->>'end'>g->>'start') then
    raise exception 'เวลาซ้อนกับคู่ที่จองไว้';end if;
   insert into meet.seats(eid,fixture,did,uid,audience) values(p_event,p_match,d.id,actor_id,audience_choice);
   held:=true;seats_taken:=seats_taken+1;
  elsif p_action='cancel' and held then
   delete from meet.seats where eid=p_event and fixture=p_match and uid=actor_id;
   held:=false;seats_taken:=seats_taken-1;
  end if;
 elsif p_action is distinct from 'read' then raise exception 'ไม่มีสิทธิ์ทำรายการ';end if;
 if p_action<>'read' then
  insert into meet.log(eid,did,actor,action,detail) values(p_event,d.id,actor_id,'SEAT_'||upper(p_action),'M'||p_match||' '||audience_choice);
 end if;
 available:=not d.closed and g->>'status'='planned' and z<start_at and z>=rule.opens and z<rule.closes;
 return jsonb_build_object('enabled',coalesce(rule.enabled,false),'opens',coalesce(rule.opens,d.opens),'closes',coalesce(rule.closes,start_at),
  'total',seats_taken,'capacity',rule.capacity,'mine',held,'enrolled',coalesce(entry_state in ('BOOKED','IN'),false),
  'audience',audience_choice,'eligible',r='STUDENT' and allowed,'in_window',coalesce(available,false),'day',d.day);
end $$;
revoke all on function public.match_seats(text,uuid,int,text,jsonb) from public;
grant execute on function public.match_seats(text,uuid,int,text,jsonb) to anon,authenticated;
notify pgrst,'reload schema';
commit;
