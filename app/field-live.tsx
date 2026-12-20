'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Activity,
  Check,
  Expand,
  Minimize2,
  Monitor,
  X,
  Camera,
  MapPin,
  Server,
  Wifi,
  RefreshCw,
  TriangleAlert,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { Metrics } from './visuals';
import { useScreenAwake } from './field-tools';

type Scope = { token: string; eventId: string; day?: string };
type Board = {
  at: string;
  total: number;
  own: number;
  latest: { at: string; name?: string; kind: string; reason: string }[];
  stations?: { name: string; point: number; total: number; rate: number }[];
  entered: number;
  complete: number;
  remaining: number;
  recoverable: number;
  free: number;
  missing: number;
  mismatch: number;
  duplicates: number;
  series: number[];
};
const when = (v: string) => new Date(v).toLocaleTimeString('th-TH', { timeZone: 'Asia/Bangkok' });
const valid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

export async function fetchBoard({ token, eventId, day }: Scope, signal?: AbortSignal) {
  if (!supabase || !token || !valid(eventId) || (day && !valid(day))) return;
  const query = supabase.rpc('field_board', { p_token: token, p_event: eventId, p_day: day || null });
  const { data, error } = await (signal ? query.abortSignal(signal) : query);
  if (error || !data?.at || !Array.isArray(data.latest)) return;
  return data as Board;
}

function useBoard({ token, eventId, day }: Scope, fast: boolean, change?: unknown) {
  const [response, set] = useState<{ eventId: string; day?: string; token: string; data: Board }>();
  const data =
    response && response.eventId === eventId && response.day === day && response.token === token
      ? response.data
      : undefined;
  const [failed, fail] = useState(false);
  const refresh = useRef(() => {});
  useEffect(() => {
    let active = true,
      busy = false,
      again = false;
    const ctrl = new AbortController();
    const load = async () => {
      if (document.hidden || !active) return;
      if (busy) {
        again = true;
        return;
      }
      busy = true;
      try {
        const r = await fetchBoard({ token, eventId, day }, ctrl.signal);
        if (active) {
          fail(!r);
          if (r) set({ eventId, day, token, data: r });
        }
      } catch {
        if (active) fail(true);
      } finally {
        busy = false;
        if (again) {
          again = false;
          void load();
        }
      }
    };
    refresh.current = load;
    void load();
    const timer = setInterval(load, fast ? 5000 : 15000);
    document.addEventListener('visibilitychange', load);
    return () => {
      active = false;
      ctrl.abort();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', load);
    };
  }, [token, eventId, day, fast]);
  useEffect(() => {
    if (!change) return;
    const id = setTimeout(() => refresh.current(), 300);
    return () => clearTimeout(id);
  }, [change]);
  return { data, failed };
}

