begin;
set local search_path=public,extensions,pg_temp;
do $test$
declare
 admin_id uuid; student uuid; k uuid; ev uuid; d uuid; other uuid; live uuid;
 args jsonb; items jsonb; preview jsonb; denied boolean; r text; result jsonb;
begin
 if current_user<>'lab' or exists(select from meet.events) then raise exception 'Requires empty lab';end if;
 foreach r in array array['ADMIN','STAFF','STUDENT','CLUB'] loop
   insert into users(student_id,full_name,password_hash,enrollment_year,role)
   values('trash-'||r,r,'unused',0,r) returning id into k;
   insert into app_sessions(user_id,token_hash,expires_at) values(k,encode(digest(r,'sha256'),'hex'),now()+interval '1 hour');
   if r='ADMIN' then admin_id:=k;elsif r='STUDENT' then student:=k;end if;
 end loop;
 insert into meet.events(title,sports,max_days,daily_feedback,published) values('test',false,1,false,true) returning id into ev;
 insert into meet.events(title,sports,max_days,daily_feedback,published) values('test',false,1,false,false) returning id into other;
 insert into meet.events(title,sports,max_days,daily_feedback,published) values('live',false,1,false,true) returning id into live;
 insert into meet.days(eid,day,venue,sports,opens,closes,edits,starts,ends,cap,overflow,minutes,years,hours,waitlist,split,radius,threshold)
 values(ev,'2027-01-06','สนาม','{}','2027-01-01','2027-01-04','2027-01-03','2027-01-06 09:00+07','2027-01-06 20:00+07','{800,0}','{f,f}','{0,0}','{2}',2,false,false,100,30) returning id into d;
 insert into meet.entries(did,uid,cat,state) values(d,student,1,'DONE');
 insert into meet.codes(code,did,pool,uid,issued) values('test-purge',d,0,student,now());
 insert into meet.tickets(did,uid,sid,device,expires,stage) values(d,student,gen_random_uuid(),'test',now(),'IN');
 insert into meet.assignments(did,actor,since,until_at,cat) values(d,admin_id,now(),now()+interval '1 day',1);
 insert into meet.roster values(d,student,'old');
 insert into meet.feedback values(ev,ev,student,5,'OK');
 insert into meet.pages values(ev,'','',false);
 insert into meet.quotas(did,faculty_id,cap) select d,id,20 from academic_faculties limit 1;
 insert into meet.competitions(eid) values(ev);
 insert into meet.fixtures(eid,id,data) values(ev,1,'{}');
 insert into meet.fixture_history(eid,actor,revision,operation,affected) values(ev,admin_id,1,'save','{1}');
 args:=jsonb_build_object('event',ev,'title','test');
 perform meet_api('ADMIN','trash',args);
 perform meet_api('ADMIN','trash',jsonb_build_object('event',other,'title','test'));
 items:=meet_api('ADMIN','list')->'trash';
 preview:=meet_empty_trash('ADMIN',items);
 assert jsonb_array_length(preview)=2;
 assert preview @> '[{"entries":1,"codes":1,"issued":1,"fixtures":1,"feedback":1}]'::jsonb;
 assert (select count(*) from meet.trash)=2;
 foreach r in array array['STAFF','STUDENT','CLUB','expired'] loop
   denied:=false;
   begin perform meet_empty_trash(r,preview,'ลบถาวร 2');exception when raise_exception then denied:=true;end;assert denied;
 end loop;
 denied:=false;
 begin perform meet_empty_trash('ADMIN',preview,'ลบถาวร 1');exception when raise_exception then denied:=true;end;assert denied;
 denied:=false;
 begin perform meet_empty_trash('ADMIN',items,'ลบถาวร 2');exception when raise_exception then denied:=true;end;assert denied;
 denied:=false;
 begin perform meet_empty_trash('ADMIN',jsonb_build_array(items->0,items->0),'ลบถาวร 2');exception when raise_exception then denied:=true;end;assert denied;
 perform meet_api('ADMIN','restore',args);
 denied:=false;
 begin perform meet_empty_trash('ADMIN',preview,'ลบถาวร 2');exception when raise_exception then denied:=true;end;assert denied;
 perform meet_api('ADMIN','trash',args);
 denied:=false;
 begin perform meet_empty_trash('ADMIN',preview,'ลบถาวร 2');exception when raise_exception then denied:=true;end;assert denied;
 assert (select count(*) from meet.trash)=2;
 preview:=meet_empty_trash('ADMIN',meet_api('ADMIN','list')->'trash');
 select jsonb_agg(v) into items from jsonb_array_elements(preview) v where v->>'id'=ev::text;
 result:=meet_empty_trash('ADMIN',items,'ลบถาวร 1');
 assert result->>'removed'='1';
 assert exists(select from meet.trash where eid=other);
 assert not exists(select from meet.events where id=ev);
 assert not exists(select from meet.fixtures where eid=ev);
 assert not exists(select from meet.fixture_history where eid=ev);
 assert not exists(select from meet.quotas where did=d);
 assert exists(select from meet.log where eid=ev and action='purge' and actor=admin_id);
 perform meet_api('ADMIN','trash',jsonb_build_object('event',live,'title','live'));
 preview:=meet_empty_trash('ADMIN',meet_api('ADMIN','list')->'trash');
 result:=meet_empty_trash('ADMIN',preview,'ลบถาวร 2');
 assert result->>'removed'='2';
 assert not exists(select from meet.trash);
 assert exists(select from users where id=student);
end $test$;
rollback;
