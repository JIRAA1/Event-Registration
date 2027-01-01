-- Synthetic sessions and fixtures, always rolled back in the isolated lab.
begin;
set local search_path=public,extensions,pg_temp;
do $test$
declare
 ev uuid; d uuid; d2 uuid; learner uuid; extra uuid; actor_role text; t uuid; draft jsonb; a jsonb; cfg jsonb;
 denied boolean; ordinary uuid; k int; game jsonb;
begin
 if current_user<>'lab' or exists(select from users where role='STUDENT') then raise exception 'Requires empty lab';end if;
 foreach actor_role in array array['ADMIN','STAFF','CLUB','STUDENT','SECOND'] loop
  insert into users(student_id,full_name,password_hash,enrollment_year,study_year,role)
   values('fake-'||actor_role,actor_role,'unused',2569,1,case when actor_role='SECOND' then 'STUDENT' else actor_role end) returning id into t;
  insert into app_sessions(user_id,token_hash,expires_at) values(t,encode(digest(actor_role,'sha256'),'hex'),now()+interval '1 hour');
  if actor_role='STUDENT' then learner:=t;elsif actor_role='SECOND' then extra:=t;end if;
 end loop;
 update app_sessions set last_seen_at=now()-interval '30 seconds';
 insert into app_sessions(user_id,token_hash,expires_at,last_seen_at)
 values(learner,encode(digest('other-device','sha256'),'hex'),now()+interval '1 hour',now());
 assert student_online_count('STUDENT')=2;
 update app_sessions set last_seen_at=now()-interval '3 minutes' where user_id=extra;
 assert student_online_count('STUDENT')=1;
 assert student_online_count('STUDENT')=(admin_system_presence('ADMIN')->>'students')::int;
 update app_sessions set last_seen_at=now(),expires_at=now()-interval '1 minute' where user_id=extra;
 assert student_online_count('STUDENT')=1;
 foreach actor_role in array array['STAFF','CLUB','ADMIN','SECOND','invalid'] loop
  denied:=false;
  begin perform student_online_count(actor_role);exception when insufficient_privilege then denied:=true;end;
  assert denied;
 end loop;
 update app_sessions set expires_at=now()+interval '1 hour' where user_id=extra;
 perform admin_passcode_defaults('ADMIN','{"academic_year":2569,"enrollment_years":[2569,2567]}');
 insert into events(title,activity_hours,online_registration) values('Ordinary',4,true) returning id into ordinary;
 assert (student_open_events('STUDENT')#>>'{0,passcode_eligible}')::boolean;
 insert into event_registrations(event_id,user_id) values(ordinary,learner);
 a:=admin_event_policy('ADMIN',ordinary);
 assert a->'passcode_years'='[1,3]'::jsonb;
 a:=a||'{"passcode_years":[]}'::jsonb;
 assert (admin_event_policy('ADMIN',ordinary,a)->>'affected_count')::int=1;
 assert event_pass_private.passcode_eligible(ordinary,learner);
 perform admin_event_policy('ADMIN',ordinary,a,true);
 assert not event_pass_private.passcode_eligible(ordinary,learner);
 assert (select activity_hours=4 from events where id=ordinary);

 insert into meet.events(title,sports,competition,max_days,daily_feedback,published)
 values('Sports',false,true,2,false,true) returning id into ev;
 for k in 2..3 loop
  insert into meet.days(eid,day,venue,sports,opens,closes,edits,starts,ends,cap,overflow,minutes,years,hours,waitlist,split,radius,threshold)
   values(ev,current_date+k,'สนาม','{}',now()-interval '2 days',now()+interval '1 day',now()+interval '1 day',
    (current_date+k+time '09:00') at time zone 'Asia/Bangkok',(current_date+k+time '17:00') at time zone 'Asia/Bangkok',
    '{800,0}','{f,f}','{0,0}','{2}',3.5,false,false,100,30) returning id into t;
  if k=2 then d:=t;else d2:=t;end if;
  insert into meet.entries(did,uid,cat,state) values(t,learner,1,'BOOKED');
  insert into meet.codes(code,did,pool) values('code-'||k,t,0);
 end loop;
 denied:=false;
 begin insert into event_passcodes(event_id,code,is_reserve) values(ordinary,'CODE-2',true);
 exception when others then denied:=true;end;
 assert denied;
 insert into event_passcodes(event_id,code,is_reserve) values(ordinary,'standalone',true);
 denied:=false;
 begin insert into meet.codes(code,did,pool) values('Standalone',d,0);
 exception when others then denied:=true;end;
 assert denied;
 draft:=jsonb_build_object('event',ev,'years',array[1,3],'limit',1);
 foreach actor_role in array array['CLUB','STUDENT','STAFF'] loop
  denied:=false;
  begin perform meet_api(actor_role,'year_policy',draft);exception when others then denied:=true;end;
  assert denied;
 end loop;
 a:=meet_api('ADMIN','year_policy',draft);
 assert (a->>'changed')::int=2;
 insert into meet.entries(did,uid,cat,state) values(d,extra,1,'BOOKED');
 denied:=false;
 begin perform meet_api('ADMIN','year_policy',draft||jsonb_build_object('confirm',a->>'revision'));
 exception when others then denied:=true;end;
 assert denied;
 a:=meet_api('ADMIN','year_policy',draft);
 perform meet_api('ADMIN','year_policy',draft||jsonb_build_object('confirm',a->>'revision'));
 assert (select count(*)=2 from meet.days where eid=ev and years='{1,3}' and hours=3.5);
 insert into meet.competitions(eid,published) values(ev,true);
 game:=jsonb_build_object('day',current_date+2,'start','10:00','end','11:00','status','planned','a','@5','b','ทีม B');
 insert into meet.fixtures(eid,id,data) values(ev,1,game),(ev,2,game);
 cfg:=jsonb_build_object('enabled',true,'opens',now()-interval '1 day','closes',now()+interval '1 day','capacity',1);
 perform match_seats('ADMIN',ev,1,'configure',cfg);
 perform match_seats('ADMIN',ev,2,'configure',cfg);
 assert match_seats('STUDENT',ev,1,'reserve')->>'mine'='true';
 assert match_seats('STUDENT',ev,1,'reserve')->>'total'='1';
 denied:=false;
 begin perform match_seats('SECOND',ev,1,'reserve');exception when others then denied:=true;end;
 assert denied;
 denied:=false;
 begin perform match_seats('STUDENT',ev,2,'reserve');exception when others then denied:=true;end;
 assert denied;
 denied:=false;
 begin perform match_seats('CLUB',ev,1,'configure',cfg);exception when others then denied:=true;end;
 assert denied;
 assert match_seats('STUDENT',ev,1,'cancel')->>'total'='0';
 perform match_seats('SECOND',ev,1,'reserve');
 update meet.entries set state='CANCEL' where did=d and uid=extra;
 assert not exists(select from meet.seats);
 update meet.entries set state='WAIT' where did=d and uid=extra;
 denied:=false;
 begin perform match_seats('SECOND',ev,1,'reserve');exception when others then denied:=sqlerrm='ต้องมีสิทธิ์เข้าร่วมวันนี้ก่อน';end;
 assert denied;
 delete from meet.entries where did=d and uid=extra;
 denied:=false;
 begin perform match_seats('SECOND',ev,1,'reserve');exception when others then denied:=sqlerrm='ต้องมีสิทธิ์เข้าร่วมวันนี้ก่อน';end;
 assert denied and not exists(select from meet.seats);
 assert not exists(select from meet.codes where uid is not null);
 update meet.entries set state='IN',eligible=true where did=d and uid=learner;
 draft:=draft||jsonb_build_object('day',d,'years','[]'::jsonb);
 a:=meet_api('ADMIN','year_policy',draft);
 perform meet_api('ADMIN','year_policy',draft||jsonb_build_object('confirm',a->>'revision'));
 assert (select years='{}' and hours=3.5 from meet.days where id=d);
 assert (select years='{1,3}' and hours=3.5 from meet.days where id=d2);
 update meet.entries set state='DONE',eligible=false,finished=now() where did=d and uid=learner;
 perform meet.fill((select b from meet.days b where b.id=d));
 update meet.entries set state='DONE',eligible=true,finished=now() where did=d2 and uid=learner;
 perform meet.fill((select b from meet.days b where b.id=d2));
 assert (select count(*)=1 from meet.codes where uid=learner);
 assert (select limit_reached and not eligible from meet.entries where uid=learner and did=d2);
 assert (select uid=learner from meet.codes where did=d);
 delete from meet.codes where did=d;
 denied:=false;
 begin insert into meet.codes(code,did,pool) values('CODE-2',d2,0);
 exception when others then denied:=true;end;
 assert denied;
end $test$;
rollback;