export function Station({
  title,
  active,
  gps,
  children,
  ...scope
}: Scope & { title: string; active: boolean; gps: boolean; change?: unknown; children: ReactNode }) {
  const [full, expand] = useState(false);
  const [online, net] = useState(true);
  const [server, checked] = useState<boolean>();
  const [camera, cam] = useState('รอตรวจ');
  const [playing, play] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = container.current;
    if (!active || !el) {
      play(false);
      return;
    }
    const update = () => {
      const v = el.querySelector('video');
      play(!!v && v.readyState >= 2 && !v.paused && !v.ended);
    };
    const events = ['playing', 'pause', 'ended', 'emptied', 'waiting'];
    update();
    events.forEach((name) => el.addEventListener(name, update, true));
    return () => events.forEach((name) => el.removeEventListener(name, update, true));
  }, [active]);
  const [run, check] = useState(0);
  const { data, failed } = useBoard(scope, false, scope.change);
  useScreenAwake(full && active);
  useEffect(() => {
    let current = true;
    const ping = async () => {
      net(navigator.onLine);
      const client = supabase;
      if (!navigator.onLine || !client) {
        checked(false);
        return;
      }
      const ctrl = new AbortController(),
        timer = setTimeout(() => ctrl.abort(), 6000);
      try {
        const r = await client.rpc('ops_ping').abortSignal(ctrl.signal);
        if (current) checked(r.data === true && !r.error);
      } catch {
        if (current) checked(false);
      } finally {
        clearTimeout(timer);
      }
    };
    void ping();
    async function inspect() {
      if (!navigator.mediaDevices?.getUserMedia) {
        cam('ไม่รองรับ');
        return;
      }
      try {
        const access = await navigator.permissions.query({ name: 'camera' as PermissionName });
        if (current)
          cam(access.state === 'granted' ? 'อนุญาตแล้ว' : access.state === 'denied' ? 'ถูกปิด' : 'รออนุญาต');
      } catch {
        if (current) cam('ทดสอบเมื่อเปิด');
      }
    }
    void inspect();
    const recheck = () => check((x) => x + 1);
    window.addEventListener('online', recheck);
    window.addEventListener('offline', recheck);
    const timer = setInterval(() => {
      if (!document.hidden) void ping();
    }, 30000);
    return () => {
      current = false;
      clearInterval(timer);
      window.removeEventListener('online', recheck);
      window.removeEventListener('offline', recheck);
    };
  }, [run, active]);
  useEffect(() => {
    if (!full) return;
    const back = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('dialog:modal') && !e.defaultPrevented) expand(false);
    };
    window.addEventListener('keydown', back);
    return () => window.removeEventListener('keydown', back);
  }, [full]);
  return (
    <div ref={container} className="field-station" data-focus={full}>
      <div className="field-heading">
        <div>
          <small>จุดสแกน</small>
          <strong>{title}</strong>
        </div>
        <button type="button" className="field-btn" onClick={() => expand(!full)}>
          {full ? <Minimize2 size={16} /> : <Expand size={16} />}
          {full ? 'ย่อจอ' : 'เต็มจอ'}
        </button>
      </div>
      <details className="field-ready" open={!active && !full}>
        <summary>
          ตรวจความพร้อม ·{' '}
          {online && server ? 'เซิร์ฟเวอร์พร้อม' : server === undefined ? 'กำลังตรวจสอบ' : 'ตรวจการเชื่อมต่อ'}
        </summary>
        <div>
          <span data-ok={active ? playing : camera === 'อนุญาตแล้ว'}>
            <Camera />
            กล้อง · {active ? (playing ? 'เปิดแล้ว' : 'กำลังเปิด') : camera}
          </span>
          <span data-ok={gps}>
            <MapPin />
            GPS · {gps ? 'พร้อม' : 'ไม่มีพิกัด'}
          </span>
          <span data-ok={online}>
            <Wifi />
            เน็ต · {online ? 'ออนไลน์' : 'ออฟไลน์'}
          </span>
          <span data-ok={!!server}>
            <Server />
            API · {server === undefined ? 'รอตรวจ' : server ? 'พร้อม' : 'ติดต่อไม่ได้'}
          </span>
        </div>
        <button type="button" className="field-btn" onClick={() => check((x) => x + 1)}>
          <RefreshCw size={14} />
          ตรวจอีกครั้ง
        </button>
      </details>
      {(!online || server === false) && (
        <p role="alert" className="field-warning">
          การเชื่อมต่อมีปัญหา รอผลจากเซิร์ฟเวอร์ก่อนให้ผ่าน
        </p>
      )}
      {children}
      <section className="field-recent">
        <div className="field-pair">
          <span>
            ฉันสแกนสำเร็จ <b>{data?.own ?? '–'}</b>
          </span>
          <span>
            รวมทุกจุด <b>{data?.total ?? '–'}</b> ครั้ง
          </span>
        </div>
        {failed && <small role="status">อัปเดตยอดไม่ได้ · ตรวจประวัติก่อนสแกนซ้ำ</small>}
        {data && (
          <>
            <small>5 รายการล่าสุดของฉัน · อัปเดต {when(data.at)}</small>
            {data.latest.slice(0, 5).map((r, i) => (
              <div key={r.at + i} className="field-row" data-kind={r.kind}>
                {r.kind === 'ok' ? <Check /> : <TriangleAlert />}
                <span>
                  {r.name && <b>{r.name} · </b>}
                  {r.reason}
                </span>
                <time>{when(r.at)}</time>
              </div>
            ))}
          </>
        )}
      </section>
    </div>
  );
}

