begin;
-- New private metadata only; existing attendance and assigned codes are preserved.
create table event_pass_private.event_policy (
 event_id uuid primary key references public.events on delete cascade,
 capacity integer check(capacity between 1 and 1000000),
 allow_overflow boolean not null default false,
 onsite_overflow boolean not null default false,
 reopen_when_available boolean not null default true,
 full_latched boolean not null default false,
 passcode_years integer[] not null default array[2,3,4,5,6,7,8],
 revision integer not null default 0
);
create table event_pass_private.passcode_entitlements (
 registration_id uuid primary key references public.event_registrations on delete cascade,
 eligible boolean not null,
 study_year integer not null,
 recorded_at timestamptz not null default now()
);
create table event_pass_private.passcode_defaults (
 id boolean primary key default true check(id),
 enrollment_years integer[], academic_year integer not null default (extract(year from now())::int+543)
);
insert into event_pass_private.passcode_defaults(id) values(true);
insert into event_pass_private.event_policy(event_id) select id from public.events;
insert into event_pass_private.passcode_entitlements(registration_id,eligible,study_year)
 select r.id,(u.study_year>1 or r.passcode_id is not null),u.study_year from public.event_registrations r join public.users u on u.id=r.user_id;

create function event_pass_private.new_event_policy() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare yrs int[]; d event_pass_private.passcode_defaults%rowtype;
begin
 select * into d from event_pass_private.passcode_defaults where id;
 yrs:=array[2,3,4,5,6,7,8];
 if d.enrollment_years is not null then
  select coalesce(array_agg(distinct d.academic_year-y+1 order by d.academic_year-y+1),'{}'::int[]) into yrs
  from unnest(d.enrollment_years) y where d.academic_year-y+1 between 1 and 8;
 end if;
 insert into event_pass_private.event_policy(event_id,passcode_years) values(new.id,yrs);
 return new;
end $$;
create trigger event_policy_created after insert on public.events for each row execute function event_pass_private.new_event_policy();

create function event_pass_private.passcode_eligible(eid uuid,uid uuid) returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
 select coalesce((select true from event_registrations where event_id=eid and user_id=uid and passcode_id is not null),
 (select x.eligible from event_pass_private.passcode_entitlements x join event_registrations r on r.id=x.registration_id where r.event_id=eid and r.user_id=uid),
 (select u.role='STUDENT' and u.study_year=any(p.passcode_years) from users u join event_pass_private.event_policy p on p.event_id=eid where u.id=uid),false)
$$;

create function event_pass_private.capacity_info(eid uuid) returns jsonb
language sql stable security definer set search_path=public,pg_temp as $$
 select jsonb_build_object('capacity',p.capacity,'registered_count',n.total,'allow_overflow',p.allow_overflow,
 'full',p.capacity is not null and not p.allow_overflow and (n.total>=p.capacity or p.full_latched),
 'open',e.online_registration and e.status<>'CLOSED' and e.checkout_closed_at is null and
 (p.capacity is null or p.allow_overflow or (n.total<p.capacity and not p.full_latched)),
 'message',case when not e.online_registration or e.status='CLOSED' or e.checkout_closed_at is not null then 'ปิดรับลงทะเบียนออนไลน์แล้ว'
 when p.capacity is not null and not p.allow_overflow and (n.total>=p.capacity or p.full_latched) then 'ผู้เข้าร่วมเต็มแล้ว ('||n.total||'/'||p.capacity||' คน)'
 else 'เปิดรับลงทะเบียนออนไลน์' end)
 from events e join event_pass_private.event_policy p on p.event_id=e.id
 cross join lateral (select count(*) total from event_registrations where event_id=e.id) n where e.id=eid
$$;

create function event_pass_private.admit_registration() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare p event_pass_private.event_policy%rowtype; n int;
begin
 -- Every channel serializes on this row; counting happens after acquiring the lock.
 perform 1 from events where id=new.event_id for share;
 select * into p from event_pass_private.event_policy where event_id=new.event_id for update;
 if exists(select 1 from event_registrations where event_id=new.event_id and user_id=new.user_id) then return new; end if;
 if exists(select 1 from events where id=new.event_id and checkout_closed_at is not null) then raise exception 'ปิดรอบแล้ว ไม่รับผู้ลงทะเบียนเพิ่ม'; end if;
 select count(*) into n from event_registrations where event_id=new.event_id;
 if p.capacity is not null and not p.allow_overflow and n>=p.capacity
 and current_setting('eventpass.capacity_override',true) is distinct from new.event_id::text then
  raise exception 'CAPACITY_FULL: ผู้เข้าร่วมเต็มแล้ว (%/% คน)',n,p.capacity;
 end if;
 if p.capacity is not null and n+1>=p.capacity then
  update event_pass_private.event_policy set full_latched=not allow_overflow where event_id=new.event_id;
 end if;
 return new;
