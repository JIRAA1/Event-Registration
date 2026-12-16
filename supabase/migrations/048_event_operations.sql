begin;
create table event_pass_private.scan_log(
 id bigint generated always as identity primary key, at timestamptz not null default clock_timestamp(),
 actor uuid not null, event_id uuid not null, student uuid, mode text not null,
 kind text not null, reason text not null, device text, alert text
);
create index scan_recent on event_pass_private.scan_log(event_id,actor,id desc);
create index scan_event on event_pass_private.scan_log(event_id,id desc);
create index scan_device on event_pass_private.scan_log(event_id,device,student) where device is not null;
create index audit_switch on event_pass_private.security_audit(student,created_at desc) where action='SESSION_TAKEOVER';
create index audit_time on event_pass_private.security_audit(created_at desc);
create index if not exists ops_student_events on public.event_registrations(user_id,event_id);
create index if not exists ops_active_sessions on public.app_sessions(user_id,expires_at);
create table event_pass_private.feedback(
 event_id uuid references public.events on delete cascade,
 student uuid references public.users on delete cascade,
 score integer not null check(score between 1 and 5),
 note text not null check(length(note)<=500), at timestamptz default now(),
 primary key(event_id,student)
);
revoke all on event_pass_private.feedback,event_pass_private.scan_log from public,anon,authenticated;

create function public.ops_ping() returns boolean language sql as $$select true$$;

create function public.login_workspace(p_student_id varchar,p_password varchar,p_device text) returns jsonb
language plpgsql security definer set search_path=public,extensions,pg_temp as $$
declare result jsonb;
begin
 result:=public.login_device(p_student_id,p_password,p_device);
 if result->>'success'='true' then
   result:=result||jsonb_build_object('workspace',public.load_workspace(result->>'session_token'));
 end if;
 return result;
end $$;

create function event_pass_private.ops_user(tok text,roles text[]) returns uuid
language sql stable set search_path=public,extensions,pg_temp as $$
 select u.id from public.app_sessions s join public.users u on u.id=s.user_id
 where s.token_hash=encode(digest(tok,'sha256'),'hex') and s.expires_at>now() and u.role::text=any(roles)
$$;

create function public.ops_scan(p_session_token text,p_event_id uuid,p_scan_mode text,p_ticket uuid,
 p_location jsonb default null,p_confirm boolean default false,p_reason text default null) returns jsonb
language plpgsql security definer set search_path=public,extensions,pg_temp as $$
declare who uuid:=event_pass_private.ops_user(p_session_token,array['ADMIN','STAFF']);
 result jsonb; uid uuid; dev text; repeated boolean:=false; passed boolean; warning text; msg text;
begin
 if who is null then raise exception 'กรุณาเข้าสู่ระบบสตาฟ'; end if;
 if p_scan_mode='RECOVERY' then
   result:=public.admin_recover_attendance_qr(p_session_token,p_event_id,p_ticket,p_location,p_confirm,p_reason);
 elsif p_scan_mode in ('CHECKIN','CHECKOUT') then
   result:=public.redeem_location_qr(p_session_token,p_event_id,p_scan_mode,p_ticket,p_location,p_confirm,p_reason);
 else raise exception 'โหมดไม่ถูกต้อง'; end if;
 if result->>'code' in ('GPS_CONFIRM_REQUIRED','RECOVERY_CONFIRM_REQUIRED') then return result; end if;
 passed:=coalesce(result->>'success'='true',false);
 select r.user_id,t.used,b.device_hash into uid,repeated,dev from event_pass_private.qr_tickets t
 join public.event_registrations r on r.id=t.registration_id
 left join event_pass_private.device_bindings b on b.user_id=r.user_id and b.session_id=t.session_id
 where t.token=p_ticket and r.event_id=p_event_id;
 repeated:=not passed and coalesce(repeated,false);
 if passed then
   if dev is not null then
     -- Keep the correlation key scoped to a single event.
     dev:=encode(digest(dev||p_event_id::text,'sha256'),'hex');
     perform pg_advisory_xact_lock(hashtextextended(dev,17));
     if exists(select from event_pass_private.scan_log l where l.event_id=p_event_id and l.device=dev and l.student<>uid)
       then warning:='พบหลายบัญชีใช้เครื่องเดียวกันในกิจกรรมนี้'; end if;
   end if;
   if (select count(*) from event_pass_private.security_audit a where a.student=uid and a.action='SESSION_TAKEOVER'
       and a.created_at>=now()-interval '24 hours')>=3 then
     warning:=concat_ws(' · ',warning,'เปลี่ยนเครื่องอย่างน้อย 3 ครั้งใน 24 ชม.');
   end if;
   msg:=case when p_scan_mode='RECOVERY' then 'ยืนยันตกหล่นสำเร็จ' when result->>'new_status'='COMPLETED' then 'เช็กเอาต์สำเร็จ' else 'เช็กอินสำเร็จ' end;
 else
   uid:=null; dev:=null;
   msg:=case when repeated then 'สแกนซ้ำ · ใช้ QR นี้แล้ว' else coalesce(result->>'message','สแกนไม่ผ่าน') end;
 end if;
 insert into event_pass_private.scan_log(actor,event_id,student,mode,kind,reason,device,alert)
 values(who,p_event_id,uid,p_scan_mode,case when passed then 'ok' when repeated then 'duplicate' else 'error' end,msg,dev,warning);
 return result||jsonb_build_object('duplicate',repeated,'alert',warning,'message',msg);
