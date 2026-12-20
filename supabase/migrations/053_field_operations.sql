-- Additive, retain existing QR, device, assignment and entitlement checks.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '25s';

-- Do not rotate a live ticket during a manual ID check. No GPS or raw QR is stored here.
-- Only the original scanner can confirm and the original 30-second expiry still applies.
create table event_pass_private.field_checks (
 ticket_hash bytea not null, scanner uuid not null, expires timestamptz not null, cause text not null,
 primary key(ticket_hash, scanner)
);
revoke all on event_pass_private.field_checks from public,anon,authenticated;

do $migration$
declare src text:=pg_get_functiondef('meet.scan(uuid,text,jsonb)'::regprocedure); patch record;
begin
 for patch in select * from (values
  ($old$select * into t from meet.tickets where ticket=(p->>'ticket')::uuid and did=d.id;$old$,
   $new$select * into t from meet.tickets where ticket=(p->>'ticket')::uuid and did=d.id for update;
   z:=clock_timestamp();$new$),
  ($old$if gps is not null then$old$,
   $new$if reason is not null then
    gps:=coalesce((select c.cause from event_pass_private.field_checks c where c.scanner=me
       and c.ticket_hash=digest(t.ticket::text,'sha256') and c.expires>z),gps);
   end if;
   if gps is not null then$new$),
  ($old$if role_name in ('STUDENT','CLUB') then problem:=gps$old$,
   $new$if role_name not in ('ADMIN','STAFF','CLUB') then problem:=gps$new$),
  ($old$elsif coalesce(length(reason),0)<4 then return jsonb_build_object('confirm',gps,'distance',dist);$old$,
   $new$elsif coalesce(length(regexp_replace(reason,'[[:space:]]','','g')),0)<4 or length(reason)>200
      or (role_name='CLUB' and not exists(select from event_pass_private.field_checks c
        where c.scanner=me and c.ticket_hash=digest(t.ticket::text,'sha256') and c.expires>z)) then
     delete from event_pass_private.field_checks where expires<=z;
     insert into event_pass_private.field_checks values(digest(t.ticket::text,'sha256'),me,t.expires,gps)
       on conflict(ticket_hash,scanner) do nothing;
     return jsonb_build_object('confirm',gps,'distance',dist,'identity',person.full_name||' · '||person.student_id);$new$),
  ($old$select * into a from meet.assignments where actor=me and did=d.id;$old$,
   $new$if role_name='CLUB' and d.eid is distinct from (p->>'event')::uuid then
    raise exception 'กิจกรรมไม่ตรงกับวันที่ได้รับมอบหมาย';
   end if;
   select * into a from meet.assignments where actor=me and did=d.id;$new$),
  ($old$return jsonb_build_object('message',person.full_name$old$,
   $new$delete from event_pass_private.field_checks where ticket_hash=digest(t.ticket::text,'sha256');
   -- A private invalidation only. The student's authenticated list supplies the result.
   begin
     perform realtime.send(jsonb_build_object('day',d.id),'meet_scan','aru-student:'||s.token_hash,true)
       from public.app_sessions s where s.id=t.sid and s.user_id=t.uid and s.expires_at>z;
   exception when others then
     raise warning 'Meet refresh notification unavailable';
   end;
   return jsonb_build_object('single',r.state='BOOKED' and d.minutes[r.cat]=-1,'message',person.full_name$new$)
 ) patches(needle,replacement) loop
   if array_length(string_to_array(src,patch.needle),1) is distinct from 2 then
     raise exception 'Unexpected meet.scan definition, aborting 053';
   end if;
   src:=replace(src,patch.needle,patch.replacement);
 end loop;
 execute src;
end $migration$;

do $migration$
declare src text:=pg_get_functiondef('public.meet_api(text,text,jsonb)'::regprocedure);
 needle text:='insert into meet.tickets(did,uid,sid,device,fix,stage,expires)';
begin
 if array_length(string_to_array(src,needle),1) is distinct from 2 then
   raise exception 'Unexpected meet_api definition, aborting 053';
 end if;
 execute replace(src,needle,$hold$
   perform 1 from meet.tickets q where q.did=d.id and q.uid=me for update;
   select jsonb_build_object('ticket',q.ticket,'expires',q.expires,'stage',q.stage,
     'hold_ms',greatest(1,ceil(extract(epoch from (q.expires-clock_timestamp()))*1000)))
    into result from meet.tickets q
    where q.did=d.id and q.uid=me and q.sid=sess and q.stage=r.state and q.device=dev
     and not q.used and q.expires>clock_timestamp() and exists(
       select from event_pass_private.field_checks c where c.ticket_hash=digest(q.ticket::text,'sha256')
        and c.expires>clock_timestamp());
   if found then return result; end if;
   $hold$||needle);
end $migration$;

-- Optional display times only. Ordinary events keep their manual opening/closing rules.
create table event_pass_private.field_windows (
 event_id uuid primary key references public.events(id) on delete cascade,
 starts timestamptz not null, ends timestamptz not null check(ends>starts)
);
revoke all on event_pass_private.field_windows from public,anon,authenticated;
create function public.field_window(p_token text,p_event uuid,p_save boolean default false,
 p_start timestamptz default null,p_end timestamptz default null) returns jsonb
language plpgsql security definer set search_path=public,extensions,pg_temp as $$
declare who uuid:=event_pass_private.ops_user(p_token,array['ADMIN','STAFF','STUDENT']);
begin
 if who is null or not (exists(select from public.users where id=who and role in ('ADMIN','STAFF'))
   or exists(select from public.event_registrations where user_id=who and event_id=p_event)) then
   raise exception 'ไม่มีสิทธิ์ดูเวลา'; end if;
 if p_save then
   if event_pass_private.admin_id(p_token) is null then raise exception 'เฉพาะผู้ดูแล'; end if;
   if p_start is null and p_end is null then
    delete from event_pass_private.field_windows where event_id=p_event;
   else
    if p_start is null or p_end is null or p_start>=p_end then raise exception 'ตรวจสอบเวลาเริ่มและสิ้นสุด'; end if;
    insert into event_pass_private.field_windows values(p_event,p_start,p_end)
    on conflict(event_id) do update set starts=excluded.starts,ends=excluded.ends;
   end if;
 end if;
 return coalesce((select jsonb_build_object('at',now(),'starts',w.starts,'ends',w.ends)
   from event_pass_private.field_windows w where w.event_id=p_event),jsonb_build_object('at',now()));
end $$;

-- The two logs have different action labels. Keep the unified view private.
create view event_pass_private.field_scans as
 select id,at,event_id,null::uuid as did,actor,student,kind,reason from event_pass_private.scan_log
 union all
 select id,at,eid,did,actor,uid,case when action<>'FAIL' then 'ok' when detail='สแกนซ้ำ' then 'duplicate' else 'error' end,
 detail from meet.log where action in ('IN','DONE','FAIL');
revoke all on event_pass_private.field_scans from public,anon,authenticated;

create function public.field_board(p_token text,p_event uuid,p_day uuid default null) returns jsonb
language plpgsql stable security definer set search_path=public,extensions,pg_temp as $$
declare
 who uuid:=event_pass_private.ops_user(p_token,array['ADMIN','STAFF','CLUB','STUDENT']);
 observed_at timestamptz:=clock_timestamp(); admin boolean; board jsonb; summary jsonb; mismatch int; missing int; duplicates int; unclaimed int;
begin
 if who is null then raise exception 'กรุณาเข้าสู่ระบบ'; end if;
 admin:=exists(select from public.users where id=who and role='ADMIN');
 if p_day is null then
  if not exists(select from public.events where id=p_event) or not exists(
    select from public.users where id=who and role in ('STAFF','ADMIN')) then raise exception 'ไม่มีสิทธิ์ดูจุดสแกน'; end if;
 else
  if not exists(select from meet.days d join meet.events e on e.id=d.eid where d.id=p_day and d.eid=p_event and
    (admin or (e.published and exists(select from meet.assignments a where a.did=d.id and a.actor=who and a.enabled
    and now()>=a.since and now()<a.until_at)))) then raise exception 'ไม่มีสิทธิ์ดูจุดสแกนนี้'; end if;
 end if;

 with logs as materialized (
   select id,at,actor,student,kind,reason from event_pass_private.field_scans
   where event_id=p_event and did is not distinct from p_day
 ), stations as (
   select actor,row_number() over (order by min(id)) point,count(*) filter(where kind='ok') n,
     count(*) filter(where kind='ok' and at>=observed_at-interval '1 minute') rate
   from logs group by actor
 )
 select jsonb_build_object('at',observed_at,
   'total',(select count(*) from logs where kind='ok'),
   'own',(select count(*) from logs where kind='ok' and actor=who),
   'latest',coalesce((select jsonb_agg(jsonb_build_object('at',l.at,'name',u.full_name,'kind',l.kind,'reason',l.reason) order by l.id desc)
      from (select * from logs where actor=who order by id desc limit 5) l left join public.users u on u.id=l.student),'[]'),
   'stations',case when admin then coalesce((select jsonb_agg(jsonb_build_object('point',point,'name',coalesce(u.student_id,'บัญชีที่ลบแล้ว'),'total',n,'rate',rate)
     order by rate desc,n desc) from stations s left join public.users u on u.id=s.actor),'[]') end
 ) into board;
 if not admin then return board; end if;
 if p_day is null then
   select jsonb_build_object('entered',count(checkin_at),'complete',count(*) filter(where status='COMPLETED'),
      'remaining',count(*) filter(where status='ATTENDING' and not passcode_forfeited),
      'recoverable',count(*) filter(where status<>'COMPLETED' and not passcode_forfeited and c.assigned_to=r.user_id)),
      count(*) filter(where r.status='COMPLETED' and r.passcode_id is null and not r.passcode_forfeited
       and event_pass_private.passcode_eligible(p_event,r.user_id))
   into summary,missing from public.event_registrations r left join public.event_passcodes c on c.id=r.passcode_id where r.event_id=p_event;
   select count(*)-count(distinct lower(trim(c.code))),count(*) filter(where c.assigned_to is null),
     count(*) filter(where c.assigned_to is not null and (r.user_id is distinct from c.assigned_to or r.passcode_forfeited) or (c.assigned_to is null and r.user_id is not null))
   into duplicates,unclaimed,mismatch from public.event_passcodes c left join public.event_registrations r
     on r.event_id=c.event_id and r.passcode_id=c.id where c.event_id=p_event;
   select mismatch+count(*) into mismatch from public.event_registrations r where r.event_id=p_event and r.passcode_id is not null
     and not exists(select from public.event_passcodes c where c.id=r.passcode_id and c.event_id=r.event_id);
 else
   select jsonb_build_object('entered',count(arrived),'complete',count(*) filter(where state='DONE'),
     'remaining',count(*) filter(where state='IN'),'recoverable',0),
     count(*) filter(where state='DONE' and eligible and c.uid is null)
   into summary,missing from meet.entries r left join meet.codes c on c.did=r.did and c.uid=r.uid where r.did=p_day;
   select count(*)-count(distinct lower(trim(c.code))),count(*) filter(where c.uid is null),
     count(*) filter(where c.uid is not null and (r.state is distinct from 'DONE' or r.eligible is not true))
   into duplicates,unclaimed,mismatch from meet.codes c left join meet.entries r on r.did=c.did and r.uid=c.uid where c.did=p_day;
 end if;
 -- Cumulative arrivals at one-minute intervals, including those already checked out.
 with arrivals as (
   select checkin_at as arrived from public.event_registrations where p_day is null and event_id=p_event and checkin_at is not null
   union all select arrived from meet.entries where did=p_day and arrived is not null
 ), minutes as (
   select generate_series(0,14) as mins
 )
 select board || summary || jsonb_build_object('missing',missing,'mismatch',mismatch,'duplicates',duplicates,'free',unclaimed,
   'series',(select jsonb_agg((select count(*) from arrivals where arrived<=observed_at-mins*interval '1 minute') order by mins desc) from minutes)) into board;
 return board;
end $$;

revoke all on function public.field_window(text,uuid,boolean,timestamptz,timestamptz),public.field_board(text,uuid,uuid) from public,anon,authenticated;
grant execute on function public.field_window(text,uuid,boolean,timestamptz,timestamptz),public.field_board(text,uuid,uuid) to anon,authenticated;
notify pgrst,'reload schema';
commit;
