begin;
create schema meet;
revoke all on schema meet from public,anon,authenticated;
set local search_path=meet,public,extensions,pg_temp;

create table meet.events(
 id uuid primary key default gen_random_uuid(), title text not null check(length(trim(title)) between 1 and 200),
 sports boolean not null, max_days int not null check(max_days between 1 and 90),
 daily_feedback boolean not null, published boolean not null default false, created timestamptz default now()
);
create table meet.days(
 id uuid primary key default gen_random_uuid(), eid uuid not null references meet.events,
 day date not null, unique(eid,day), venue text not null, sports text[] not null,
 opens timestamptz not null, closes timestamptz not null, edits timestamptz not null,
 starts timestamptz not null, ends timestamptz not null, closed boolean not null default false,
 check(opens<closes and opens<edits and edits<=closes and closes<=ends and starts<ends),
 check((starts at time zone 'Asia/Bangkok')::date=day and (ends at time zone 'Asia/Bangkok')::date=day),
 cap int[2] not null, overflow boolean[2] not null, minutes int[2] not null,
 check(cardinality(cap)=2 and 0<=all(cap) and cardinality(overflow)=2 and cardinality(minutes)=2 and -1<=all(minutes)),
 hours numeric not null check(hours between 0 and 24), years int[] not null,
 waitlist boolean not null, split boolean not null, radius int not null check(radius between 5 and 3000),
 lat float, lon float, fence int check(fence between 10 and 10000),
 check((lat is null and lon is null and fence is null) or
 (lat is not null and lon is not null and fence is not null and lat between -90 and 90 and lon between -180 and 180)),
 threshold int not null check(threshold between 1 and 500), updated timestamptz default now()
);
-- Category 1 spectators, 2 athletes. minutes -1 single confirmation, 0 in/out.
create table meet.entries(
 did uuid references meet.days, uid uuid references public.users, primary key(did,uid),
 cat int not null check(cat in(1,2)), sports text[] not null default '{}',
 state text not null check(state in ('PENDING','WAIT','BOOKED','IN','DONE','CANCEL')),
 stamp timestamptz not null default clock_timestamp(), arrived timestamptz, finished timestamptz, eligible boolean,
 device text, duration int
);
create index meet_queue on meet.entries(did,cat,state,stamp);
create index meet_person on meet.entries(uid,did);
create table meet.roster(did uuid references meet.days, uid uuid references public.users,sport text,primary key(did,uid,sport));
create table meet.codes(
 code text primary key check(length(code) between 1 and 120 and code=trim(code)), did uuid not null references meet.days,
 pool int not null check(pool between 0 and 2), uid uuid, issued timestamptz,
 unique(did,uid),foreign key(did,uid) references meet.entries
);
create unique index meet_code_case on meet.codes(lower(code));
create index meet_free on meet.codes(did,pool) where uid is null;
create table meet.assignments(
 did uuid references meet.days, actor uuid references public.users,primary key(did,actor),
 faculty text,sport text, cat int not null check(cat between 0 and 2), since timestamptz not null, until_at timestamptz not null,
 check(since<until_at), enabled boolean not null default true
);
create index meet_by_device on meet.entries(device) where device is not null;
create table meet.tickets(
 did uuid,uid uuid,primary key(did,uid),foreign key(did,uid) references meet.entries,
 ticket uuid unique not null default gen_random_uuid(),sid uuid not null, device text not null, fix jsonb,
 expires timestamptz not null,used boolean not null default false, stage text not null
);
create index meet_expired on meet.tickets(expires) where fix is not null;
create table meet.log(
 id bigint generated always as identity primary key, at timestamptz default clock_timestamp(),
 eid uuid, did uuid, actor uuid, uid uuid, action text, detail text, alert text
);
create index meet_log_time on meet.log(eid,id desc);
create index meet_log_actor on meet.log(actor,at desc);
create table meet.feedback(eid uuid references meet.events, scope_id uuid,uid uuid references public.users,
 score int not null check(score between 1 and 5),note text check(length(note)<=500),primary key(scope_id,uid));

create function meet.fill(d meet.days) returns void language sql as $$
 with q as (
 select uid,case when d.split then cat else 0 end pool,
 row_number() over(partition by case when d.split then cat else 0 end order by finished,uid) n
 from meet.entries r where did=d.id and state='DONE' and eligible
 and not exists(select from meet.codes c where c.did=d.id and c.uid=r.uid)
 ),free as (select code,pool,row_number() over(partition by pool order by code) n from meet.codes where did=d.id and uid is null)
 update meet.codes c set uid=q.uid,issued=clock_timestamp() from q join free using(pool,n) where c.code=free.code
