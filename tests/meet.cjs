const assert = require('node:assert/strict');
const { Pool } = require('../tmp/scan-db-lab/node_modules/pg');
module.exports = async ({ db, call, ADMIN, STAFF, opts }) => {
  const pool = new Pool({ ...opts, max: 20 });
  try {
    const sql = async (s, args) => (await db.query(s, args)).rows;
    const device = 'a'.repeat(64),
      fix = () => ({ lat: 14, lon: 100, timestamp: Date.now(), accuracy: 5 });
    const at = (ms) => new Date(Date.now() + ms).toISOString(),
      today = at(7 * 3600000).slice(0, 10),
      next = at(31 * 3600000).slice(0, 10);
    const plan = {
      day: today,
      venue: 'สนาม',
      sports: [],
      opens: at(-3600000),
      closes: at(90000),
      edits: at(90000),
      starts: today + 'T00:00:00+07',
      ends: today + 'T23:59:59+07',
      cap: [10, 0],
      minutes: [0, 0],
      overflow: [false, false],
      radius: 100,
      hours: 3,
      years: [1, 2],
      waitlist: false,
      split: false,
      threshold: 30,
      closed: false,
    };
    let event;
    const api = async (token, action, p = {}) =>
      (await pool.query('select public.meet_api($1,$2,$3) answer', [token, action, { event, ...p }])).rows[0]
        .answer;
    const admin = (action, p) => api(ADMIN, action, p);
    event = (
      await admin('create', {
        title: 'Sports',
        sports: true,
        max: 2,
        days: [{...plan, minutes: [-1, 0]}, { ...plan, day: next, starts: next + 'T00:00:00+07', ends: next + 'T23:59:59+07' }],
        daily: true,
      })
    ).id;
    const info = async (token=null) => (await db.query('select public.meet_registration_info($1,$2) v',[event,token])).rows[0].v;
    assert.equal(await info(), null);
    assert.equal((await info(ADMIN)).published,false);
    await admin('settings', { published: true });
    const list = async (token) => (await api(token, 'list')).events.find((e) => e.id === event).days;
    const [{ id: day }, { id: tomorrow }] = await list(ADMIN);
    const student = (await call('login_device', 'STUDENT2', '01012549', device)).session_token;
    const club = (await call('login_device', 'STUDENT', '01012549', 'f'.repeat(64))).session_token;
    const post = (tok, cat, date = today, stamp) =>
      api(tok, 'book', { rows: [{ date, cat, sports: cat === 2 ? ['ball'] : [], stamp }] });
    const page = {description:'Sports days',banner:'',accepting:false};
    await assert.rejects(api(student,'page',page));
    await admin('page',page);
    assert.equal((await info()).accepting,false);
    await assert.rejects(post(student,2), /ปิดรับสมัคร/);
    await admin('page',{...page,accepting:true});
    await assert.rejects(post(student, 2), /ผู้เข้าร่วม/);
    await assert.rejects(admin('roster', { rows: [{ date: today, sid: 'STUDENT2', cat: 2, sports: ['ball'] }] }));
    await assert.rejects(admin('settings', { published: true, days: [{...plan, split:true}] }));
    await assert.rejects(admin('codes', { rows: [{ date: today, pool: 2, code: 'obsolete' }] }));
    await post(student, 1);
    assert.equal((await list(student))[0].mine.state, 'BOOKED');
    const pub = await info();
    assert.equal(pub.description,page.description);
    assert.equal(pub.sports, false);
    assert.deepEqual(pub.days[0].counts,[1,0]);
    assert.ok(!('mine' in pub.days[0]) && !('lat' in pub.days[0]));
    const qr = async () => api(student, 'qr', { day, device, fix: fix() });
    const { ticket } = await qr();
    const scan = (token, extra = {}) => api(token, 'scan', { day, ticket, fix: fix(), ...extra });
    await assert.rejects(scan(club));
    await assert.rejects(api(club, 'report'));
    await admin('assign', {
      day,
      sid: 'STUDENT',
      cross: 'on',
      cat: 1,
      since: at(-60000),
      until: at(600000),
    });
    assert.ok((await scan(club, { fix: null, reason: 'override' })).error);
    assert.ok((await scan(ADMIN, { fix: null })).confirm);
    await assert.rejects(api(student, 'qr', { day: tomorrow, device }));
    const races = await Promise.all(Array.from({ length: 20 }, () => scan(club)));
    assert.equal(races.filter((r) => r.state === 'DONE').length, 1);
    assert.equal(races.filter((r) => r.duplicate).length, 19);
    assert.equal((await list(student))[0].mine.code, null);
    await admin('codes', { rows: [{ date: today, pool: 0, code: 'test-A' }] });
    assert.equal((await list(student))[0].mine.code, 'test-A');
    await assert.rejects(admin('codes', { rows: [{ date: next, pool: 0, code: 'test-a' }] }));
    await api(student, 'rate', { day, score: 5, note: 'good' });
    await admin('assign', { day, sid: 'STUDENT', enabled: false });
    await assert.rejects(scan(club));
    assert.equal((await api(club, 'history', { day })).total, 1);
    assert.equal((await admin('report')).feedback.length, 1);
    // Use the populated fixture so restoration must preserve attendance, feedback and issued codes.
    const title = 'Sports';
    const original = await admin('report');
    await assert.rejects(api(student, 'trash', { title }), /เฉพาะผู้ดูแลระบบ/);
    await assert.rejects(admin('trash', { title: 'Wrong' }), /ชื่อกิจกรรม/);
    await admin('trash', { title });
    const hidden = await admin('list');
    assert.equal(hidden.events.some((item) => item.id === event), false);
    assert.equal(hidden.trash.find((item) => item.id === event).title, title);
    const studentView = await api(student, 'list');
    assert.equal(studentView.events.some((item) => item.id === event), false);
    assert.deepEqual(studentView.trash, []);
    assert.equal(await info(), null);
    assert.equal(await info(ADMIN), null);
    await assert.rejects(admin('trash', { title }), /ถังขยะ/);
    await assert.rejects(admin('settings', { published: true }), /ถังขยะ/);
    await assert.rejects(admin('report'), /ถังขยะ/);
    await assert.rejects(qr(), /ถังขยะ/);
    await assert.rejects(post(student, 1), /ถังขยะ/);
    assert.ok((await scan(ADMIN)).error);
    await assert.rejects(api(student, 'restore', { title }), /เฉพาะผู้ดูแลระบบ/);
    await admin('restore', { title });
    await assert.rejects(admin('restore', { title }), /ถังขยะ/);
    assert.equal((await info(ADMIN)).published, false);
    assert.equal(await info(), null);
    const restored = await admin('report');
    for (const field of ['entries', 'feedback', 'codes']) assert.deepEqual(restored[field], original[field]);
    for (const action of ['trash', 'restore']) assert.ok(restored.log.some((item) => item.action === action));
    await admin('settings', { published: true });
    assert.equal((await list(student))[0].mine.code, 'test-A');

    await sql(
      "insert into users(student_id,full_name,password_hash,enrollment_year,study_year) select 'm'||n,'synthetic','x',2569,2 from generate_series(1,3000)n",
    );
    await sql(
      "insert into app_sessions(user_id,token_hash,expires_at) select id,encode(digest(student_id,'sha256'),'hex'),now()+interval '1 hour' from users where student_id like 'm%'",
    );
    const batch = (n, f) => Promise.all(Array.from({ length: n }, (_, i) => f('m' + (i + 1))));
    const race = await batch(100, (t) =>
      post(t, 1, next).then(
        () => 1,
        () => 0,
      ),
    );
    assert.equal(
      race.reduce((a, b) => a + b, 0),
      10,
    );
    await admin('settings', { published: true, days: [{ ...plan, waitlist: true }] });
    await batch(11, (t) => post(t, 1));
    const rows = await sql(
      'select uid,state,stamp,student_id from meet.entries x join users u on u.id=x.uid where cat=1 and did=$1',
      [day],
    );
    const first = rows.find((r) => r.state === 'BOOKED').student_id,
      waiting = rows.find((r) => r.state === 'WAIT').student_id;
    await post(first, 0, today, (await list(first))[0].mine.stamp);
    assert.equal((await list(waiting))[0].mine.state, 'BOOKED');
    await admin('settings', {
      published: true,
      days: [
        { ...plan, cap: [3500, 0] },
        { ...plan, cap: [3500, 0], day: next, starts: next + 'T00:00:00+07', ends: next + 'T23:59:59+07' },
      ],
    });
    const start = Date.now();
    await batch(3000, (t) =>
      api(t, 'book', {
        rows: [
          { date: today, cat: 1 },
          ...(Number(t.slice(1)) > 100 && Number(t.slice(1)) <= 1600 ? [{ date: next, cat: 1 }] : []),
        ],
      }).catch((err) => {
        if (!err.message.includes('เปลี่ยนแล้ว')) throw err;
      }),
    );
    for (const n of [150, 300, 500]) await batch(n, (t) => list(t));
    const edits = await batch(300, async (t) => post(t, 0, today, (await list(t))[0].mine.stamp));
    assert.equal(edits.length, 300);
    await sql(
      "insert into event_pass_private.device_bindings(user_id,device_hash,session_id) select u.id,encode(digest(u.student_id,'sha256'),'hex'),s.id from users u join app_sessions s on s.user_id=u.id where student_id like 'm%'",
    );
    await admin('codes', {
      rows: Array.from({ length: 800 }, (_, i) => ({ date: today, pool: 0, code: 'sport' + i })),
    });
    await sql(
      "insert into users(student_id,full_name,password_hash,role,enrollment_year) select 'st'||n,'staff','x','STAFF',0 from generate_series(1,30)n",
    );
    await sql(
      "insert into app_sessions(user_id,token_hash,expires_at) select id,encode(digest(student_id,'sha256'),'hex'),now()+interval '1 hour' from users where student_id like 'st%'",
    );
    for (let i = 1; i <= 30; i++)
      await admin('assign', { day, sid: 'st' + i, cat: 1, since: at(-60000), until: at(600000) });
    const scans = async () => {
      for (let n = 0; n < 1000; n += 30)
        await batch(Math.min(30, 1000 - n), async (t) => {
          const id = 'm' + (300 + n + Number(t.slice(1)));
          const card = await api(id, 'qr', { day, device: id, fix: fix() });
          const result = await scan('st' + t.slice(1), { ticket: card.ticket });
          assert.ok(result.state, JSON.stringify(result));
        });
    };
    await scans();
    await scans();
    const report = await admin('report');
    assert.equal(report.entries.filter((x) => x.state === 'DONE' && !x.issued).length, 200);
    await admin('codes', {
      rows: Array.from({ length: 200 }, (_, i) => ({ date: today, pool: 0, code: 'extra' + i })),
    });
    const final = await sql(
      'select count(distinct uid)::int people,count(distinct code)::int codes from meet.codes where uid is not null',
    );
    assert.equal(final[0].people, 1001);
    assert.equal(final[0].codes, 1001);
    assert.equal((await admin('report')).scanners.filter((s) => s.ok > 0).length, 31);
    await admin('settings', { published: true, days: [{ ...plan, cap: [3500, 0], closed: true }] });
    await assert.rejects(api('m304', 'qr', { day, device: 'm304' }));
    await admin('codes', { rows: [{ date: today, pool: 0, code: 'unused' }] });
    await admin('transfer', { day, to: tomorrow, pool: 0 });
    assert.equal((await sql("select did from meet.codes where code='unused'"))[0].did, tomorrow);
    const dates = Array.from({ length: 5 }, (_, i) => at((7 + i * 24) * 3600000).slice(0, 10));
    const days = dates.map((date) => ({
      ...plan,
      day: date,
      cap: [100, 0],
      minutes: [0, 0],
      starts: date + 'T00:00:00+07',
      ends: date + 'T23:59:59+07',
    }));
    event = (await admin('create', { title: 'Five days', sports: true, max: 5, daily: false, days })).id;
    await admin('settings', { published: true });
    await api('m5', 'book', { rows: dates.map((date) => ({ date, cat: 1 })) });
    const five = await list('m5');
    assert.equal(five.filter((d) => d.mine.state === 'BOOKED').length, 5);
    await assert.rejects(api('m5', 'rate', { day: five[0].id, score: 5 }));
    await assert.rejects(api('m5', 'qr', { day: five[1].id, device: 'm5' }));
    await assert.rejects(
      admin('settings', { published: true, days: [{ ...days[0], ends: today + 'T23:59:59.5+07' }] }),
    );
    await assert.rejects(
      api('m5', 'book', {
        rows: [
          { date: today, cat: 0, stamp: five[0].mine.stamp },
          { date: next, cat: 2, sports: ['not-real'], stamp: five[1].mine.stamp },
        ],
      }),
    );
    assert.equal((await list('m5'))[0].mine.state, 'BOOKED');
    event = (await admin('create', {
      title: 'Unified quota',
      sports: false,
      max: 1,
      daily: true,
      days: [{ ...plan, cap: [800, 0], closes: at(60000), edits: at(60000) }],
    })).id;
    await admin('settings', { published: true });
    await batch(800, (t) => post(t, 1));
    await assert.rejects(post('m801', 1), /เต็ม/);
    assert.deepEqual((await info()).days[0].counts, [800, 0]);
    console.log('PASS 800 confirmed, 801st rejected');
    console.log('MEET PASS', final, Date.now() - start, 'ms');
  } finally {
    await pool.end();
  }
};
