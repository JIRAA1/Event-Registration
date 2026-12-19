-- Run only in a disposable PostgreSQL database after all migrations (psql -v ON_ERROR_STOP=1).
begin;
set local search_path = public,extensions,pg_temp;
set local timezone='Asia/Bangkok';
do $test$
declare
  auth jsonb; result jsonb; assignment jsonb; payload jsonb; fix jsonb;
  admin_token text:=gen_random_uuid()::text; tok text; student_tok text;
  admin_id uuid; club uuid; student uuid; ev uuid; did uuid; sid uuid; ticket uuid;
  fac text; major_name text; denied boolean; op text;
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
      array[5,5],array[false,false],array[-1,-1],1,array[2],false,false,100,30
    from (values(current_date),(current_date+1)) t(dt);
  select id into did from meet.days where eid=ev and day=current_date;
  assignment:=jsonb_build_object('event',ev,'day',did,'sid','club-test','cat',2,'since',now()-interval '1 hour','until',now()+interval '1 hour');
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
  assert exists(select from meet.assignments a where a.actor=club and a.faculty=fac and a.cat=2);
  result:=meet_api(tok,'list');
  assert jsonb_array_length(result->'events')=1 and jsonb_array_length(result#>'{events,0,days}')=1;
  assert result#>>'{events,0,days,0,scanner}'='true';
  insert into users(student_id,full_name,faculty,study_year,enrollment_year,password_hash)
    values('69001234','Lab athlete',fac,2,2568,crypt('lab-student',gen_salt('bf'))) returning id into student;
  student_tok:=login_workspace('69001234','lab-student',repeat('b',64))->>'session_token';
  select id into strict sid from app_sessions where user_id=student and token_hash=encode(digest(student_tok,'sha256'),'hex');
  insert into meet.entries(did,uid,cat,sports,state) values(did,student,2,array['บอล'],'BOOKED');
  fix:=jsonb_build_object('lat',14.35,'lon',100.56,'accuracy',5,'timestamp',extract(epoch from clock_timestamp())*1000);
  ticket:=(meet_api(student_tok,'qr',jsonb_build_object('event',ev,'day',did,'device',repeat('b',64),'fix',fix))->>'ticket')::uuid;
  payload:=jsonb_build_object('event',ev,'day',did,'ticket',ticket,'reason','cannot override GPS');
  result:=meet_api(tok,'scan',payload);
  assert result->>'error' like 'GPS%',result::text;
  result:=meet_api(tok,'scan',payload||jsonb_build_object('fix',fix));
  assert result->>'state'='DONE',result::text;
  perform meet_api(admin_token,'assign',assignment||'{"enabled":false}'::jsonb);
  assert meet_api(tok,'list')->'events'='[]'::jsonb;
  assert admin_delete_user(admin_token,club)->>'success'='false';
end $test$;
rollback;
select 'club scanner tests passed';
