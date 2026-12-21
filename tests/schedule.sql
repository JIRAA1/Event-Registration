-- Disposable database only. Keep all fixtures inside a rolled-back transaction.
begin;
set local search_path = public,extensions,pg_temp;
do $t$
declare
 ev uuid; k uuid; s text; names text[]; f jsonb; result jsonb; denied boolean; old text;
begin
 if current_user<>'lab' or exists(select from users where role='STUDENT') then raise exception 'Requires an empty isolated lab'; end if;
 foreach s in array array['ADMIN','STAFF','STUDENT','CLUB'] loop
  insert into users(student_id,full_name,password_hash,enrollment_year,role) values('test-'||s,s,'unused',0,s) returning id into k;
  insert into app_sessions(user_id,token_hash,expires_at) values(k,encode(digest(s,'sha256'),'hex'),now()+interval '1 hour');
 end loop;
 names:=array(select name from academic_faculties order by name);
 insert into meet.events(title,sports,max_days,daily_feedback,published) values('Schedule',false,1,false,true) returning id into ev;
 insert into meet.days(eid,day,venue,sports,opens,closes,edits,starts,ends,cap,overflow,minutes,years,hours,waitlist,split,radius,threshold)
 values(ev,'2027-01-06','สนาม','{}','2027-01-01','2027-01-04','2027-01-03','2027-01-06 09:00+07','2027-01-06 20:00+07','{800,0}','{f,f}','{0,0}','{2}',2,false,false,100,30);
 assert competition_schedule('STUDENT','index')='[]'::jsonb;
 foreach s in array array['STUDENT','CLUB','expired'] loop
  denied:=false;
  begin perform competition_schedule(s,'publish',ev,'{"revision":0,"enabled":true}'); exception when others then denied:=true; end;
  assert denied;
  denied:=false;
  begin perform competition_schedule(s,'read',ev); exception when others then denied:=true; end;assert denied;
 end loop;
 f:=jsonb_build_object('sport','วอลเลย์บอล','venue','สนาม','start','09:00','end','10:00','day','2027-01-06','round','first','a',names[1],'b',names[2],'format','sets','status','planned','revision',0);
 perform competition_schedule('STAFF','save',ev,f);
 perform competition_schedule('ADMIN','save',ev,f||jsonb_build_object('start','12:00','end','13:00','a',names[3],'b','@1','byea',true,'round','final','revision',1));
 perform competition_schedule('STAFF','publish',ev,'{"revision":2,"enabled":true}');
 assert jsonb_array_length(competition_schedule('CLUB','index'))=1;
 perform competition_schedule('STAFF','score',ev,'{"revision":3,"id":1,"points":[[25,22],[12,5]],"partial":true}');
 result:=competition_schedule('STUDENT','read',ev);
 assert result#>'{games,0,total}'='[1,0]'::jsonb and result#>>'{games,0,winner}' is null;
 perform competition_schedule('STAFF','score',ev,'{"revision":4,"id":1,"points":[[25,22],[25,10]],"final":true}');
 assert competition_schedule('STUDENT','read',ev)#>>'{games,0,winner}'=names[1];
 perform competition_schedule('STAFF','score',ev,'{"revision":5,"id":2,"points":[[14,25]]}');
 foreach s in array array['{"revision":6,"ids":[1]}','{"revision":6,"ids":[1,8]}','{"revision":6,"ids":[2,2]}','{"revision":5,"ids":[2]}','{"revision":6,"ids":[]}'] loop
  denied:=false; begin perform competition_schedule('STAFF','trash',ev,s::jsonb);exception when others then denied:=true; end;assert denied;
 end loop;
 assert jsonb_array_length(competition_schedule('STUDENT','read',ev)->'games')=2;
 perform competition_schedule('STAFF','trash',ev,'{"revision":6,"ids":[1,2]}');
 assert jsonb_array_length(competition_schedule('STUDENT','read',ev)->'games')=0;
 perform competition_schedule('ADMIN','restore',ev,'{"revision":7,"ids":[2,1]}');
 assert competition_schedule('STUDENT','read',ev)#>>'{games,1,played,1}'=names[1];
 perform competition_schedule('STAFF','score',ev,'{"revision":8,"id":2,"clear":true}');
 perform competition_schedule('ADMIN','trash',ev,'{"revision":9,"ids":[1]}');
 assert jsonb_array_length(competition_schedule('STUDENT','read',ev)->'games')=1;
 perform competition_schedule('ADMIN','save',ev,f||'{"revision":10,"sport":"football","format":"half"}');
 perform competition_schedule('ADMIN','score',ev,'{"revision":11,"id":3,"points":[[0,1],[2,0]],"final":true}');
 assert competition_schedule('STUDENT','read',ev)#>'{games,1,total}'='[2,1]'::jsonb;
 perform competition_schedule('STAFF','publish',ev,'{"revision":12,"enabled":false}');
 assert competition_schedule('STUDENT','index')='[]'::jsonb;
 assert (select count(*) from meet.fixture_history where eid=ev)=13;
end $t$;
rollback;
