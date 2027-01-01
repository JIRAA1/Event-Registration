begin;
set local lock_timeout='5s';
alter table meet.days add column allow_fixture_overlap boolean not null default false;

-- Across events, both organizers must allow the overlap. Adjacent time slots are fine.
create function meet.time_clash(student uuid,ev uuid,game int,slot jsonb,permitted boolean)
returns boolean language sql stable set search_path=pg_catalog,pg_temp as $$
 select exists(
   select from meet.seats s join meet.fixtures f on f.eid=s.eid and f.id=s.fixture
   join meet.days d on d.id=s.did
   where s.uid=student and (s.eid,s.fixture)<>(ev,game)
     and not (permitted and d.allow_fixture_overlap)
     and f.data->>'day'=slot->>'day'
     and (f.data->>'start')::time<(slot->>'end')::time and (f.data->>'end')::time>(slot->>'start')::time
 )
$$;
revoke all on function meet.time_clash(uuid,uuid,int,jsonb,boolean) from public,anon,authenticated;

-- Reuse the same checks for direct seat reservations and atomic multi-day signup.
do $patch$
declare
 api text:=replace(pg_get_functiondef('public.meet_api(text,text,jsonb)'::regprocedure),chr(13),'');
 seats text:=replace(pg_get_functiondef('public.match_seats(text,uuid,integer,text,jsonb)'::regprocedure),chr(13),'');
 picker text:=replace(pg_get_functiondef('meet.join_fixtures(meet.days,uuid)'::regprocedure),chr(13),'');
 first_pos int;last_pos int;
begin
 first_pos:=strpos(seats,'if exists(select from meet.seats s join meet.fixtures f');
 last_pos:=strpos(seats,'raise exception ''เวลาซ้อนกับคู่ที่จองไว้''');
 if first_pos=0 or last_pos<=first_pos then raise exception 'Unexpected match collision check';end if;
 seats:=left(seats,first_pos-1)||'if meet.time_clash(actor_id,p_event,p_match,g,d.allow_fixture_overlap) then '||substr(seats,last_pos);
 seats:=replace(seats,$old$'linked',coalesce(linked,false),$old$,$new$
   'allow_overlap',d.allow_fixture_overlap,
   'time_conflict',r='STUDENT' and not held and meet.time_clash(actor_id,p_event,p_match,g,d.allow_fixture_overlap),
   'linked',coalesce(linked,false),$new$);
 seats:=replace(seats,$old$linked:=d.require_fixture and exists($old$,$new$
   linked:=d.require_fixture and not exists(
     select from meet.seats other where other.did=d.id and other.uid=actor_id and other.with_registration and other.fixture<>p_match
   ) and exists($new$);
 if strpos(seats,'other.with_registration')=0 or strpos(seats,'''time_conflict''')=0 then raise exception 'Unexpected seat metadata';end if;
 execute seats;
 picker:=replace(picker,$old$'id',f.id,'sport'$old$,$new$
   'time_conflict',not coalesce(t.held,false) and meet.time_clash(student,b.eid,f.id,f.data,b.allow_fixture_overlap),
   'id',f.id,'sport'$new$);
 if strpos(picker,'meet.time_clash(')=0 then raise exception 'Unexpected fixture list';end if;
 execute picker;

 api:=replace(api,'declare me uuid;', 'declare match_ids int[]; game_id int; me uuid;');
 api:=replace(api,$old$if p_action='require_fixture' and admin then$old$,$new$
 if p_action='fixture_overlap' and admin then
  select * into strict d from meet.days where eid=ev and id=(p->>'day')::uuid for update;
  if not e.competition or d.closed then raise exception 'เลือกวันกีฬาที่ยังไม่ปิดรอบ';end if;
  if jsonb_typeof(p->'allow') is distinct from 'boolean' then raise exception 'กรุณาระบุกติกาเวลาจอง';end if;
  update meet.days set allow_fixture_overlap=(p->>'allow')::boolean where id=d.id;
  insert into meet.log(eid,did,actor,action,detail) values(ev,d.id,me,'fixture_overlap',p->>'allow');
  return '{"ok":true}'::jsonb;
 end if;
 if p_action='require_fixture' and admin then$new$);
 first_pos:=strpos(api,'if d.require_fixture and item->>''fixture'' is null then');
 last_pos:=strpos(api,'delete from meet.tickets where did=d.id and uid=who.id;');
 if first_pos=0 or last_pos<=first_pos then raise exception 'Unexpected registration flow';end if;
 api:=left(api,first_pos-1)||$new$
    -- Accept legacy forms with a single fixture. Ignore client claims about time and eligibility.
    if item ? 'fixtures' then
     if jsonb_typeof(item->'fixtures')<>'array' then raise exception 'รายการคู่แข่งขันไม่ถูกต้อง';end if;
     select coalesce(array_agg(distinct id::int order by id::int),'{}') into match_ids
       from jsonb_array_elements_text(item->'fixtures') as choices(id);
    elsif item->>'fixture' is not null then match_ids:=array[(item->>'fixture')::int];
    else match_ids:='{}';end if;
    if d.require_fixture and cardinality(match_ids)=0 then
     raise exception 'กรุณาเลือกคู่แข่งขันของวันที่ %',d.day;
    end if;
    foreach game_id in array match_ids loop
     if not e.competition or not exists(
       select from meet.fixtures f join meet.seat_rules sr on sr.eid=f.eid and sr.fixture=f.id
       where f.eid=ev and f.id=game_id and f.data->>'day'=d.day::text
         and not f.removed and f.data->>'status'='planned' and sr.enabled and sr.audience<>'attended'
     ) then raise exception 'คู่แข่งขันไม่ตรงวันหรือไม่เปิดรับจอง';end if;
     if st='WAIT' and exists(select from meet.seat_rules sr where sr.eid=ev and sr.fixture=game_id and sr.audience='confirmed') then
       raise exception 'ที่นั่งรายวันเต็มแล้ว คู่นี้ไม่รับคิวสำรอง';
     end if;
     perform public.match_seats(p_token,ev,game_id,'reserve');
     update meet.seats s set with_registration=true where s.eid=ev and s.fixture=game_id and s.uid=me and s.did=d.id;
     if not found then raise exception 'จองคู่แข่งขันไม่สำเร็จ';end if;
    end loop;
  end if;
  $new$||substr(api,last_pos);
 if strpos(api,'declare match_ids int[]')=0 or strpos(api,'set allow_fixture_overlap=')=0 then raise exception 'Unexpected meet_api';end if;
 execute api;
end $patch$;
notify pgrst,'reload schema';
commit;