$$;

create function meet.promote(d meet.days) returns void language plpgsql as $$
declare k int;
begin
 if d.closed or clock_timestamp()>=d.ends then return; end if;
 for k in 1..2 loop
  with moved as (
  update meet.entries set state='BOOKED',stamp=clock_timestamp()
  where did=d.id and uid in (select uid from meet.entries where did=d.id and cat=k and state='WAIT' order by stamp,uid
    limit case when d.overflow[k] then null else greatest(0,d.cap[k]-(select count(*) from meet.entries where did=d.id and cat=k and state in ('IN','DONE','BOOKED'))) end)
  returning uid)
  insert into meet.log(eid,did,uid,action,detail) select d.eid,d.id,uid,'QUEUE','ได้ที่นั่งจากคิวสำรอง' from moved;
 end loop;
end $$;

create function meet.distance_m(a jsonb,b jsonb) returns int language sql immutable as $$
 select round(12742000*asin(sqrt(least(1,
 sin(radians((a->>'lat')::float-(b->>'lat')::float)/2)^2+
 cos(radians((a->>'lat')::float))*cos(radians((b->>'lat')::float))*sin(radians((a->>'lon')::float-(b->>'lon')::float)/2)^2))))::int
$$;
create function meet.fresh(a jsonb) returns boolean language sql as $$
 select case when event_pass_private.valid_location(a) then
 (a->>'accuracy')::float<=50 and abs((a->>'timestamp')::float-extract(epoch from clock_timestamp())*1000)<=30000 else false end
$$;

create function meet.scan(me uuid,role_name text,p jsonb) returns jsonb language plpgsql as $$
declare d meet.days; r meet.entries; t meet.tickets; a meet.assignments; person public.users;
 z timestamptz; problem text; warning text; gps text; dist int; outcome text; reason text:=trim(p->>'reason'); dev text;