function Trend({ values }: { values: number[] }) {
  const high = Math.max(1, ...values);
  const points = values
    .map((n, i) => [(i * 560) / Math.max(1, values.length - 1), 112 - (n * 100) / high].join(','))
    .join(' ');
  return (
    <figure className="field-trend">
      <figcaption>
        ผู้เข้าร่วมสะสม <b>{values.at(-1) ?? 0} คน</b>
      </figcaption>
      <svg viewBox="0 0 560 122" role="img" aria-label={'จำนวนสะสมแต่ละนาที ' + values.join(', ')}>
        {[12, 37, 62, 87, 112].map((y) => (
          <path key={y} d={'M0 ' + y + 'H560'} stroke="currentColor" opacity=".12" strokeDasharray="4 4" />
        ))}
        <polygon points={'0,112 ' + points + ' 560,112'} fill="currentColor" opacity=".1" />
        <polyline fill="none" stroke="currentColor" strokeWidth="3" strokeLinejoin="round" points={points} />
        {values.map((n, i) => (
          <circle
            key={i}
            cx={(i * 560) / Math.max(1, values.length - 1)}
            cy={112 - (n * 100) / high}
            r="3.5"
            fill="currentColor"
          >
            <title>{n} คน</title>
          </circle>
        ))}
      </svg>
      <div>
        <small>14 นาทีก่อน</small>
        <small>7 นาทีก่อน</small>
        <small>ตอนนี้</small>
      </div>
    </figure>
  );
}

export function LiveBoard({ title, ...scope }: Scope & { title: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [wall, show] = useState(false);
  const { data: d, failed } = useBoard(scope, wall);
  useScreenAwake(wall);
  if (!d?.series)
    return (
      <div className="field-placeholder ep-skeleton" role="status">
        {failed ? 'ไม่สามารถโหลดสรุปจุดสแกนได้' : 'กำลังโหลดสถิติจุดสแกน'}
      </div>
    );
  const alerts = d.missing + d.duplicates + d.mismatch;
  const content = (big: boolean) => (
    <>
      <div className="field-heading">
        <div>
          <small>
            <Activity size={14} />{' '}
            {failed ? 'ขาดการเชื่อมต่อ · ข้อมูลล่าสุด' : 'อัปเดตทุก ' + (big ? 5 : 15) + ' วินาที'} · {when(d.at)}
          </small>
          <strong>{big ? title : 'ภาพรวมจุดสแกน' + (scope.day ? ' · ' + title : '')}</strong>
        </div>
        <button
          className="field-btn"
          type="button"
          onClick={() => {
            if (big) dialog.current?.close();
            else {
              dialog.current?.showModal();
              show(true);
            }
          }}
        >
          {big ? (
            <>
              <X size={16} />
              ปิดจอ
            </>
          ) : (
            <>
              <Monitor size={16} />
              เปิดจอแสดงผล
            </>
          )}
        </button>
      </div>
      {big && (
        <Metrics
          items={[
            ['เข้าร่วมสะสม', d.entered],
            ['ยังไม่สแกนออก', d.remaining],
            ['จบกิจกรรม', d.complete],
            ['สแกนสำเร็จ (ครั้ง)', d.total],
          ]}
        />
      )}
      <div className="field-grid">
        <Trend values={d.series} />
        <div className="field-rates">
          <div>
            <strong>จุดสแกน · 60 วินาทีล่าสุด</strong>
            <small>ครั้ง/นาที</small>
          </div>
          {d.stations?.length ? (
            d.stations.map((s, i) => (
              <div key={i}>
                <span>{big ? 'จุด ' + (s.point || i + 1) : s.name}</span>
                <span>รวม {s.total} ครั้ง</span>
                <b>{s.rate}</b>
              </div>
            ))
          ) : (
            <small>ยังไม่มีประวัติการสแกน</small>
          )}
        </div>
      </div>
      {!big && (
        <div className="field-audit" data-warn={alerts > 0}>
          <strong>{alerts ? 'ตรวจสอบ Passcode' : 'ตรวจแล้ว ไม่พบ Passcode ผิดปกติ'}</strong>
          <div>
            รหัสซ้ำ {d.duplicates} · จับคู่ผิด {d.mismatch} · จบแล้วแต่ยังรอรหัส {d.missing} คน
          </div>
          <div>
            ยังไม่สแกนออก {d.remaining} คน ·{' '}
            {scope.day ? 'รหัสยังไม่แจก ' + d.free : 'คืนได้หลังปิดรอบ ' + d.recoverable} รหัส
          </div>
        </div>
      )}
    </>
  );
  return (
    <section className="field-board">
      {content(false)}
      <dialog className="field-wall" aria-label="จอแสดงผลกิจกรรม" onClose={() => show(false)} ref={dialog}>
        {wall && content(true)}
      </dialog>
    </section>
  );
}