end $$;

create function public.ops_history(p_token text,p_event uuid) returns jsonb
language plpgsql security definer set search_path=public,extensions,pg_temp as $$
declare who uuid:=event_pass_private.ops_user(p_token,array['ADMIN','STAFF']);
begin
 if who is null then raise exception 'เฉพาะเจ้าหน้าที่'; end if;
 return (select coalesce(jsonb_agg(h order by h.id desc),'[]') from (
   select l.id,l.at,l.mode,l.kind,l.reason,l.alert,u.full_name as student from event_pass_private.scan_log l
   left join public.users u on u.id=l.student where l.event_id=p_event and l.actor=who order by l.id desc limit 50
 ) h);
end $$;

create function public.event_feedback(p_token text,p_event uuid,p_score integer default null,p_note text default '') returns jsonb
language plpgsql security definer set search_path=public,extensions,pg_temp as $$
declare who uuid:=event_pass_private.ops_user(p_token,array['STUDENT']);
begin
 if not exists(select from public.event_registrations where event_id=p_event and user_id=who and status='COMPLETED')
 then raise exception 'ประเมินได้หลังเช็กเอาต์สำเร็จ'; end if;
 if p_score is not null then
   insert into event_pass_private.feedback(event_id,student,score,note) values(p_event,who,p_score,trim(p_note))
   on conflict(event_id,student) do update set score=excluded.score,note=excluded.note,at=now();
 end if;
 return (select jsonb_build_object('score',score,'note',note) from event_pass_private.feedback where event_id=p_event and student=who);
end $$;

-- Record authenticated requests separately from confirmed attendance changes.
-- No request bodies, credentials, QR tokens or coordinates are copied.
create table event_pass_private.management_log(
 at timestamptz not null default clock_timestamp(), actor uuid not null,
 event_id uuid, subject uuid, operation text not null
);
revoke all on event_pass_private.management_log from public,anon,authenticated;
create index management_time on event_pass_private.management_log(event_id,at desc);
create function event_pass_private.record_request(tok text,operation text,eid uuid,subject uuid) returns void
language plpgsql security definer set search_path=public,extensions,pg_temp as $$
declare who uuid:=event_pass_private.ops_user(tok,array['ADMIN','STAFF']);
begin
 if who is not null then
   insert into event_pass_private.management_log(actor,event_id,subject,operation)
   values(who,eid,subject,operation);
 end if;
end $$;
revoke all on function event_pass_private.record_request(text,text,uuid,uuid) from public,anon,authenticated;

do $$
declare f record; body text; hook text; arg text;
begin
 for f in select oid,proname,proargnames from pg_proc where pronamespace='public'::regnamespace
 and prosecdef and proname in (
  'admin_add_reserve_passcodes','admin_create_event','admin_create_user','admin_delete_event',
  'admin_delete_event_registration','admin_delete_passcodes','admin_delete_students','admin_delete_user',
  'admin_enroll_roster_to_event','admin_import_event_students','admin_import_student_roster',
  'admin_manage_academic_catalog','admin_match_passcodes_batch','admin_match_waiting_passcodes',
  'admin_update_event_banner','admin_update_event_details','admin_update_event_redirect','admin_update_user',
  'register_walkin_student','registration_review','set_event_scan_mode')
 loop
   arg:=case when 'p_admin_token'=any(f.proargnames) then 'p_admin_token'
     when 'p_session_token'=any(f.proargnames) then 'p_session_token' else 'p_token' end;
   hook:=format('begin perform event_pass_private.record_request(%I,%L,%s,%s);',arg,f.proname,
     case when 'p_event_id'=any(f.proargnames) then 'p_event_id' when 'p_event'=any(f.proargnames) then 'p_event' else 'null' end,
     case when 'p_user_id'=any(f.proargnames) then 'p_user_id' else 'null' end);
   body:=pg_get_functiondef(f.oid);
   execute regexp_replace(body,'\mbegin\M',hook,'i');
 end loop;
