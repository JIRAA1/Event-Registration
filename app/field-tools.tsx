'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, CheckCircle2, Clipboard, Clock3, Download, Moon, Sun, X, ShieldCheck } from 'lucide-react';
import { supabase } from '@/lib/supabase';

export function useScreenAwake(active: boolean) {
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return;
    let live = true,
      busy = false,
      lock: WakeLockSentinel | undefined;
    const request = async () => {
      if (document.hidden || busy || (lock && !lock.released)) return;
      busy = true;
      try {
        const next = await navigator.wakeLock.request('screen');
        if (live && !document.hidden) lock = next;
        else await next.release();
      } catch {
        /* Low power mode and unsupported permissions are fine. */
      } finally {
        busy = false;
      }
    };
    void request();
    document.addEventListener('visibilitychange', request);
    return () => {
      live = false;
      document.removeEventListener('visibilitychange', request);
      void lock?.release().catch(() => {});
    };
  }, [active]);
}

type Install = Event & { prompt: () => Promise<void> };
export function FieldTools({ compact = false }: { compact?: boolean }) {
  const [dark, theme] = useState(false);
  const [prompt, install] = useState<Install>();
  const [standalone, installed] = useState(false);
  const help = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    try {
      theme(localStorage.getItem('aru-theme') === 'dark');
    } catch {}
    installed(
      matchMedia('(display-mode: standalone)').matches ||
        !!(navigator as Navigator & { standalone?: boolean }).standalone,
    );
    if ('serviceWorker' in navigator && location.protocol === 'https:')
      void navigator.serviceWorker.register('/field-sw.js').catch(() => {});
    if (compact) return;
    const offer = (e: Event) => {
      e.preventDefault();
      install(e as Install);
    };
    const done = () => {
      install(undefined);
      installed(true);
    };
    window.addEventListener('beforeinstallprompt', offer);
    window.addEventListener('appinstalled', done);
    return () => {
      window.removeEventListener('beforeinstallprompt', offer);
      window.removeEventListener('appinstalled', done);
    };
  }, [compact]);
  useEffect(() => {
    document.documentElement.classList.toggle('field-dark', dark);
    return () => document.documentElement.classList.remove('field-dark');
  }, [dark]);
  return (
    <div className="field-tools">
      <button
        aria-label={dark ? 'ใช้โหมดสว่าง' : 'ใช้โหมดมืด'}
        title={dark ? 'โหมดสว่าง' : 'โหมดมืด'}
        type="button"
        onClick={() => {
          theme(!dark);
          try {
            localStorage.setItem('aru-theme', dark ? 'light' : 'dark');
          } catch {}
        }}
      >
        {dark ? <Sun /> : <Moon />}
      </button>
      {!compact && !standalone && (
        <button
          type="button"
          aria-label="ติดตั้ง Event Pass"
          title="ติดตั้ง Event Pass"
          onClick={async () => {
            if (prompt) {
              install(undefined);
              try {
                await prompt.prompt();
                return;
              } catch {}
            }
            help.current?.showModal();
          }}
        >
          <Download />
        </button>
      )}
      <dialog ref={help} className="field-install" aria-label="ติดตั้ง Event Pass">
        <button type="button" aria-label="ปิด" onClick={() => help.current?.close()}>
          <X />
        </button>
        <img src="/field-192.png" width="54" height="54" alt="" />
        <h2>ติดตั้ง Event Pass</h2>
        <p>
          <b>iPhone หรือ iPad</b>
          <br />
          เปิดด้วย Safari กดแชร์ แล้วเลือก “เพิ่มไปยังหน้าจอโฮม”
        </p>
        <p>
          <b>Android หรือคอมพิวเตอร์</b>
          <br />
          เปิดเมนูเบราว์เซอร์ เลือก “ติดตั้งแอป” หรือ “เพิ่มลงในหน้าจอหลัก” หากมีตัวเลือกนี้
        </p>
        <small>การเปิดบัตรและสแกนต้องใช้อินเทอร์เน็ต</small>
      </dialog>
    </div>
  );
}

export function BottomMenu({ children, close }: { children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      id="mobile-menu"
      className="field-sheet"
      aria-label="เมนูบัญชี"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <nav aria-label="เมนูบัญชี">{children}</nav>
    </dialog>
  );
}

