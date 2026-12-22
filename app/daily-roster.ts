import write, { type Cell, type FileContent, type Row, type Sheet } from 'write-excel-file/browser';
import { supabase } from '@/lib/supabase';

type Registration = {
  sid: string;
  name: string;
  faculty: string | null;
  major: string | null;
  group: string | null;
  year: number | null;
  enrollment: number | null;
  phone?: string | null;
  stamp: string;
  state: 'BOOKED' | 'IN' | 'DONE';
  arrived: string | null;
  finished: string | null;
  eligible: boolean;
  issued: string | null;
};

type RosterDay = {
  id: string;
  day: string;
  venue: string;
  starts: string;
  ends: string;
  closed: boolean;
  hours: number;
  cap: number;
  overflow: boolean;
  students: Registration[];
};

type Snapshot = { id: string; title: string; generated: string; days: RosterDay[] };
type Column = [string, number];
type Tab = Sheet<FileContent>;

// Excel serial dates have no time zone. Always write Bangkok wall time, including cross-day scans.
function at(value: string | null): Cell {
  if (!value) return null;
  return { value: new Date(Date.parse(value) + 7 * 3600000), format: 'dd/mm/yyyy hh:mm:ss' };
}

function table(sheet: string, columns: Column[], rows: Row[], frozen: number): Tab {
  const header: Row = columns.map(([value]) => ({
    value,
    backgroundColor: '#7F1D2D',
    textColor: '#FFFFFF',
    fontWeight: 'bold',
    height: 26,
    alignVertical: 'center',
  }));
  return {
    sheet,
    data: [header, ...rows],
    columns: columns.map(([, width]) => ({ width })),
    stickyRowsCount: 1,
    stickyColumnsCount: frozen,
    autoFilter: rows.length
      ? { from: { row: 1, column: 1 }, to: { row: rows.length + 1, column: columns.length } }
      : false,
    orientation: 'landscape',
  };
}

function passcode(x: Registration, closed: boolean) {
  if (x.issued) return 'ได้รับแล้ว';
  if (!x.eligible) return 'ชั้นปีไม่มีสิทธิ์';
  if (x.state === 'DONE') return 'รอจัดสรร';
  return closed ? 'ไม่ผ่านเงื่อนไข' : 'รอเข้าร่วมครบ';
}

export async function downloadRoster(
  token: string,
  event: string,
  days: { id: string; day: string }[],
  selected: string | null,
  phone: boolean,
  describe: (state: string, closed: boolean) => string,
) {
  if (!supabase) throw Error('ติดต่อระบบไม่ได้');
  const { data, error } = await supabase.rpc('meet_daily_roster', {
    p_token: token,
    p_event: event,
    p_day: selected,
    p_phone: phone,
  });
  if (error) throw Error(error.message);
  const snapshot: Snapshot = data;
  const expected = new Map(days.filter((d) => !selected || d.id === selected).map((d) => [d.id, d.day]));
  if (
    snapshot?.id !== event ||
    !expected.size ||
    snapshot.days?.length !== expected.size ||
    new Set(snapshot.days.map((d) => d.id)).size !== expected.size ||
    snapshot.days.some((d) => expected.get(d.id) !== d.day || !Array.isArray(d.students))
  )
    throw Error('วันกิจกรรมเปลี่ยนไป กรุณารีเฟรชก่อนดาวน์โหลดอีกครั้ง');

  const columns: Column[] = [
    ['ลำดับ', 11],
    ['รหัสนักศึกษา', 19],
    ['ชื่อ-นามสกุล', 36],
    ['คณะ', 42],
    ['สาขาวิชา', 42],
    ['หมู่เรียน', 16],
    ['ชั้นปี', 12],
    ['ปีที่เข้าศึกษา', 19],
  ];
  if (phone) columns.push(['เบอร์โทรศัพท์', 21]);
  columns.push(
    ['ลงทะเบียน / ได้ที่นั่งล่าสุด', 30],
    ['สถานะเข้าร่วม', 27],
    ['เวลาเข้า', 24],
    ['เวลาสำเร็จ', 24],
    ['ชั่วโมงกิจกรรมที่ได้รับ', 26],
    ['สิทธิ์ตามชั้นปี', 20],
    ['สถานะ Passcode', 25],
    ['เวลาจ่าย Passcode', 26],
    ['วันกิจกรรม', 18],
    ['สถานที่', 40],
    ['กิจกรรม', 48],
  );
  const summary: Row[] = [];
  const unique = new Set<string>();
  let count = 0;
  const sheets = snapshot.days.map((day) => {
    const people = day.students;
    count += people.length;
    const arrived = people.filter((x) => x.arrived).length;
    const done = people.filter((x) => x.state === 'DONE').length;
    const booked = people.filter((x) => x.state === 'BOOKED').length;
    summary.push([
      day.day,
      day.venue,
      day.cap,
      day.overflow ? 'ได้' : 'ไม่ได้',
      people.length,
      booked,
      arrived,
      people.length - booked - done,
      done,
      people.filter((x) => x.issued).length,
      day.hours,
      at(day.starts),
      at(day.ends),
      snapshot.title,
      at(snapshot.generated),
    ]);
    const rows = people.map((x, i): Row => {
      unique.add(x.sid);
      return [
        i + 1,
        x.sid,
        x.name,
        x.faculty,
        x.major,
        x.group,
        x.year,
        x.enrollment,
        ...(phone ? [x.phone || null] : []),
        at(x.stamp),
        describe(x.state, day.closed),
        at(x.arrived),
        at(x.finished),
        x.state === 'DONE' ? day.hours : 0,
        x.eligible ? 'มีสิทธิ์' : 'ไม่มีสิทธิ์',
        passcode(x, day.closed),
        at(x.issued),
        day.day,
        day.venue,
        snapshot.title,
      ];
    });
    return table(day.day, columns, rows, 3);
  });
  const totals = table(
    'สรุปรายวัน',
    [
      ['วันกิจกรรม', 18],
      ['สถานที่', 40],
      ['จำนวนรับ', 16],
      ['รับเกินโควตา', 19],
      ['ลงทะเบียนแล้ว', 20],
      ['ยังไม่สแกนเข้า', 21],
      ['สแกนเข้าสะสม', 21],
      ['เข้าแล้ว ยังไม่สำเร็จ', 26],
      ['สำเร็จ', 14],
      ['ได้รับ Passcode', 22],
      ['ชั่วโมงต่อคน', 18],
      ['เริ่มตามกำหนด', 24],
      ['สิ้นสุดตามกำหนด', 24],
      ['กิจกรรม', 48],
      ['ออกรายงาน (เวลาไทย)', 28],
    ],
    summary,
    1,
  );
  if (selected) sheets.push(totals);
  else sheets.unshift(totals);
  const title = snapshot.title
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '-')
    .trim()
    .slice(0, 72);
  const tag = selected ? snapshot.days[0].day : 'ทุกวัน';
  await write(sheets).toFile('รายชื่อผู้ลงทะเบียน-' + title + '-' + tag + '.xlsx');
  return { count, unique: unique.size };
}
