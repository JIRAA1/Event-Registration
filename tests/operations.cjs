// Run with a local, disposable PostgreSQL cluster on port 55483.
const {Client} = require('../tmp/scan-db-lab/node_modules/pg');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const opts={host:'127.0.0.1',port:55483,user:'lab',database:'postgres'};
async function test(){
 const db=new Client(opts);
 await db.connect();
 try{
 const q=async(sql,args)=>(await db.query(sql,args)).rows[0];
 assert.ok((await q('show data_directory')).data_directory.endsWith('pg-isolated'));
 const name='ops_test_'+Date.now();
 await db.query('create database '+name);
 const lab=new Client({...opts,database:name});
 await lab.connect();
 try{
 const db=lab;
 await db.query("create schema extensions;create schema realtime;create table realtime.messages(extension text);create function realtime.topic() returns text language sql as $$select ''::text$$;create function realtime.send(jsonb,text,text,boolean) returns void language plpgsql as $$begin end$$;");
 for(const file of fs.readdirSync('supabase/migrations').sort()){
  const sql=fs.readFileSync('supabase/migrations/'+file,'utf8');

  await db.query(sql);
 }
 if(process.argv.includes('--meet') || process.argv.includes('--choices')){
   await db.query(fs.readFileSync('tests/event-choices.sql','utf8'));
   console.log('PASS year changes, hours, limits, seats, permissions and conflicts');
   if(!process.argv.includes('--meet'))return;
 }
 if(process.argv.includes('--meet') || process.argv.includes('--purge')){
   await db.query(fs.readFileSync('tests/meet-trash.sql','utf8'));
   console.log('PASS trash scope, preview, stale restore, permissions, permanent deletion and cascades');
   if(!process.argv.includes('--meet')) return;
 }
 if(process.argv.includes('--quotas')) return await require('./quotas.cjs')({...opts,database:name});
 if(process.argv.includes('--meet') || process.argv.includes('--roster')){
   await db.query(fs.readFileSync('tests/daily-roster.sql','utf8'));
   console.log('PASS daily roster scope, counts, roles, archive and private fields');
   if(!process.argv.includes('--meet')) return;
 }
 if(process.argv.includes('--meet') || process.argv.includes('--schedule')){
   await db.query(fs.readFileSync('tests/schedule.sql','utf8'));
   console.log('PASS competition dates, rights, publication, score, bye, batch deletion and restoration');
   if(!process.argv.includes('--meet')) return;
 }
 if(process.argv.includes('--meet')){
   await db.query(fs.readFileSync('tests/club-scanners.sql','utf8'));
   console.log('PASS club scanner permissions, bulk changes, GPS and scan windows');
 }
 const first=async(sql,args)=>(await db.query(sql,args)).rows[0];
 const call=async(fn,...args)=>(await first('select '+fn+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') as value',args)).value;
 const {id:event}=await first("insert into events(title) values('demo') returning id");
 const sessions={};
 for(const role of ['ADMIN','STAFF','STUDENT','STUDENT2']){
   const {id}=await first("insert into users(student_id,full_name,password_hash,enrollment_year,study_year,role) values($1,$1,crypt('01012549',gen_salt('bf')),2569,1,$2) returning id",[role,role.replace('2','')]);
   if(role.startsWith('STUDENT'))await db.query("insert into event_registrations(event_id,user_id) values($1,$2)",[event,id]);
   else sessions[role]=(await call('login_student',role,'01012549')).session_token;
 }
 const {ADMIN,STAFF}=sessions;
 assert.equal(await call('browser_required'),true);
 for(const token of [null,'invalid',STAFF]){
   await assert.rejects(call('admin_set_browser_required',token,false),/แอดมิน/);
 }
 await assert.rejects(call('admin_set_browser_required',ADMIN,null),/กรุณาระบุ/);
 for(const value of [false,false,true]){
   assert.equal(await call('admin_set_browser_required',ADMIN,value),value);
   assert.equal(await call('browser_required'),value);
 }
 assert.equal((await first("select count(*)::int as n from event_pass_private.security_audit where action='UPDATE_BROWSER_POLICY'")).n,2);
 console.log('PASS browser policy default, permissions, persistence and audit');
 const device='a'.repeat(64);
 for(const role of ['STUDENT','STUDENT2']){
   for(const key of ['b','c','d','a']){
    const r=await call('login_workspace',role,'01012549',key.repeat(64));
    assert.ok(r.workspace?.success,JSON.stringify(r.message));
    sessions[role]=r.session_token;
   }
   const token=sessions[role];
   await assert.rejects(call('admin_set_browser_required',token,false),/แอดมิน/);
   await assert.rejects(call('event_feedback',token,event,5,'early'));
   await assert.rejects(call('ops_monitor',token,event));
   await assert.rejects(call('ops_history',token,event));
   const gps=()=>({lat:14.35,lon:100.56,accuracy:5,timestamp:Date.now()});
   for(const mode of ['CHECKIN','CHECKOUT']){
     await call('set_event_scan_mode',ADMIN,event,mode);
     const qr=await call('issue_location_qr',token,event,device,gps());
     const scan=()=>call('ops_scan',STAFF,event,mode,qr.token,gps());
     const prompt=await call('ops_scan',STAFF,event,mode,qr.token,null);
     assert.equal(prompt.code,'GPS_CONFIRM_REQUIRED');
     const result=await scan();
     assert.ok(result.success,JSON.stringify(result));
     assert.ok(result.alert?.includes('24'),JSON.stringify(result));
     if(role==='STUDENT2')assert.ok(result.alert.includes('หลายบัญชี'));
     assert.ok((await scan()).duplicate);
   }
   await call('event_feedback',token,event,4,'test');
   await call('event_feedback',token,event,5,'edited');
 }
 const invalid=await call('ops_scan',STAFF,event,'CHECKIN',require('node:crypto').randomUUID(),null);
 assert.ok(!invalid.success && !invalid.duplicate);
 await assert.rejects(call('event_feedback',sessions.STUDENT,event,6,'invalid'));
 await assert.rejects(call('ops_monitor',STAFF,event));
 await db.query("insert into event_passcodes(event_id,code,is_reserve) values($1,'free',true)",[event]);
 const result=await call('ops_monitor',ADMIN,event);
 assert.equal(result.reserve,1);
 assert.ok(result.alerts.length>0);
 assert.equal(result.attendance.active,0);
 assert.ok(result.audit.some(item=>item.action==='set_event_scan_mode' && item.actor_name==='ADMIN'));
 assert.equal(result.attendance.done,2);
 assert.equal(result.feedback.total,2);
 assert.equal(result.feedback.average,5);
 assert.equal((await call('ops_history',STAFF,event)).length,9);
 assert.equal((await call('ops_history',ADMIN,event)).length,0);
 console.log('PASS',result.attendance,result.feedback);
 if(process.argv.includes('--meet'))await require('./meet.cjs')({db,call,ADMIN,STAFF,opts:{...opts,database:name}});
 if(process.argv.includes('--meet'))await require('./quotas.cjs')({...opts,database:name});
 }finally{await lab.end();await db.query('drop database '+name)}
 }finally{await db.end()}
}
test().catch(err=>{console.error(err);process.exitCode=1});