begin
 select * into d from meet.days where id=(p->>'day')::uuid for update;
 if not found then raise exception 'ไม่พบวันกิจกรรม';end if;
 z:=clock_timestamp();
 select * into a from meet.assignments where actor=me and did=d.id;
 if role_name<>'ADMIN' and (a.enabled is not true or z<a.since or z>=a.until_at) then raise exception 'ไม่มีสิทธิ์สแกนในเวลานี้';end if;
 select * into t from meet.tickets where ticket=(p->>'ticket')::uuid and did=d.id;
 select * into r from meet.entries where did=d.id and uid=t.uid;
 select * into person from public.users where id=t.uid;
 if d.closed or z<d.starts or z>=d.ends or not (select published from meet.events where id=d.eid) then problem:='อยู่นอกเวลาสแกน';
 elsif t.uid is null then problem:='QR ไม่ตรงกับวันที่เลือก';
 elsif me=t.uid then problem:='ห้ามสแกนให้ตัวเอง';
 elsif t.used or r.state='DONE' then problem:='สแกนซ้ำ';
 elsif t.expires<=z or r.state not in ('BOOKED','IN') or r.state<>t.stage or not exists(
   select from public.app_sessions s join event_pass_private.device_bindings b on b.session_id=s.id
   where s.id=t.sid and s.user_id=t.uid and b.user_id=t.uid and b.device_hash=t.device and s.expires_at>z)
 then problem:='QR หมดอายุหรือเปลี่ยนเครื่อง กรุณาเปิดใหม่';
 elsif role_name<>'ADMIN' and ((a.cat<>0 and a.cat<>r.cat) or (a.faculty is not null and a.faculty is distinct from person.faculty)
   or (a.sport is not null and not (a.sport=any(r.sports)))) then problem:='อยู่นอกขอบเขตคณะ กีฬา หรือกลุ่มที่ได้รับมอบหมาย';
 elsif r.state='IN' and z<r.arrived+make_interval(mins=>r.duration) then problem:='ยังไม่ครบเวลาขั้นต่ำ';
 end if;
 if problem is null then
  if not meet.fresh(p->'fix') or not meet.fresh(t.fix) then gps:='GPS ใช้ไม่ได้ พิกัดเก่าหรือคลาดเคลื่อน';
  else
   dist:=meet.distance_m(p->'fix',t.fix);
   if dist>d.radius then gps:='ห่างจากผู้สแกน '||dist||' เมตร';end if;
  end if;
  if d.fence is not null and meet.fresh(p->'fix') and meet.distance_m(p->'fix',jsonb_build_object('lat',d.lat,'lon',d.lon))>d.fence then gps:='ผู้สแกนอยู่นอกสนาม';end if;
  if gps is not null then
   if role_name='STUDENT' then problem:=gps||' โปรดติดต่อสตาฟส่วนกลาง';
   elsif coalesce(length(reason),0)<4 then return jsonb_build_object('confirm',gps,'distance',dist);
   else warning:=gps||' · '||left(reason,200); end if;
  end if;
 end if;
 if problem is null and exists(select from meet.entries x join meet.days y on y.id=x.did
 where x.uid<>t.uid and x.state='IN' and not y.closed and y.ends>z and x.device=encode(digest(t.device||y.eid::text,'sha256'),'hex')) then
 problem:='เครื่องนี้กำลังเข้าร่วมกิจกรรมด้วยบัญชีอื่น';end if;
 if problem is not null then
  insert into meet.log(eid,did,actor,uid,action,detail,alert) values(d.eid,d.id,me,t.uid,'FAIL',problem,
  case when problem like 'อยู่นอกขอบเขต%' or problem like 'เครื่องนี้%' or gps is not null then problem end);
  return jsonb_build_object('error',problem,'duplicate',problem='สแกนซ้ำ');
 end if;
 dev:=encode(digest(t.device||d.eid::text,'sha256'),'hex');
 if exists(select from meet.entries x join meet.days y on y.id=x.did where y.eid=d.eid and x.device=dev and x.uid<>t.uid)
 then warning:=concat_ws(' · ',warning,'หลายบัญชีใช้เครื่องเดียวกัน');end if;
 if (select count(*) from meet.log where actor=me and action in ('IN','DONE') and at>z-interval '1 minute')>=d.threshold then
 warning:=concat_ws(' · ',warning,'สแกนถี่เกินเกณฑ์');end if;
 if exists(select from event_pass_private.security_audit where action='SESSION_TAKEOVER' and student in(me,t.uid)
 and created_at>z-interval '24 hours' group by student having count(*)>=3) then warning:=concat_ws(' · ',warning,'เปลี่ยนเครื่องบ่อย');end if;
 outcome:=case when r.state='IN' or d.minutes[r.cat]=-1 then 'DONE' else 'IN' end;
 update meet.entries set state=outcome,device=dev,arrived=coalesce(arrived,z),duration=coalesce(duration,d.minutes[r.cat]),
 finished=case when outcome='DONE' then z end, eligible=coalesce(person.study_year=any(d.years),false) where did=d.id and uid=t.uid;
 update meet.tickets set used=true,fix=null where ticket=t.ticket;
 if outcome='DONE' then perform meet.fill(d); end if;
 problem:=case when outcome='IN' then 'เช็กอินแล้ว' when not coalesce(person.study_year=any(d.years),false) then 'สำเร็จ · ชั้นปีไม่ได้รับรหัส'
 when exists(select from meet.codes where did=d.id and uid=t.uid) then 'สำเร็จ · เปิด Passcode แล้ว' else 'สำเร็จ · รอจัดสรรรหัส' end;
 insert into meet.log(eid,did,actor,uid,action,detail,alert) values(d.eid,d.id,me,t.uid,outcome,problem,warning);
 return jsonb_build_object('message',person.full_name||' · '||person.student_id||' · '||problem,'alert',warning,'state',outcome);
end $$;

create function public.meet_api(p_token text,p_action text,p jsonb default '{}') returns jsonb
language plpgsql security definer set search_path=meet,public,extensions,pg_temp as $$
declare me uuid; role_name text; sess uuid; e meet.events; d meet.days; r meet.entries; who public.users;
 item jsonb; v jsonb; k int; uid_target uuid; st text; picks text[]; approved boolean; dev text; z timestamptz:=clock_timestamp();
 admin boolean; scope uuid; result jsonb; old_state text; why text:=trim(p->>'reason'); ev uuid:=(p->>'event')::uuid;
