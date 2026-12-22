-- Isolated fixtures only, never run against production.
begin;
set local search_path=public,extensions,pg_temp;
do $test$
declare
  ev uuid; other uuid; admin_id uuid; first_day uuid; second_day uuid; student uuid;
  role_name text; rec jsonb; denied boolean; response jsonb;
begin
  if current_user<>'lab' or exists(select from public.users where role='STUDENT') then
    raise exception 'Requires empty lab';
  end if;
  foreach role_name in array array['ADMIN','STAFF','STUDENT','CLUB'] loop
    insert into public.users(student_id,full_name,password_hash,enrollment_year,role)
      values('roster-'||role_name,role_name,'unused',0,role_name) returning id into student;
    insert into public.app_sessions(user_id,token_hash,expires_at)
      values(student,encode(digest(role_name,'sha256'),'hex'),now()+interval '1 hour');
    if role_name='ADMIN' then admin_id:=student; end if;
  end loop;
  insert into meet.events(title,sports,max_days,daily_feedback,published)
    values('ทดสอบ',false,3,false,true) returning id into ev;
  insert into meet.events(title,sports,max_days,daily_feedback,published)
    values('แยกกิจกรรม',false,3,false,true) returning id into other;
  insert into meet.days(eid,day,venue,sports,opens,closes,edits,starts,ends,cap,overflow,minutes,years,hours,waitlist,split,radius,threshold)
    select ev,d,'สนาม','{}','2027-01-01','2027-01-04','2027-01-03',
      (d+time '08:00') at time zone 'Asia/Bangkok',(d+time '16:00') at time zone 'Asia/Bangkok',
      '{800,0}','{f,f}','{0,0}','{2}',2,true,false,100,30
    from (values(date '2027-01-07'),(date '2027-01-06'),(date '2027-01-08')) t(d);
  select id into first_day from meet.days where eid=ev and day='2027-01-06';
  select id into second_day from meet.days where eid=ev and day='2027-01-07';
  foreach role_name in array array['BOOKED','IN','DONE','CANCEL','PENDING','WAIT'] loop
    insert into public.users(student_id,full_name,password_hash,enrollment_year,role,major,class_group,phone,study_year)
      values('00'||role_name,role_name,'unused',2568,'STUDENT','คอมพิวเตอร์','01','0123456789',2)
      returning id into student;
    insert into meet.entries(did,uid,cat,state) values(first_day,student,1,role_name);
    if role_name='DONE' then
      insert into meet.entries(did,uid,cat,state) values(second_day,student,1,'BOOKED');
      insert into meet.codes(code,did,pool,uid,issued) values('never-export',first_day,0,student,now());
    end if;
  end loop;
  foreach role_name in array array['STUDENT','CLUB','STAFF','invalid'] loop
    denied:=false;
    begin perform meet_daily_roster(role_name,ev,null,true);
    exception when raise_exception then denied:=true; end;
    assert denied;
  end loop;
  response:=meet_daily_roster('ADMIN',ev,null);
  assert jsonb_array_length(response->'days')=3;
  assert response#>>'{days,0,id}'=first_day::text and response#>>'{days,1,id}'=second_day::text;
  assert jsonb_array_length(response#>'{days,0,students}')=3;
  assert jsonb_array_length(response#>'{days,1,students}')=1;
  assert response#>'{days,2,students}'='[]'::jsonb;
  assert not (response::text ~ 'never-export|phone|password|birth_date|device|0123456789|WAIT|CANCEL|PENDING');
  select value into strict rec from jsonb_array_elements(response#>'{days,0,students}') where value->>'sid'='00DONE';
  assert rec->>'issued' is not null and rec->>'major'='คอมพิวเตอร์' and rec->>'group'='01';
  response:=meet_daily_roster('ADMIN',ev,second_day,true);
  assert jsonb_array_length(response->'days')=1 and response#>>'{days,0,students,0,phone}'='0123456789';
  assert response#>>'{days,0,students,0,issued}' is null;
  denied:=false;
  begin perform meet_daily_roster('ADMIN',other,first_day);
  exception when raise_exception then denied:=true; end;
  assert denied;
  insert into meet.trash(eid,actor) values(ev,admin_id);
  denied:=false;
  begin perform meet_daily_roster('ADMIN',ev,null);
  exception when raise_exception then denied:=true; end;
  assert denied;
  delete from meet.trash where eid=ev;
  update public.app_sessions set expires_at=now()-interval '1 minute' where user_id=admin_id;
  denied:=false;
  begin perform meet_daily_roster('ADMIN',ev,null);
  exception when raise_exception then denied:=true; end;
  assert denied;
end $test$;
rollback;