end $$;
create trigger aa_admit_registration before insert on public.event_registrations for each row execute function event_pass_private.admit_registration();

create function event_pass_private.snapshot_entitlement() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 insert into event_pass_private.passcode_entitlements(registration_id,eligible,study_year)
 select new.id,(new.passcode_id is not null or u.study_year=any(p.passcode_years)),u.study_year
 from users u join event_pass_private.event_policy p on p.event_id=new.event_id where u.id=new.user_id;
 return new;
end $$;
create trigger aa_snapshot_entitlement after insert on public.event_registrations for each row execute function event_pass_private.snapshot_entitlement();

create function event_pass_private.capacity_after_delete() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 perform 1 from event_pass_private.event_policy where event_id=old.event_id for update;
 update event_pass_private.event_policy p set full_latched=false where event_id=old.event_id and reopen_when_available
 and (capacity is null or (select count(*) from event_registrations where event_id=old.event_id)<capacity);
 return old;
end $$;
create trigger capacity_after_delete after delete on public.event_registrations for each row execute function event_pass_private.capacity_after_delete();

create function public.admin_event_policy(p_token text,p_event uuid,p_settings jsonb default null,p_confirm boolean default false) returns jsonb
language plpgsql security definer set search_path=public,extensions,pg_temp as $$
declare actor uuid; p event_pass_private.event_policy%rowtype; yrs int[]; cap int; changes int; assigned int; result jsonb;
begin
 actor:=event_pass_private.admin_id(p_token);
 if actor is null then raise exception 'สงวนสิทธิ์เฉพาะแอดมิน'; end if;
 perform 1 from events where id=p_event for update;
 if not found then raise exception 'ไม่พบกิจกรรม'; end if;
 select * into p from event_pass_private.event_policy where event_id=p_event for update;
 if p_settings is not null then
  if (p_settings->>'revision')::int is distinct from p.revision then raise exception 'การตั้งค่าเปลี่ยนแล้ว กรุณาโหลดใหม่'; end if;
  cap:=(p_settings->>'capacity')::int;
  if cap is not null and cap not between 1 and 1000000 then raise exception 'จำนวนรับต้องอยู่ระหว่าง 1 ถึง 1,000,000 คน'; end if;
  if jsonb_typeof(p_settings->'passcode_years') is distinct from 'array' then raise exception 'กรุณาระบุชั้นปีที่รับรหัส'; end if;
  select coalesce(array_agg(distinct value::int order by value::int),'{}'::int[]) into yrs from jsonb_array_elements_text(p_settings->'passcode_years');
  if exists(select 1 from unnest(yrs) y where y is null or y not between 1 and 8) then raise exception 'ชั้นปีต้องอยู่ระหว่าง 1 ถึง 8'; end if;
  select count(*) into changes from event_registrations r join users u on u.id=r.user_id join event_pass_private.passcode_entitlements x on x.registration_id=r.id
   where r.event_id=p_event and r.passcode_id is null and x.eligible is distinct from (u.study_year=any(yrs)) and not r.passcode_forfeited;
  select count(*) into assigned from event_registrations where event_id=p_event and passcode_id is not null;
  if yrs is not distinct from p.passcode_years then changes:=0; end if;
  result:=event_pass_private.capacity_info(p_event)||jsonb_build_object('affected_count',changes,'preserved_codes',assigned,'preview',true);
  if p_confirm is not true then return result; end if;
  update event_pass_private.event_policy set capacity=cap,allow_overflow=coalesce((p_settings->>'allow_overflow')::boolean,false),
   onsite_overflow=coalesce((p_settings->>'onsite_overflow')::boolean,false),reopen_when_available=coalesce((p_settings->>'reopen_when_available')::boolean,true),
   passcode_years=yrs,revision=revision+1,
   full_latched=case when cap is null or coalesce((p_settings->>'allow_overflow')::boolean,false) then false
    when (select count(*) from event_registrations where event_id=p_event)>=cap then true
    when cap is distinct from p.capacity or coalesce((p_settings->>'reopen_when_available')::boolean,true) then false else p.full_latched end
   where event_id=p_event;
  update event_pass_private.passcode_entitlements x set eligible=(u.study_year=any(yrs)),study_year=u.study_year,recorded_at=now()
   from event_registrations r join users u on u.id=r.user_id where x.registration_id=r.id and r.event_id=p_event and r.passcode_id is null and not r.passcode_forfeited
   and p.passcode_years is distinct from yrs;
  insert into event_pass_private.security_audit(actor,event_id,action,reason) values(actor,p_event,'UPDATE_EVENT_POLICY',p_settings::text||'; affected='||changes||'; preserved='||assigned);
 end if;
 select * into p from event_pass_private.event_policy where event_id=p_event;
 return to_jsonb(p)||event_pass_private.capacity_info(p_event)||jsonb_build_object('online_registration',(select online_registration from events where id=p_event));
