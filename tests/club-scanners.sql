-- Run only in a disposable PostgreSQL database after all migrations (psql -v ON_ERROR_STOP=1).
begin;
set local search_path = public,extensions,pg_temp;
set local timezone='Asia/Bangkok';
do $test$
declare
  auth jsonb; result jsonb; assignment jsonb; payload jsonb; fix jsonb;
  admin_token text:=gen_random_uuid()::text; tok text; student_tok text;
  admin_id uuid; club uuid; student uuid; ev uuid; ev2 uuid; did uuid; sid uuid; ticket uuid;
  fac text; major_name text; denied boolean; op text;
  days16 uuid[]; staff_id uuid; festival uuid; grants jsonb;
  before_day meet.days; extra jsonb; cross_day meet.days;
begin
  if current_user <> 'lab' or exists(select from public.users where role='STUDENT') then
    raise exception 'Use an empty, isolated lab';
  end if;
  select f.name,m.name into strict fac,major_name from academic_faculties f join academic_majors m on m.faculty_id=f.id limit 1;
  insert into users(student_id,password_hash,full_name,enrollment_year,role)
    values('admin-lab','unused','Lab Admin',0,'ADMIN') returning id into admin_id;
  insert into app_sessions(user_id,token_hash,expires_at) values(admin_id,encode(digest(admin_token,'sha256'),'hex'),now()+interval '1 hour');
  assert admin_create_user(admin_token,'club one','lab-only-pass','Club test','CLUB',fac,null)->>'success'='false';
  assert admin_create_user(admin_token,'club-temp','lab-only-pass','Club test','CLUB',null,null)->>'success'='false';
  result:=admin_create_user(admin_token,'club-temp','lab-only-pass','Club test','CLUB',fac,null);
  assert result->>'success'='true';
  assert admin_delete_user(admin_token,(result#>>'{user,id}')::uuid)->>'success'='true';
  result:=admin_create_user(admin_token,'club-test','lab-only-pass','Club test','CLUB',fac,'invalid major');
  assert result->>'success'='false';
  result:=admin_create_user(admin_token,'club-test','lab-only-pass','Club test','CLUB',fac,major_name);
  assert result->>'success'='true',result::text;
  club:=(result#>>'{user,id}')::uuid;
  assert admin_update_user(admin_token,club,'club,one','Club test',fac,null,null,0,null,null,null)->>'success'='false';
  result:=admin_update_user(admin_token,club,'club-test','Club test 2',fac,null,null,0,null,null,null);
  assert result->>'success'='true',result::text;
  auth:=login_workspace('club-test','lab-only-pass',repeat('a',64));
  tok:=auth->>'session_token';
  assert tok is not null and auth#>>'{workspace,user,role}'='CLUB';
  assert auth#>'{workspace,passcodes}'='[]'::jsonb and auth#>'{workspace,events}'='[]'::jsonb;
  assert jsonb_array_length(auth#>'{workspace,users}')=1;
  assert admin_create_user(tok,'blocked','lab-only-pass','No access','STAFF')->>'success'='false';
  assert admin_create_user(admin_token,'normal-staff','lab-only-pass','Staff test','STAFF')->>'success'='true';
  insert into meet.events(title,sports,max_days,daily_feedback,published) values('Lab',true,2,false,true) returning id into ev;
  insert into meet.days(eid,day,venue,sports,opens,closes,edits,starts,ends,cap,overflow,minutes,hours,years,waitlist,split,radius,threshold)
    select ev,dt,'Lab',array['บอล'],dt-1,dt+time '23:00',dt+time '22:00',dt,dt+time '23:59:59.999',
      array[10,0],array[false,false],array[-1,0],1,array[2],false,false,100,30
    from (values(current_date),(current_date+1)) t(dt);
  select id into did from meet.days where eid=ev and day=current_date;
  assignment:=jsonb_build_object('event',ev,'day',did,'sid','club-test','cat',1,'since',now()-interval '1 hour','until',now()+interval '1 hour');
  assert meet_api(tok,'list')->'events'='[]'::jsonb;
  foreach op in array array['assign','report','book','qr','history','scan'] loop
    denied:=false;
    begin
      perform meet_api(tok,op,assignment);
    exception when raise_exception then denied:=true;
    end;
    assert denied,op;
  end loop;
  denied:=false;
  begin
    perform ops_scan(tok,ev,'CHECKIN',gen_random_uuid());
  exception when raise_exception then denied:=true;
  end;
  assert denied;
  perform meet_api(admin_token,'assign',assignment);
  assert exists(select from meet.assignments a where a.actor=club and a.faculty=fac and a.cat=1);
  result:=meet_api(tok,'list');
  assert jsonb_array_length(result->'events')=1 and jsonb_array_length(result#>'{events,0,days}')=1;
  assert result#>>'{events,0,days,0,scanner}'='true';
  insert into users(student_id,full_name,faculty,study_year,enrollment_year,password_hash)
    values('69001234','Lab participant',fac,2,2568,crypt('lab-student',gen_salt('bf'))) returning id into student;
  student_tok:=login_workspace('69001234','lab-student',repeat('b',64))->>'session_token';
  select id into strict sid from app_sessions where user_id=student and token_hash=encode(digest(student_tok,'sha256'),'hex');
  insert into meet.entries(did,uid,cat,sports,state) values(did,student,1,'{}','BOOKED');
  fix:=jsonb_build_object('lat',14.35,'lon',100.56,'accuracy',5,'timestamp',extract(epoch from clock_timestamp())*1000);
  -- Put now just outside the regular hours without crossing Bangkok midnight.
  select * into before_day from meet.days where id=did;
  op:=case when localtime<time '12:00' then 'early' else 'late' end;
  update meet.days set
    starts=case when op='early' then now()+interval '15 minutes' else starts end,
    ends=case when op='late' then now()-interval '15 minutes' else ends end,
    edits=current_date-interval '3 hours',closes=current_date-interval '2 hours' where id=did;
  update meet.assignments a set since=b.starts,until_at=b.ends from meet.days b where b.id=a.did and a.did=before_day.id and a.actor=club;
  extra:=jsonb_build_object('event',ev,'day',did,'role','CLUB','side',op,'minutes',30,'previous',0);
  denied:=false;
  begin perform meet_api(student_tok,'qr',jsonb_build_object('event',ev,'day',did,'device',repeat('b',64)));
  exception when raise_exception then denied:=true; end;
  assert denied;
  denied:=false;
  begin perform meet_api(tok,'scan_hours',extra);
  exception when raise_exception then denied:=true; end;
  assert denied;
  perform meet_api(admin_token,'scan_hours',extra);
  assert (select meet.on_shift(b,a,'CLUB',clock_timestamp()) and not meet.on_shift(b,a,'STAFF',clock_timestamp())
    from meet.days b join meet.assignments a on b.id=a.did where b.id=before_day.id and a.actor=club);
  result:=meet_api(student_tok,'qr',jsonb_build_object('event',ev,'day',did,'device',repeat('b',64),'fix',fix));
  assert result->>'ticket' is not null;
  result:=meet_api(tok,'scan',jsonb_build_object('event',ev,'day',did,'ticket',gen_random_uuid()));
  assert result::text like '%QR ไม่ตรง%',result::text;
  perform meet_api(admin_token,'scan_hours',extra||'{"previous":30,"minutes":0}'::jsonb);
  assert (select not meet.on_shift(b,a,'CLUB',clock_timestamp()) from meet.days b join meet.assignments a on b.id=a.did
    where b.id=before_day.id and a.actor=club);
  update meet.days set starts=before_day.starts,ends=before_day.ends,edits=before_day.edits,closes=before_day.closes where id=before_day.id;
  update meet.assignments a set since=now()-interval '1 hour',until_at=now()+interval '1 hour' where a.did=before_day.id and a.actor=club;
  ticket:=(meet_api(student_tok,'qr',jsonb_build_object('event',ev,'day',did,'device',repeat('b',64),'fix',fix))->>'ticket')::uuid;
  payload:=jsonb_build_object('event',ev,'day',did,'ticket',ticket);
  -- An ordinary student assigned to scan remains unable to override GPS.
  insert into users(student_id,password_hash,full_name,faculty,role,enrollment_year)
    values('student-help','unused','Student helper',fac,'STUDENT',2568) returning id into admin_id;
  insert into app_sessions(user_id,token_hash,expires_at) values(admin_id,encode(digest('helper','sha256'),'hex'),now()+interval '1 hour');
  insert into meet.assignments(did,actor,cat,since,until_at) values(did,admin_id,1,now()-interval '1 hour',now()+interval '1 hour');
  result:=meet_api('helper','scan',payload||'{"reason":"checked card"}');
  assert result->>'error' like 'GPS%',result::text;
  result:=meet_api(tok,'scan',payload||'{"reason":"checked card"}');
  assert result ? 'confirm','CLUB requires a prior ID check prompt';
  result:=meet_api(tok,'scan',payload||'{"reason":"  a  b  "}');
  assert result->>'confirm' like 'GPS%',result::text;
  assert not (select used from meet.tickets where meet.tickets.ticket=(payload->>'ticket')::uuid);
  result:=meet_api(tok,'scan',payload||jsonb_build_object('fix',fix||'{"lat":14.36}'));
  assert (result->>'distance')::int > 100 and result ? 'confirm';
  assert result->>'identity' like '%Lab participant%';
  result:=meet_api(student_tok,'qr',jsonb_build_object('event',ev,'day',did,'device',repeat('b',64),'fix',fix));
  assert result->>'ticket'=payload->>'ticket' and (result->>'hold_ms')::int between 1 and 30000, result::text;
  assert (result->>'expires')::timestamptz=(select expires from meet.tickets where meet.tickets.ticket=(payload->>'ticket')::uuid);
  denied:=false;
  begin perform meet_api(tok,'scan',payload||jsonb_build_object('event',gen_random_uuid(),'reason','checked card'));
  exception when raise_exception then denied:=true; end;
  assert denied;
  -- Expiration and re-issue invalidate the pending approval, even for the same scanner.
  update meet.tickets q set expires=clock_timestamp()-interval '1 second' where q.ticket=(payload->>'ticket')::uuid;
  result:=meet_api(tok,'scan',payload||'{"reason":"checked card"}');
  assert result ? 'error' and not result ? 'state';
  result:=meet_api(student_tok,'qr',jsonb_build_object('event',ev,'day',did,'device',repeat('b',64),'fix',fix));
  assert result->>'ticket'<>payload->>'ticket';
  payload:=payload||jsonb_build_object('ticket',result->>'ticket');
  result:=meet_api(tok,'scan',payload||'{"reason":"checked card"}');
  assert result ? 'confirm';
  assert (public.field_board(tok,ev,did)->>'total')::int=0;
  assert public.field_board(tok,ev,did)->>'stations' is null;
  perform meet_api(admin_token,'assign',assignment||'{"enabled":false}'::jsonb);
  denied:=false;
  begin perform meet_api(tok,'scan',payload||'{"reason":"checked card"}');
  exception when raise_exception then denied:=true; end;
  assert denied;
  perform meet_api(admin_token,'assign',assignment||'{"enabled":true}'::jsonb);
  result:=meet_api(tok,'scan',payload||'{"reason":"checked card"}');
  assert result->>'state'='DONE' and result->>'alert' like '%checked card%',result::text;
  assert (meet_api(tok,'scan',payload||'{"reason":"checked card"}')->>'duplicate')::boolean;
  assert not exists(select from event_pass_private.field_checks where scanner=club and ticket_hash=digest(payload->>'ticket','sha256'));
  assert (public.field_board(tok,ev,did)->>'own')::int=1;
  result:=public.field_board(admin_token,ev,did);
  assert result->>'entered'='1' and result->>'missing'='1' and result#>>'{series,14}'='1',result::text;
  assert (result#>>'{stations,0,rate}')::int=1;
  insert into public.events(title,location,status,activity_hours) values ('Test field','Lab','ACTIVE',1) returning id into ev2;
  assert public.field_board(admin_token,ev2)->>'total'='0';
  assert public.field_window(admin_token,ev2,true,now(),now()+interval '1 hour') ? 'ends';
  denied:=false;
  begin perform public.field_board(tok,ev2);
  exception when raise_exception then denied:=true; end;
  assert denied;
  perform meet_api(admin_token,'assign',assignment||'{"enabled":false}'::jsonb);
  assert meet_api(tok,'list')->'events'='[]'::jsonb;
  denied:=false;
  begin perform public.field_board(tok,ev,did);
  exception when raise_exception then denied:=true; end;
  assert denied;
  denied:=false;
  begin perform public.field_window(student_tok,ev2,true,now(),now()+interval '1 hour');
  exception when raise_exception then denied:=true; end;
  assert denied;
  assert admin_delete_user(admin_token,club)->>'success'='false';

  -- A day keeps its own hours. Admin-only, no implicit replacements or partial writes.
  select id into strict staff_id from public.users where student_id='normal-staff';
  insert into meet.events(title,sports,max_days,daily_feedback,published)
    values('Sixteen days',true,16,false,true) returning id into festival;
  insert into meet.days(eid,day,venue,sports,opens,closes,edits,starts,ends,cap,overflow,minutes,hours,years,waitlist,split,radius,threshold)
    select festival,dt,'Lab',array['บอล'],dt-2,dt-1,dt-1,dt+time '08:00',dt+time '17:00'+(i%3)*interval '1 hour',
      array[10,0],array[false,false],array[-1,0],1,array[2],false,false,100,30
    from (select i,current_date+i dt from generate_series(1,16) i) x;
  select array_agg(id order by id) into days16 from meet.days where eid=festival;
  denied:=false;
  begin perform meet_assign_days(tok,festival,days16,array[club],1);
  exception when raise_exception then denied:=true; end;
  assert denied;
  denied:=false;
  begin perform meet_assign_days(admin_token,festival,days16,array[student],1);
  exception when raise_exception then denied:=true; end;
  assert denied;
  denied:=false;
  begin perform meet_assign_days(admin_token,festival,days16||did,array[club],1);
  exception when raise_exception then denied:=true; end;
  assert denied;
  denied:=false;
  begin perform meet_assign_days(admin_token,festival,days16,array[club,club],1);
  exception when raise_exception then denied:=true; end;
  assert denied;
  foreach op in array array['athlete','sport'] loop
    denied:=false;
    begin perform meet_assign_days(admin_token,festival,days16,array[club],
      case when op='athlete' then 2 else 1 end,case when op='sport' then 'ball' else '' end);
    exception when raise_exception then denied:=true; end;
    assert denied;
  end loop;
  update meet.days set closed=true where id=days16[16];
  denied:=false;
  begin perform meet_assign_days(admin_token,festival,days16,array[club],1);
  exception when raise_exception then denied:=true; end;
  assert denied;
  assert not exists(select from meet.assignments a where a.did=any(days16));
  update meet.days set closed=false where id=days16[16];
  result:=meet_assign_days(admin_token,festival,days16,array[club,staff_id],1);
  assert result='{"added":32,"kept":0,"suspended":0}'::jsonb,result::text;
  assert (select count(*) from meet.assignments a join meet.days b on b.id=a.did
    where b.eid=festival and a.since=b.starts and a.until_at=b.ends and a.enabled and a.cat=1
    and a.sport is null and ((a.actor=club and a.faculty=fac) or (a.actor=staff_id and a.faculty is null)))=32;
  perform meet_api(admin_token,'assign',jsonb_build_object('event',festival,'day',days16[3],'sid','club-test','enabled',false));
  result:=meet_assign_days(admin_token,festival,days16,array[club],1,'','',true);
  assert result='{"added":0,"kept":15,"suspended":1}'::jsonb,result::text;
  assert (select count(*) from meet.assignments a where a.did=any(days16) and a.actor=club and a.enabled and a.cat=1 and a.faculty=fac)=15;
  assert (select count(*) from meet.log l where l.eid=festival and action='assign')=33;

  -- Bulk revocation accepts only the exact active CLUB grants from this event.
  perform meet_api(admin_token,'assign',jsonb_build_object('event',festival,'day',days16[3],'sid','club-test',
    'cat',1,'since',current_date,'until',current_date+20));
  extra:=jsonb_build_object('event',festival,'day',days16[1],'role','STAFF','side','late','minutes',45,'previous',0);
  perform meet_api(admin_token,'scan_hours',extra);
  assert (select meet.scan_edge(b,'STAFF','late')=b.ends+interval '45 minutes'
    and meet.scan_edge(b,'CLUB','late')=b.ends from meet.days b where b.id=days16[1]);
  denied:=false;
  begin perform meet_api(admin_token,'scan_hours',extra);
  exception when raise_exception then denied:=true; end;
  assert denied;
  select to_jsonb(b) into result from meet.days b where id=days16[1];
  perform meet_api(admin_token,'settings',jsonb_build_object('event',festival,'published',true,'days',jsonb_build_array(result)));
  assert (select (scan_extra->>'STAFF_late')::int=45 from meet.days where id=days16[1]);
  perform meet_api(admin_token,'settings',jsonb_build_object('event',festival,'published',true,
    'days',jsonb_build_array(result||'{"closed":true}'::jsonb)));
  assert (select closed and scan_extra='{}'::jsonb from meet.days where id=days16[1]);
  denied:=false;
  begin perform meet_api(admin_token,'scan_hours',extra);
  exception when raise_exception then denied:=true; end;
  assert denied;
  select jsonb_agg(jsonb_build_object('did',a.did,'actor',a.actor)) into grants
    from meet.assignments a where a.did=any(days16) and a.actor=club and a.enabled;
  assert jsonb_array_length(grants)=16;
  denied:=false;
  begin perform meet_revoke_club_days(tok,festival,grants);
  exception when raise_exception then denied:=true; end;
  assert denied;
  denied:=false;
  begin perform meet_revoke_club_days(admin_token,festival,grants||jsonb_build_object('did',days16[1],'actor',staff_id));
  exception when raise_exception then denied:=true; end;
  assert denied;
  denied:=false;
  begin perform meet_revoke_club_days(admin_token,ev,grants);
  exception when raise_exception then denied:=true; end;
  assert denied;
  denied:=false;
  begin perform meet_revoke_club_days(admin_token,festival,grants||grants);
  exception when raise_exception then denied:=true; end;
  assert denied;
  assert (select count(*) from meet.assignments a where a.did=any(days16) and a.enabled)=32;
  result:=meet_revoke_club_days(admin_token,festival,grants);
  assert result='{"revoked":16}'::jsonb;
  assert (select count(*) from meet.assignments a where a.did=any(days16) and not a.enabled and a.actor=club)=16;
  assert (select count(*) from meet.assignments a where a.did=any(days16) and a.enabled and a.actor=staff_id)=16;
  assert (select count(*) from meet.log l where l.eid=festival and action='assign')=50;
  denied:=false;
  begin perform meet_revoke_club_days(admin_token,festival,grants);
  exception when raise_exception then denied:=true; end;
  assert denied;
  -- Two overlapping dates: yesterday's late QR cannot be used in tomorrow's early round.
  insert into meet.events(title,sports,max_days,daily_feedback,published)
    values('Cross dates',true,2,false,true) returning id into festival;
  insert into meet.days(eid,day,venue,sports,opens,closes,edits,starts,ends,cap,overflow,minutes,hours,years,waitlist,split,radius,threshold)
    select festival,dt,'Lab',array['บอล'],dt-3,dt-2,dt-2,dt+time '08:00',dt+time '17:00',
      array[10,0],array[false,false],array[-1,0],1,array[2],false,false,100,30
    from (values(current_date-1),(current_date+1)) t(dt);
  for cross_day in select * from meet.days where eid=festival order by day loop
    op:=case when cross_day.day<current_date then 'late' else 'early' end;
    extra:=jsonb_build_object('event',festival,'day',cross_day.id,'role','CLUB','side',op,'minutes',2880,'previous',0);
    denied:=false;
    begin perform meet_api(admin_token,'scan_hours',extra);
    exception when raise_exception then denied:=true; end;
    assert denied;
    extra:=extra||jsonb_build_object('edge',case when op='early' then cross_day.starts-interval '2 days' else cross_day.ends+interval '2 days' end);
    perform meet_api(admin_token,'scan_hours',extra);
    perform meet_assign_days(admin_token,festival,array[cross_day.id],array[club],1);
    insert into meet.entries(did,uid,cat,sports,state) values(cross_day.id,student,1,'{}','BOOKED');
    insert into meet.codes(code,did,pool) values('LAB-'||op,cross_day.id,0);
  end loop;
  for cross_day in select * from meet.days where eid=festival order by day loop
    fix:=fix||jsonb_build_object('timestamp',extract(epoch from clock_timestamp())*1000);
    ticket:=(meet_api(student_tok,'qr',jsonb_build_object('event',festival,'day',cross_day.id,'device',repeat('b',64),'fix',fix))->>'ticket')::uuid;
    assert ticket is not null;
    payload:=jsonb_build_object('event',festival,'day',cross_day.id,'ticket',ticket,'fix',fix);
    result:=meet_api(tok,'scan',payload||jsonb_build_object('day',(select id from meet.days where eid=festival and id<>cross_day.id)));
    assert result ? 'error' and not result ? 'state';
    result:=meet_api(tok,'scan',payload);
    assert result->>'state'='DONE',result::text;
    op:=case when cross_day.day<current_date then 'late' else 'early' end;
    assert exists(select from meet.codes c where c.did=cross_day.id and c.code='LAB-'||op and c.uid=student);
  end loop;
  for cross_day in select * from meet.days where eid=festival loop
    op:=case when cross_day.day<current_date then 'late' else 'early' end;
    perform meet_api(admin_token,'scan_hours',jsonb_build_object('event',festival,'day',cross_day.id,'role','CLUB','side',op,'minutes',0,'previous',2880));
  end loop;
end $test$;
rollback;
select 'club scanner tests passed';
