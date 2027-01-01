'use client';
import dynamic from 'next/dynamic';
import { DayYears, YearPicker, useNewYears, describeYears } from './passcode-years';
const Schedule=dynamic(()=>import('./competition-schedule'),{ssr:false});
import { confirmAction, askText } from '@/app/action-dialog';
import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  LoadingMark,
  MeetLoading,
  ScanFlash,
  ScanReceipt,
  Viewfinder,
  TicketFrame,
  TicketLoading,
  type ScanKind,
} from './feedback';
import { QRCodeCanvas } from 'qrcode.react';
import { CalendarDays, CheckCircle2, Trophy, ScanLine, ChevronRight } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { getDeviceSecret } from '@/lib/device-identity';
import { soundEngine } from '@/lib/sound';
import { LocationAccess, useLocationAccess } from './location-access';
import type { Html5Qrcode } from 'html5-qrcode';
import { MeetShare } from './meet-share';
import { MeetTrash, type RemovedMeet } from './meet-trash';
import { DayControls } from './day-controls';
import { Exceptions } from './field-center';
import { MeetReadiness } from './meet-readiness';
import { MeetQuotas } from './meet-quotas';
import { DayPicker, type JoinFixture } from './day-picker';
import { ScanHours } from './scan-hours';
import { RevokeClub } from './revoke-club';
import { ScanDays, ScannerPicker, availableDay, type ScannerAccount } from './scanner-picker';
import { bannerBackground, bannerWarning } from '@/lib/event-banner';
import './meet.css';
import './calendar.css';
import { CameraTools } from './camera-tools';
import {
  Activity,
  FileSpreadsheet,
  Landmark,
  Users,
  CalendarPlus,
  Link2,
  Clock3,
  Ticket,
  Settings2,
  History,
  Camera,
  Trash2,
  RefreshCw,
} from 'lucide-react';
import { Station, LiveBoard, fetchBoard } from './field-live';
import { Countdown, useVisits } from './field-tools';
import { QrPresentation } from './qr-presentation';
import { Analytics, Metrics, ScanCounts } from './visuals';

type Entry = {
  state: string;
  stamp: string;
  code?: string;
  eligible: boolean;
  limit_reached?: boolean;
  arrived: string;
  finished: string;
};
type Day = {
  id: string;
  day: string;
  venue: string;
  cap: number[];
  overflow: boolean[];
  minutes: number[];
  hours: number;
  years: number[];
  year_allowed?:boolean;
  radius: number;
  lat: number | null;
  lon: number | null;
  fence: number | null;
  threshold: number;
  waitlist: boolean;
  closed: boolean;
  opens: string;
  edits: string;
  closes: string;
  starts: string;
  ends: string;
  counts: number[];
  has_limits?: boolean;
  require_gps?: boolean;
  lock_device?: boolean;
  allow_cancel?: boolean;
  allow_walkin?: boolean;
  match_limit?: number|null;
  remind_minutes?: number;
  require_fixture?: boolean;
  allow_fixture_overlap?: boolean;
  join_fixtures?: JoinFixture[] | null;
  limits?: { kind: 'faculty' | 'major' | 'unknown'; name: string; used: number; cap: number }[] | null;
  scan_start?: string;
  scan_end?: string;
  scan_extra?: Record<string, number | boolean>;
  scanner: boolean;
  mine?: Entry;
  rated: boolean;
  updated: string;
};
export type Meet = {
  competition?:boolean;
  code_limit?:number|null;
  accepting: boolean;
  description?: string;
  banner?: string;
  id: string;
  title: string;
  published: boolean;
  daily_feedback: boolean;
  max_days: number;
  days: Day[];
};
type Params = Record<string, unknown>;

const clubScanner = (role?: string) => role === 'STUDENT' || role === 'CLUB';
const scannerRole = (account?: ScannerAccount) =>
  account?.role === 'STUDENT'
    ? 'สโมสรนักศึกษา'
    : account?.role === 'CLUB'
      ? 'สตาฟสโมสร'
      : account?.role === 'STAFF'
        ? 'สตาฟส่วนกลาง'
        : 'ไม่พบประเภทบัญชี';