end $$;

create function public.admin_passcode_defaults(p_token text,p_settings jsonb default null) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare actor uuid; cohorts int[]; yr int;
begin
 actor:=event_pass_private.admin_id(p_token);
 if actor is null then raise exception 'สงวนสิทธิ์เฉพาะแอดมิน'; end if;
 if p_settings is not null then
  yr:=(p_settings->>'academic_year')::int;
  if yr is null or yr not between 2500 and 2700 then raise exception 'ระบุปีการศึกษา พ.ศ. ให้ถูกต้อง'; end if;
  if p_settings->'enrollment_years'<>'null'::jsonb then
   select coalesce(array_agg(distinct value::int),'{}'::int[]) into cohorts from jsonb_array_elements_text(p_settings->'enrollment_years');
   if exists(select 1 from unnest(cohorts) y where y is null or y not between 2500 and 2700) then raise exception 'ระบุรุ่นปีเข้าให้ถูกต้อง'; end if;
  end if;
  update event_pass_private.passcode_defaults set enrollment_years=cohorts,academic_year=yr where id;
  insert into event_pass_private.security_audit(actor,action,reason) values(actor,'UPDATE_PASSCODE_DEFAULTS',p_settings::text);
 end if;
 return (select to_jsonb(d) from event_pass_private.passcode_defaults d where id);
end $$;

