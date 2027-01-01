begin;
set local lock_timeout='4s';
create table event_pass_private.host_health(
 singleton boolean primary key default true check(singleton), measured timestamptz,
 cpu int, ram int, disk int, latency int, backup timestamptz, restored timestamptz, failed boolean default false
);
create table event_pass_private.help_requests(
 id uuid primary key default gen_random_uuid(), uid uuid not null references public.users on delete cascade,
 did uuid references meet.days on delete cascade, event_id uuid references public.events on delete cascade,
 note text not null, created timestamptz default now(), resolved timestamptz, handler uuid references public.users on delete set null,
 check(num_nonnulls(did,event_id)=1)
);
create index pending_help on event_pass_private.help_requests(created) where resolved is null;
create table meet.alerts(
 uid uuid references public.users on delete cascade, eid uuid references meet.events on delete cascade,
 fixture int, at timestamptz default now(), info text
);
create index my_alerts on meet.alerts(uid,at desc);
revoke all on meet.alerts,event_pass_private.help_requests,event_pass_private.host_health from public,anon,authenticated;

-- Capture recipients before the existing cancellation trigger releases seats.
create function meet.changed_match() returns trigger language plpgsql set search_path=pg_catalog as $$
declare note text;
begin
 if old.removed or old.data->>'status'='cancel' then return new;end if;
 if new.removed or new.data->>'status'='cancel' then note:='ยกเลิกการแข่งขัน';
 elsif (new.data->>'day',new.data->>'start',new.data->>'end',new.data->>'venue') is distinct from
       (old.data->>'day',old.data->>'start',old.data->>'end',old.data->>'venue') then
   note:=concat_ws(' ','เปลี่ยนเป็น',new.data->>'day',new.data->>'start','–',new.data->>'end',new.data->>'venue');
 else return new;end if;
 insert into meet.alerts(uid,eid,fixture,info)
 select x.uid,old.eid,old.id,concat_ws(' ',old.data->>'sport','M'||old.id,note)
 from (select uid from meet.seats where eid=old.eid and fixture=old.id
       union select a.uid from meet.entries a join meet.days d on d.id=a.did
       where d.eid=old.eid and d.day::text=old.data->>'day' and a.state in ('BOOKED','IN','WAIT')) x
 where exists(select from meet.competitions where eid=old.eid and published);
 return new;
end $$;
revoke all on function meet.changed_match() from public,anon,authenticated;
create trigger before_match_change before update on meet.fixtures for each row execute function meet.changed_match();