export function Countdown({
  starts,
  ends,
  offset = 0,
  closed = false,
  refresh,
}: {
  starts: string;
  ends: string;
  offset?: number;
  closed?: boolean;
  refresh?: () => void;
}) {
  const [now, tick] = useState(() => Date.now());
  useEffect(() => {
    if (closed) return;
    const id = setInterval(() => {
      if (!document.hidden) tick(Date.now());
    }, 1000);
    return () => clearInterval(id);
  }, [closed]);
  const time = now + offset,
    before = time < Date.parse(starts);
  const phase = before ? 'before' : time < Date.parse(ends) ? 'open' : 'ended';
  const last = useRef(phase);
  useEffect(() => {
    if (last.current !== phase && !closed) refresh?.();
    last.current = phase;
  }, [phase, closed, refresh]);
  const left = Math.ceil((Date.parse(before ? starts : ends) - time) / 1000);
  if (!Number.isFinite(left)) return null;
  const digits = (n: number) => String(n).padStart(2, '0');
  return (
    <div className="field-countdown" data-soon={!before && left < 600}>
      <Clock3 size={14} />
      {closed || left <= 0 ? (
        'หมดเวลาตามกำหนด'
      ) : (
        <>
          {before ? 'เปิดสแกนใน' : 'ปิดสแกนใน'}{' '}
          <b>
            {left >= 86400 ? Math.floor(left / 86400) + ' วัน ' : ''}
            {digits(Math.floor(left / 3600) % 24)}:{digits(Math.floor(left / 60) % 60)}:{digits(left % 60)}
          </b>
        </>
      )}
    </div>
  );
}

type Times = { starts?: string; ends?: string; at: string; offset: number };
function thaiTime(t?: string) {
  return t ? new Date(Date.parse(t) + 7 * 3600000).toISOString().slice(0, 16) : '';
}
export function EventClock({ token, id, edit = false }: { token: string; id: string; edit?: boolean }) {
  const [times, set] = useState<Times>();
  const [notice, tell] = useState('');
  const [busy, wait] = useState(false);
  useEffect(() => {
    if (!token || !supabase || !/^[a-f0-9-]{36}$/i.test(id)) return;
    let live = true;
    const client = supabase;
    const load = async () => {
      if (document.hidden) return;
      const { data } = await client.rpc('field_window', { p_token: token, p_event: id });
      if (live && data?.at) set({ ...data, offset: Date.parse(data.at) - Date.now() });
    };
    void load();
    const timer = edit ? undefined : setInterval(load, 60000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [id, token, edit]);
  if (!times) return null;
  const clock = times.starts && times.ends && (
    <Countdown starts={times.starts} ends={times.ends} offset={times.offset} />
  );
  if (!edit) return clock;
  return (
    <details className="field-clock">
      <summary>เวลานับถอยหลังบนบัตรนักศึกษา</summary>
      <p>เวลาไทย ใช้สำหรับแจ้งกำหนดการ การเปิดและปิดสแกนยังควบคุมด้วยตนเอง ล้างทั้งสองช่องเพื่อซ่อน</p>
      {clock}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!supabase || busy) return;
          const form = new FormData(e.currentTarget);
          const a = String(form.get('start') || ''),
            b = String(form.get('end') || '');
          if ((a || b) && (!a || !b || a >= b)) {
            tell('กรุณาระบุเวลาเริ่มและสิ้นสุดให้ถูกต้อง');
            return;
          }
          wait(true);
          try {
            const { data, error } = await supabase.rpc('field_window', {
              p_token: token,
              p_event: id,
              p_save: true,
              p_start: a ? a + ':00+07:00' : null,
              p_end: b ? b + ':00+07:00' : null,
            });
            if (error || !data?.at) tell('บันทึกเวลาไม่สำเร็จ');
            else {
              set({ ...data, offset: Date.parse(data.at) - Date.now() });
              tell('บันทึกเวลาแล้ว');
            }
          } finally {
            wait(false);
          }
        }}
      >
        <label>
          เริ่ม
          <input type="datetime-local" name="start" defaultValue={thaiTime(times.starts)} />
        </label>
        <label>
          สิ้นสุด
          <input type="datetime-local" name="end" defaultValue={thaiTime(times.ends)} />
        </label>
        <button className="field-btn" disabled={busy}>
          บันทึกเวลา
        </button>
      </form>
      <small role="status">{notice}</small>
    </details>
  );
}

