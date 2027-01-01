// Disposable database created by operations.cjs.
const assert = require('node:assert/strict');
const { Pool } = require('../tmp/scan-db-lab/node_modules/pg');

module.exports = async (opts) => {
  assert.equal(opts.host, '127.0.0.1');
  assert.match(opts.database, /^ops_test_\d+$/);
  const pool = new Pool({ ...opts, max: 12 });
  try {
    const query = async (sql, args) => (await pool.query(sql, args)).rows;
    const [{ id: event }] = await query(
      "insert into meet.events(title,sports,max_days,daily_feedback,published) values ('quotalab',false,2,false,true) returning id",
    );
    const [a, b] = await query(
      `insert into meet.days(eid,day,venue,sports,opens,closes,edits,starts,ends,cap,overflow,minutes,years,hours,waitlist,split,radius,threshold)
      select $1,dt,'A','{}',now()-interval '1 hour',now()+interval '1 hour',now()+interval '1 hour',
      (dt+time '08:00') at time zone 'Asia/Bangkok',(dt+time '18:00') at time zone 'Asia/Bangkok',
      '{800,0}','{t,f}','{0,0}','{2}',2,true,false,100,30
      from (select current_date+n dt from generate_series(2,3)n) s returning id,day::text`,
      [event],
    );
    const [{ id: fac }, { id: fac2 }] = await query(
      "insert into academic_faculties(name) values ('Quota A'),('Quota B') returning id",
    );
    await query(
      "insert into academic_majors(faculty_id,name) values ($1,'เอกหนึ่ง'),($1,'เอกสอง'),($2,'เอกหนึ่ง')",
      [fac, fac2],
    );
    await query(`with accounts as (
      insert into users(student_id,full_name,password_hash,role,enrollment_year,faculty,major)
      select 'q-'||n,'user '||n,'unused',case n when 0 then 'ADMIN' when 1 then 'STAFF' when 2 then 'CLUB' else 'STUDENT' end,
      2568,case when n>=20 then 'Quota B' else 'Quota A' end,
      case when n in(15,16,17,18,19) then 'เอกสอง' when n%2=0 then 'การศึกษา (วิชาเอกเอกหนึ่ง)' else 'เอกหนึ่ง (4 ปี)' end
      from generate_series(0,25)n returning id,student_id)
      insert into app_sessions(user_id,token_hash,expires_at)
      select id,encode(digest(student_id,'sha256'),'hex'),now()+interval '1 hour' from accounts`);
    const api = async (who, action, params = {}) =>
      (await query('select meet_api($1,$2,$3) v', ['q-' + who, action, { event, ...params }]))[0].v;
    const book = async (n, d = a) =>
      api(n, 'book', { rows: [{ date: d.day, cat: 1, stamp: (await mine(n, d)).mine?.stamp }] });
    const mine = async (n, d = a) =>
      (await api(n, 'list')).events.find((x) => x.id === event).days.find((x) => x.id === d.id);
    const cancel = async (n, d = a) =>
      api(n, 'book', { rows: [{ date: d.day, cat: 0, stamp: (await mine(n, d)).mine.stamp }] });
    const save = (program, cap, old = null, all = false) =>
      api(0, 'quota_set', {
        day: a.id,
        faculty: fac,
        program,
        cap,
        all,
        before: all ? { [a.id]: old, [b.id]: old } : { [a.id]: old },
      });
    for (const n of [1, 2, 3]) {
      await assert.rejects(api(n, 'quota_view'));
      await assert.rejects(api(n, 'quota_set'));
    }
    assert.deepEqual((await mine(4)).limits, []);
    await assert.rejects(save('bad', 1), /ตรวจสอบ/);
    await assert.rejects(save('', -1), /จำนวนเต็ม/);
    const res = await save('', 3, null, true);
    assert.equal(res.rules.length, 2);
    assert.equal(
      res.catalog.find((x) => x.id === fac).majors.find((x) => x.name === 'เอกหนึ่ง').aliases.length,
      2,
    );
    await assert.rejects(save('', 5), /เปลี่ยน/);
    await save('เอกหนึ่ง', 2);
    const guest = (await query('select meet_registration_info($1) v', [event]))[0].v;
    assert.equal(guest.days[0].has_limits, true);
    assert.equal(guest.days[0].limits, undefined);
    const race = await Promise.allSettled(Array.from({ length: 12 }, (_, i) => book(i + 3)));
    assert.equal(race.filter((x) => x.status === 'fulfilled').length, 2);
    const loser = race.findIndex((x) => x.status === 'rejected') + 3;
    const winner = race.findIndex((x) => x.status === 'fulfilled') + 3;
    assert.equal((await mine(loser)).limits[1].used, 2);
    await assert.rejects(book(loser), /โควตาสาขา/);
    await assert.rejects(api(0, 'edit', { rows: [{ date: a.day, sid: 'q-' + loser, cat: 1 }] }), /โควตาสาขา/);
    await book(15);
    await assert.rejects(book(16), /โควตาคณะ/);
    await book(20);
    await book(loser, b);
    await cancel(winner);
    await book(loser);
    await save('เอกหนึ่ง', 0, 2);
    assert.equal((await mine(loser)).mine.state, 'BOOKED');
    await cancel(loser);
    await assert.rejects(book(loser), /โควตาสาขา/);
    await save('เอกหนึ่ง', null, 0);
    await book(loser);
    await save('', null, 3, true);
    assert.equal((await api(0, 'quota_view')).rules.length, 0);
    await query("update meet.days set cap='{4,0}',overflow='{f,f}' where id=$1", [a.id]);
    for (const i of [winner, 16, 17, 21]) await book(i);
    await save('เอกหนึ่ง', 2);
    await save('', 4);
    await cancel(20);
    assert.equal((await mine(winner)).mine.state, 'WAIT');
    assert.equal((await mine(16)).mine.state, 'BOOKED');
    await query("update meet.days set cap='{6,0}' where id=$1", [a.id]);
    await save('เอกหนึ่ง', 3, 2);
    assert.equal((await mine(winner)).mine.state, 'WAIT');
    assert.equal((await mine(17)).mine.state, 'WAIT');
    assert.equal((await mine(21)).mine.state, 'BOOKED');
    await save('', 5, 4);
    assert.equal((await mine(winner)).mine.state, 'BOOKED');
    // A separate match with 30 seats, but only 3 for Quota A.
    const [{ id: gameEvent }] = await query(
      "insert into meet.events(title,sports,competition,max_days,daily_feedback,published) values ('matchquota',false,true,1,false,true) returning id",
    );
    const [date] = await query(
      `insert into meet.days(eid,day,venue,sports,opens,closes,edits,starts,ends,cap,overflow,minutes,years,hours,waitlist,split,radius,threshold)
       select $1,day,venue,sports,opens,closes,edits,starts,ends,'{100,0}',overflow,minutes,years,hours,waitlist,split,radius,threshold
       from meet.days where id=$2 returning id,day::text`, [gameEvent,b.id],
    );
    await query('insert into meet.competitions(eid,published) values($1,true)', [gameEvent]);
    await query('insert into meet.fixtures(eid,id,data) values($1,1,$2)', [gameEvent,
      {day:date.day,start:'14:00',end:'15:00',status:'planned',sport:'Test',a:'Quota A',b:'Quota B'}]);
    await query(`select match_seats('q-0',$1,1,'configure',jsonb_build_object(
      'enabled',true,'capacity',30,'opens',now()-interval '1 hour','closes',now()+interval '1 hour',
      'faculty_caps',jsonb_build_object($2::text,3)))`, [gameEvent,fac]);
    await api(0,'require_fixture',{event:gameEvent,day:date.id,required:true});
    const register = (who) => api(who,'book',{event:gameEvent,rows:[{date:date.day,cat:1,fixture:1}]});
    const seatRace = await Promise.allSettled(Array.from({length:12},(_,i)=>register(i+3)));
    assert.equal(seatRace.filter(x=>x.status==='fulfilled').length,3);
    for(const x of seatRace) if(x.status==='rejected') assert.match(x.reason.message,/โควตาคณะสำหรับคู่นี้เต็ม/);
    await register(20);
    const [counts] = await query(`select (select count(*)::int from meet.entries where did=$1) entries,
      (select count(*)::int from meet.seats where did=$1) seats`, [date.id]);
    assert.deepEqual(counts,{entries:4,seats:4});
    console.log('PASS 12 concurrent registrations for 3 faculty seats, other faculty accepted, no partial rows');
    await query("insert into meet.trash(eid,actor) select $1,id from users where student_id='q-0'", [event]);
    await assert.rejects(api(0, 'quota_view'), /ถังขยะ/);
    console.log(
      'PASS faculty + major, aliases, day/all, races, permissions, unlimited, overflow, cancel, waitlist',
    );
  } finally {
    await pool.end();
  }
};