type ScannerTools = {
  accounts: ScannerAccount[];
  assignDays: (request: {
    p_days: string[];
    p_accounts: string[];
    p_cat: number;
    p_sport: string;
    p_faculty: string;
    p_cross: boolean;
  }) => Promise<{ added: number; kept: number; suspended: number }>;
  faculties: { id: string; name: string }[];
  assign: (ids: string[], settings: Params, progress: (done: number) => void) => Promise<Map<string, string>>;
};
type Run = (action: string, p?: Params, onError?: (message: string) => void) => Promise<boolean>;
type Props = {
  token: string;
  role: string;
  event: Meet;
  run: Run;
  now: number;
  offset?: number;
  reload: () => void;
};
const local = (t: string | number) => new Date(+new Date(t) + 25200000).toISOString().slice(0, 16);
const iso = (s: string) => new Date(s + ':00+07:00').toISOString();
const date = (v: string) =>
  new Date(v).toLocaleDateString('th-TH', {
    timeZone: 'Asia/Bangkok',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
const time = (v?: string) => (v ? new Date(v).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' }) : '–');
const ms = Date.parse;
const split = (s: string) =>
  s
    .split(/[,\n]/)
    .map((v) => v.trim())
    .filter(Boolean);
const closed = (d: Day, now: number) => d.closed || now >= ms(d.scan_end || d.ends);
const scanOpen = (d: Day, now: number, extended = true) =>
  !d.closed &&
  now >= ms((extended && d.scan_start) || d.starts) &&
  now < ms((extended && d.scan_end) || d.ends);
const states: Record<string, string> = {
  BOOKED: 'ลงทะเบียนแล้ว',
  PENDING: 'รอตรวจสอบ',
  WAIT: 'รอคิวสำรอง',
  CANCEL: 'ยกเลิกแล้ว',
  IN: 'กำลังเข้าร่วม',
  DONE: 'เข้าร่วมสำเร็จ',
};
function status(state: string, d: Day, now: number) {
  return entryStatus(state, closed(d, now));
}
function entryStatus(state: string, isClosed: boolean) {
  if (isClosed)
    return (
      (
        {
          BOOKED: 'ไม่มาร่วมงาน',
          IN: 'ไม่สแกนออก',
          WAIT: 'ไม่ได้ที่นั่ง',
          PENDING: 'ไม่ได้ยืนยันการเข้าร่วม',
        } as Record<string, string>
      )[state] || states[state]
    );
  return states[state];
}
export async function api(token: string, action: string, p: Params = {}) {
  if (!supabase) throw Error('ติดต่อระบบไม่ได้');
  const { data, error } = await supabase.rpc('meet_api', { p_token: token, p_action: action, p });
  if (error)
    throw Error(
      error.code === '23505'
        ? 'พบรายการซ้ำ ตรวจสอบข้อมูลก่อนบันทึก'
        : error.code === 'P0002'
          ? 'ไม่พบบัญชีหรือวันที่ในกิจกรรม'
          : error.code === '23514'
            ? 'ช่วงเวลา จำนวน หรือพิกัดไม่ถูกต้อง'
            : error.message,
    );
  return data;
}
const message = (err: unknown) => (err instanceof Error ? err.message : 'เชื่อมต่อไม่ได้');
function useInterval(fn: () => void, delay: number) {
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(() => {
    const load = () => {
      if (!document.hidden) latest.current();
    };
    const id = setInterval(load, delay);
    document.addEventListener('visibilitychange', load);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', load);
    };
  }, [delay]);
}

export default function Meets({
  token,
  role,
  stop,
  shortcut, studentList,
  accounts = [],
  faculties = [],
}: {
  accounts?: ScannerAccount[];
  faculties?: ScannerTools['faculties'];
  shortcut?: string; studentList?:string;
  token: string;
  role: string;
  stop: () => void;
}) {
  const [ticket, showTicket] = useState('');
  const [trash, setTrash] = useState<RemovedMeet[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [events, setEvents] = useState<Meet[]>([]),
    [now, setTime] = useState(Date.now),
    [offset, setOffset] = useState(0),
    [id, select] = useState(''),
    [notice, tell] = useState(''),
    [error, fail] = useState('');
  const [add, create] = useState(false),
    [busy, wait] = useState(false);
  const rev = useRef(0),
    initial = useRef(true);
  const reload = useCallback(async () => {
    const n = ++rev.current;
    try {
      const r = await api(token, 'list');
      if (rev.current === n) {
        if (initial.current && role !== 'ADMIN') {
          const assigned = r.events.find((m: Meet) =>
            m.days.some(
              (b) =>
                b.scanner &&
                (scanOpen(b, ms(r.time), role === 'STAFF' || role === 'CLUB') ||
                  (b.day === local(r.time).slice(0, 10) && !closed(b, ms(r.time)))),
            ),
          );
          if (assigned && !['qr', 'codes'].includes(shortcut || '')) select(assigned.id);
        }
        initial.current = false;
        setEvents(r.events);
        setLoaded(true);
        setTrash(r.trash ?? []);
        setTime(ms(r.time));
        setOffset(ms(r.time) - Date.now());
        fail('');
      }
    } catch (err) {
      if (rev.current === n) fail(message(err));
    }
  }, [token, role, shortcut]);
  useEffect(() => {
    void reload();
    return () => {
      rev.current++;
    };
  }, [reload]);
  useInterval(reload, 30000);
  useEffect(() => {
    if (role !== 'STUDENT') return;
    window.addEventListener('field-meet-update', reload);
    window.addEventListener('online', reload);
    return () => {
      window.removeEventListener('field-meet-update', reload);
      window.removeEventListener('online', reload);
    };
  }, [role, reload]);
  useVisits(
    events.flatMap((e) =>
      e.days
        .filter((d) => d.mine)
        .map((d) => ({
          key: d.id,
          event: e.title + ' · ' + date(d.day),
          state: d.mine!.state,
          at: d.mine!.finished || d.mine!.arrived,
          ends: d.scan_end || d.ends,
          single: d.minutes[0] === -1,
          code: d.mine!.code,
        })),
    ),
    role === 'STUDENT' ? token : '',
  );
  const admin = role === 'ADMIN',
    event = events.find((e) => e.id === id);
  const assignDays: ScannerTools['assignDays'] = async (request) => {
    if (busy || !admin || !event || !supabase || sessionStorage.getItem('aru-session-token') !== token)
      throw Error('กรุณาตรวจสอบบัญชีแอดมินและกิจกรรมที่เลือก');
    wait(true);
    tell('');
    try {
      const { data, error } = await supabase.rpc('meet_assign_days', {
        p_token: token,
        p_event: event.id,
        ...request,
      });
      if (
        error ||
        !data ||
        data.added + data.kept + data.suspended !== request.p_days.length * request.p_accounts.length
      )
        throw Error(
          error?.code === 'P0001' ? error.message : 'ยังยืนยันผลไม่ได้ กรุณารีเฟรชเพื่อตรวจสอบสิทธิ์',
        );
      await reload();
      return data;
    } finally {
      wait(false);
    }
  };
  const assign: ScannerTools['assign'] = async (ids, settings, progress) => {
    const failed = new Map<string, string>();
    if (busy || !admin || !event) throw Error('กรุณาเลือกกิจกรรมก่อนมอบหมาย');
    wait(true);
    tell('');
    try {
      // The existing RPC validates and audits one assignment at a time. Refresh the list only once.
      for (const [i, sid] of ids.entries()) {
        if (sessionStorage.getItem('aru-session-token') !== token) {
          for (const rest of ids.slice(i)) failed.set(rest, 'เซสชันสิ้นสุดแล้ว');
          break;
        }
        try {
          await api(token, 'assign', { ...settings, event: event.id, sid });
        } catch (ex) {
          failed.set(sid, message(ex));
        }
        progress(i + 1);
      }
      await reload();
      return failed;
    } finally {
      wait(false);
    }
  };
  const run: Run = async (action, p = {}, onError) => {
    if (busy) return false;
    wait(true);
    tell('');
    try {
      // A draft gets its UUID from PostgreSQL. An empty string cannot be cast to uuid.
      const target = action === 'restore' ? String(p.event || '') : id;
      if (action !== 'create' && !target) throw Error('กรุณาเลือกกิจกรรมก่อนบันทึก');
      const { cover, ...payload } = p;
      const result = await api(token, action, action === 'create' ? payload : { ...p, event: target });
      let missingCover = false;
      if (action === 'create' && cover) {
        try {
          await api(token, 'page', { event: result.id, accepting: true, ...(cover as Params) });
        } catch {
          missingCover = true;
        }
      }
      await reload();
      if (action === 'trash' || action === 'restore') {
        select(action === 'restore' ? target : '');
        tell(
          action === 'restore'
            ? 'กู้คืนเป็นฉบับร่างแล้ว ตรวจสอบข้อมูลก่อนเผยแพร่อีกครั้ง'
            : 'ย้ายกิจกรรมไปถังขยะแล้ว กู้คืนได้จากถังขยะ',
        );
        return true;
      }
      if (action === 'create') {
        create(false);
        select(result.id);
      }
      tell(
        missingCover
          ? 'สร้างฉบับร่างแล้ว แต่บันทึกข้อมูลหน้าปกไม่ได้ กรุณาแก้ในแท็บลงทะเบียน'
          : action === 'create'
            ? 'บันทึกฉบับร่างแล้ว ตรวจสอบวันและเปิดเผยแพร่เมื่อพร้อม'
            : 'บันทึกเรียบร้อย',
      );
      return true;
    } catch (err) {
      (onError ?? tell)(message(err));
      if (action === 'book') await reload();
      return false;
    } finally {
      wait(false);
    }
  };
  if (!loaded && !error && ((admin && !shortcut) || (role === 'STUDENT' && shortcut !== 'home'))) {
    return <MeetLoading label="กำลังโหลดกิจกรรมหลายวันและกีฬา" />;
  }
  if (role === 'CLUB' && !error && !events.some((e) => e.days.some((d) => d.scanner))) {
    return (
      <section className="meet ep-meet-list mb-5" data-role={role}>
        <h2>
          <ScanLine size={20} /> งานสแกนของสโมสร
        </h2>
        {loaded ? (
          <p role="status">
            ยังไม่มีงานสแกนที่ได้รับมอบหมาย กรุณาแจ้งชื่อบัญชีให้แอดมินเพิ่มในวันที่ปฏิบัติงาน
          </p>
        ) : (
          <MeetLoading label="กำลังตรวจสอบงานที่ได้รับมอบหมาย" />
        )}
        {loaded && <button onClick={reload}>ตรวจสอบอีกครั้ง</button>}
      </section>
    );
  }
  if (admin && shortcut==='trash') return <section className="meet aru-paper">
    <h2>ถังขยะกิจกรรมหลายวันและกีฬา</h2>
    {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
    {!loaded&&!error?<MeetLoading label="กำลังตรวจถังขยะ"/>:!trash.length&&!error?<p>ไม่มีรายการในถังขยะ</p>:null}
    <fieldset disabled={busy}><MeetTrash items={trash} token={token} reload={reload} notify={tell} restore={record=>void run('restore',{event:record.id,title:record.title})}/></fieldset>
  </section>;
  if (role==='STAFF' && !error && loaded && !events.some(e=>e.days.some(d=>d.scanner)))return <p className="aru-paper">ยังไม่มีรอบหลายวันที่ได้รับมอบหมายให้สแกน</p>;
  if (
    (!events.length && !admin && !error) ||
    (role === 'STAFF' && !error && !events.some((e) => e.days.some((d) => d.scanner)))
  )
    return null;
  if (role === 'STUDENT' && (shortcut === 'qr' || shortcut === 'codes')) {
    const next =
      shortcut === 'qr'
        ? events
            .flatMap((e) =>
              e.days
                .filter((d) => d.mine?.state === 'BOOKED' && !d.closed && now < ms(d.scan_start || d.starts))
                .map((day) => ({ e, day })),
            )
            .sort((a, b) => ms(a.day.scan_start || a.day.starts) - ms(b.day.scan_start || b.day.starts))[0]
        : undefined;
    const list = events
      .flatMap((e) =>
        e.days
          .filter((d) =>
            shortcut === 'codes'
              ? Boolean(d.mine?.code || d.mine?.state === 'DONE')
              : !closed(d, now) &&
                now >= ms(d.scan_start || d.starts) &&
                ['BOOKED', 'IN'].includes(d.mine?.state || ''),
          )
          .map((day) => ({ e, day })),
      )
      .sort((a, b) =>
        shortcut === 'codes' ? b.day.day.localeCompare(a.day.day) : a.day.day.localeCompare(b.day.day),
      );
    const doneList =
      shortcut === 'qr'
        ? events
            .flatMap((e) =>
              e.days.filter((d) => d.mine?.state === 'DONE').map((day) => ({ e, day })),
            )
            .sort((a, b) => b.day.day.localeCompare(a.day.day))
        : [];
    return (
      <section
        id={shortcut === 'qr' ? 'sports-tickets' : undefined}
        data-live={shortcut === 'qr' && list.length > 0}
        className={
          shortcut === 'qr' && !list.length && !doneList.length && !error
            ? 'meet ep-empty-qr'
            : 'meet mb-5'
        }
      >
        <h2>
          <Trophy size={20} /> หลายวันและกีฬา
        </h2>
        {error && <p role="alert">{error}</p>}
        {!list.length && next && (
          <article>
            <h3>
              {next.e.title} · {date(next.day.day)}
            </h3>
            <Countdown
              offset={offset}
              refresh={reload}
              starts={next.day.scan_start || next.day.starts}
              ends={next.day.scan_end || next.day.ends}
            />
          </article>
        )}
        {!list.length && !next && !doneList.length && (
          <small>{shortcut === 'codes' ? 'ยังไม่มีรหัส' : 'ยังไม่มีรอบที่เปิดสแกน'}</small>
        )}
        {list.map(({ e, day }) => (
          <article key={day.id}>
            <h3>{e.title}</h3>
            <small>
              {date(day.day)} · {day.venue} · {status(day.mine!.state, day, now)}
            </small>
            {shortcut === 'codes' ? (
              <>
                {(day.mine!.finished || day.mine!.arrived) && (
                  <small>สแกนสำเร็จ {time(day.mine!.finished || day.mine!.arrived)}</small>
                )}
                {day.mine!.code ? (
                  <Code value={day.mine!.code} />
                ) : (
                  <small>
                    {day.mine!.limit_reached
                      ? 'รับสิทธิ์ครบจำนวนครั้งแล้ว'
                      : day.mine!.eligible
                        ? 'รอจัดสรร Passcode'
                        : 'ชั้นปีนี้ไม่มีสิทธิ์รับ Passcode'}
                  </small>
                )}
              </>
            ) : (
              <>
                <Countdown
                  offset={offset}
                  refresh={reload}
                  starts={day.scan_start || day.starts}
                  ends={day.scan_end || day.ends}
                />
                <button aria-expanded={id === day.id} onClick={() => select(id === day.id ? '' : day.id)}>
                  <ScanLine size={17} />
                  {id === day.id ? 'ปิดบัตร' : 'เปิด QR'}
                </button>
                {id === day.id && (
                  <Card
                    title={e.title}
                    key={day.mine!.state}
                    round={day.day}
                    token={token}
                    event={e.id}
                    day={day.id}
                    reload={reload}
                  />
                )}
              </>
            )}
          </article>
        ))}
        {shortcut === 'qr' && doneList.length > 0 && (
          <div className="ep-done-list">
            <h3>
              <CheckCircle2 size={18} /> สแกนสำเร็จแล้ว ({doneList.length} วัน)
            </h3>
            {doneList.map(({ e, day }) => (
              <DoneDayRow key={day.id} title={e.title} day={day} />
            ))}
          </div>
        )}
      </section>
    );
  }
  return (
    <section className="meet ep-meet-list mb-5" data-role={role}>
      <header>
        <div>
          <h2>
            <Trophy size={20} />{' '}
            <span className="ep-meet-label">
              <span className="ep-meet-prefix">กิจกรรม</span>หลายวันและกีฬา
            </span>
            {admin && (
              <span className="ep-list-label">
                {add ? 'เพิ่มกิจกรรม' : 'รายการกิจกรรม (' + events.length + ')'}
              </span>
            )}
          </h2>
          <small>เวลาไทย · ข้อมูลอัปเดตทุก 30 วินาที</small>
        </div>
        {admin && shortcut!=='report' && (
          <button
            disabled={busy}
            onClick={() => {
              create(!add);
              tell('');
              select('');
            }}
          >
            {add ? 'ยกเลิก' : '+ สร้างกิจกรรม'}
          </button>
        )}
      </header>
      {error && (
        <p role="alert">
          {error} <button onClick={reload}>ลองใหม่</button>
        </p>
      )}
      {notice && (
        <div role="status" className="notice">
          <span>{notice}</span>
          <button onClick={() => tell('')}>ปิด</button>
        </div>
      )}
      {busy && <LoadingMark overlay label="กำลังบันทึกข้อมูล" />}
      {admin&&!events.length&&!add&&loaded&&<p className="aru-note">ยังไม่มีกิจกรรมหลายวันหรือกีฬา</p>}
      <fieldset disabled={busy}>
        {admin && !add && shortcut!=='report' && trash.length>0 && (
          <MeetTrash
            items={trash}
            token={token}
            reload={reload}
            notify={tell}
            restore={(record) => void run('restore', { event: record.id, title: record.title })}
          />
        )}
        {add && <Editor token={token} run={run} />}
        {!add &&
          events.filter(e=>{
            if(role!=='STUDENT')return true;
            if(shortcut==='home')return e.days.some(d=>d.scanner||d.mine&&d.mine.state!=='CANCEL'||e.accepting!==false&&!d.closed&&ms(d.opens)<=now&&now<ms(d.closes));
            if(studentList==='ลงทะเบียนแล้ว')return e.days.some(d=>d.mine&&!['CANCEL','DONE'].includes(d.mine.state));
            if(studentList==='เข้าร่วมแล้ว')return e.days.some(d=>d.mine?.state==='DONE');
            return !studentList||e.accepting!==false&&e.days.some(d=>!d.closed&&ms(d.opens)<=now&&now<ms(d.closes));
          })
            .sort(
              (a, b) =>
                Number(
                  b.days.some(
                    (d) =>
                      d.mine &&
                      d.mine.state !== 'CANCEL' &&
                      !closed(d, now) &&
                      (scanOpen(d, now) || d.day === local(now).slice(0, 10)),
                  ),
                ) -
                Number(
                  a.days.some(
                    (d) =>
                      d.mine &&
                      d.mine.state !== 'CANCEL' &&
                      !closed(d, now) &&
                      (scanOpen(d, now) || d.day === local(now).slice(0, 10)),
                  ),
                ),
            )
            .map((e) => {
              const assigned = e.days.some((d) => d.scanner),
                today = e.days.find((d) => d.day === local(now).slice(0, 10));
              if ((role === 'STAFF' || role === 'CLUB') && !assigned) return null;
              const mine = e.days.filter((d) => d.mine && d.mine.state !== 'CANCEL');
              const tickets = mine.filter(
                (b) => scanOpen(b, now) && ['BOOKED', 'IN'].includes(b.mine!.state),
              );
              const doneDays = mine
                .filter((b) => b.mine?.state === 'DONE')
                .sort((a, b) => b.day.localeCompare(a.day));
              return (
                <div key={e.id} className="meet-item">
                  <button
                    className="meet-title"
                    aria-expanded={e.id === id}
                    onClick={() => {
                      stop();
                      showTicket('');
                      select(id === e.id ? '' : e.id);
                      tell('');
                    }}
                  >
                    <span
                      className="ep-cover"
                      aria-hidden
                      style={{ backgroundImage: bannerBackground(e.banner) || 'url(/event-track.svg)' }}
                    />
                    <span className="flex-1 min-w-0">
                      {e.title} {!e.published && ' · ฉบับร่าง'}
                      <small>
                        {e.days.length > 0 && date(e.days[0].day)} · {e.days.length} วัน{' '}
                        {assigned && !admin && (
                          <span className="ep-scanner-role" data-club={clubScanner(role)}>
                            {clubScanner(role) ? 'ผู้สแกนสโมสร' : 'สตาฟส่วนกลาง'}
                          </span>
                        )}
                        {role === 'STUDENT' && ' · เลือก ' + mine.length + ' วัน'}
                        {role === 'STUDENT' && mine.some((b) => b.mine?.state === 'DONE') && (
                          <span> · สำเร็จ {mine.filter((b) => b.mine?.state === 'DONE').length} วัน</span>
                        )}
                      </small>
                    </span>
                    <ChevronRight size={20} />
                  </button>
                  {role === 'STUDENT' &&
                    mine.map((b) => {
                      const r = b.mine!;
                      const due = ms(b.edits) - now;
                      if (closed(b, now)) return null;
                      const alerts = [
                        r.state === 'BOOKED' && b === today
                          ? 'วันนี้มีนัด · ' + b.venue
                          : r.state === 'BOOKED' &&
                              ms(b.scan_start || b.starts) > now &&
                              ms(b.scan_start || b.starts) - now < 86400000
                            ? 'ใกล้ถึงวันเข้าร่วม'
                            : '',
                        ms(b.updated) > ms(r.stamp) ? 'กำหนดการมีการเปลี่ยนแปลง ตรวจสอบเวลาอีกครั้ง' : '',
                        due > 0 && due < 86400000 ? 'แก้ไขได้ถึง ' + time(b.edits) : '',
                        r.state === 'IN' ? 'ปิดสแกนออก ' + time(b.scan_end || b.ends) : '',
                      ].filter(Boolean);
                      return alerts.length ? (
                        <p key={b.id} className="rounded-lg bg-amber-50 p-2">
                          {date(b.day)} · {alerts.join(' · ')}
                        </p>
                      ) : null;
                    })}
                  {role === 'STUDENT' &&
                    tickets.map((b) => (
                      <div key={b.id}>
                        <button
                          className="w-full mt-2"
                          aria-expanded={ticket === b.id}
                          onClick={() => {
                            select('');
                            showTicket(ticket === b.id ? '' : b.id);
                            tell('');
                          }}
                        >
                          <ScanLine size={18} />
                          {ticket === b.id
                            ? 'ปิดบัตร'
                            : tickets.length === 1 && b === today
                              ? 'เปิด QR วันนี้'
                              : 'เปิด QR รอบ ' + date(b.day)}
                        </button>
                        {ticket === b.id && (
                          <Card
                            key={b.mine!.state}
                            title={e.title}
                            round={b.day}
                            token={token}
                            event={e.id}
                            day={b.id}
                            reload={reload}
                          />
                        )}
                      </div>
                    ))}
                  {role === 'STUDENT' && doneDays.length > 0 && (
                    <div className="ep-done-list">
                      <h3>
                        <CheckCircle2 size={17} /> สแกนสำเร็จแล้ว ({doneDays.length} วัน)
                      </h3>
                      {doneDays.map((b) => (
                        <DoneDayRow key={b.id} day={b} />
                      ))}
                    </div>
                  )}
                  {today?.mine?.code && today.mine.state !== 'DONE' && <Code value={today.mine.code} />}
                  {role === 'STUDENT' && mine.some((d) => d.mine?.state === 'IN' && !closed(d, now)) && (
                    <p>อย่าลืมสแกนออกก่อนปิดรอบ</p>
                  )}
                  {event?.id === e.id && (
                    <Workspace
                      reports={shortcut==='report'}
                      accounts={accounts}
                      faculties={faculties}
                      assignDays={assignDays}
                      assign={assign}
                      token={token}
                      event={event}
                      role={role}
                      run={run}
                      now={now}
                      offset={offset}
                      reload={reload}
                    />
                  )}
                </div>
              );
            })}
      </fieldset>
    </section>
  );
}

function Workspace(props: Props & ScannerTools & {reports?:boolean}) {
  const { event: e, role, now } = props;
  const allowed = e.days.filter((d) => d.scanner);
  const [tab, show] = useState(role === 'ADMIN' ? 'admin' : allowed.length ? 'scan' : 'join');
  const extended = role === 'STAFF' || role === 'CLUB';
  const openDays = allowed.filter((d) => scanOpen(d, now, extended));
  const today = local(now).slice(0, 10);
  const preferred =
    openDays.find((d) => d.day === today) ||
    openDays[0] ||
    allowed.find((d) => d.day === today) ||
    allowed[0];
  // Keep the selected round stable if another one opens while the camera is running.
  const [chosen, choose] = useState(() => preferred?.id || '');
  const day = allowed.find((d) => d.id === chosen) || preferred;
  return (
    <>
      <nav
        hidden={props.reports || role === 'ADMIN' && !day}
        className={role === 'STUDENT' && day ? 'ep-club-tabs' : undefined}
      >
        {role === 'ADMIN' && (
          <button aria-pressed={tab === 'admin'} onClick={() => show('admin')}>
            จัดการ / รายงาน
          </button>
        )}
        {role === 'STUDENT' && (
          <button aria-pressed={tab === 'join'} onClick={() => show('join')}>
            {day ? 'นักศึกษา · วันของฉัน' : 'วันเข้าร่วมของฉัน'}
          </button>
        )}
        {!!day && (
          <button aria-pressed={tab === 'scan'} onClick={() => show('scan')}>
            <ScanLine size={17} /> {role === 'STUDENT' ? 'สโมสร · สแกน' : 'เครื่องสแกน'}
          </button>
        )}
      </nav>
      {role === 'STUDENT' && tab === 'join' && <Booking {...props} />}
      {tab === 'scan' &&
        (day ? (
          <>
            {openDays.length > 1 && (
              <small className="notice">
                เปิดสแกนอยู่ {openDays.length} รอบ เลือกวันให้ตรงกับวันที่บน QR
              </small>
            )}
            <select aria-label="วันที่สแกน" value={day.id} onChange={(ev) => choose(ev.target.value)}>
              {allowed.map((d) => (
                <option key={d.id} value={d.id}>
                  {date(d.day)} · {d.venue}
                  {scanOpen(d, now, extended) ? ' · เปิดสแกน' : ''}
                </option>
              ))}
            </select>
            <Scanner key={day.id} {...props} d={day} />
          </>
        ) : (
          <p>ไม่มีสิทธิ์สแกน</p>
        ))}
      {role === 'ADMIN' && tab === 'admin' && <Admin {...props} />}
    </>
  );
}
function DoneDayRow({ day, title }: { day: Day; title?: string }) {
  const entry = day.mine!;
  const stamp = entry.finished || entry.arrived;
  return (
    <div className="ep-done-day">
      <div className="ep-done-head">
        <CheckCircle2 size={16} />
        <strong>
          {title ? `${title} · ` : ''}
          {date(day.day)}
        </strong>
      </div>
      <small>
        {day.venue}
        {stamp ? ` · สแกนสำเร็จ ${time(stamp)}` : ''}
      </small>
      {entry.code ? (
        <Code value={entry.code} />
      ) : (
        <small>
          {entry.limit_reached
            ? 'รับสิทธิ์ครบจำนวนครั้งแล้ว'
            : entry.eligible
              ? 'รอจัดสรร Passcode'
              : 'ชั้นปีนี้ไม่มีสิทธิ์รับ Passcode'}
        </small>
      )}
    </div>
  );
}
function Code({ value }: { value: string }) {
  const [result, set] = useState('คัดลอก');
  return (
    <p className="code">
      Passcode <strong>{value}</strong>{' '}
      <button
        onClick={() =>
          navigator.clipboard
            .writeText(value)
            .then(() => set('คัดลอกแล้ว'))
            .catch(() => set('เลือกข้อความเพื่อคัดลอก'))
        }
      >
        {result}
      </button>
    </p>
  );
}
export function Booking({
  event: e,
  token,
  run,
  now,
  offset,
  reload,
  guest,
  login,
  preview,
}: Omit<Props, 'event'> & {
  event?: Meet;
  guest?: React.ComponentProps<typeof DayPicker>['event'];
  login?: () => void;
  preview?: boolean;
}) {
  const [active, open] = useState('');
  const done = e?.days.filter((d) => d.mine?.state === 'DONE') || [];
  return (
    <>
      <DayPicker
        event={e || guest!}
        signed={!!e}
        now={now}
        preview={preview}
        login={login}
        save={(rows) => run('book', { rows })}
        extra={(day) => {
          const d = e?.days.find((b) => b.day === day.day);
          if (!d || !e) return null;
          const r = d.mine;
          const scan =
            !closed(d, now) && now >= ms(d.scan_start || d.starts) && r && ['BOOKED', 'IN'].includes(r.state);
          return (
            <>
              <small>
                {d.hours} ชม. · Passcode · {describeYears(d.years)}
                {r?.state!=='DONE'&&typeof d.year_allowed==='boolean'&&<span> · {(r?.eligible??d.year_allowed)?'ชั้นปีของคุณมีสิทธิ์':'ชั้นปีของคุณไม่ได้รับรหัส'}</span>}
              </small>
              {r && <b className="ep-badge">{status(r.state, d, now)}</b>}
              {r && ['BOOKED', 'IN', 'DONE'].includes(r.state) && (
                <DayProgress entry={r} single={d.minutes[0] === -1} ended={closed(d, now)} />
              )}
              {r?.state === 'DONE' && (r.finished || r.arrived) && (
                <small>สแกนสำเร็จ {time(r.finished || r.arrived)}</small>
              )}
              {r?.code ? (
                <Code value={r.code} />
              ) : (
                r?.state === 'DONE' && (
                  <p>{r.limit_reached ? 'รับสิทธิ์ครบจำนวนครั้งแล้ว' : r.eligible ? 'รอจัดสรร Passcode' : 'ชั้นปีนี้ไม่มีสิทธิ์รับ Passcode'}</p>
                )
              )}
              {r && ['BOOKED', 'IN'].includes(r.state) && (
                <Countdown
                  offset={offset}
                  refresh={reload}
                  starts={d.scan_start || d.starts}
                  ends={d.scan_end || d.ends}
                  closed={d.closed}
                />
              )}
              {scan && (
                <button className="w-full my-2" onClick={() => open(active === d.id ? '' : d.id)}>
                  <ScanLine size={18} />
                  {active === d.id
                    ? 'ปิดบัตร'
                    : 'เปิด QR ' +
                      (r.state === 'IN' ? 'สแกนออก' : d.minutes[0] === -1 ? 'ยืนยันเข้าร่วม' : 'สแกนเข้า')}
                </button>
              )}
              {scan && active === d.id && (
                <Card
                  title={e.title}
                  round={d.day}
                  key={r.state}
                  token={token}
                  event={e.id}
                  day={d.id}
                  reload={reload}
                />
              )}
              {e.daily_feedback && r?.state === 'DONE' && <Rate key={d.id} d={d} run={run} />}
            </>
          );
        }}
      />
      {e && !e.daily_feedback && !!done.length && e.days.every((d) => closed(d, now)) && (
        <Rate d={done[0]} run={run} />
      )}
    </>
  );
}

function Rate({ d, run }: { d: Day; run: Run }) {
  return (
    <details>
      <summary>{d.rated ? 'แก้ไขผลประเมิน' : 'ประเมินความพึงพอใจ'}</summary>
      <form
        onSubmit={(ev) => {
          ev.preventDefault();
          void run('rate', { day: d.id, ...Object.fromEntries(new FormData(ev.currentTarget)) });
        }}
      >
        <label>
          คะแนน 1 น้อยที่สุด ถึง 5 มากที่สุด
          <select name="score">
            {[5, 4, 3, 2, 1].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <textarea aria-label="ข้อเสนอแนะ" name="note" maxLength={500} placeholder="ข้อเสนอแนะ" />
        <button>ส่งผลประเมิน</button>
      </form>
    </details>
  );
}
function DayProgress({ entry, single, ended }: { entry: Entry; single: boolean; ended: boolean }) {
  const done = entry.state === 'DONE',
    arrived = done || entry.state === 'IN';
  const steps: [string, boolean][] = [
    ['ลงทะเบียน', true],
    [single ? 'ยืนยันเข้าร่วม' : 'สแกนเข้า', arrived],
  ];
  if (!single) steps.push([ended && !done && arrived ? 'ไม่สแกนออก' : 'สแกนออก', done]);
  if (entry.eligible && (!ended || done)) steps.push(['รับรหัส', !!entry.code]);
  return (
    <ol className="ep-timeline">
      {steps.map(([label, ok]) => (
        <li key={label} data-done={ok}>
          {ok ? <CheckCircle2 size={17} /> : <Clock3 size={17} />} {label}
        </li>
      ))}
    </ol>
  );
}
function Card({
  round,
  title,
  token,
  event,
  day,
  reload,
}: {
  round: string;
  title: string;
  token: string;
  event: string;
  day: string;
  reload: () => void;
}) {
  const gps = useLocationAccess(),
    [qr, set] = useState(''),
    [err, fail] = useState('');
  useEffect(() => {
    let live = true;
    let generation = 0;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      clearTimeout(timer);
      const n = ++generation;
      if (document.hidden) {
        set('');
        return;
      }
      let delay = 14000;
      try {
        const res = await api(token, 'qr', { event, day, fix: gps.read(), device: getDeviceSecret() });
        if (live && generation === n) {
          if (res.hold_ms > 0) delay = Math.min(30000, Number(res.hold_ms)) + 100;
          set(res.ticket);
          fail('');
          reload();
        }
      } catch (e) {
        if (live && generation === n) {
          fail(message(e));
          set('');
          reload();
        }
      } finally {
        if (live && generation === n)
          timer = setTimeout(() => {
            if (delay !== 14000) set('');
            void load();
          }, delay);
      }
    };
    void load();
    document.addEventListener('visibilitychange', load);
    return () => {
      live = false;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', load);
    };
  }, [token, event, day, gps.ready, gps.read, reload]);
  return (
    <div className="ep-meet-ticket">
      <QrPresentation title={title} round={date(round)}>
        {qr ? (
          <TicketFrame>
            <QRCodeCanvas
              value={'ARUM:' + qr}
              size={448}
              marginSize={4}
              style={{ width: 224, height: 224 }}
              level="M"
              aria-label="QR กิจกรรมประจำวัน"
            />
          </TicketFrame>
        ) : err ? (
          <p role="alert">{err}</p>
        ) : (
          <TicketLoading label="กำลังโหลด QR" />
        )}
      </QrPresentation>
      {!err && <small className="text-center">QR เปลี่ยนอัตโนมัติ</small>}
      <LocationAccess compact gps={gps} />
    </div>
  );
}
function Scanner({ token, event, d, now, role }: Props & { d: Day }) {
  const gps = useLocationAccess(),
    cam = useRef<Html5Qrcode | null>(null),
    busy = useRef(false),
    last = useRef({ value: '', at: 0 });
  const [front, face] = useState(false);
  const [on, toggle] = useState(false);
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<{ kind: ScanKind; title: string }>();
  const [issue, setIssue] = useState('');
  const [records, history] = useState<{
    total: number;
    items: { action: string; at: string; detail: string; student: string; alert: string }[];
  }>({ total: 0, items: [] });
  const load = useCallback(
    () =>
      api(token, 'history', { event: event.id, day: d.id })
        .then((data) => {
          history(data);
          setIssue('');
        })
        .catch(() => setIssue('โหลดประวัติการสแกนไม่ได้')),
    [token, d.id, event.id],
  );
  useEffect(() => {
    void load();
  }, [load]);
  const scan = async (value: string) => {
    if (
      busy.current ||
      document.querySelector('dialog:modal') ||
      (last.current.value === value && Date.now() - last.current.at < 2500)
    )
      return;
    last.current = { value, at: Date.now() };
    busy.current = true;
    setChecking(true);
    setResult(undefined);
    try {
      if (!/^ARUM:[a-f0-9-]{36}$/i.test(value)) throw Error('โปรดใช้ QR ของกิจกรรมหลายวัน');
      const send = (reason?: string) =>
        api(token, 'scan', { event: event.id, day: d.id, ticket: value.slice(5), fix: gps.read(), reason });
      let res = await send();
      if (res.confirm) {
        const details =
          (res.identity ? res.identity + '\n' : '') +
          res.confirm +
          (res.distance != null && !res.confirm.includes('เมตร')
            ? ' · ห่างจากจุดสแกน ' + res.distance + ' เมตร'
            : '');
        let reason: string | null;
        if (role === 'CLUB') {
          // The server already logs the GPS failure. Only attest after an explicit card check.
          if (!res.identity) throw Error('ไม่พบข้อมูลบนบัตร กรุณาสแกนใหม่');
          const checked = await confirmAction(
            details + '\nตรวจชื่อและรหัสกับบัตรนักศึกษาตัวจริง หากตรงกันให้กดยืนยัน',
            { title: 'ตรวจบัตรนักศึกษา', accept: 'ตรวจบัตรแล้ว ยืนยัน' },
          );
          last.current = { value, at: Date.now() };
          if (!checked) throw Error('ยกเลิกการสแกน');
          reason = 'ตรวจบัตรนักศึกษาตัวจริงแล้ว ชื่อและรหัสตรงกับบัญชี';
        } else {
          reason = await askText(details + '\nตรวจบัตรนักศึกษาตัวจริงก่อนยืนยัน', {
            title: 'ตรวจสอบตำแหน่งก่อนสแกน',
            accept: 'ยืนยันการสแกน',
            field: {
              label: 'เหตุผลที่ยืนยัน',
              strictMin: true,
              min: 4,
              max: 200,
              placeholder: 'เช่น ตรวจบัตรแล้ว สัญญาณ GPS คลาดเคลื่อน',
            },
          });
          if (!reason || reason.trim().length < 4) throw Error('ไม่ได้ยืนยัน');
        }
        res = await send(reason);
      }
      if (!res || (!res.error && !res.duplicate && !res.confirm && !['IN', 'DONE'].includes(res.state)))
        throw Error('ยังไม่ได้รับการยืนยันจากเซิร์ฟเวอร์ ตรวจประวัติก่อนสแกนซ้ำ');
      if (res.duplicate) {
        setResult({ kind: 'duplicate', title: res.error || 'รหัสนี้ถูกสแกนแล้ว' });
        soundEngine.playDuplicate();
      } else if (res.error || res.confirm) throw Error(res.error || res.confirm);
      else {
        setResult({
          kind: res.state === 'DONE' ? (res.single ? 'done' : 'checkout') : 'success',
          title: [res.message, res.alert].filter(Boolean).join(' · '),
        });
        if (res.state === 'DONE') soundEngine.playCheckOutSuccess();
        else soundEngine.playCheckInSuccess();
      }
    } catch (e) {
      setResult({
        kind: 'error',
        title: /fetch|network|timeout|abort|ติดต่อระบบไม่ได้/i.test(message(e))
          ? 'ยังไม่ได้รับการยืนยันจากเซิร์ฟเวอร์ ตรวจประวัติก่อนสแกนซ้ำ'
          : message(e),
      });
      soundEngine.playError();
    } finally {
      setChecking(false);
      busy.current = false;
      void load();
    }
  };
  useEffect(() => {
    if (!on) return;
    let alive = true;
    const start = async () => {
      const { Html5Qrcode } = await import('html5-qrcode');
      if (!alive) return;
      const reader = new Html5Qrcode('meet-camera');
      cam.current = reader;
      await reader.start(
        { facingMode: front ? 'user' : 'environment' },
        { fps: 8 },
        (v) => {
          if (alive) void scan(v);
        },
        () => {},
      );
      if (!alive) await reader.stop();
    };
    void start().catch(() => {
      if (alive) {
        toggle(false);
        setIssue('เปิดกล้องไม่ได้ ตรวจสอบสิทธิ์กล้อง');
      }
    });
    return () => {
      alive = false;
      const c = cam.current;
      cam.current = null;
      if (c?.isScanning) void c.stop().catch(() => {});
    };
  }, [on, front]);
  const extended = role === 'CLUB' || role === 'STAFF';
  const starts = (extended && d.scan_start) || d.starts;
  const ends = (extended && d.scan_end) || d.ends;
  const unavailable = d.closed || now >= ms(ends) || now < ms(starts);
  useEffect(() => {
    if (unavailable) toggle(false);
  }, [unavailable]);
  return (
    <article>
      <h3>
        {clubScanner(role) ? 'สโมสรนักศึกษา · สแกนเท่านั้น' : 'สตาฟส่วนกลาง'} · {d.venue}
      </h3>
      <p>
        {time(starts)} – {time(ends)}
        {(ms(starts) !== ms(d.starts) || ms(ends) !== ms(d.ends)) && (
          <small>รอบวันที่ {date(d.day)} · แอดมินขยายเวลาสแกนสำหรับกลุ่มของคุณแล้ว</small>
        )}
      </p>
      <LocationAccess gps={gps} />
      {role === 'CLUB' && <small>หาก GPS ไม่ผ่าน ให้ตรวจบัตรตัวจริงแล้วกดยืนยัน ระบบบันทึกเหตุผลให้</small>}
      <Station
        token={token}
        eventId={event.id}
        day={d.id}
        title={event.title + ' · ' + date(d.day)}
        active={on}
        gps={gps.ready}
        change={result}
      >
        <div className="ep-camera ep-meet-camera" data-on={on}>
          <div
            id="meet-camera"
            className="relative z-[1] mx-auto w-full max-w-md overflow-hidden rounded-xl"
          />
          <Viewfinder active={on} checking={checking} />
          <ScanFlash signal={result ?? null} kind={result?.kind} title={result?.title} />
        </div>
        <button
          disabled={unavailable}
          onClick={() => {
            soundEngine.unlockAudio();
            setIssue('');
            toggle(!on);
          }}
        >
          <Camera size={18} />
          {unavailable ? 'นอกเวลาสแกน' : on ? 'หยุดกล้อง' : 'เปิดกล้องสแกน'}
        </button>
        {on && (
          <CameraTools
            key={String(front)}
            reader="meet-camera"
            swap={async () => {
              const reader = cam.current;
              if (!reader?.isScanning) return;
              try {
                await reader.stop();
                face(!front);
              } catch {
                setIssue('สลับกล้องไม่ได้');
              }
            }}
          />
        )}
        {result && <ScanReceipt kind={result.kind} title={result.title}
          detail={['success','checkout','done'].includes(result.kind) ? 'บันทึกแล้ว · '+event.title+' · '+date(d.day) : undefined} />}
        {issue && <p role="alert">{issue}</p>}
      </Station>
      <small>ผลสแกนล่าสุดในรอบนี้ · สูงสุด 50 ครั้ง</small>
      <ScanCounts
        kinds={records.items.map((x) =>
          x.action === 'FAIL' ? (x.detail === 'สแกนซ้ำ' ? 'duplicate' : 'error') : 'ok',
        )}
      />
      <details>
        <summary>สแกนสำเร็จ {records.total} ครั้ง · ประวัติของฉัน</summary>
        {records.items.map((r, i) => (
          <p key={i}>
            {time(r.at)} · {r.student} {r.detail} {r.alert}
          </p>
        ))}
      </details>
    </article>
  );
}

function Editor({ run, event, d, token }: { token?: string; run: Run; event?: Meet; d?: Day }) {
  const [err, fail] = useState('');
  const today = local(Date.now()).slice(0, 10);
  const [step, move] = useState(0);
  const [review, summarize] = useState<Record<string, FormDataEntryValue>>({});
  const defaults=useNewYears(event?undefined:token);
  const steps = ['ข้อมูล', 'วันเวลา', 'จำนวนรับ', 'เงื่อนไข', 'ตรวจสอบ'];
  const formRef = useRef<HTMLFormElement>(null);
  const advance = (form: HTMLFormElement) => {
    for (const input of form.querySelectorAll<HTMLInputElement>(':scope > section:not([hidden]) input')) {
      if (!input.reportValidity()) return;
    }
    const values = Object.fromEntries(new FormData(form));
    const banner = String(values.banner || '').trim();
    const problem = bannerWarning(banner);
    if (step === 0 && (problem || (banner && !banner.startsWith('https://'))))
      return fail(problem || 'ใช้ลิงก์ HTTPS สำหรับรูปปก');
    if (step === 1) {
      const { day, last, opens, closes, edits, starts, ends } = values;
      if (day > last || ms(String(last)) - ms(String(day)) > 89 * 86400000)
        return fail('เลือกช่วงระหว่าง 1–90 วัน');
      if (opens >= edits || edits > closes || closes > day + 'T' + ends || starts >= ends)
        return fail('ตรวจเวลารับสมัครและแก้ไข ต้องปิดรับไม่เกินเวลาสิ้นสุดของวันแรก');
    }
    if(step===3&&!defaults.value)return fail(defaults.error||'กรุณารอการโหลดสิทธิ์');
    summarize(values);
    fail('');
    move(step + 1);
    form.scrollIntoView({ block: 'start' });
  };
  const field = (
    name: string,
    label: string,
    value: string | number = '',
    type = 'text',
    required = true,
  ) => (
    <label>
      {label}
      <input
        name={name}
        defaultValue={value}
        type={type}
        required={required}
        step={type === 'number' ? 'any' : undefined}
      />
    </label>
  );
  const flag = (name: string, label: string, checked = false) => (
    <label>
      <input type="checkbox" name={name} defaultChecked={checked} />
      {label}
    </label>
  );
  const save = async (form: HTMLFormElement) => {
    try {
      const data = new FormData(form),
        str = (k: string) => String(data.get(k) || '').trim(),
        num = (k: string) => Number(str(k)),
        has = (k: string) => data.has(k);
      if(!event&&!defaults.value)throw Error('ยังไม่ได้กำหนดสิทธิ์');
      const start = d?.day || str('day'),
        last = d?.day || str('last'),
        days: Params[] = [];
      if (start > last || ms(last) - ms(start) > 89 * 86400000) throw Error('เลือกช่วงระหว่าง 1–90 วัน');
      for (let i = ms(start); i <= ms(last); i += 86400000) {
        const day = new Date(i).toISOString().slice(0, 10);
        const settings = {
          day,
          venue: str('venue'),
          sports: [],
          hours: num('hours'),
          radius: num('radius'),
          years: d?.years ?? defaults.value ?? [],
          starts: iso(day + 'T' + str('starts')),
          ends: iso(day + 'T' + str('ends')),
          opens: iso(str('opens')),
          closes: iso(str('closes')),
          edits: iso(str('edits')),
          // Keep the two-slot RPC format for clients running the previous release.
          cap: [num('cap0'), 0],
          minutes: [num('min0'), 0],
          overflow: [has('over0'), false],
          split: false,
          waitlist: has('waitlist'),
          closed: has('closed'),
          lat: str('lat') ? num('lat') : null,
          lon: str('lon') ? num('lon') : null,
          fence: num('fence') || null,
          threshold: num('threshold'),
        };
        if (
          settings.closes <= settings.opens ||
          settings.edits > settings.closes ||
          settings.edits <= settings.opens ||
          settings.ends <= settings.starts ||
          settings.closes > settings.ends
        )
          throw Error('ตรวจสอบเวลาเปิด ปิด และกำหนดแก้ไข ต้องปิดรับก่อนจบรอบ');
        if (settings.years.some((y) => !Number.isInteger(y) || y < 1 || y > 8))
          throw Error('ระบุชั้นปี 1–8 คั่นด้วยจุลภาค');
        days.push(settings);
      }
      if (event) {
        if (d && !d.closed && has('closed') && token) {
          const totals = await fetchBoard({ token, eventId: event.id, day: d.id }).catch(() => undefined);
          const details = totals?.series
            ? [
                'เข้าร่วมสะสม ' + totals.entered + ' คน · จบแล้ว ' + totals.complete + ' คน',
                'รหัสซ้ำ '+totals.duplicates+' · จับคู่ผิด '+totals.mismatch,
                'ยังไม่สแกนออก ' + totals.remaining + ' คน',
                'รหัสยังไม่แจก ' + totals.free + ' รหัส · รอรหัส ' + totals.missing + ' คน',
              ].join('\n')
            : 'โหลดสรุปไม่ได้ กรุณาตรวจสอบยอดก่อนยืนยัน';
          if (
            !(await confirmAction(details + '\nเมื่อปิดรอบจะสแกนเพิ่มไม่ได้', {
              title: 'ปิดรอบ ' + date(d.day) + '?',
              accept: 'ปิดรอบ',
            }))
          )
            return;
        }
        if (has('copy')) {
          if (
            !(await confirmAction('คัดลอกเงื่อนไขไปทุกวัน? เวลาเปิดและปิดสแกนจะอิงวันที่ของแต่ละรอบ', {
              title: 'คัดลอกเงื่อนไข',
              accept: 'ใช้ทุกวัน',
            }))
          )
            return;
          const all = event.days.map((b) => ({
            ...days[0],
            day: b.day,
            starts: iso(b.day + 'T' + str('starts')),
            ends: iso(b.day + 'T' + str('ends')),
            closed: b.id === d?.id ? has('closed') : b.closed,
          }));
          await run('settings', { published: event.published, days: all, reason: str('reason') });
        } else await run('settings', { published: event.published, days, reason: str('reason') });
      } else
        await run('create', {
          cover:
            str('banner') || str('description')
              ? { banner: str('banner'), description: str('description') }
              : undefined,
          title: str('title'),
          max: num('max'),
          sports: false,
          competition: str('kind')==='sports',
          daily: has('daily'),
          days,
        });
      fail('');
    } catch (e) {
      fail(message(e));
    }
  };
  return (
    <form
      noValidate={!event && step < 4}
      className="ep-wizard"
      ref={formRef}
      onSubmit={(ev) => {
        ev.preventDefault();
        if (!event && step < 4) advance(ev.currentTarget);
        else void save(ev.currentTarget);
      }}
    >
      <h3>{event ? 'ตั้งค่ารอบ ' + (d ? date(d.day) : 'ใหม่') : 'สร้างกิจกรรมหลายวัน'}</h3>
      {!event && (
        <div className="ep-steps">
          {steps.map((label, i) => (
            <button
              key={label}
              type="button"
              disabled={i > step}
              aria-current={step === i ? 'step' : undefined}
              onClick={() => {
                move(i);
                fail('');
              }}
            >
              <b>{i < step ? '✓' : i + 1}</b>
              {label}
            </button>
          ))}
        </div>
      )}
      <section hidden={!event && step !== 0}>
        <div className="fields">
          {!event && (
            <>
              {field('title', 'ชื่อกิจกรรม')}
              <label>รูปแบบ<select name="kind"><option value="multi">หลายวัน</option><option value="sports">กีฬา · พร้อมตารางแข่ง</option></select></label>
              {field('max', 'เลือกได้สูงสุด (วัน)', 5, 'number')}
              {flag('daily', 'ประเมินรายวัน (ปิดเพื่อประเมินครั้งเดียว)')}
            </>
          )}
          {field('venue', 'สถานที่', d?.venue)}
        </div>
        {!event && (
          <>
            <label>
              รายละเอียดกิจกรรม
              <textarea name="description" maxLength={2000} />
            </label>
            <label>
              รูปปก (ลิงก์ HTTPS ถ้ามี)
              <input name="banner" type="url" maxLength={2048} />
            </label>
          </>
        )}
      </section>
      <section hidden={!event && step !== 1}>
        <small>เวลาไทย · วันเปิดรับต้องมาก่อนกำหนดแก้ไขและปิดรับ</small>
        <div className="fields">
          {!d && (
            <>
              {field('day', 'ตั้งแต่วันที่', today, 'date')}
              {field('last', 'ถึงวันที่', today, 'date')}
            </>
          )}
          {field('opens', 'เปิดลงทะเบียน', local(d?.opens || Date.now()), 'datetime-local')}
          {field('closes', 'ปิดลงทะเบียน', d ? local(d.closes) : '', 'datetime-local')}
          {field('edits', 'แก้ไขได้ถึง', d ? local(d.edits) : '', 'datetime-local')}
          {field('starts', 'เริ่มสแกน', d ? local(d.starts).slice(11) : '08:00', 'time')}
          {field('ends', 'ปิดสแกนอัตโนมัติ', d ? local(d.ends).slice(11) : '17:00', 'time')}
          {field('hours', 'ชั่วโมงกิจกรรม', d?.hours ?? 3, 'number')}
        </div>
      </section>
      <section hidden={!event && step !== 2}>
        <small>นาทีขั้นต่ำ · −1 สแกนครั้งเดียว / 0 สแกนเข้าและออก / มากกว่า 0 ต้องอยู่ครบเวลา</small>
        <div className="fields">
          {field('cap0', 'จำนวนรับผู้เข้าร่วมต่อวัน', d?.cap[0] ?? 600, 'number')}
          {field('min0', 'นาทีขั้นต่ำ', d?.minutes[0] ?? 0, 'number')}
          {flag('over0', 'รับเกินจำนวน', d?.overflow[0])}
        </div>

        {flag('waitlist', 'เปิดคิวสำรอง', d?.waitlist)}
      </section>
      <section hidden={!event && step !== 3}>
        {!event && (defaults.value?<YearPicker value={defaults.value} onChange={defaults.setValue}/>:<p role="status">{defaults.error||'กำลังโหลดค่าเริ่มต้น'}</p>)}
        <div className="fields">

          {field('radius', 'ระยะจากผู้สแกน (ม.)', d?.radius ?? 100, 'number')}
          {field('threshold', 'เตือนเมื่อสแกนเกิน (คน/นาที)', d?.threshold ?? 30, 'number')}
          {field('lat', 'ละติจูดสนาม (ถ้ามี)', d?.lat ?? '', 'number', false)}
          {field('lon', 'ลองจิจูดสนาม', d?.lon ?? '', 'number', false)}
          {field('fence', 'รัศมีสนาม (ม.)', d?.fence ?? '', 'number', false)}
          {d && (
            <>
              {flag('closed', 'ปิดรอบทันที', d.closed)}
              {flag('copy', 'คัดลอกการตั้งค่าไปทุกวัน')}
              {field('reason', 'เหตุผลที่แก้ไข')}
            </>
          )}
        </div>
      </section>
      {!event && step === 4 && (
        <article>
          <h3>{String(review.title)}</h3>
          {review.banner && (
            <div
              className="ep-preview"
              style={{ backgroundImage: bannerBackground(String(review.banner)) }}
            />
          )}
          <p>{String(review.description)}</p>
          <p>
            {String(review.venue)} · {String(review.day)} – {String(review.last)}
          </p>
          <p>
            สแกน {String(review.starts)} – {String(review.ends)} น. · {String(review.hours)} ชม.
          </p>
          <p>
            เลือกได้ {String(review.max)} วัน · รับผู้เข้าร่วม {String(review.cap0)} คนต่อวัน{' '}
            {review.over0 ? '(เกินได้)' : ''}
          </p>
          <p>
            เปิด {String(review.opens).replace('T', ' ')} · ปิด {String(review.closes).replace('T', ' ')} ·
            แก้ไขถึง {String(review.edits).replace('T', ' ')}
          </p>
          <p>
            GPS {String(review.radius)} ม. · Passcode · {describeYears(defaults.value??[])} ·{' '}
            {review.waitlist ? 'มีคิวสำรอง' : 'ไม่มีคิวสำรอง'}
          </p>
          <small>บันทึกเป็นฉบับร่างก่อนเผยแพร่</small>
        </article>
      )}
      {err && <p role="alert">{err}</p>}
      <nav>
        {!event && step > 0 && (
          <button
            type="button"
            className="light"
            onClick={() => {
              move(step - 1);
              fail('');
              formRef.current?.scrollIntoView();
            }}
          >
            ย้อนกลับ
          </button>
        )}
        <button type="submit">{event ? 'บันทึกรอบ' : step === 4 ? 'สร้างฉบับร่าง' : 'ถัดไป'}</button>
      </nav>
    </form>
  );
}

type Person = Entry & {
  did: string;
  sid: string;
  name: string;
  faculty: string;
  year: number;
  issued: boolean;
};
type Log = {
  did: string;
  at: string;
  actor: string;
  student: string;
  action: string;
  alert: string;
  detail: string;
};
type Summary = {
  entries: Person[];
  log: Log[];
  codes: { did: string; total: number; issued: number; pool: number }[];
  feedback: { did: string; score: number; note: string }[];
  scanners: {
    did: string;
    name: string;
    actor: string;
    sid: string;
    faculty: string;
    enabled: boolean;
    online: boolean;
    ok: number;
    dup: number;
    fail: number;
  }[];
};
async function excel(name: string, rows: (string | number)[][]) {
  const { default: write } = await import('write-excel-file/browser');
  await write(
    rows.map((r, i) =>
      r.map((value) => ({ value: value ?? '', fontWeight: i === 0 ? ('bold' as const) : undefined })),
    ),
    { columns: rows[0].map(() => ({ width: 25 })) },
  ).toFile(name + '.xlsx');
}
function Imports({ d, run }: { d: Day; run: Run }) {
  const [text, set] = useState(''),
    [err, fail] = useState('');
  const header = ['วันที่', 'Passcode'];
  const rows = text
    .trim()
    .split(/\r?\n/)
    .map((row) => row.split(/\t|,/).map((s) => s.trim()))
    .filter((r) => r[0] !== header[0])
    // Accept old shared-pool spreadsheets, but never treat a roster as a list of codes.
    .map((r) => (r.length === 3 && r[1] === 'ร่วม' ? [r[0], r[2]] : r));
  const submit = async () => {
    if (
      !rows.length ||
      rows.some(
        (r) => r.length !== 2 || !r[1] || r[1] === 'แทนที่ด้วยรหัสจริง' || !/^\d{4}-\d{2}-\d{2}$/.test(r[0]),
      )
    ) {
      fail('ใช้ 2 คอลัมน์ วันที่ (ปี-เดือน-วัน ค.ศ.) และ Passcode');
      return;
    }
    if (
      !(await confirmAction('ยืนยันนำเข้า ' + rows.length + ' รหัส? ระบบจะแจกให้ผู้รอของแต่ละวันทันที', {
        title: 'ตรวจสอบก่อนนำเข้า',
        accept: 'นำเข้าข้อมูล',
      }))
    )
      return;
    if (await run('codes', { rows: rows.map(([date, code]) => ({ date, pool: 0, code })) })) {
      set('');
      fail('');
    }
  };
  return (
    <div className="space-y-3">
      <p>วันที่ (ปี-เดือน-วัน ค.ศ.) · Passcode</p>
      <button
        className="light"
        onClick={() => void excel('แบบนำเข้า-Passcode', [header, [d.day, 'แทนที่ด้วยรหัสจริง']])}
      >
        ตัวอย่าง Excel
      </button>
      <input
        type="file"
        aria-label="นำเข้า Excel"
        accept=".xlsx"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          try {
            const { readSheet } = await import('read-excel-file/browser');
            const data = await readSheet(file);
            set(
              data
                .map((r) =>
                  r
                    .map((c) => (c instanceof Date ? c.toISOString().slice(0, 10) : String(c ?? '')))
                    .join('\t'),
                )
                .join('\n'),
            );
            fail('');
          } catch {
            fail('อ่าน Excel ไม่ได้');
          }
        }}
      />
      <textarea
        rows={4}
        value={text}
        onChange={(e) => set(e.target.value)}
        placeholder="หรือวางข้อมูลจาก Excel คั่นด้วยแท็บ"
      />
      {err && <p role="alert">{err}</p>}
      <button disabled={!rows.length} onClick={submit}>
        นำเข้า {rows.length} รายการ
      </button>
    </div>
  );
}
function Assign({
  days,
  now,
  assignDays,
  d,
  directory,
  faculties,
  scanners,
  assign,
  refresh,
}: {
  d: Day;
  days: Day[];
  now: number;
  assignDays: ScannerTools['assignDays'];
  directory: Map<string, ScannerAccount>;
  faculties: ScannerTools['faculties'];
  scanners: Summary['scanners'];
  assign: ScannerTools['assign'];
  refresh: () => Promise<void>;
}) {
  const [selected, setSelected] = useState<string[] | null>(null);
  const [raw, setRaw] = useState('');
  const [feedback, report] = useState('');
  const [failed, setFailed] = useState(new Map<string, string>());
  const [faculty, setFaculty] = useState('');
  const [cross, setCross] = useState(false);
  const pending = useRef(false);
  const lines = raw.split(/\r?\n/);
  const tokens = lines
    .flatMap((line) => (directory.has(line) ? [line] : line.split(/[\s,;]+/)))
    .filter(Boolean);
  const ids = Array.from(new Set(tokens));
  const multi = selected !== null;
  const chosen = multi ? days.filter((b) => selected.includes(b.id) && availableDay(b, now)) : [d];
  const targets = new Set(chosen.map((b) => b.id));
  const existingByActor = new Map<string, { enabled: number; suspended: number }>();
  for (const scanner of scanners) {
    if (!targets.has(scanner.did)) continue;
    const totals = existingByActor.get(scanner.actor) ?? { enabled: 0, suspended: 0 };
    if (scanner.enabled) totals.enabled++;
    else totals.suspended++;
    existingByActor.set(scanner.actor, totals);
  }
  function resetPreview() {
    report('');
    setFailed(new Map());
    setCross(false);
  }
  function changePeople(value: string) {
    setRaw(value);
    resetPreview();
  }
  function changeDays(value: string[] | null) {
    setSelected(value);
    resetPreview();
  }
  const preview = ids.map((sid) => {
    const account = directory.get(sid);
    const club = clubScanner(account?.role);
    const problem = !account
      ? 'ไม่พบบัญชี'
      : multi && account.role === 'STUDENT'
        ? 'บัญชีนักศึกษาให้มอบหมายแบบวันเดียว'
        : !club && account.role !== 'STAFF'
          ? 'มอบหมายบัญชีนี้ไม่ได้'
          : club && !faculty.trim() && !cross && !account.faculty?.trim()
            ? 'กรุณาระบุคณะ'
            : '';
    const grants = account && existingByActor.get(account.id);
    return { sid, account, club, problem, existing: grants?.enabled || 0, suspended: grants?.suspended || 0 };
  });
  const invalid = preview.some((x) => x.problem);
  const changed = preview.reduce((sum, x) => sum + x.existing, 0);
  const suspended = preview.reduce((sum, x) => sum + x.suspended, 0);
  const additions = ids.length * chosen.length - changed - suspended;
  const disabled = invalid || !ids.length || (multi && (additions <= 0 || chosen.length !== selected.length));
  const hasClub = preview.some((x) => x.club);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending.current || disabled) return;
    const f = new FormData(e.currentTarget);
    const since = multi ? '' : iso(String(f.get('since')));
    const until = multi ? '' : iso(String(f.get('until')));
    if (!multi && (ms(since) >= ms(until) || ms(until) <= ms(d.starts) || ms(since) >= ms(d.ends))) {
      report('ตรวจสอบเวลาเริ่มและสิ้นสุด ต้องอยู่ในช่วงที่เปิดสแกนอย่างน้อยบางส่วน');
      return;
    }
    const allFaculties = hasClub && cross && !faculty.trim();
    const hasStaff = preview.some((x) => !x.club);
    const scope =
      faculty.trim() ||
      (hasClub && !cross ? 'สโมสรเฉพาะคณะตนเอง' + (hasStaff ? ' · สตาฟทุกคณะ' : '') : 'ทุกคณะ');
    if (
      !(await confirmAction(
        [
          multi
            ? 'ผู้สแกน ' + ids.length + ' คน · ' + chosen.length + ' วัน · เพิ่ม ' + additions + ' สิทธิ์'
            : 'มอบหมายผู้สแกน ' + ids.length + ' คน วันที่ ' + date(d.day) + ' หรือไม่?',
          multi
            ? chosen.length === days.length
              ? 'ทุกวัน ' + date(days[0].day) + ' – ' + date(days[days.length - 1].day)
              : chosen.map((b) => date(b.day)).join(', ')
            : '',
          (multi
            ? 'ตามเวลาเปิด–ปิดของแต่ละวัน'
            : local(since).slice(11) + ' – ' + local(until).slice(11) + ' น.') +
            ' · ' +
            scope,
          multi
            ? 'คงสิทธิ์เดิม ' + changed + ' · ข้ามที่ระงับ ' + suspended
            : changed + suspended
              ? 'สิทธิ์เดิมของ ' + (changed + suspended) + ' คนในวันนี้จะถูกแทนที่'
              : '',
        ]
          .filter(Boolean)
          .join('\n'),
        { title: 'มอบหมายผู้สแกน', accept: 'มอบหมาย' },
      ))
    )
      return;
    pending.current = true;
    try {
      setFailed(new Map());
      if (multi) {
        const result = await assignDays({
          p_days: chosen.map((b) => b.id),
          p_accounts: preview.map((x) => x.account!.id),
          p_cat: 1,
          p_sport: '',
          p_faculty: faculty.trim(),
          p_cross: allFaculties,
        });
        setRaw('');
        setCross(false);
        report(
          'บันทึก ' +
            chosen.length +
            ' วัน · เพิ่ม ' +
            result.added +
            ' สิทธิ์ · คงเดิม ' +
            result.kept +
            ' · ระงับอยู่ ' +
            result.suspended,
        );
        await refresh();
        return;
      }
      const progress = (done: number) => report('กำลังบันทึก ' + done + ' / ' + ids.length + ' คน');
      progress(0);
      const errors = await assign(
        ids,
        { day: d.id, cat: 1, since, until, faculty: faculty.trim(), cross: allFaculties ? 'on' : '' },
        progress,
      );
      setFailed(errors);
      if (!errors.size) setCross(false);
      setRaw(Array.from(errors.keys()).join('\n'));
      report(
        'บันทึกแล้ว ' +
          (ids.length - errors.size) +
          ' คน' +
          (errors.size ? ' · ไม่สำเร็จ ' + errors.size + ' คน เหลือเฉพาะรหัสที่ต้องลองใหม่' : ''),
      );
      await refresh();
    } catch (ex) {
      report(message(ex));
    } finally {
      pending.current = false;
    }
  }
  return (
    <form className="ep-assign" onSubmit={submit}>
      <ScanDays days={days} current={d} selected={selected} now={now} onChange={changeDays} />
      <ScannerPicker directory={directory} ids={ids} onChange={(values) => changePeople(values.join('\n'))} />
      <label>
        รหัสบัญชีผู้สแกน · พิมพ์หรือวางเพิ่มได้
        <textarea
          name="sid"
          rows={Math.min(3, lines.length)}
          autoCapitalize="none"
          spellCheck={false}
          placeholder="วางรหัสจาก Excel ได้"
          value={raw}
          onChange={(e) => changePeople(e.target.value)}
        />
      </label>
      <small>
        สตาฟสโมสร (CLUB) ตรวจบัตรและยืนยันกรณี GPS ไม่ผ่านได้เฉพาะงานที่มอบหมาย บัญชีนักศึกษาที่ช่วยสแกนข้าม
        GPS ไม่ได้
      </small>
      {!!ids.length && (
        <>
          <b>
            ตรวจรายชื่อ {ids.length} คน{' '}
            {tokens.length > ids.length && ' · ตัดรหัสซ้ำ ' + (tokens.length - ids.length) + ' รายการ'}
          </b>
          <ul aria-label="รายชื่อก่อนมอบหมาย" className="ep-assign-preview">
            {preview.map(({ sid, account, club, problem, existing, suspended }) => (
              <li key={sid}>
                <div>
                  <b>{sid}</b> {account?.full_name}
                  {existing > 0 && (
                    <small>
                      {multi
                        ? 'มีสิทธิ์แล้ว ' + existing + ' วัน · คงเดิม'
                        : 'มีสิทธิ์วันนี้แล้ว · จะปรับสิทธิ์เดิม'}
                    </small>
                  )}
                  {suspended > 0 && (
                    <small>
                      {multi ? 'ข้ามวันที่ระงับ ' + suspended + ' วัน' : 'เคยระงับสิทธิ์ · จะเปิดใช้งานใหม่'}
                    </small>
                  )}
                  {(problem || failed.get(sid)) && <strong>{problem || failed.get(sid)}</strong>}
                </div>
                {account && (
                  <span className="ep-scanner-role" data-club={club}>
                    {scannerRole(account)}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="fields">
        <label>
          คณะที่อนุญาต
          <select
            name="faculty"
            value={faculty}
            onChange={(ev) => {
              setFaculty(ev.target.value);
              setCross(false);
            }}
          >
            <option value="">สโมสรตามคณะบัญชี · ส่วนกลางทุกคณะ</option>
            {faculties.map((f) => (
              <option key={f.id} value={f.name}>
                {f.name}
              </option>
            ))}
          </select>
        </label>
        {hasClub && !faculty.trim() && (
          <label>
            <input
              name="cross"
              type="checkbox"
              checked={cross}
              onChange={(ev) => setCross(ev.target.checked)}
            />{' '}
            อนุญาตให้สโมสรสแกนทุกคณะ
          </label>
        )}
        {!multi && (
          <>
            <label>
              เริ่ม
              <input name="since" type="datetime-local" defaultValue={local(d.starts)} required />
            </label>
            <label>
              สิ้นสุด
              <input name="until" type="datetime-local" defaultValue={local(d.ends)} required />
            </label>
          </>
        )}
      </div>
      {invalid && <p role="alert">ตรวจสอบรหัสและคณะที่แจ้งไว้ในรายชื่อก่อนมอบหมาย</p>}
      {multi && chosen.length !== selected.length && (
        <p role="alert">มีวันที่ปิดรอบแล้ว กรุณาเลือกวันอีกครั้ง</p>
      )}
      {multi && !invalid && ids.length > 0 && (
        <p className="ep-grant-info">
          เพิ่ม {additions} สิทธิ์ · คงเดิม {changed} · ข้ามที่ระงับ {suspended}
        </p>
      )}
      {feedback && <p role="status">{feedback}</p>}
      <button type="submit" disabled={disabled}>
        มอบหมาย{ids.length ? ' ' + ids.length + ' คน' : ''} · {multi ? chosen.length + ' วัน' : date(d.day)}
      </button>
    </form>
  );
}

function MoveToTrash({ event, data, run }: { event: Meet; data: Summary; run: Run }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [typed, setTyped] = useState('');
  const [error, fail] = useState('');
  const active = data.entries.filter((row) => row.state !== 'CANCEL');
  const issued = data.codes.reduce((n, pool) => n + pool.issued, 0);
  const matches = typed.trim() === event.title.trim();
  return (
    <>
      <button
        type="button"
        className="meet-remove"
        onClick={() => {
          setTyped('');
          fail('');
          dialog.current?.showModal();
        }}
      >
        <Trash2 size={16} /> ลบกิจกรรม
      </button>
      <dialog ref={dialog} aria-labelledby="meet-trash-heading" aria-describedby="meet-trash-note">
        <form
          onSubmit={async (eventForm) => {
            eventForm.preventDefault();
            if (matches && (await run('trash', { title: event.title }, fail))) dialog.current?.close();
          }}
        >
          <h3 id="meet-trash-heading">
            <Trash2 size={20} /> ย้ายกิจกรรมไปถังขยะ?
          </h3>
          <p className="meet-remove-title">{event.title}</p>
          <small>
            {event.days.length} วัน · ผู้สมัครรวมทุกวัน {active.length} รายการ · แจก Passcode แล้ว {issued}{' '}
            รหัส
          </small>
          <p id="meet-trash-note">
            ลิงก์สมัครและการสแกนจะหยุดทุกวัน นักศึกษาจะดูรหัสของงานนี้ไม่ได้จนกว่าจะกู้คืนและเผยแพร่อีกครั้ง
            รายชื่อ ประวัติสแกน และรหัสยังอยู่ครบ
          </p>
          <label>
            พิมพ์ชื่อกิจกรรมเพื่อยืนยัน
            <input required autoComplete="off" value={typed} onChange={(ev) => setTyped(ev.target.value)} />
          </label>
          {error && <p role="alert">{error}</p>}
          <div className="save">
            <button type="button" className="light" onClick={() => dialog.current?.close()}>
              ยกเลิก
            </button>
            <button type="submit" className="meet-confirm" disabled={!matches}>
              ย้ายไปถังขยะ
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}

function RosterDownload({ token, event, day, count }: { token: string; event: Meet; day: Day; count: number }) {
  const [phone, setPhone] = useState(false);
  const [busy, setBusy] = useState<'day' | 'all'>();
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  async function download(scope: 'day' | 'all') {
    if (busy) return;
    setBusy(scope);
    setNote('');
    setError('');
    try {
      const { downloadRoster } = await import('./daily-roster');
      const result = await downloadRoster(
        token, event.id, event.days, scope === 'day' ? day.id : null, phone, entryStatus,
      );
      setNote(
        scope === 'day'
          ? 'ดาวน์โหลดแล้ว · ' + date(day.day) + ' · ' + result.count + ' คน'
          : 'ดาวน์โหลดแล้ว · ' + result.count + ' รายการ · ' + result.unique + ' คนไม่ซ้ำ',
      );
    } catch (err) {
      setError('ดาวน์โหลดไม่ได้ · ' + message(err));
    } finally {
      setBusy(undefined);
    }
  }
  return (
    <section className="ep-roster" aria-label="รายชื่อผู้ลงทะเบียน" aria-busy={!!busy}>
      <div>
        <h3><FileSpreadsheet size={19} />รายชื่อผู้ลงทะเบียน</h3>
        <small>{date(day.day)} · {count} คน · เฉพาะผู้ได้ที่นั่งทุกคณะ</small>
        <label>
          <input type="checkbox" checked={phone} disabled={!!busy} onChange={(e) => setPhone(e.target.checked)} />
          รวมเบอร์โทรศัพท์ (ถ้ามี)
        </label>
      </div>
      <div className="ep-roster-buttons">
        <button type="button" disabled={!!busy} onClick={() => void download('day')}>
          {busy === 'day' ? 'กำลังสร้างไฟล์…' : 'โหลด Excel วันที่เลือก'}
        </button>
        {event.days.length > 1 && (
          <button type="button" className="light" disabled={!!busy} onClick={() => void download('all')}>
            {busy === 'all' ? 'กำลังสร้างไฟล์…' : 'โหลดทุกวันแยกชีต'}
          </button>
        )}
      </div>
      {note && <small role="status">{note}</small>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

function Admin({ event: e, token, run, now, reload, accounts, faculties, assign, assignDays, reports:reportMode }: Props & ScannerTools & {reports?:boolean}) {
  const directory = useMemo(() => new Map(accounts.map((a) => [a.student_id, a])), [accounts]);
  const [panel, visit] = useState(reportMode?'ผู้เข้าร่วม':'ภาพรวม');
  const [revoking, setRevoking] = useState(false);
  const panels = [
    ['ภาพรวม', Activity],
    ['ตรวจความพร้อม', CheckCircle2],
    ['ตั้งค่าหลายวัน', Settings2],
    ['รายการตกหล่น', History],
    ['ตารางกิจกรรม', CalendarPlus],
    ['ลงทะเบียน', Link2],
    ['โควตา', Landmark],
    ['ผู้เข้าร่วม', Users],
    ['ผู้สแกน', ScanLine],
    ['Passcode', Ticket],
    ['ประวัติ', History],
    ['ตั้งค่า', Settings2],
    ['ตารางแข่ง', Trophy],
  ] as const;
  const panelGroups = [
    {label:'ข้อมูลงาน', items:['ภาพรวม','ตรวจความพร้อม','ตั้งค่าหลายวัน','ตารางกิจกรรม','ตั้งค่า']},
    {label:'รับสมัคร',items:['ลงทะเบียน','โควตา']},
    {label:'หน้างาน',items:['ผู้เข้าร่วม','รายการตกหล่น','ผู้สแกน','ประวัติ']},
    {label:'Passcode',items:['Passcode']},
    ...(e.competition?[{label:'ตารางแข่ง',items:['ตารางแข่ง']}]:[]),
  ];
  const group=panelGroups.find(g=>g.items.includes(panel))||panelGroups[0];
  function openPanel(name: string) {
    visit(name);
    go(0);
  }
  const [data, set] = useState<Summary>(),
    [err, fail] = useState(''),
    [id, select] = useState(''),
    [all, overview] = useState(true);
  const [faculty, filter] = useState(''),
    [state, stateFilter] = useState('');
  const [query, search] = useState(''),
    [page, go] = useState(0);
  const [report, choose] = useState('สรุป');
  const request = useRef(0);
  const fetchData = useCallback(async () => {
    const id = ++request.current;
    try {
      const response = await api(token, 'report', { event: e.id });
      if (id === request.current) {
        set(response);
        fail('');
      }
    } catch (er) {
      if (id === request.current) fail(message(er));
    }
  }, [token, e.id]);
  useEffect(() => {
    void fetchData();
  }, [fetchData]);
  useInterval(fetchData, 15000);
  const act: Run = async (name, p) => {
    const ok = await run(name, p);
    if (ok) await fetchData();
    return ok;
  };
  const d = e.days.find((x) => x.id === id) || e.days[0];
  const lookup = (did: string) => e.days.find((x) => x.id === did)!;
  if (!data || !d) return err ? <p role="alert">{err}</p> : <MeetLoading label="กำลังโหลดข้อมูลรายวัน" />;
  const inScope = (x: { did: string }) => all || x.did === d.id;
  const people = data.entries
    .filter(inScope)
    .filter(
      (x) =>
        (!faculty || x.faculty === faculty) &&
        (!state || status(x.state, lookup(x.did), now) === state) &&
        (!query || (x.sid + ' ' + x.name).includes(query)),
    );
  const hasSeat = (x: Person) => ['BOOKED', 'IN', 'DONE'].includes(x.state);
  const confirmed = people.filter(hasSeat);
  const present = people.filter((x) => x.arrived);
  const nums = (list: Person[], label: string) => [label, list.length];
  const metrics = [
    ['สถานะ', 'ผู้เข้าร่วม'],
    nums(confirmed, 'ลงทะเบียนแล้ว'),
    nums(present, 'สแกนเข้าสะสม'),
    nums(
      people.filter((x) => x.state === 'IN' && !closed(lookup(x.did), now)),
      'กำลังเข้าร่วม',
    ),
    nums(
      people.filter((x) => x.state === 'DONE'),
      'สำเร็จ',
    ),
    nums(
      people.filter((x) => x.state === 'BOOKED'),
      'ยังไม่มา',
    ),
    nums(
      people.filter((x) => x.state === 'IN' && closed(lookup(x.did), now)),
      'ไม่สแกนออก',
    ),
    nums(
      people.filter((x) => x.state === 'WAIT'),
      'คิวสำรอง',
    ),
    nums(
      people.filter((x) => x.issued),
      'รับรหัสแล้ว',
    ),
    nums(
      people.filter((x) => x.state === 'DONE' && x.eligible && !x.issued),
      'รอรหัส',
    ),
  ];
  const scanners = data.scanners.filter(inScope),
    logs = data.log.filter(inScope);
  const feedback = data.feedback.filter((x) => x.did === e.id || inScope(x));
  const summary =
    'ผู้มาร่วมงานไม่ซ้ำ ' + new Set(present.map((x) => x.sid)).size + ' คน · ' + present.length + ' คน-วัน';
  const satisfaction =
    'ความพึงพอใจ ' +
    (feedback.length ? (feedback.reduce((a, b) => a + b.score, 0) / feedback.length).toFixed(2) : '–') +
    ' / 5 · ' +
    feedback.length +
    ' แบบ';
  const counts = e.days
    .filter((b) => all || b.id === d.id)
    .map((b) => {
      const c = data.codes.find((x) => x.did === b.id);
      return [b.day, c?.total || 0, c?.issued || 0, (c?.total || 0) - (c?.issued || 0)];
    });
  const capacity = e.days
    .filter((b) => all || b.id === d.id)
    .map((b) => {
      const registered = data.entries.filter((x) => x.did === b.id);
      return [
        b.day,
        b.venue,
        b.counts[0] + '/' + b.cap[0],
        registered.filter((x) => x.arrived).length,
        registered.filter((x) => x.state === 'DONE').length,
        registered.filter((x) => x.issued).length,
        registered.filter((x) => x.state === 'DONE' && x.eligible && !x.issued).length,
      ];
    });
  const personRows = (p: Person[]) => [
    ['วัน', 'รหัส', 'ชื่อ', 'คณะ', 'ปี', 'สถานะ', 'เข้า', 'สำเร็จ', 'ได้รหัส'],
    ...p.map((x) => [
      lookup(x.did).day,
      x.sid,
      x.name,
      x.faculty,
      x.year,
      status(x.state, lookup(x.did), now),
      time(x.arrived),
      time(x.finished),
      x.issued ? 'ใช่' : '–',
    ]),
  ];
  const groups = new Map<string, Person[]>();
  for (const x of present) {
    const key = x.faculty + ' ปี ' + x.year;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(x);
  }
  const unique = new Map<string, { person: Person; days: number }>();
  for (const x of present) unique.set(x.sid, { person: x, days: (unique.get(x.sid)?.days || 0) + 1 });
  const reports: Record<string, (number | string)[][]> = {
    สรุป: [...metrics, [satisfaction]],
    รายวัน: [['วัน', 'สถานที่', 'ผู้เข้าร่วม / รับ', 'มาร่วม', 'สำเร็จ', 'รับรหัส', 'รอรหัส'], ...capacity],
    รายชื่อ: personRows(people),
    ผู้เข้าร่วมไม่ซ้ำ: [
      ['รหัส', 'ชื่อ', 'คณะ', 'ชั้นปี', 'จำนวนวัน'],
      ...Array.from(unique.values(), ({ person: x, days }) => [x.sid, x.name, x.faculty, x.year, days]),
    ],
    คณะและชั้นปี: [
      ['กลุ่ม', 'คน-วัน', 'คนไม่ซ้ำ'],
      ...Array.from(groups, ([k, v]) => [k, v.length, new Set(v.map((x) => x.sid)).size]),
    ],
    Passcode: [['วัน', 'นำเข้า', 'แจกแล้ว', 'เหลือ'], ...counts],
    ผู้สแกน: [
      ['วัน', 'รหัสบัญชี', 'ผู้สแกน', 'ประเภท', 'สำเร็จ', 'ซ้ำ', 'ไม่ผ่าน'],
      ...scanners.map((x) => [
        lookup(x.did).day,
        x.sid,
        x.name,
        scannerRole(directory.get(x.sid)),
        x.ok,
        x.dup,
        x.fail,
      ]),
    ],
    ความพึงพอใจ: [
      [satisfaction],
      ['วัน', 'คะแนน', 'ความเห็น'],
      ...feedback.map((x) => [x.did === e.id ? 'ทั้งงาน' : lookup(x.did).day, x.score, x.note]),
    ],
    ประวัติและคำเตือน: [],
  };
  const output = async (pdf: boolean) => {
    try {
      let rows = reports[report];
      if (report === 'ประวัติและคำเตือน') {
        const full: Summary = await api(token, 'report', { event: e.id, full: true });
        rows = [
          ['เวลา', 'ผู้ทำรายการ', 'รหัสนักศึกษา', 'รายการ', 'รายละเอียด', 'แจ้งเตือน'],
          ...full.log
            .filter(inScope)
            .map((x) => [time(x.at), x.actor, x.student, x.action, x.detail, x.alert]),
        ];
      }
      const name = e.title + ' · ' + report;
      const conditions = [
        all ? 'ทุกวัน' : date(d.day),
        ...(['สรุป', 'รายชื่อ', 'ผู้เข้าร่วมไม่ซ้ำ', 'คณะและชั้นปี'].includes(report)
          ? [faculty, state, query, summary]
          : []),
      ]
        .filter(Boolean)
        .join(' · ');
      if (!pdf)
        return await excel('ARU-' + report, [
          [name, ...Array(rows[0].length - 1).fill('')],
          [conditions],
          ...rows,
        ]);
      const win = window.open('', '_blank');
      if (!win) throw Error('กรุณาอนุญาตหน้าต่างพิมพ์');
      const doc = win.document;
      win.opener = null;
      doc.title = name;
      function add(tag: string, s: string, parent = doc.body) {
        const el = doc.createElement(tag);
        el.textContent = s;
        parent.append(el);
        return el;
      }
      add(
        'style',
        '@page{size:A4 landscape;margin:12mm}body{font:14px Tahoma}h2,h3{text-align:center}table{width:100%;border-collapse:collapse}td{padding:6px;border:1px solid #bbb;overflow-wrap:anywhere}tr{break-inside:avoid}tr:first-child{font-weight:bold}footer{margin-top:35px;text-align:right}',
      );
      add('h2', 'มหาวิทยาลัยราชภัฏพระนครศรีอยุธยา');
      add('h3', name);
      add('p', conditions + ' · ' + time(new Date().toISOString()));
      const table = add('table', '');
      for (const row of rows) {
        const tr = add('tr', '', table);
        for (const cell of row) add('td', String(cell ?? ''), tr);
      }
      add('footer', 'ลงชื่อ ............................................... ผู้จัดทำรายงาน');
      win.print();
    } catch (ex) {
      fail(message(ex));
    }
  };
  const options = (label: string, arr: string[], setValue: (v: string) => void) => (
    <select
      aria-label={label}
      onChange={(ev) => {
        go(0);
        setValue(ev.target.value);
      }}
    >
      <option value="">{label}</option>
      {Array.from(new Set(arr.filter(Boolean))).map((x) => (
        <option key={x}>{x}</option>
      ))}
    </select>
  );
  return (
    <>
      {err && <p role="alert">{err}</p>}
      {logs.some((x) => x.alert) && (
        <p role="alert">มีรายการให้ตรวจสอบ · {logs.find((x) => x.alert)?.alert} · ดูที่ประวัติล่าสุด</p>
      )}
      <nav hidden={reportMode} className="ep-manage-actions">
        <button
          onClick={async () => {
            if (
              await confirmAction(
                e.published ? 'พักงานและปิดการเข้าถึงของนักศึกษาและผู้สแกน?' : 'เปิดกิจกรรมให้เห็นทุกคน?',
                {
                  title: e.published ? 'พักการเผยแพร่' : 'เผยแพร่กิจกรรม',
                  accept: e.published ? 'พักการเผยแพร่' : 'เผยแพร่',
                },
              )
            )
              void act('settings', { published: !e.published });
          }}
        >
          {e.published ? 'พักการเผยแพร่' : 'เผยแพร่กิจกรรม'}
        </button>
        <button className="light" onClick={fetchData} title="รีเฟรช" aria-label="รีเฟรช">
          <RefreshCw size={16} aria-hidden />
          <span>รีเฟรช</span>
        </button>
        <MoveToTrash event={e} data={data} run={run} />
      </nav>
      <div className="aru-tabs" role="group" aria-label="เมนูกิจกรรมหลายวัน">
        {panelGroups.map(g=><button key={g.label} type="button" aria-pressed={g===group} onClick={()=>openPanel(g.items[0])}>{g.label}</button>)}
      </div>
      {group.items.length>1&&<div className="aru-subtabs">
        {panels.filter(([name])=>group.items.includes(name)).map(([name,Icon])=>
          <button key={name} type="button" aria-pressed={panel===name} onClick={()=>openPanel(name)}><Icon size={16}/>{name}</button>)}
      </div>}
      {panel==='ตารางแข่ง' && <Schedule token={token} role="ADMIN" key={e.id} scope={e.id}/>}
      {panel==='ตั้งค่าหลายวัน'&&<DayControls key={e.id} event={e} token={token} now={now} refresh={()=>{reload();void fetchData()}}/>}
      {panel==='รายการตกหล่น'&&<Exceptions key={e.id} token={token} event={e.id}/>}
      {panel==='ตรวจความพร้อม' && <MeetReadiness key={e.id} event={e} token={token}
        open={(target,day)=>{select(day);overview(false);openPanel(target)}}/>}
      <label className="ep-day-choice" hidden={['ตารางแข่ง','ตรวจความพร้อม','ตั้งค่าหลายวัน','รายการตกหล่น'].includes(panel)}>
        วันสำหรับจัดการ
        <select
          value={d.id}
          onChange={(ev) => {
            select(ev.target.value);
            overview(false);
            go(0);
          }}
        >
          {e.days.map((b) => (
            <option key={b.id} value={b.id}>
              {date(b.day)} · {b.venue}
            </option>
          ))}
        </select>
      </label>
      {['ลงทะเบียน', 'ผู้เข้าร่วม', 'ภาพรวม'].includes(panel) && (
        <RosterDownload
          key={'roster-' + d.id}
          token={token}
          event={e}
          day={d}
          count={data.entries.filter((x) => x.did === d.id && hasSeat(x)).length}
        />
      )}
      <div hidden={panel !== 'ลงทะเบียน'}>
        <button type="button" className="light mt-3" onClick={() => openPanel('โควตา')}>
          <Landmark size={16}/> กำหนดโควตาคณะและสาขา
        </button>
        {e.competition&&<section className="ep-game-policy">
          <div><b>เลือกคู่เข้าชมตอนสมัคร · {date(d.day)}</b>
            <small>{d.require_fixture?'ต้องจองอย่างน้อย 1 คู่จึงจะสมัครวันนี้ได้':'สมัครวันนี้ได้โดยไม่ต้องจองคู่แข่ง'}</small>
          </div>
          <button type="button" className={d.require_fixture?'':'light'} role="switch" aria-label="บังคับเลือกคู่แข่งขัน"
            aria-checked={!!d.require_fixture} disabled={d.closed}
            onClick={async()=>{
              const required=!d.require_fixture;
              if(await confirmAction(required
                ?'ผู้สมัครใหม่ต้องเลือกอย่างน้อย 1 คู่ หากไม่มีคู่ที่จองได้จะสมัครวันนี้ไม่ได้ ผู้สมัครเดิมยังคงสิทธิ์'
                :'ผู้สมัครใหม่จะเลือกคู่หรือข้ามก็ได้ ที่นั่งที่จองแล้วจะยังอยู่',
                {title:date(d.day)+' · '+(required?'บังคับเลือกคู่แข่งขัน?':'ปิดการบังคับเลือกคู่?'),accept:'บันทึกเงื่อนไข'}))
                await act('require_fixture',{day:d.id,required});
            }}>{d.require_fixture?'บังคับเลือก':'ไม่บังคับ'}</button>
          <div><b>จองคู่ที่เวลาแข่งซ้อนกัน</b>
            <small>{d.allow_fixture_overlap?'เลือกหลายคู่ในเวลาเดียวกันได้':'เลือกได้หลายคู่หากเวลาไม่ชนกัน'}</small>
          </div>
          <button type="button" className={d.allow_fixture_overlap?'':'light'} role="switch" aria-label="อนุญาตให้จองเวลาซ้อนกัน"
            aria-checked={!!d.allow_fixture_overlap} disabled={d.closed}
            onClick={async()=>{
              const allow=!d.allow_fixture_overlap;
              if(await confirmAction('ใช้กับการสมัครและการจองใหม่ของวันนี้ ที่นั่งเดิมยังคงอยู่ หากเป็นคนละกิจกรรม ทั้งสองกิจกรรมต้องอนุญาตให้เวลาซ้อนกัน',
                {title:date(d.day)+(allow?' · อนุญาตให้เวลาซ้อนกัน?':' · ปิดการจองเวลาซ้อนกัน?'),accept:'บันทึกเงื่อนไข'}))
                await act('fixture_overlap',{day:d.id,allow});
            }}>{d.allow_fixture_overlap?'อนุญาต':'ไม่อนุญาต'}</button>
          <small>เปิดจองคู่ในแท็บตารางแข่งให้ตรงกับเวลารับสมัคร คู่ที่กำหนดให้สแกนเข้าก่อนจะไม่แสดงตอนสมัคร</small>
        </section>}
        <MeetShare key={e.id} event={e} run={act} />
      </div>
      {panel === 'โควตา' && (
        <MeetQuotas
          key={'quota-' + d.id}
          token={token}
          event={e}
          day={d}
          request={api}
          refresh={() => void fetchData()}
        />
      )}
      {panel === 'ตารางกิจกรรม' && (
        <div className="ep-schedule">
          {e.days.map((b) => (
            <button
              key={b.id}
              aria-pressed={b.id === d.id}
              onClick={() => {
                select(b.id);
                overview(false);
                go(0);
                visit('ตั้งค่า');
              }}
            >
              <CalendarDays />
              {date(b.day)}
              <span>{b.venue}</span>
              <span>
                {local(b.starts).slice(11)} – {local(b.ends).slice(11)} ·{' '}
                {closed(b, now) ? 'ปิดแล้ว' : 'ผู้สมัคร ' + b.counts[0]}
              </span>
            </button>
          ))}
        </div>
      )}
      <div key={d.id}>
        <details open hidden={panel !== 'ตั้งค่า'}>
          <summary>เวลา จำนวนรับ และ GPS</summary>
          <Editor key={d.updated} token={token} event={e} d={d} run={act} />
        </details>
        {panel==='Passcode' && <DayYears key={d.updated||d.id} token={token} event={e} day={d} save={p=>act('year_policy',p)}/>}
        <details open hidden={panel !== 'Passcode'}>
          <summary>เติม Passcode</summary>
          <Imports d={d} run={act} />
        </details>
        <details hidden={panel !== 'ผู้เข้าร่วม'}>
          <summary>เพิ่มหรือแก้ไขผู้เข้าร่วมวันนี้</summary>
          <form
            onSubmit={(ev) => {
              ev.preventDefault();
              const f = new FormData(ev.currentTarget);
              void act('edit', {
                reason: f.get('reason'),
                rows: [
                  {
                    date: d.day,
                    sid: String(f.get('sid')).trim(),
                    cat: Number(f.get('cat')),
                  },
                ],
              });
            }}
          >
            <div className="fields">
              <label>
                รหัสนักศึกษา
                <input name="sid" required />
              </label>
              <label>
                การดำเนินการ
                <select name="cat">
                  <option value="1">ลงทะเบียนผู้เข้าร่วม</option>
                  <option value="0">ยกเลิกการลงทะเบียน</option>
                </select>
              </label>
              <label>
                เหตุผล
                <input required name="reason" />
              </label>
            </div>
            <button>บันทึกวันที่ {date(d.day)}</button>
          </form>
        </details>
        {panel === 'ผู้สแกน' && <ScanHours day={d} now={now} save={(params) => act('scan_hours', params)} />}
        <details open hidden={panel !== 'ผู้สแกน'}>
          <summary>จัดการสิทธิ์ผู้สแกน</summary>
          <div className="ep-grant-modes">
            <button type="button" aria-pressed={!revoking} onClick={() => setRevoking(false)}>
              มอบหมาย
            </button>
            <button type="button" aria-pressed={revoking} onClick={() => setRevoking(true)}>
              ถอนสิทธิ์สโมสร
            </button>
          </div>
          {revoking ? (
            <RevokeClub
              key={e.id}
              days={e.days}
              current={d}
              eventId={e.id}
              now={now}
              token={token}
              scanners={data.scanners}
              directory={directory}
              refresh={fetchData}
            />
          ) : (
            <Assign
              key={d.id}
              d={d}
              days={e.days}
              now={now}
              assignDays={assignDays}
              directory={directory}
              faculties={faculties}
              scanners={data.scanners}
              assign={assign}
              refresh={fetchData}
            />
          )}
        </details>
        {closed(d, now) && e.days.length > 1 && (
          <details open hidden={panel !== 'Passcode'}>
            <summary>โอนรหัสเหลือหลังปิดรอบ</summary>
            <form
              onSubmit={async (ev) => {
                ev.preventDefault();
                const destination = Object.fromEntries(new FormData(ev.currentTarget));
                if (
                  await confirmAction('โอนรหัสที่ยังไม่แจกทั้งหมดไปวันที่เลือก?', {
                    title: 'โอน Passcode',
                    accept: 'โอนรหัส',
                  })
                )
                  void act('transfer', { day: d.id, pool: 0, ...destination });
              }}
            >
              <select aria-label="ปลายทาง" name="to">
                {e.days
                  .filter((b) => b.id !== d.id)
                  .map((b) => (
                    <option key={b.id} value={b.id}>
                      {date(b.day)}
                    </option>
                  ))}
              </select>
              <button>โอนรหัสที่ยังไม่แจก</button>
            </form>
          </details>
        )}
      </div>
      <article hidden={!['ภาพรวม', 'ผู้เข้าร่วม', 'ประวัติ', 'ผู้สแกน', 'Passcode'].includes(panel)}>
        <h3 className="ep-report-clock">
          <Clock3 size={16} /> <span>{all ? 'รวมทุกวัน' : date(d.day)} · </span> อัปเดตทุก 15 วินาที
        </h3>
        <label>
          <input
            type="checkbox"
            checked={all}
            onChange={(ev) => {
              overview(ev.target.checked);
              go(0);
            }}
          />{' '}
          รวมทุกวันในรายงาน
        </label>
        {panel === 'ภาพรวม' && (
          <>
            <LiveBoard
              token={token}
              eventId={e.id}
              day={d.id}
              key={d.id}
              title={e.title + ' · ' + date(d.day)}
            />
            <Metrics items={metrics.slice(1, 9).map((row) => [String(row[0]), row[1]])} />
            <Analytics
              visits={present.map((x) => ({ time: x.arrived, faculty: x.faculty, day: lookup(x.did).day }))}
              total={confirmed.length}
              entered={present.length}
              complete={people.filter((x) => x.state === 'DONE').length}
              days={e.days.filter((b) => all || b.id === d.id).map((b) => b.day)}
              codes={counts.reduce((v, r) => v + Number(r[1]), 0)}
              issued={counts.reduce((v, r) => v + Number(r[2]), 0)}
            />
            <details>
              <summary>โควตาและรหัสรายวัน</summary>
              {capacity.map((row) => (
                <small key={row[0]}>
                  {row[0]} · ผู้เข้าร่วม {row[2]} · สำเร็จ {row[4]} · รอรหัส {row[6]}
                </small>
              ))}
              {counts.map((row) => (
                <small key={row.join('/')}>
                  {row[0]} · เหลือ {row[3]} / {row[1]} รหัส
                </small>
              ))}
            </details>
          </>
        )}
        {panel === 'Passcode' &&
          counts.map((row) => (
            <small key={row.join('/')}>
              {row[0]} · เหลือ {row[3]} / {row[1]} รหัส
            </small>
          ))}
        <div hidden={!['ภาพรวม', 'ผู้เข้าร่วม'].includes(panel)}>
          <div className="fields">
            {options(
              'ทุกคณะ',
              data.entries.map((x) => x.faculty),
              filter,
            )}
            {options(
              'ทุกสถานะ',
              data.entries.map((x) => status(x.state, lookup(x.did), now)),
              stateFilter,
            )}
            <input
              placeholder="ค้นหาชื่อ / รหัส"
              value={query}
              onChange={(ev) => {
                search(ev.target.value);
                go(0);
              }}
            />
          </div>
          <strong>{summary}</strong>
          <small>ตัวกรองรายชื่อใช้กับยอดเข้าร่วมเท่านั้น</small>
          <details>
            <summary>ตารางสรุปตามสถานะ</summary>
            <div className="overflow-x-auto">
              <table>
                <tbody>
                  {metrics.map((row) => (
                    <tr key={row[0]}>
                      {row.map((cell, i) => (
                        <td key={i}>{cell}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
          <p>{satisfaction}</p>
        </div>
        <nav hidden={panel !== 'ภาพรวม'}>
          <select aria-label="รายงาน" value={report} onChange={(ev) => choose(ev.target.value)}>
            {Object.keys(reports).map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
          <button onClick={() => void output(true)}>พิมพ์ / PDF</button>
          <button onClick={() => void output(false)}>Excel</button>
        </nav>
      </article>
      <details open hidden={panel !== 'ผู้เข้าร่วม'}>
        <summary>รายชื่อ / แก้ไข · {people.length} รายการ</summary>
        {people.slice(page * 25, page * 25 + 25).map((x) => {
          const b = lookup(x.did);
          const change = async (category: 0 | 1) => {
            const reason = await askText(x.name + ' · ' + date(b.day), {
              title: 'แก้ไขการเข้าร่วม',
              accept: 'บันทึกการแก้ไข',
              field: { label: 'เหตุผลที่แก้ไข', placeholder: 'ระบุเหตุผลเพื่อบันทึกในประวัติ' },
            });
            if (reason?.trim())
              void act('edit', { rows: [{ sid: x.sid, date: b.day, cat: category }], reason });
          };
          return (
            <article key={x.did + x.sid}>
              <b>
                {x.name} · {x.sid}
              </b>
              <small>
                {x.faculty} · {date(b.day)} · {status(x.state, b, now)}
              </small>
              {!['IN', 'DONE'].includes(x.state) && (
                <nav>
                  {['CANCEL', 'PENDING'].includes(x.state) && (
                    <button className="light" onClick={() => change(1)}>
                      ลงทะเบียนผู้เข้าร่วม
                    </button>
                  )}
                  {x.state !== 'CANCEL' && (
                    <button className="light" onClick={() => change(0)}>
                      ยกเลิก
                    </button>
                  )}
                </nav>
              )}
              {['IN', 'BOOKED'].includes(x.state) && (
                <button
                  onClick={async () => {
                    const reason = await askText(
                      x.name + ' · ' + date(b.day) + '\nตรวจหลักฐานการเข้าร่วมก่อนให้สิทธิ์รับรหัส',
                      {
                        title: 'ยืนยันผู้ตกหล่น',
                        accept: 'ยืนยันให้สิทธิ์',
                        field: { label: 'เหตุผลที่ให้สิทธิ์', min: 5 },
                      },
                    );
                    if (reason) void act('recover', { day: b.id, sid: x.sid, reason });
                  }}
                >
                  ยืนยันผู้ตกหล่น
                </button>
              )}
            </article>
          );
        })}
        <nav>
          <button disabled={!page} onClick={() => go(page - 1)}>
            ก่อนหน้า
          </button>
          <button disabled={people.length <= (page + 1) * 25} onClick={() => go(page + 1)}>
            ถัดไป
          </button>
        </nav>
      </details>
      <details open hidden={panel !== 'ผู้สแกน'}>
        <summary>ผู้สแกน · {scanners.length} รายการ</summary>
        {scanners.map((x) => (
          <article key={x.actor + x.did}>
            <span className="ep-scanner-role" data-club={clubScanner(directory.get(x.sid)?.role)}>
              {scannerRole(directory.get(x.sid))}
            </span>
            <b>
              {x.name} · {x.sid} · {x.enabled ? (x.online ? 'ออนไลน์' : 'ออฟไลน์') : 'ระงับแล้ว'}
            </b>
            <small>
              {date(lookup(x.did).day)} · {x.faculty || 'ทุกคณะ'}
            </small>
            สำเร็จ {x.ok} · ซ้ำ {x.dup} · ไม่ผ่าน {x.fail}
            {x.enabled && (
              <button
                onClick={async () => {
                  if (
                    await confirmAction(
                      'ระงับสิทธิ์สแกนของ ' + x.name + ' วันที่ ' + date(lookup(x.did).day) + '?',
                      { title: 'ระงับสิทธิ์ผู้สแกน', accept: 'ระงับสิทธิ์', danger: true },
                    )
                  )
                    void act('assign', { day: x.did, sid: x.sid, enabled: false });
                }}
              >
                ระงับสิทธิ์
              </button>
            )}
          </article>
        ))}
      </details>
      <details open hidden={panel !== 'ประวัติ'}>
        <summary>ประวัติล่าสุด · คำเตือน {logs.filter((x) => x.alert).length}</summary>
        <div className="max-h-80 overflow-auto">
          {logs.map((x, i) => (
            <p key={i}>
              {time(x.at)} · {x.actor} {x.student}{' '}
              {x.action === 'trash' ? 'ย้ายไปถังขยะ' : x.action === 'restore' ? 'กู้คืน' : x.action}{' '}
              {x.detail} <b className="text-red-700">{x.alert}</b>
            </p>
          ))}
        </div>
      </details>
    </>
  );
}