type Notice = { event: string; phase: 'IN' | 'DONE' | 'OUT'; at?: string; ends?: string; code?: string };
export function announceVisit(info: Notice) {
  window.dispatchEvent(new CustomEvent('field-visit', { detail: info }));
}

export function VisitNotice() {
  const [notice, set] = useState<Notice>();
  const [copyState, setCopyState] = useState<'idle' | 'ok' | 'fail'>('idle');
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const show = (e: Event) => {
      setCopyState('idle');
      const next = (e as CustomEvent<Notice>).detail;
      set(next);
      // Only a confirmed attendance transition reaches this listener.
      try { navigator.vibrate?.(next.phase === 'IN' ? 100 : [100, 60, 100]); }
      catch { /* The visible receipt remains available without haptics. */ }
    };
    window.addEventListener('field-visit', show);
    return () => window.removeEventListener('field-visit', show);
  }, []);
  useEffect(() => {
    if (!notice) return;
    const node = ref.current!;
    node.showModal();
    const timer = notice.code && notice.phase !== 'IN' ? undefined : setTimeout(() => set(undefined), 10000);
    return () => {
      node.close();
      if (timer) clearTimeout(timer);
    };
  }, [notice]);
  if (!notice) return null;
  const label =
    notice.phase === 'IN'
      ? 'เช็กอินสำเร็จ'
      : notice.phase === 'OUT'
        ? 'สแกนออกสำเร็จ'
        : 'เข้าร่วมกิจกรรมสำเร็จ';
  const showCode = notice.phase !== 'IN' && Boolean(notice.code);
  const stamp = notice.at && Number.isFinite(Date.parse(notice.at))
    ? new Intl.DateTimeFormat('th-TH', {
        timeZone: 'Asia/Bangkok',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }).format(Date.parse(notice.at))
    : '';
  return (
    <dialog
      className="field-visit"
      ref={ref}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault();
        set(undefined);
      }}
    >
      <div>
        <CheckCircle2 size={54} />
      </div>
      <h2>{label}</h2>
      <b>{notice.event}</b>
      <p>
        <ShieldCheck size={16} /> บันทึกแล้ว {stamp}
      </p>
      {showCode && (
        <div className="field-visit-code">
          <span>Passcode</span>
          <code>{notice.code}</code>
          <button
            type="button"
            onClick={() => {
              if (!notice.code) return;
              navigator.clipboard
                ?.writeText(notice.code)
                .then(() => setCopyState('ok'))
                .catch(() => setCopyState('fail'));
            }}
          >
            {copyState === 'ok' ? <Check size={16} /> : <Clipboard size={16} />}
            {copyState === 'ok'
              ? 'คัดลอกแล้ว'
              : copyState === 'fail'
                ? 'เลือกข้อความเพื่อคัดลอก'
                : 'คัดลอก'}
          </button>
        </div>
      )}
      {notice.phase === 'IN' && (
        <small>
          {notice.ends
            ? 'สแกนออกก่อน ' +
              new Date(notice.ends).toLocaleTimeString('th-TH', {
                timeZone: 'Asia/Bangkok',
                hour: '2-digit',
                minute: '2-digit',
              }) +
              ' น.'
            : 'อย่าลืมสแกนออกก่อนปิดรอบ'}
        </small>
      )}
      <button type="button" onClick={() => set(undefined)}>
        รับทราบ
      </button>
    </dialog>
  );
}

export function useVisits(
  rows: { key: string; state: string; event: string; at?: string; ends?: string; single?: boolean; code?: string }[],
  session: string,
) {
  const prev = useRef<{ session: string; states: Map<string, string> }>({ session: '', states: new Map() });
  useEffect(() => {
    const before = prev.current;
    prev.current = { session, states: new Map(rows.map((r) => [r.key, r.state])) };
    if (!session || before.session !== session) return;
    for (const row of rows) {
      const old = before.states.get(row.key);
      if (!old || old === row.state || !['BOOKED', 'IN'].includes(old) || !['IN', 'DONE'].includes(row.state))
        continue;
      if (!row.at || !Number.isFinite(Date.parse(row.at))) continue;
      announceVisit({
        event: row.event,
        phase: row.state === 'IN' ? 'IN' : row.single ? 'DONE' : 'OUT',
        at: row.at,
        ends: row.ends,
        code: row.state === 'DONE' ? row.code : undefined,
      });
    }
  }, [rows, session]);
}

export async function hashSessionToken(token: string): Promise<string> {
  const bytes = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