-- Extend existing RPCs without replacing unrelated fixes or changing signatures.
do $$
declare f record; body text;
begin
 for f in select p.oid,p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where (n.nspname='public' and p.proname in ('broadcast_student_registration_status','load_workspace','registration_info','student_open_events','registration_join','registration_admin',
 'assign_registration_passcode_for_study_year','admin_match_passcodes_batch','admin_recover_attendance_qr','registration_review','admin_import_event_students','register_walkin_student'))
 or (n.nspname='event_pass_private' and p.proname in ('apply_scan','match_waiting_passcodes_batch','guard_round_code'))
 loop
  body:=pg_get_functiondef(f.oid);
  body:=replace(body,'''passcode_forfeited'',r.passcode_forfeited,','''passcode_eligible'',event_pass_private.passcode_eligible(r.event_id,r.user_id),''passcode_forfeited'',r.passcode_forfeited,');
  body:=replace(body,'if coalesce(v_study_year, 0) <= 1 then','if not event_pass_private.passcode_eligible(new.event_id,new.user_id) then');
  body:=replace(body,'u.study_year>1','event_pass_private.passcode_eligible(reg.event_id,reg.user_id)');
  if f.proname='admin_match_passcodes_batch' then body:=replace(body,'passcode_eligible(reg.event_id,reg.user_id)','passcode_eligible(r.event_id,r.user_id)'); end if;
  body:=replace(body,'v_user.study_year > 1','event_pass_private.passcode_eligible(p_event_id,v_user.id)');
  body:=replace(body,'u.study_year<=1','not event_pass_private.passcode_eligible(p_event_id,student)');
  body:=replace(body,'รับเฉพาะปี 2 ขึ้นไปที่ตกหล่นการสแกนเข้า','รับเฉพาะผู้มีสิทธิ์ Passcode ที่ตกหล่นการสแกนเข้า');
  body:=replace(body,'if yr>1 then','if event_pass_private.passcode_eligible(a.event_id,uid) then');
  body:=replace(body,'if v_study_year > 1 then','if event_pass_private.passcode_eligible(p_event_id,v_user_id) then');
  body:=replace(body,'if p_study_year > 1 then','if p_study_year=any((select passcode_years from event_pass_private.event_policy where event_id=p_event_id)::int[]) then');
  if f.proname in ('register_walkin_student','admin_import_event_students','registration_review','apply_scan') then
   body:=replace(body,'and assigned_to is null','and assigned_to is null and reclaimed_at is null');
  end if;
  if f.proname='registration_join' then
   body:=replace(body,'insert into public.event_registrations(event_id,user_id)',
    'if not (event_pass_private.capacity_info(p_event)->>''open'')::boolean then raise exception ''%'',event_pass_private.capacity_info(p_event)->>''message''; end if; insert into public.event_registrations(event_id,user_id)');
  end if;
  if f.proname='broadcast_student_registration_status' then
   body:=replace(body,'''passcode_forfeited'', v_forfeited,', '''passcode_forfeited'', v_forfeited,''passcode_eligible'',event_pass_private.passcode_eligible(v_event_id,v_user_id),');
  end if;
  if f.proname='registration_info' then
   body:=replace(body,'''open'',online_registration and status<>''CLOSED''','''open'',(event_pass_private.capacity_info(id)->>''open'')::boolean,''admission'',event_pass_private.capacity_info(id)');
  end if;
  if f.proname='student_open_events' then
   body:=replace(body,'''location'',e.location)', '''location'',e.location,''admission'',event_pass_private.capacity_info(e.id))');
  end if;
  if f.proname='registration_admin' then
   body:=replace(body,'online_registration=(p_action=''OPEN'') where id=p_event;', 'online_registration=(p_action=''OPEN'') where id=p_event; if p_action=''OPEN'' then update event_pass_private.event_policy set full_latched=false where event_id=p_event and (capacity is null or (select count(*) from event_registrations where event_id=p_event)<capacity); end if;');
   body:=replace(body,'''open'',(select online_registration from public.events where id=p_event)', '''open'',(select online_registration from public.events where id=p_event),''admission'',event_pass_private.capacity_info(p_event)');

  end if;
  execute body;
 end loop;
end $$;

create function event_pass_private.guard_passcode_eligibility() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if new.assigned_to is not null and (tg_op='INSERT' or old.assigned_to is distinct from new.assigned_to)
 and not event_pass_private.passcode_eligible(new.event_id,new.assigned_to) then raise exception 'นักศึกษาคนนี้ไม่มีสิทธิ์รับ Passcode ของกิจกรรม'; end if;
 return new;
end $$;
create trigger guard_passcode_eligibility before insert or update on public.event_passcodes for each row execute function event_pass_private.guard_passcode_eligibility();

-- Keep legacy RPC parameter names, adding an explicit confirmation for authorized operators.
do $wrap$
declare f record; eid text; auth text; args text; names text; ident text; ret text; code text; invocation text;
begin
 for f in select p.*,n.nspname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
 and (p.proname in ('admin_import_event_students','admin_enroll_roster_to_event','registration_review','registration_approve_many','registration_station_checkin')
 or (p.proname='register_walkin_student' and p.pronargs=11)) loop
  args:=pg_get_function_arguments(f.oid); ident:=pg_get_function_identity_arguments(f.oid);
  select string_agg(quote_ident(a),',' order by ord) into names from unnest(f.proargnames) with ordinality x(a,ord) where ord<=f.pronargs;
  ret:=pg_get_function_result(f.oid);
  eid:=case when f.proname='registration_review' then '(select event_id from event_pass_private.applications where id=p_id)'
   when f.proname in ('registration_approve_many','registration_station_checkin') then 'p_event' else 'p_event_id' end;
  auth:=case when f.proname='registration_station_checkin' then
   'if not event_pass_private.station_ok(eid,p_station) or not (select onsite_overflow from event_pass_private.event_policy where event_id=eid) then raise exception ''ไม่อนุญาตให้รับเกินจากจุดหน้างาน''; end if;'
  when f.proname='register_walkin_student' then
   'select u.id,u.role into actor,actor_role from public.app_sessions s join public.users u on u.id=s.user_id where s.token_hash=encode(digest(p_session_token,''sha256''),''hex'') and s.expires_at>now() and u.role in (''STAFF'',''ADMIN''); if actor is null or (actor_role<>''ADMIN'' and not (select onsite_overflow from event_pass_private.event_policy where event_id=eid)) then raise exception ''ไม่อนุญาตให้รับเกินจากจุดหน้างาน''; end if;'
  else 'actor:=event_pass_private.admin_id('||case when f.proname in ('registration_review','registration_approve_many') then 'p_token' else 'p_admin_token' end||'); if actor is null then raise exception ''สงวนสิทธิ์เฉพาะแอดมิน''; end if;' end;
  execute format('alter function public.%I(%s) set schema event_pass_private',f.proname,ident);
  execute format('alter function event_pass_private.%I(%s) rename to %I',f.proname,ident,f.proname||'_capacity_base');
  invocation:=format('event_pass_private.%I(%s)',f.proname||'_capacity_base',names);
  code:='declare eid uuid:='||eid||'; actor uuid; actor_role text; prior text; result jsonb; begin
    perform 1 from public.events where id=eid for share;
    perform 1 from event_pass_private.event_policy where event_id=eid for update;
    prior:=current_setting(''eventpass.capacity_override'',true);
    if p_confirm_capacity then '||auth||'
      perform set_config(''eventpass.capacity_override'',eid::text,true);
      insert into event_pass_private.security_audit(actor,event_id,action,reason) values(actor,eid,''CAPACITY_OVERRIDE'','||quote_literal(f.proname)||');
    end if; '||case when ret='void' then 'perform '||invocation||';' else 'result:='||invocation||';' end||'
    if p_confirm_capacity then perform set_config(''eventpass.capacity_override'',coalesce(prior,''''),true); end if;
    '||case when ret='void' then 'return;' else 'return result;' end||' end';
  execute format('create function public.%I(%s,p_confirm_capacity boolean default false) returns %s language plpgsql security definer set search_path=public,extensions,pg_temp as %L',f.proname,args,ret,code);
  execute format('revoke all on function event_pass_private.%I(%s) from public,anon,authenticated',f.proname||'_capacity_base',ident);
  execute format('revoke all on function public.%I(%s,boolean) from public',f.proname,ident);
  execute format('grant execute on function public.%I(%s,boolean) to anon,authenticated',f.proname,ident);
 end loop;
end $wrap$;

revoke all on all tables in schema event_pass_private from public,anon,authenticated;
revoke all on all functions in schema event_pass_private from public,anon,authenticated;
revoke all on function public.admin_event_policy(text,uuid,jsonb,boolean),public.admin_passcode_defaults(text,jsonb) from public;
grant execute on function public.admin_event_policy(text,uuid,jsonb,boolean),public.admin_passcode_defaults(text,jsonb) to anon,authenticated;
create function public.admin_capacity_preview(p_token text,p_event uuid,p_student_ids text[] default null,p_faculty text default null) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare requested int; n int; p event_pass_private.event_policy%rowtype;
begin
 if event_pass_private.admin_id(p_token) is null then raise exception 'สงวนสิทธิ์เฉพาะแอดมิน'; end if;
 select * into p from event_pass_private.event_policy where event_id=p_event;
 if not found then raise exception 'ไม่พบกิจกรรม'; end if;
 select count(*) into n from event_registrations where event_id=p_event;
 if p_student_ids is not null then
  select count(distinct sid) into requested from unnest(p_student_ids) sid where not exists(select 1 from users u join event_registrations r on r.user_id=u.id where r.event_id=p_event and u.student_id=sid);
 else
  select count(*) into requested from users u where role='STUDENT' and (p_faculty is null or faculty=p_faculty) and not exists(select 1 from event_registrations where event_id=p_event and user_id=u.id);
 end if;
 return jsonb_build_object('requested',requested,'registered_count',n,'over',case when p.capacity is null then 0 else greatest(0,n+requested-p.capacity) end,'allow_overflow',p.allow_overflow);
end $$;
revoke all on function public.admin_capacity_preview(text,uuid,text[],text) from public;
grant execute on function public.admin_capacity_preview(text,uuid,text[],text) to anon,authenticated;
notify pgrst,'reload schema';
commit;
