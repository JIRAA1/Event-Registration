'use client';
import { LoadingMark, MeetLoading } from '@/app/feedback';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { CalendarDays, MapPin, Clock3, Trophy, LogIn } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import RememberLogin from '@/app/remember-login';
import {personalToken,savePersonalSession} from '@/lib/personal-session';
import { getDeviceSecret } from '@/lib/device-identity';
import { bannerBackground } from '@/lib/event-banner';
import BrowserGate from '../../browser-gate';
import { Booking, api, type Meet } from '../../meet';
import { FieldTools, hashSessionToken, VisitNotice, useVisits } from '../../field-tools';
import styles from './registration.module.css';

type Info = Pick<
  Meet,
  'title' | 'id' | 'published' | 'accepting' | 'banner' | 'description' | 'max_days'
> & {
  days: Pick<
    Meet['days'][number],
    | 'day'
    | 'venue'
    | 'starts'
    | 'ends'
    | 'opens'
    | 'closes'
    | 'edits'
    | 'closed'
    | 'cap'
    | 'counts'
    | 'waitlist'
    | 'overflow'
  >[];
  role: string | null;
  time: string;
};
const date = (s: string, clock = false) =>
  new Date(s).toLocaleString('th-TH', {
    timeZone: 'Asia/Bangkok',
    dateStyle: 'medium',
    timeStyle: clock ? 'short' : undefined,
  });
const errorText = (e: unknown) => (e instanceof Error ? e.message : 'เชื่อมต่อระบบไม่ได้ กรุณาลองอีกครั้ง');