begin
 select u.id,u.role,s.id into me,role_name,sess from public.users u join public.app_sessions s on s.user_id=u.id
 where s.token_hash=encode(digest(p_token,'sha256'),'hex') and s.expires_at>z;
 if octet_length(p::text)>2000000 then raise exception 'ไฟล์ใหญ่เกินไป กรุณาแบ่งชุดนำเข้า';end if;
 if me is null then raise exception 'กรุณาเข้าสู่ระบบใหม่';end if;
 admin:=role_name='ADMIN';
 if p_action='scan' then return meet.scan(me,role_name,p); end if;
 if p_action='list' then
 return jsonb_build_object('time',z,'events',coalesce((select jsonb_agg(to_jsonb(h)||jsonb_build_object('days',coalesce((
 select jsonb_agg(to_jsonb(b)||jsonb_build_object(
 'counts',array[counts.viewers,counts.players],
 'mine',case when role_name='STUDENT' then (select jsonb_build_object('state',x.state,'sports',x.sports,'cat',x.cat,'code',c.code,'eligible',x.eligible,'arrived',x.arrived,'finished',x.finished,'stamp',x.stamp)
 from meet.entries x left join meet.codes c using(did,uid) where x.did=b.id and x.uid=me) end,
 'approved',array(select sport from meet.roster where did=b.id and uid=me),
 'rated',exists(select from meet.feedback where scope_id=case when h.daily_feedback then b.id else h.id end and uid=me),
 'scanner',admin or exists(select from meet.assignments where did=b.id and actor=me and enabled)
 ) order by b.day)
 from meet.days b cross join lateral (select count(*) filter(where cat=1) viewers,count(*) filter(where cat=2) players
 from meet.entries where did=b.id and state in ('BOOKED','IN','DONE')) counts where b.eid=h.id
 ),'[]')) order by h.created desc) from meet.events h where admin or h.published),'[]'));
 end if;
 if p_action='create' and admin then
 insert into meet.events(title,sports,max_days,daily_feedback) values(p->>'title',(p->>'sports')::boolean,(p->>'max')::int,(p->>'daily')::boolean) returning * into e;
 ev:=e.id;
 else
 select * into e from meet.events where id=ev and (admin or published);
 if not found then raise exception 'ไม่พบกิจกรรม';end if;
 end if;
 if p_action='report' and admin then
 return jsonb_build_object('entries',coalesce((select jsonb_agg(jsonb_build_object(
 'did',x.did,'name',u.full_name,'sid',u.student_id,'faculty',u.faculty,'year',u.study_year,'cat',x.cat,'sports',x.sports,
 'state',x.state,'arrived',x.arrived,'finished',x.finished,'eligible',x.eligible,'issued',c.uid is not null))
 from meet.entries x join meet.days b on b.id=x.did join public.users u on u.id=x.uid left join meet.codes c on c.uid=x.uid and c.did=x.did where b.eid=ev),'[]'),
 'codes',coalesce((select jsonb_agg(t) from (select did,pool,count(*) total,count(uid) issued from meet.codes c join meet.days b on b.id=c.did where b.eid=ev group by did,pool)t),'[]'),
 'scanners',coalesce((select jsonb_agg(to_jsonb(a)||jsonb_build_object('name',u.full_name,'sid',u.student_id,'online',exists(select from public.app_sessions s where s.user_id=a.actor and s.expires_at>z and s.last_seen_at>z-interval '2 minutes'),
 'ok',(select count(*) from meet.log where actor=a.actor and did=a.did and action in ('IN','DONE')),
 'dup',(select count(*) from meet.log where actor=a.actor and did=a.did and action='FAIL' and detail='สแกนซ้ำ'),
 'fail',(select count(*) from meet.log where actor=a.actor and did=a.did and action='FAIL' and detail<>'สแกนซ้ำ')))
 from meet.assignments a join meet.days b on b.id=a.did join public.users u on u.id=a.actor where b.eid=ev),'[]'),
 'feedback',coalesce((select jsonb_agg(jsonb_build_object('did',scope_id,'score',score,'note',note)) from meet.feedback where eid=ev),'[]'),
 'log',coalesce((select jsonb_agg(x) from (select l.at,l.did,l.detail,l.alert,l.action,u.full_name actor,s.student_id student from meet.log l
 left join public.users u on u.id=l.actor left join public.users s on s.id=l.uid where l.eid=ev order by l.id desc limit case when p->>'full'='true' then null else 150 end)x),'[]'));
 end if;
 if p_action='history' then
 return jsonb_build_object('items',coalesce((select jsonb_agg(x) from (select l.at,l.action,l.detail,l.alert,u.full_name student from meet.log l
 left join public.users u on u.id=l.uid where l.actor=me and l.eid=ev and l.did=(p->>'day')::uuid and action in ('IN','DONE','FAIL') order by l.id desc limit 50)x),'[]'),
 'total',(select count(*) from meet.log where actor=me and eid=ev and did=(p->>'day')::uuid and action in ('IN','DONE')));
 end if;
 if p_action='qr' and role_name='STUDENT' then
 select * into d from meet.days where eid=ev and id=(p->>'day')::uuid;
 select * into r from meet.entries where did=d.id and uid=me;
 update meet.tickets set fix=null where expires<z and fix is not null;
 if d.closed or z<d.starts or z>=d.ends or r.state is null or r.state not in ('BOOKED','IN') then raise exception 'ไม่มีสิทธิ์หรือยังไม่เปิดสแกน';end if;
 select device_hash into dev from event_pass_private.device_bindings where user_id=me and session_id=sess and device_hash=encode(digest(p->>'device','sha256'),'hex');
 if dev is null then raise exception 'กรุณาเข้าสู่ระบบด้วยเครื่องนี้ใหม่';end if;
 insert into meet.tickets(did,uid,sid,device,fix,stage,expires) values(d.id,me,sess,dev,p->'fix',r.state,z+interval '30 seconds')
 on conflict(did,uid) do update set ticket=gen_random_uuid(),sid=sess,device=excluded.device,fix=excluded.fix,expires=excluded.expires,used=false,stage=excluded.stage
 returning jsonb_build_object('ticket',ticket,'expires',expires,'stage',stage) into result;
 return result;
 end if;
 if p_action='rate' and role_name='STUDENT' then
 scope:=case when e.daily_feedback then (p->>'day')::uuid else ev end;
 if not exists(select from meet.entries x join meet.days b on b.id=x.did where b.eid=ev and x.uid=me and x.state='DONE' and (not e.daily_feedback or b.id=scope))
 or (not e.daily_feedback and exists(select from meet.days where eid=ev and not closed and ends>z)) then raise exception 'ยังไม่จบกิจกรรม';end if;
 insert into meet.feedback values(ev,scope,me,(p->>'score')::int,p->>'note') on conflict(scope_id,uid) do update set score=excluded.score,note=excluded.note;
 return '{"ok":true}';
 end if;
 -- Serialize edits for a single event. Scans lock only the relevant day.
 perform pg_advisory_xact_lock(hashtextextended(ev::text,49));
 if p_action in ('create','settings') and admin then
 if p_action='settings' then
 update meet.events set published=(p->>'published')::boolean where id=ev;
 end if;
 if p_action='create' and coalesce(jsonb_array_length(p->'days'),0) not between 1 and 90 then raise exception 'ต้องมีวันกิจกรรม 1 ถึง 90 วัน';end if;
 for item in select * from jsonb_array_elements(p->'days') loop
  select * into d from meet.days where eid=ev and day=(item->>'day')::date for update;
  if d.id is not null and (item->>'ends')::timestamptz>d.ends and coalesce(length(why),0)<1 then raise exception 'กรุณาระบุเหตุผลที่ขยายเวลา';end if;
  if d.id is not null and (d.split<>(item->>'split')::boolean and exists(select from meet.codes where did=d.id)) then raise exception 'มีรหัสในกองแล้ว เปลี่ยนรูปแบบไม่ได้';end if;
  if d.id is not null and exists(select from meet.entries x where x.did=d.id and x.state<>'CANCEL' and x.cat=2 and not (x.sports <@ array(select jsonb_array_elements_text(item->'sports')))) then raise exception 'กีฬาที่ลบมีผู้สมัครแล้ว';end if;
  insert into meet.days(eid,day,venue,sports,opens,closes,edits,starts,ends,closed,cap,overflow,minutes,hours,years,waitlist,split,radius,lat,lon,fence,threshold)
  values(ev,(item->>'day')::date,item->>'venue',array(select jsonb_array_elements_text(item->'sports')),
  (item->>'opens')::timestamptz,(item->>'closes')::timestamptz,(item->>'edits')::timestamptz,(item->>'starts')::timestamptz,(item->>'ends')::timestamptz,
  (item->>'closed')::boolean,array(select jsonb_array_elements_text(item->'cap')::int),array(select jsonb_array_elements_text(item->'overflow')::boolean),
  array(select jsonb_array_elements_text(item->'minutes')::int),(item->>'hours')::numeric,array(select jsonb_array_elements_text(item->'years')::int),
  (item->>'waitlist')::boolean,(item->>'split')::boolean,(item->>'radius')::int,(item->>'lat')::float,(item->>'lon')::float,(item->>'fence')::int,(item->>'threshold')::int)
  on conflict(eid,day) do update set venue=excluded.venue,sports=excluded.sports,opens=excluded.opens,closes=excluded.closes,edits=excluded.edits,
  starts=excluded.starts,ends=excluded.ends,closed=excluded.closed,cap=excluded.cap,overflow=excluded.overflow,minutes=excluded.minutes,hours=excluded.hours,
  years=excluded.years,waitlist=excluded.waitlist,split=excluded.split,radius=excluded.radius,lat=excluded.lat,lon=excluded.lon,fence=excluded.fence,threshold=excluded.threshold,updated=clock_timestamp()
  returning * into d;
  perform meet.promote(d);
  insert into meet.log(eid,did,actor,action,detail) values(ev,d.id,me,'DAY',concat_ws(' · ',d.day::text,d.ends::text,why));
 end loop;
 elsif p_action='codes' and admin then
 for item in select * from jsonb_array_elements(p->'rows') loop
  select * into strict d from meet.days where eid=ev and day=(item->>'date')::date for update;
  k:=(item->>'pool')::int;
  if (d.split and k=0) or (not d.split and k<>0) or exists(select from public.event_passcodes where lower(code)=lower(trim(item->>'code'))) then raise exception 'กองรหัสไม่ตรงหรือรหัสซ้ำกับกิจกรรมเดิม';end if;
  insert into meet.codes(code,did,pool) values(trim(item->>'code'),d.id,k);
 end loop;
 for d in select * from meet.days where eid=ev order by day for update loop perform meet.fill(d);end loop;
 elsif p_action='transfer' and admin then
 select * into strict d from meet.days where eid=ev and id=(p->>'day')::uuid for update;
 if not d.closed and z<d.ends then raise exception 'ต้องปิดรอบก่อน';end if;
 if exists(select from meet.entries x where x.did=d.id and x.eligible and x.state='DONE' and not exists(select from meet.codes c where c.did=d.id and c.uid=x.uid)) then raise exception 'ยังมีคิวรอรับรหัส';end if;
 select * into strict d from meet.days where eid=ev and id=(p->>'to')::uuid for update;
 if d.split<>((p->>'pool')::int<>0) then raise exception 'กองปลายทางไม่ตรง';end if;
 update meet.codes set did=d.id,pool=(p->>'pool')::int where did=(p->>'day')::uuid and uid is null;
 perform meet.fill(d);
 elsif p_action='assign' and admin then
 select * into strict d from meet.days where eid=ev and id=(p->>'day')::uuid for update;
 select * into strict who from public.users where student_id=p->>'sid' and role in ('STAFF','STUDENT');
 uid_target:=who.id;
 if p->>'enabled'='false' then
 update meet.assignments set enabled=false where actor=who.id and did=d.id;
 else
 insert into meet.assignments(did,actor,faculty,sport,cat,since,until_at)
 values(d.id,who.id,case when role_name='ADMIN' and who.role='STUDENT' and coalesce(p->>'cross','')<>'on'
 then coalesce(nullif(trim(p->>'faculty'),''),nullif(who.faculty,''),'ระบุคณะก่อนใช้งาน') else nullif(trim(p->>'faculty'),'') end,nullif(trim(p->>'sport'),''),(p->>'cat')::int,(p->>'since')::timestamptz,(p->>'until')::timestamptz)
 on conflict(did,actor) do update set faculty=excluded.faculty,sport=excluded.sport,cat=excluded.cat,since=excluded.since,until_at=excluded.until_at,enabled=true;
 end if;
 elsif p_action='recover' and admin then
 select * into strict d from meet.days where eid=ev and id=(p->>'day')::uuid for update;
 select * into strict who from public.users where student_id=p->>'sid' and role='STUDENT';
 uid_target:=who.id;
 if coalesce(length(why),0)<5 or z<d.starts then raise exception 'ตรวจวันและระบุเหตุผลอย่างน้อย 5 ตัวอักษร';end if;
 update meet.entries set state='DONE',finished=z,arrived=coalesce(arrived,z),eligible=coalesce(who.study_year=any(d.years),false)
 where did=d.id and uid=who.id and state in ('BOOKED','IN');
 if not found then raise exception 'ต้องมีสิทธิ์และยังไม่ได้เข้าร่วมสำเร็จ';end if;
 perform meet.fill(d);
 elsif (p_action='book' and role_name='STUDENT') or (admin and p_action in ('roster','edit')) then
 for item in select * from jsonb_array_elements(p->'rows') loop
  select * into strict d from meet.days where eid=ev and day=(item->>'date')::date for update;
  select * into strict who from public.users where role='STUDENT' and case when admin then student_id=item->>'sid' else id=me end;
  select * into r from meet.entries where did=d.id and uid=who.id;
  z:=clock_timestamp();
  k:=(item->>'cat')::int;
  picks:=array(select distinct jsonb_array_elements_text(item->'sports'));
  if r.state in ('IN','DONE') or (not admin and (d.closed or z<d.opens or z>=d.closes or (r.uid is not null and z>=d.edits))) then raise exception 'ปิดรับหรือแก้ไขไม่ได้แล้ว %',d.day;end if;
  if not admin and coalesce(item->>'stamp','')<>coalesce(to_jsonb(r.stamp)#>>'{}','') then raise exception 'รายการเปลี่ยนแล้ว กรุณาโหลดใหม่';end if;
  if k=2 and (not e.sports or cardinality(picks)=0 or not(picks<@d.sports)) then raise exception 'ตรวจสอบประเภทกีฬา %',d.day;end if;
  if k not in (0,1,2) or k is null then raise exception 'ประเภทไม่ถูกต้อง';end if;
  if k<>2 then picks:='{}';end if;
  if admin and p_action='edit' and k=0 and r.state='PENDING' then
    delete from meet.roster where did=d.id and uid=who.id;
  end if;
  if admin and k=2 then
   insert into meet.roster select d.id,who.id,unnest(picks) on conflict do nothing;
   if p_action='roster' and r.cat=2 and r.state<>'CANCEL' then picks:=array(select distinct unnest(picks||r.sports));end if;
  end if;
  approved:=not exists(select from unnest(picks) s where not exists(select from meet.roster m where m.did=d.id and m.uid=who.id and m.sport=s));
  if k=0 then st:='CANCEL';
  elsif not approved then st:='PENDING';
  elsif (r.cat=k and r.state='BOOKED') or d.overflow[k] or (select count(*) from meet.entries where did=d.id and cat=k and state in ('BOOKED','IN','DONE'))<d.cap[k] then st:='BOOKED';
  elsif d.waitlist then st:='WAIT';
  else raise exception 'เต็มแล้ว % กรุณาเลือกวันใหม่',d.day;end if;
  if k=0 and r.uid is null then continue;end if;
  if not admin and r.state=st and r.cat=k and r.sports @> picks and picks @> r.sports then continue;end if;
  insert into meet.entries(did,uid,cat,sports,state) values(d.id,who.id,case when k=0 then r.cat else k end,picks,st)
  on conflict(did,uid) do update set state=excluded.state,sports=excluded.sports,cat=excluded.cat,stamp=clock_timestamp();
  delete from meet.tickets where did=d.id and uid=who.id;
  if (select count(*) from meet.entries x join meet.days b on b.id=x.did where b.eid=ev and x.uid=who.id and x.state<>'CANCEL')>e.max_days then raise exception 'เลือกได้สูงสุด % วัน',e.max_days;end if;
  perform meet.promote(d);
  insert into meet.log(eid,did,actor,uid,action,detail) values(ev,d.id,me,who.id,p_action,concat_ws(' · ',coalesce(r.state,'ใหม่')||' → '||st,k::text,array_to_string(picks,','),why));
 end loop;
 return '{"ok":true}';
 else raise exception 'ไม่มีสิทธิ์';end if;
 insert into meet.log(eid,did,actor,uid,action,detail) values(ev,d.id,me,uid_target,p_action,concat_ws(' · ',why,p->>'enabled',jsonb_array_length(p->'rows')::text));
 return jsonb_build_object('ok',true,'id',ev);
end $$;
revoke all on all tables in schema meet from public,anon,authenticated;
revoke all on all functions in schema meet from public,anon,authenticated;
revoke all on function public.meet_api(text,text,jsonb) from public;
grant execute on function public.meet_api(text,text,jsonb) to anon,authenticated;
notify pgrst,'reload schema';
commit;