create function public.field_center(p_token text,p_action text,p jsonb default '{}')
returns jsonb language plpgsql security definer set search_path=pg_catalog,extensions,public,pg_temp as $$
declare actor uuid; kind text; target uuid; note text; chosen uuid; general uuid;
begin
 select u.id,u.role into actor,kind from public.app_sessions s join public.users u on u.id=s.user_id
 where s.token_hash=encode(digest(p_token,'sha256'),'hex') and s.expires_at>clock_timestamp();
 if actor is null then raise insufficient_privilege;end if;
 if p_action='student' and kind='STUDENT' then
  return jsonb_build_object('now',now(),
   'games',coalesce((select jsonb_agg(jsonb_build_object('id',f.id,'event',e.title,'day',d.day,'did',d.id,
    'sport',f.data->>'sport','venue',f.data->>'venue','start',f.data->>'start','end',f.data->>'end',
    'a',coalesce(nullif(meet.slot_name(f.eid,f.data->>'a'),''),'รอผล'),
    'b',coalesce(nullif(meet.slot_name(f.eid,f.data->>'b'),''),'รอผล')) order by d.day,f.data->>'start')
    from meet.seats s join meet.fixtures f on f.eid=s.eid and f.id=s.fixture join meet.days d on d.id=s.did
    join meet.events e on e.id=s.eid join meet.competitions c on c.eid=e.id
    where s.uid=actor and e.published and c.published and not f.removed and not exists(select from meet.trash where eid=e.id)),'[]'),
   'alerts',coalesce((select jsonb_agg(t) from (select h.title,a.info,a.at from meet.alerts a join meet.events h on h.id=a.eid
      where a.uid=actor and h.published and a.at>now()-interval '7 days' order by at desc limit 15)t),'[]'),
   'days',coalesce((select jsonb_agg(jsonb_build_object('id',d.id,'event',e.title,'day',d.day,'venue',d.venue,
       'state',x.state,'starts',meet.scan_edge(d,'ALL','early'),'ends',meet.scan_edge(d,'ALL','late'),
       'closed',d.closed,'remind',d.remind_minutes) order by d.day)
      from meet.entries x join meet.days d on d.id=x.did join meet.events e on e.id=d.eid
      where x.uid=actor and e.published and x.state<>'CANCEL' and d.day>=(now() at time zone 'Asia/Bangkok')::date-30),'[]'));
 end if;
 if p_action='help' and kind='STUDENT' then
  chosen:=(p->>'day')::uuid;general:=(p->>'event')::uuid;note:=trim(p->>'note');
  if coalesce(length(note),0) not between 3 and 500 then raise exception 'กรุณาระบุปัญหา 3–500 ตัวอักษร';end if;
  if not (exists(select from meet.entries x join meet.days d on d.id=x.did join meet.events e on e.id=d.eid
     where x.did=chosen and x.uid=actor and e.published) or exists(select from public.event_registrations r where r.event_id=general and r.user_id=actor))
     or num_nonnulls(chosen,general)<>1 then raise insufficient_privilege;end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text,72));
  if exists(select from event_pass_private.help_requests h where h.uid=actor and (h.created>now()-interval '30 seconds' or
     (h.resolved is null and (h.did=chosen or h.event_id=general)))) then raise exception 'มีรายการที่แจ้งไว้แล้ว กรุณารอสตาฟตรวจสอบ';end if;
  insert into event_pass_private.help_requests(uid,did,event_id,note) values(actor,chosen,general,note);
  return 'true';
 end if;
 if kind not in ('STAFF','ADMIN') then raise insufficient_privilege;end if;
 if p_action='resolve' then
   update event_pass_private.help_requests set handler=actor,resolved=now() where id=(p->>'id')::uuid and resolved is null;
   return 'true';
 elsif p_action='inbox' then
   return (select coalesce(jsonb_agg(t),'[]') from (select h.id,h.created,h.note,u.student_id,u.full_name,
      coalesce(e.title,g.title) title,d.day from event_pass_private.help_requests h join public.users u on u.id=h.uid
      left join meet.days d on d.id=h.did left join meet.events e on e.id=d.eid left join public.events g on g.id=h.event_id
      where h.resolved is null and not exists(select from meet.trash where eid=e.id) order by h.created limit 100)t);
 end if;
 if kind<>'ADMIN' then raise insufficient_privilege;end if;
 if p_action='health' then return (select to_jsonb(h) from event_pass_private.host_health h where singleton);end if;
 if p_action='changes' then
   return (select coalesce(jsonb_agg(t),'[]') from (select c.id,c.at,c.area,c.target,u.full_name,
      (select jsonb_object_agg(k,jsonb_build_array(c.before_value->k,c.after_value->k))
        from jsonb_object_keys(coalesce(c.before_value,'{}')||coalesce(c.after_value,'{}')) k
        where c.before_value->k is distinct from c.after_value->k and k not in ('id','eid','did','actor','event_id','issue_key')) changes
      from event_pass_private.setting_changes c left join public.users u on u.id=c.actor order by c.id desc limit 80)t);
 end if;
 if p_action='gps' then
   general:=(p->>'event')::uuid;
   if p ? 'required' then
     if jsonb_typeof(p->'required')<>'boolean' then raise exception 'ตรวจสอบค่า GPS';end if;
     perform set_config('eventpass.setting_actor',actor::text,true);
     insert into event_pass_private.scan_security(event_id,require_gps) values(general,(p->>'required')::boolean)
     on conflict(event_id) do update set require_gps=excluded.require_gps;
   end if;
   return to_jsonb(coalesce((select require_gps from event_pass_private.scan_security where event_id=general),true));
 end if;
 if p_action='exceptions' then
  target:=(p->>'event')::uuid;
  return jsonb_build_object('duplicates',(with codes as (
     select lower(trim(c.code)) k,d.eid=target mine from meet.codes c join meet.days d on d.id=c.did
     union all select lower(trim(code)),false from public.event_passcodes)
     select count(*) from (select k from codes group by k having count(*)>1 and bool_or(mine)) t),
   'rows',coalesce((select jsonb_agg(jsonb_build_object('day',d.day,'id',u.student_id,'name',u.full_name,'issue',t.issue) order by d.day,u.student_id)
   from meet.days d join lateral (
     select x.uid,case when x.state='DONE' and x.eligible and c.uid is null then 'รอ Passcode'
       when x.state='IN' and (d.closed or now()>=meet.scan_edge(d,'ALL','late')) then 'ไม่ได้สแกนออก'
       when c.uid is not null and (x.state<>'DONE' or x.eligible is not true) then 'สิทธิ์และรหัสไม่ตรงกัน'
       when x.state='IN' and x.arrived is null or x.state='DONE' and x.finished is null then 'เวลาเข้าออกไม่ครบ' end issue
       from meet.entries x left join meet.codes c on c.did=x.did and c.uid=x.uid where x.did=d.id
     union all
     select l.uid,'สแกนไม่ผ่าน · '||l.detail from meet.log l
       where l.did=d.id and l.action='FAIL' and not exists(select from meet.log t2 where t2.did=l.did and t2.uid=l.uid and t2.id>l.id and t2.action='FAIL' and t2.detail<>'สแกนซ้ำ') and l.detail<>'สแกนซ้ำ' and not exists(
         select from meet.log ok where ok.did=l.did and ok.uid=l.uid and ok.id>l.id and ok.action in ('IN','DONE'))
   ) t on t.issue is not null join public.users u on u.id=t.uid where d.eid=target),'[]'));
 end if;
 raise insufficient_privilege;
end $$;
revoke all on function public.field_center(text,text,jsonb) from public;
grant execute on function public.field_center(text,text,jsonb) to anon,authenticated;
notify pgrst,'reload schema';
commit;