export default function Registration() {
  const { id } = useParams<{ id: string }>();
  return <BrowserGate><RegistrationForm key={id} id={id} /></BrowserGate>;
}
function RegistrationForm({ id }: { id: string }) {
  const [info, setInfo] = useState<Info | null>();
  const [offset, setOffset] = useState(0);
  const [personal, setPersonal] = useState<Meet>();
  const [message, tell] = useState('');
  const [error, fail] = useState('');
  const [busy, wait] = useState(false);
  const [logging, showLogin] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const revision = useRef(0);
  const token = useRef('');
  const [studentSession, setStudentSession] = useState('');
  useVisits(
    personal?.days
      .filter((d) => d.mine)
      .map((d) => ({
        key: d.id,
        event:
          personal.title + ' · ' + new Date(d.day).toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok' }),
        state: d.mine!.state,
        at: d.mine!.finished || d.mine!.arrived,
        ends: d.scan_end || d.ends,
        code: d.mine!.code,
        single: d.minutes[0] === -1,
      })) || [],
    studentSession,
  );
  const reload = useCallback(async () => {
    const n = ++revision.current;
    try {
      if (!/^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id)) {
        setInfo(null);
        return;
      }
      if (!supabase) throw Error('เชื่อมต่อระบบไม่ได้');
      const key = await personalToken();
      const { data, error } = await supabase.rpc('meet_registration_info', {
        p_event: id,
        p_token: key || null,
      });
      if (error) throw Error('โหลดกิจกรรมไม่ได้ กรุณาลองอีกครั้ง');
      const mine =
        data?.role === 'STUDENT' ? (await api(key, 'list')).events.find((e: Meet) => e.id === id) : undefined;
      if (n !== revision.current) return;
      token.current = key;
      setStudentSession(mine ? key : '');
      setPersonal(mine);
      setInfo(data);
      setOffset(Date.parse(data.time) - Date.now());
      fail('');
    } catch (e) {
      if (n === revision.current) fail(errorText(e));
    }
  }, [id]);
  useEffect(() => {
    void reload();
    const refresh = () => { if (!document.hidden) void reload(); };
    const timer = setInterval(refresh, 30000);
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', refresh);
      clearInterval(timer);
      revision.current++;
    };
  }, [reload]);
  useEffect(() => {
    const client = supabase;
    if (!client || !studentSession) return;
    let live = true,
      channel: ReturnType<typeof client.channel> | undefined;
    void hashSessionToken(studentSession)
      .then((hash) => {
        if (!live) return;
        channel = client
          .channel('aru-student:' + hash, { config: { private: true } })
          .on('broadcast', { event: 'meet_scan' }, () => {
            if (live) void reload();
          })
          .subscribe();
      })
      .catch(() => {
        /* Polling stays active when realtime is unavailable. */
      });
    return () => {
      live = false;
      if (channel) void client.removeChannel(channel);
    };
  }, [studentSession, reload]);
  async function login(ev: React.FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    if (busy || !supabase) return;
    wait(true);
    tell('');
    const form = new FormData(ev.currentTarget);
    try {
      const { data, error } = await supabase.rpc('login_device', {
        p_student_id: String(form.get('student')).trim(),
        p_password: String(form.get('password')),
        p_device: getDeviceSecret(),
      });
      if (error || !data?.success || !data.session_token)
        throw Error(data?.message || 'เข้าสู่ระบบไม่สำเร็จ กรุณาตรวจสอบรหัสนักศึกษาและรหัสผ่าน');
      await savePersonalSession(data.session_token, form.has('remember'));
      sessionStorage.setItem('aru-user-v1', JSON.stringify(data.user));
      dialog.current?.close();
      await reload();
    } catch (e) {
      tell(errorText(e));
    } finally {
      wait(false);
    }
  }
  async function run(action: string, p = {}) {
    if (busy) return false;
    wait(true);
    tell('');
    try {
      await api(token.current, action, { ...p, event: id });
      tell(action === 'book' ? 'บันทึกแล้ว ตรวจสอบสถานะของแต่ละวันด้านล่าง' : 'บันทึกแล้ว');
      await reload();
      return true;
    } catch (e) {
      tell(errorText(e));
      await reload();
      return false;
    } finally {
      wait(false);
    }
  }
  const now = Date.parse(info?.time || '');
  const banner = bannerBackground(info?.banner) || 'url(/event-track.svg)';
  return (
    <main className={styles.wrap}>
      {studentSession && <VisitNotice key={studentSession} />}
      {busy && !logging && <LoadingMark overlay label="กำลังบันทึกข้อมูล" />}
      <header>
        <Link href="/">
          <Trophy size={20} /> ARU Event Pass
        </Link>
        <FieldTools compact />
        {info === undefined ? null : info && !info.role ? (
          <button
            onClick={() => {
              tell('');
              showLogin(true);
              dialog.current?.showModal();
            }}
          >
            <LogIn size={16} />
            เข้าสู่ระบบ
          </button>
        ) : (
          <Link href="/">กิจกรรมของฉัน</Link>
        )}
      </header>
      {error && (
        <p role="alert">
          {error} <button onClick={reload}>ลองอีกครั้ง</button>
        </p>
      )}
      {info === null ? (
        <p>ไม่พบกิจกรรมหรือยังไม่เผยแพร่ กรุณาตรวจสอบลิงก์กับผู้จัดงาน</p>
      ) : !info ? (
        !error && (
          <div className={styles.loading}>
            <MeetLoading />
            <div className="ep-skeleton" aria-hidden="true" />
            <div aria-hidden="true" className="grid grid-cols-7 gap-2">
              {Array.from({ length: 14 }, (_, i) => <span key={i} className="ep-skeleton" />)}
            </div>
          </div>
        )
      ) : (
        <>
          <section
            className={styles.hero}
            style={{ backgroundImage: 'linear-gradient(110deg,#440914ed,#59091fb3 55%,#2306111a),' + banner }}
          >
            <strong>
              {!info.published
                ? 'ฉบับร่าง'
                : !info.accepting
                  ? 'ปิดรับสมัคร'
                  : info.days.some(
                        (d) => !d.closed && Date.parse(d.opens) <= now && now < Date.parse(d.closes),
                      )
                    ? 'เปิดรับสมัคร'
                    : info.days.some((d) => !d.closed && Date.parse(d.opens) > now)
                      ? 'เร็ว ๆ นี้'
                      : 'ปิดรับสมัคร'}
            </strong>
            <h1>{info.title}</h1>
            {info.days.length > 0 && (
              <>
                <p>
                  <CalendarDays size={17} />
                  {date(info.days[0].day)} – {date(info.days[info.days.length - 1].day)}
                </p>
                <p>
                  <MapPin size={17} />
                  {new Set(info.days.map((d) => d.venue)).size === 1
                    ? info.days[0].venue
                    : 'หลายสถานที่ · ดูตามวัน'}
                </p>
              </>
            )}
          </section>
          {info.description && (
            <details className={styles.intro}>
              <summary>รายละเอียดกิจกรรม</summary>
              {info.description}
            </details>
          )}
          <section className="meet">
            {message && !logging && (
              <div className="notice" role="status">
                {message}
                <button onClick={() => tell('')}>ปิด</button>
              </div>
            )}
            {info.role && !personal && <p>ตัวอย่างหน้าสมัคร · เฉพาะบัญชีนักศึกษาเท่านั้นที่สมัครได้</p>}
            <Booking
              event={personal}
              guest={info}
              preview={!!info.role && !personal}
              token={token.current}
              role={info.role || ''}
              run={run}
              reload={reload}
              now={now}
              offset={offset}
              login={() => {
                tell('');
                showLogin(true);
                dialog.current?.showModal();
              }}
            />
            <small>
              <Clock3 size={14} className="inline" /> จำนวนที่ว่างอัปเดตทุก 30 วินาที
            </small>
            <dialog
              className={styles.dialog}
              ref={dialog}
              onClose={(ev) => {
                showLogin(false);
                ev.currentTarget.querySelector('form')?.reset();
                tell('');
              }}
              aria-label="เข้าสู่ระบบ"
            >
              <form className={styles.login} onSubmit={login}>
                <h2>เข้าสู่ระบบเพื่อเลือกวันหรือดูใบสมัคร</h2>
                <label>
                  รหัสนักศึกษา
                  <input name="student" autoComplete="username" inputMode="numeric" required />
                </label>
                <label>
                  รหัสผ่าน
                  <input name="password" type="password" autoComplete="current-password" required />
                </label>
                {busy && logging && <LoadingMark label="กำลังตรวจสอบบัญชี" />}
                <RememberLogin />
                <button disabled={busy}>{busy ? 'กำลังเข้าสู่ระบบ…' : 'เข้าสู่ระบบ'}</button>
                <small>ใช้บัญชี ARU Event Pass หากยังไม่มีบัญชี กรุณาติดต่อผู้จัดกิจกรรม</small>
                {message && <p role="alert">{message}</p>}
                <button type="button" className="light" onClick={() => dialog.current?.close()}>
                  กลับไปเลือกวัน
                </button>
              </form>
            </dialog>
          </section>
        </>
      )}
    </main>
  );
}