end $$;

create function public.ops_monitor(p_token text,p_event uuid) returns jsonb
language plpgsql security definer set search_path=public,extensions,pg_temp as $$
declare e public.events%rowtype;
begin
 if event_pass_private.admin_id(p_token) is null then raise exception 'เฉพาะผู้ดูแล'; end if;
 select * into strict e from public.events where id=p_event;
 return jsonb_build_object(
 'at',now(),'capacity',(select capacity from event_pass_private.event_policy where event_id=p_event),
 'pending',(select count(*) from event_pass_private.applications where event_id=p_event and status='PENDING'),
 'codes',(select count(*) from public.event_passcodes where event_id=p_event and assigned_to is null and reclaimed_at is null and not is_reserve),
 'reserve',(select count(*) from public.event_passcodes where event_id=p_event and assigned_to is null and is_reserve and reclaimed_at is null),
 'returned',(select count(*) from public.event_passcodes where event_id=p_event and assigned_to is null and reclaimed_at is not null),
 'attendance',(select jsonb_build_object('total',count(*),'entered',count(checkin_at),
   'active',count(*) filter(where status='ATTENDING' and not passcode_forfeited and e.checkout_closed_at is null),
   'missed',count(*) filter(where status='ATTENDING' and (passcode_forfeited or e.checkout_closed_at is not null)),
   'done',count(*) filter(where status='COMPLETED'),'absent',count(*) filter(where checkin_at is null))
   from public.event_registrations where event_id=p_event),
 'feedback',(select jsonb_build_object('total',count(*),'average',round(avg(score),2),
 'scores',array[count(*) filter(where score=1),count(*) filter(where score=2),count(*) filter(where score=3),count(*) filter(where score=4),count(*) filter(where score=5)])
 from event_pass_private.feedback where event_id=p_event),
 'notes',(select coalesce(jsonb_agg(n.note),'[]') from (select note from event_pass_private.feedback where event_id=p_event and note<>'' order by at desc limit 20)n),
 'alerts',(select coalesce(jsonb_agg(z order by z.at desc),'[]') from (
   (select l.at,u.full_name as student,l.alert from event_pass_private.scan_log l join public.users u on u.id=l.student
   where l.event_id=p_event and l.alert is not null order by l.id desc limit 30)
   union all
   select max(a.created_at),u.full_name,'ทั้งระบบ · เปลี่ยนเครื่อง '||count(*)||' ครั้งใน 24 ชม.'
   from event_pass_private.security_audit a join public.users u on u.id=a.student
   where a.action='SESSION_TAKEOVER' and a.created_at>=now()-interval '24 hours'
   group by u.id,u.full_name having count(*)>=3 order by 1 desc limit 30)z),
 'audit',(select coalesce(jsonb_agg(x order by x.at desc),'[]') from (
   select a.*,u.full_name as actor_name,s.full_name as student from (
    (select l.at,l.actor,l.student as uid,l.mode as action,l.reason from event_pass_private.scan_log l where l.event_id=p_event order by l.id desc limit 100)
    union all
    (select created_at,actor,student,action,left(reason,300) from event_pass_private.security_audit
     where event_id=p_event or event_id is null order by created_at desc limit 100)
    union all
    (select created_at,admin_id,user_id,'แก้ไขสถานะ',reason from event_pass_private.attendance_corrections where event_id=p_event order by created_at desc limit 100)
    union all
    (select at,actor,subject,operation,'ส่งคำขอจัดการ' from event_pass_private.management_log where event_id=p_event or event_id is null order by at desc limit 100)
   )a left join public.users u on u.id=a.actor left join public.users s on s.id=a.uid order by a.at desc limit 100
 )x));
end $$;
revoke all on function public.login_workspace(varchar,varchar,text),public.ops_scan(text,uuid,text,uuid,jsonb,boolean,text),
 public.ops_history(text,uuid),public.event_feedback(text,uuid,integer,text),public.ops_monitor(text,uuid),public.ops_ping() from public;
grant execute on function public.login_workspace(varchar,varchar,text),public.ops_scan(text,uuid,text,uuid,jsonb,boolean,text),
 public.ops_history(text,uuid),public.event_feedback(text,uuid,integer,text),public.ops_monitor(text,uuid),public.ops_ping() to anon,authenticated;
notify pgrst,'reload schema';
commit;
