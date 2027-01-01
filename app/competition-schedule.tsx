'use client';
import MatchSeats from './match-seats';
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  CheckSquare,
  CircleHelp,
  Flag,
  ImagePlus,
  MapPin,
  Maximize2,
  Medal,
  Minimize2,
  Minus,
  Network,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings2,
  Trash2,
  Trophy,
  X,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { arrangeBracket } from '@/lib/competition-bracket';
import './competition-schedule.css';

type EventInfo = {
  id: string;
  title: string;
  revision: number;
  published: boolean;
  enabled: boolean;
  eventPublished: boolean;
};
const rounds = {
  group: 'รอบแบ่งสาย',
  first: 'รอบแรก',
  quarter: 'รอบก่อนรองชนะเลิศ',
  semi: 'รอบรองชนะเลิศ',
  third: 'ชิงอันดับ 3',
  final: 'รอบชิงชนะเลิศ',
  other: 'รอบทั่วไป',
};
const labels = {
  planned: 'รอแข่งขัน',
  delay: 'เลื่อนเวลา',
  live: 'กำลังแข่ง',
  done: 'จบแล้ว',
  cancel: 'ยกเลิก',
};
const formats = { sets: 'เซต', half: 'ครึ่ง', quarter: 'ควอเตอร์', round: 'รอบ' };
type Format = keyof typeof formats;
type Match = {
  id: number;
  day: string;
  start: string;
  end: string;
  venue: string;
  sport: string;
  round: keyof typeof rounds;
  group: string;
  format: Format;
  status: keyof typeof labels;
  a: string;
  b: string;
  byea: boolean;
  byeb: boolean;
  note: string;
  points?: number[][];
  winner?: string;
  played?: string[];
  total?: number[];
  goal?: number;
  partial?: boolean;
  reason?: string;
  removed: boolean;
};
type Data = {
  enabled: boolean;
  revision: number;
  days: string[];
  games: Match[];
  logos: Record<string, string>;
  faculties: string[];
};
type Options = 'details' | 'edit' | 'score' | 'logos' | 'delete' | 'publish' | 'clear' | 'restore';
type Save = (action: string, params: Record<string, unknown>, notice: string) => Promise<boolean>;
const code = (id: number) => 'M' + String(id).padStart(2, '0');
const today = () => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
const date = (s: string, style: 'long' | 'short' | 'weekday' = 'long') =>
  new Date(s + 'T00:00:00+07:00').toLocaleDateString('th-TH', {
    timeZone: 'Asia/Bangkok',
    ...(style === 'weekday'
      ? { weekday: 'short' }
      : {
          day: 'numeric',
          month: 'short',
          ...(style === 'long' ? { year: 'numeric', weekday: 'short' } : {}),
        }),
  });
const rank = (g: Match) => (g.round === 'group' ? 'สาย ' + g.group : rounds[g.round]);
const order = (a: Match, b: Match) => (a.day + a.start).localeCompare(b.day + b.start) || a.id - b.id;
const unique = (s: string[]) => Array.from(new Set(s)).sort((a, b) => a.localeCompare(b, 'th'));
const part = (f: Format, i: number) =>
  f === 'half'
    ? ['ครึ่งแรก', 'ครึ่งหลัง'][i] || 'ต่อเวลา ' + (i - 1)
    : f === 'quarter' && i >= 4
      ? 'OT ' + (i - 3)
      : formats[f] + ' ' + (i + 1);
const linked = (slot: string) => slot.startsWith('@');
const slotName = (d: Data, v: string) =>
  linked(v) ? d.games.find((g) => g.id === Number(v.slice(1)) && !g.removed)?.winner : v;
const errText = (e: unknown) => (e instanceof Error ? e.message : 'โหลดข้อมูลไม่สำเร็จ กรุณาลองอีกครั้ง');
async function api<T>(
  token: string,
  action: string,
  event: string | null = null,
  params: Record<string, unknown> = {},
): Promise<T> {
  if (!supabase) throw new Error('ยังไม่ได้เชื่อมต่อเซิร์ฟเวอร์');
  const { data, error } = await supabase.rpc('competition_schedule', {
    p_token: token,
    p_action: action,
    p_event: event,
    p_data: params,
  });
  if (error) throw new Error(error.message);
  return data as T;
}
function Window({
  children,
  close,
  wide,
  title,
  busy = false,
}: {
  children: ReactNode;
  close: () => void;
  wide?: boolean;
  title: string;
  busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    const node = ref.current!;
    node.showModal();
    return () => node.close();
  }, []);
  // The admin page has its own compact dialog and form styles. Mount outside it.
  return createPortal(
    <dialog
      className={'cs-box' + (wide ? ' cs-wide' : '') + (expanded ? ' cs-expanded' : '')}
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!busy) close();
      }}
    >
      <div className="cs-title">
        <strong>{title}</strong>
        {wide && (
          <button
            className="cs-expand"
            type="button"
            onClick={() => setExpanded(!expanded)}
            aria-label={expanded ? 'คืนขนาดหน้าต่าง' : 'ขยายเต็มจอ'}
            title={expanded ? 'คืนขนาดหน้าต่าง' : 'ขยายเต็มจอ'}
          >
            {expanded ? <Minimize2 /> : <Maximize2 />}
          </button>
        )}
        <button type="button" onClick={close} aria-label="ปิด" disabled={busy}>
          <X size={20} />
        </button>
      </div>
      {children}
    </dialog>,
    document.body,
  );
}
export default function CompetitionSchedule({ token, role, scope }: { token: string; role: string; scope?:string }) {
  const [events, setEvents] = useState<EventInfo[]>([]),
    [id, setId] = useState(''),
    [open, setOpen] = useState(false),
    [error, setError] = useState(false);
  const manager = role === 'ADMIN' || role === 'STAFF';
  const seq = useRef(0);
  const index = useCallback(async () => {
    const marker = ++seq.current;
    try {
      const list = (await api<EventInfo[]>(token, 'index')).filter(x=>!scope||x.id===scope);
      if (marker !== seq.current) return;
      if (!Array.isArray(list)) return;
      setError(false);
      setEvents(list);
      setId((old) => (list.some((e) => e.id === old) ? old : list[0]?.id || ''));
      if (!list.length) setOpen(false);
    } catch {
      if (marker === seq.current) {
        setError(true);
        if (!manager) {
          setEvents([]);
          setOpen(false);
        }
      }
    }
  }, [token, manager, scope]);
  useEffect(() => {
    const check = () => {
      if (!document.hidden) void index();
    };
    check();
    const timer = setInterval(check, 30000);
    document.addEventListener('visibilitychange', check);
    return () => {
      ++seq.current;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [index]);
  const current = events.find((e) => e.id === id);
  if (!current)
    return manager && error ? (
      <button className="cs-entry" onClick={index}>
        <RefreshCw size={16} /> โหลดตารางแข่งอีกครั้ง
      </button>
    ) : null;
  const visible = events.some((e) => e.published);
  return (
    <>
      <div className="cs-bar">
        {visible && (
          <button
            className="cs-entry"
            onClick={() => {
              if (!current.published) setId(events.find((e) => e.published)!.id);
              setOpen(true);
            }}
          >
            <Trophy size={18} />
            ตารางแข่ง
            <ChevronRight size={16} />
          </button>
        )}
        {manager && (
          <button className="cs-entry cs-config" onClick={() => setOpen(true)}>
            <Settings2 size={17} />
            จัดการตารางแข่ง
          </button>
        )}
      </div>
      {open && (
        <Window title={manager ? 'จัดการตารางแข่ง' : 'ตารางแข่งขัน'} wide close={() => setOpen(false)}>
          <div className="cs-body">
            {events.length > 1 && (
              <select aria-label="กิจกรรม" value={id} onChange={(e) => setId(e.target.value)}>
                {events.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.title}
                    {!e.published ? ' · ซ่อน' : ''}
                  </option>
                ))}
              </select>
            )}
            <Board role={role} key={id} token={token} manager={manager} event={current} index={index} />
          </div>
        </Window>
      )}
    </>
  );
}

function Board({
  role,
  event,
  token,
  manager,
  index,
}: {
  role:string;
  event: EventInfo;
  token: string;
  manager: boolean;
  index: () => Promise<void>;
}) {
  const [data, setData] = useState<Data | null>(null),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(''),
    [error, setError] = useState('');
  const [panel, setPanel] = useState<Options | null>(null),
    [matchId, setMatchId] = useState(0);
  const [mode, setMode] = useState<'daily' | 'tree' | 'bin'>('daily'),
    [day, setDay] = useState(''),
    [sport, setSport] = useState(''),
    [venue, setVenue] = useState('');
  const [selecting, setSelecting] = useState(false),
    [ids, setIds] = useState<number[]>([]);
  const seq = useRef(0),
    pending = useRef(false),
    rail = useRef<HTMLDivElement>(null);
  const reload = useCallback(async (keepDetails = false) => {
    const marker = ++seq.current;
    try {
      const d = await api<Data>(token, 'read', event.id);
      if (seq.current !== marker) return;
      setData(d);
      setError('');
      setSelecting(false);
      setIds([]);
      if (!keepDetails || !d.games.some((g) => g.id === matchId && !g.removed)) setPanel(null);
      const scheduled = d.days.filter((s) => d.games.some((g) => !g.removed && g.day === s));
      const days = scheduled.length ? scheduled : d.days;
      setDay((v) => (d.days.includes(v) ? v : days.find((s) => s >= today()) || days.at(-1) || ''));
    } catch (e) {
      if (seq.current === marker) {
        setError(errText(e));
        if (!manager) setData(null);
      }
    }
  }, [token, event.id, manager, matchId]);
  useEffect(() => {
    const watching = !manager && panel === 'details';
    if (!pending.current && (!data || event.revision > data.revision) && (!panel || watching) && !selecting) {
      void reload(watching);
    }
  }, [event.revision, reload, panel, selecting, data, manager]);
  useEffect(
    () => () => {
      ++seq.current;
    },
    [],
  );
  useEffect(() => {
    const row = rail.current;
    if (!row) return;
    const align = () => {
      const buttons = Array.from(row.querySelectorAll('button'));
      const selected = buttons.findIndex((button) => button.getAttribute('aria-pressed') === 'true');
      const gap = parseFloat(getComputedStyle(row).columnGap);
      const slots = Math.max(1, Math.floor((row.clientWidth + gap) / (72 + gap)));
      row.style.setProperty('--slots', String(slots));
      const first = buttons[Math.max(0, selected - Math.floor(slots / 2))];
      if (first) row.scrollLeft = first.offsetLeft - buttons[0].offsetLeft;
    };
    align();
    const observer = new ResizeObserver(align);
    observer.observe(row);
    return () => observer.disconnect();
  }, [day, mode, data?.days]);
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(''), 4200);
    return () => clearTimeout(t);
  }, [message]);
  const close = () => {
    if (!pending.current) {
      setPanel(null);
      setError('');
    }
  };
  const save: Save = async (action, params, notice) => {
    if (!manager || !data || pending.current) return false;
    pending.current = true;
    setBusy(true);
    setError('');
    setMessage('');
    ++seq.current;
    try {
      await api(token, action, event.id, { ...params, revision: data.revision });
      setPanel(null);
      setIds([]);
      setSelecting(false);
      setMessage(notice);
      await Promise.all([reload(), index()]);
      return true;
    } catch (e) {
      setError(errText(e));
      return false;
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  const warning = error && (
    <div role="alert" className="cs-warn">
      {error}
      <button onClick={() => void reload()} disabled={busy}>
        <RefreshCw size={15} />
        โหลดใหม่
      </button>
    </div>
  );
  if (!data) return <div>{warning || 'กำลังโหลดตารางแข่ง…'}</div>;
  const bin = mode === 'bin',
    live = data.games.filter((g) => !g.removed),
    deleted = data.games.filter((g) => g.removed);
  const pool = bin ? deleted : live,
    sports = unique(pool.map((g) => g.sport));
  const activeSport = sports.includes(sport)
    ? sport
    : mode === 'tree'
      ? live.find((g) => g.status !== 'cancel' && [g.a, g.b].some(linked))?.sport || sports[0] || ''
      : '';
  const venues = unique(live.map((g) => g.venue));
  const activeVenue = venues.includes(venue) ? venue : '';
  const filtered = pool.filter(
    (g) =>
      bin ||
      ((!activeSport || g.sport === activeSport) && (mode === 'tree' || !activeVenue || g.venue === activeVenue)),
  );
  const list = filtered.filter((g) => mode !== 'daily' || g.day === day).sort(order);
  const chosen = pool.filter((g) => ids.includes(g.id)).sort(order);
  const impacted = live.filter(
    (g) => !ids.includes(g.id) && [g.a, g.b].some((v) => linked(v) && ids.includes(+v.slice(1))),
  );
  const locked = impacted.filter((g) => g.points?.length);
  const game = data.games.find((g) => g.id === matchId);
  const restored = bin
    ? chosen.flatMap((g) =>
        [g.a, g.b]
          .filter((v) => linked(v) && deleted.some((p) => p.id === +v.slice(1)) && !ids.includes(+v.slice(1)))
          .map((v) => code(+v.slice(1))),
      )
    : [];
  const changeMode = (m: typeof mode) => {
    setMode(m);
    setSelecting(false);
    setIds([]);
    if (m === 'bin') {
      setSport('');
      setVenue('');
    }
    setError('');
  };
  const toggle = (id: number) => setIds((s) => (s.includes(id) ? s.filter((i) => i !== id) : [...s, id]));
  const show = (p: Options, id = 0) => {
    setError('');
    setPanel(p);
    setMatchId(id);
  };
  const all = list.length > 0 && list.every((g) => ids.includes(g.id));
  function tile(g: Match, node = false) {
    const classes = 'cs-card' + (node ? ' cs-node' : '') + (node && g.round === 'final' ? ' cs-final' : '');
    const item = (
      <>
        <div className="cs-row">
          <b>{node ? code(g.id) : g.sport}</b>
          {node && g.round === 'final' && <Trophy size={16} />}
          <small>{node ? rank(g) : rank(g) + ' · ' + code(g.id)}</small>
          <span className={'cs-status ' + g.status}>{labels[g.status]}</span>
        </div>
        {node ? (
          <Teams game={g} data={data!} />
        ) : (
          <div className="cs-game">
            <div>
              <strong>{g.start}</strong>
              <small>{mode === 'daily' ? 'ถึง ' + g.end : date(g.day, 'short')}</small>
            </div>
            <Teams game={g} data={data!} />
          </div>
        )}
        <div className="cs-place">
          {node && <strong>{date(g.day, 'short')} · {g.start}</strong>}
          <MapPin size={15} />
          <span title={g.venue}>{g.venue}</span>
          {!selecting && !node && (
            <small>{g.points ? 'ผลราย' + formats[g.format] : manager ? 'จัดการ' : 'รายละเอียด'} ›</small>
          )}
        </div>
      </>
    );
    return selecting ? (
      <label key={g.id} className={classes + ' cs-check'}>
        <input
          type="checkbox"
          checked={ids.includes(g.id)}
          onChange={() => toggle(g.id)}
          aria-label={'เลือก ' + code(g.id)}
        />
        <div>{item}</div>
      </label>
    ) : (
      <button className={classes} key={g.id} onClick={() => show('details', g.id)}>
        {item}
      </button>
    );
  }
  const counts = new Map<string, number>();
  for (const g of filtered) counts.set(g.day, (counts.get(g.day) || 0) + 1);
  const selectButton = manager && !selecting && (
    <button onClick={() => setSelecting(true)} disabled={busy}>
      <CheckSquare />
      เลือก
    </button>
  );
  return (
    <>
      <div className="cs-overview">
        <div className="cs-hero">
          <small>ตารางการแข่งขัน</small>
          <h2>{event.title}</h2>
          <span>
            {data.days.length
              ? date(data.days[0], 'short') + ' – ' + date(data.days.at(-1)!)
              : 'ยังไม่กำหนดวันแข่งขัน'}
          </span>
        </div>
        {manager && !selecting && (
          <div className="cs-manage">
            <div className="cs-row">
              <b>แสดงเมนูตารางแข่ง</b>
              <button
                role="switch"
                aria-label="แสดงเมนูตารางแข่ง"
                aria-checked={data.enabled}
                disabled={busy || (!event.eventPublished && !data.enabled)}
                onClick={() => show('publish')}
              >
                {data.enabled ? 'เปิด' : 'ปิด'}
              </button>
            </div>
            {!event.eventPublished && <small>ต้องเผยแพร่กิจกรรมก่อนเปิดตาราง</small>}
            <div className="cs-actions">
              <button className="cs-main" disabled={busy || !data.days.length} onClick={() => show('edit')}>
                <Plus />
                เพิ่มคู่แข่ง
              </button>
              <button onClick={() => show('logos')}>
                <ImagePlus />
                โลโก้คณะ
              </button>
              <button onClick={() => changeMode(bin ? 'daily' : 'bin')}>
                <RotateCcw />
                {bin ? 'กลับตาราง' : 'รายการที่ลบ (' + deleted.length + ')'}
              </button>
            </div>
          </div>
        )}
      </div>
      {message && (
        <div className="cs-ok" role="status">
          {message}
        </div>
      )}
      {!panel && warning}
      {!bin && (
        <div className="cs-controls">
          <div className="cs-tabs">
            <button aria-pressed={mode === 'daily'} disabled={selecting} onClick={() => changeMode('daily')}>
              <CalendarDays />
              รายวัน
            </button>
            <button disabled={selecting} aria-pressed={mode === 'tree'} onClick={() => changeMode('tree')}>
              <Network />
              สายแข่งขัน
            </button>
          </div>
          {sports.length > 0 && (
            <div className="cs-filter">
              <select aria-label="กีฬา" value={activeSport} onChange={(e) => setSport(e.target.value)}>
                {mode === 'daily' && <option value="">ทุกกีฬา</option>}
                {sports.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
              {mode === 'tree' && (
                <>
                  <span className="cs-count">ทุกวัน · {list.length} คู่</span>
                  {selectButton}
                </>
              )}
              {mode === 'daily' && (
                <select
                  aria-label="สนาม"
                  value={activeVenue}
                  onChange={(e) => setVenue(e.target.value)}
                >
                  <option value="">ทุกสนาม</option>
                  {venues.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              )}
            </div>
          )}
        </div>
      )}
      {mode === 'daily' && data.days.length > 0 && (
        <div className="cs-calendar">
          <button
            aria-label="วันก่อนหน้า"
            disabled={data.days.indexOf(day) <= 0}
            onClick={() => setDay(data.days[data.days.indexOf(day) - 1])}
          >
            <ChevronLeft />
          </button>
          <div className="cs-dates" ref={rail}>
            {data.days.map((d) => (
              <button
                key={d}
                aria-label={date(d) + ' · ' + (counts.get(d) || 0) + ' คู่'}
                aria-pressed={day === d}
                onClick={() => setDay(d)}
              >
                <small>{today() === d ? 'วันนี้' : date(d, 'weekday')}</small>
                {date(d, 'short')}
                <small>{counts.has(d) ? counts.get(d) + ' คู่' : '–'}</small>
              </button>
            ))}
          </div>
          <button
            aria-label="วันถัดไป"
            disabled={day === data.days.at(-1)}
            onClick={() => setDay(data.days[data.days.indexOf(day) + 1])}
          >
            <ChevronRight />
          </button>
        </div>
      )}
      {pool.length > 0 && (mode !== 'tree' || selecting) && (
        <div className="cs-tools">
          {selecting ? (
            <>
              <button
                onClick={() => {
                  setSelecting(false);
                  setIds([]);
                }}
                disabled={busy}
              >
                ยกเลิก
              </button>
              <button
                disabled={!list.length || busy}
                onClick={() =>
                  setIds((old) =>
                    all
                      ? old.filter((id) => !list.some((g) => g.id === id))
                      : Array.from(new Set([...old, ...list.map((g) => g.id)])),
                  )
                }
              >
                {all ? 'เอาติ๊กออก' : 'เลือกที่แสดง'}
              </button>
              <button
                className={bin ? 'cs-main' : 'cs-danger'}
                disabled={!chosen.length || busy}
                onClick={() => show(bin ? 'restore' : 'delete')}
              >
                {bin ? <RotateCcw /> : <Trash2 />}
                {bin ? 'กู้คืน' : 'ลบ'} ({chosen.length})
              </button>
            </>
          ) : (
            <>
              <b>
                {bin ? 'รายการที่ลบ' : day ? date(day) : 'ตารางแข่ง'} · {list.length} คู่
              </b>
              {selectButton}
            </>
          )}
        </div>
      )}
      {selecting && chosen.length > 0 && (
        <small className="cs-selected">
          เลือกไว้ {chosen.length} คู่
          {chosen.length > list.filter((g) => ids.includes(g.id)).length
            ? ' รวมคู่ที่อยู่นอกตัวกรองนี้ด้วย'
            : ''}
        </small>
      )}
      {!list.length ? (
        <div className="cs-empty">
          {mode === 'tree' ? <Network /> : <CalendarDays />}
          {bin ? 'ยังไม่มีรายการที่ลบ' : 'ยังไม่มีคู่แข่งขันในรายการนี้'}
          {mode === 'tree' && manager && (
            <small>เพิ่มคู่แข่งขัน แล้วเลือก “ผู้ชนะคู่…” ในช่องทีมของรอบถัดไปเพื่อสร้างแผนผัง</small>
          )}
        </div>
      ) : mode === 'tree' ? (
        <Bracket key={activeSport} games={list} manager={manager} tile={tile} />
      ) : (
        <div className="cs-cards">{list.map((g) => tile(g))}</div>
      )}
      {panel && (
        <Window
          busy={busy}
          close={close}
          title={
            {
              delete: 'ยืนยันลบการแข่งขัน',
              restore: 'กู้คืนการแข่งขัน',
              details: game?.sport || '',
              logos: 'โลโก้คณะ',
              edit: game ? 'แก้ไขคู่ ' + code(game.id) : 'เพิ่มคู่แข่ง',
              score: 'บันทึกผลการแข่งขัน',
              clear: 'ล้างผลคู่นี้',
              publish: data.enabled ? 'ซ่อนตารางแข่ง' : 'เปิดตารางแข่ง',
            }[panel]
          }
        >
          <div className="cs-body">
            <fieldset disabled={busy}>
              {(panel === 'delete' || panel === 'restore') && (
                <>
                  <h3>
                    {bin ? 'กู้คืน' : 'ลบ'} {chosen.length} คู่ที่เลือก
                  </h3>
                  <div className="cs-chosen">
                    {chosen.map((g) => (
                      <div key={g.id}>
                        <b>
                          {code(g.id)} · {g.sport} · {rank(g)}
                        </b>
                        <small>
                          {date(g.day, 'short')} {g.start} น. · {g.venue}
                        </small>
                        <Teams game={g} data={data} />
                      </div>
                    ))}
                  </div>
                  {bin ? (
                    restored.length > 0 ? (
                      <p className="cs-warn">เลือกคู่ก่อนหน้าด้วย {unique(restored).join(', ')}</p>
                    ) : (
                      <p>กู้คืนพร้อมคะแนนเดิม</p>
                    )
                  ) : locked.length ? (
                    <p className="cs-warn">
                      คู่ {locked.map((g) => code(g.id)).join(', ')} มีผลแล้ว
                      ย้อนกลับไปตรวจหรือล้างผลก่อนลบคู่ต้นทาง
                    </p>
                  ) : (
                    <>
                      {impacted.length > 0 && (
                        <p className="cs-warn">
                          คู่ {impacted.map((g) => code(g.id)).join(', ')} ยังอยู่ในตาราง
                          ช่องผู้ชนะที่เกี่ยวข้องจะเปลี่ยนเป็น “รอจัดทีม”
                        </p>
                      )}
                      <p>กู้คืนคู่แข่งและคะแนนได้จากรายการที่ลบ</p>
                    </>
                  )}
                  <button
                    className={bin ? 'cs-main' : 'cs-danger'}
                    disabled={bin ? !!restored.length : !!locked.length}
                    onClick={() =>
                      void save(
                        bin ? 'restore' : 'trash',
                        { ids },
                        (bin ? 'กู้คืน' : 'ลบ') + 'แล้ว ' + ids.length + ' คู่',
                      )
                    }
                  >
                    {bin ? 'ยืนยันกู้คืน' : 'ยืนยันลบ'} {ids.length} คู่
                  </button>
                  <button className="cs-all" onClick={close}>
                    ยกเลิก
                  </button>
                </>
              )}
              {panel === 'publish' && (
                <>
                  <p>
                    {data.enabled
                      ? 'เมนูจะหายจากหน้านักศึกษาและสตาฟสโมสร ข้อมูลยังอยู่ในหน้าจัดการ'
                      : 'นักศึกษาและสตาฟทุกส่วนจะเห็นตารางของ ' + event.title}
                  </p>
                  <button
                    className="cs-main"
                    onClick={() =>
                      void save(
                        'publish',
                        { enabled: !data.enabled },
                        data.enabled ? 'ซ่อนตารางแล้ว' : 'เปิดตารางแล้ว',
                      )
                    }
                  >
                    ยืนยัน{data.enabled ? 'ซ่อน' : 'เปิด'}ตารางแข่ง
                  </button>
                </>
              )}
              {panel === 'logos' && <Logos data={data} save={save} fail={setError} />}
              {panel === 'details' && game && (
                <>
                  <div className="cs-row">
                    <b>
                      {code(game.id)} · {rank(game)}
                    </b>
                    <span className={'cs-status ' + game.status}>{labels[game.status]}</span>
                  </div>
                  <Teams game={game} data={data} />
                  <Results g={game} data={data} />
                  <p>
                    {date(game.day)} · {game.start} – {game.end} น.
                  </p>
                  <p>{game.venue}</p>
                  {!bin && game.status!=='cancel'&&<MatchSeats key={game.id} token={token} eventId={event.id} match={game.id} role={role}/>}
                  {game.note && <p className="cs-warn">{game.note}</p>}
                  {!bin &&
                    live
                      .filter((g) => [g.a, g.b].includes('@' + game.id))
                      .map((g) => (
                        <button className="cs-link" key={g.id} onClick={() => show('details', g.id)}>
                          ผู้ชนะไปคู่ {code(g.id)} · {date(g.day, 'short')} {g.start} น. ›
                        </button>
                      ))}
                  {!bin &&
                    [game.a, game.b]
                      .filter((s) => linked(s) && live.some((g) => g.id === +s.slice(1)))
                      .map((v) => (
                        <button key={v} className="cs-link" onClick={() => show('details', +v.slice(1))}>
                          ดูคู่ก่อนหน้า {code(+v.slice(1))} ›
                        </button>
                      ))}
                  {manager && !bin && (
                    <>
                      {game.status !== 'cancel' && [game.a, game.b].every((s) => slotName(data, s)) ? (
                        <button className="cs-main" onClick={() => show('score', game.id)}>
                          <Medal />
                          บันทึกผลราย{formats[game.format]}
                        </button>
                      ) : (
                        <small>ต้องมีทั้งสองทีมและไม่ยกเลิกการแข่งขันจึงจะบันทึกผลได้</small>
                      )}
                      <button className="cs-all" onClick={() => show('edit', game.id)}>
                        <Pencil />
                        แก้ไขการแข่งขัน
                      </button>
                      {game.points && (
                        <button className="cs-link" onClick={() => show('clear', game.id)}>
                          ล้างผลคู่นี้
                        </button>
                      )}
                    </>
                  )}
                </>
              )}
              {panel === 'clear' && game && (
                <>
                  <p>คะแนนและผู้ชนะคู่ {code(game.id)} จะถูกล้าง คู่ถัดไปจะกลับไปรอผล</p>
                  <button
                    className="cs-danger"
                    onClick={() => void save('score', { id: game.id, clear: true }, 'ล้างผลแล้ว')}
                  >
                    ยืนยันล้างผล
                  </button>
                </>
              )}
              {panel === 'edit' && (
                <Editor
                  data={data}
                  game={game}
                  day={day}
                  sport={activeSport}
                  venue={mode === 'daily' ? activeVenue : ''}
                  save={async (a, input, n) => {
                    const ok = await save(a, input, n);
                    if (ok) {
                      setDay(String(input.day));
                      if (mode !== 'tree') setMode('daily');
                      setSport(mode === 'tree' ? String(input.sport).trim() : '');
                      setVenue('');
                    }
                    return ok;
                  }}
                />
              )}
              {panel === 'score' && game && <Score game={game} data={data} save={save} />}
            </fieldset>
            {busy && <p role="status">กำลังบันทึก…</p>}
            {warning}
          </div>
        </Window>
      )}
    </>
  );
}

function Bracket({
  games,
  manager,
  tile,
}: {
  games: Match[];
  manager: boolean;
  tile: (game: Match, node?: boolean) => ReactNode;
}) {
  const { nodes, edges, columns, rows, standalone } = arrangeBracket(games);
  const groups = unique(standalone.map(rank)).sort(
    (a, b) => Object.values(rounds).indexOf(a) - Object.values(rounds).indexOf(b),
  );
  const viewport = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState<number | 'fit' | null>(null);
  const connected = nodes.length > 0;
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      const width = el.clientWidth;
      const height = parseFloat(getComputedStyle(el).maxHeight);
      setAvailable((prev) => prev.width === width && prev.height === height ? prev : { width, height });
    });
    observer.observe(el);
    const dialog = el.closest('dialog');
    if (dialog) observer.observe(dialog);
    return () => observer.disconnect();
  }, [connected]);

  const cardWidth = 304, cardHeight = 166, columnGap = 68, rowGap = 22, inset = 14;
  const x = (column: number) => inset + column * (cardWidth + columnGap);
  const y = (row: number) => inset + row * (cardHeight + rowGap);
  const width = x(columns) - columnGap + inset;
  const height = y(rows) - rowGap + inset;
  const widthScale = available.width && connected ? available.width / width : 1;
  const heightScale = available.height && connected ? available.height / height : 1;
  // Keep text readable on narrow screens. Users can still request an overview.
  const oneCard = available.width / (cardWidth + 2 * inset);
  const scale = zoom === 'fit'
    ? Math.min(1.45, widthScale, heightScale)
    : zoom ?? Math.min(1, widthScale >= 0.8 ? widthScale : oneCard);
  useEffect(() => {
    if (zoom === 'fit') viewport.current?.scrollIntoView({ block: 'nearest' });
  }, [zoom, scale]);
  const scroll = (dir: number) => viewport.current?.scrollBy({
    left: dir * (cardWidth + columnGap) * scale,
    behavior: 'smooth',
  });
  return (
    <>
      {connected && (
        <section className="cs-bracket" aria-label="แผนผังการแข่งขัน">
          <div className="cs-legend">
            <h3><Network size={18} /> แผนผังการแข่งขัน</h3>
            <div className="cs-lines">
              <span>ผ่านเข้ารอบ</span>
              <span>รอผล</span>
            </div>
            <div className="cs-zoom">
              {available.width > 0 && width * scale > available.width + 1 && (
                <>
                  <button aria-label="เลื่อนแผนผังไปซ้าย" onClick={() => scroll(-1)}><ChevronLeft /></button>
                  <button aria-label="เลื่อนแผนผังไปขวา" onClick={() => scroll(1)}><ChevronRight /></button>
                </>
              )}
              <button aria-label="ย่อแผนผัง" disabled={scale <= 0.4} onClick={() => setZoom(Math.max(0.4, scale - 0.15))}>
                <Minus />
              </button>
              <button aria-label="ขนาดจริง" title="ขนาดจริง" onClick={() => setZoom(1)}>
                {Math.round(scale * 100)}%
              </button>
              <button aria-label="ขยายแผนผัง" disabled={scale >= 1.45} onClick={() => setZoom(Math.min(1.45, scale + 0.15))}>
                <Plus />
              </button>
              <button onClick={() => setZoom('fit')}>พอดีจอ</button>
            </div>
          </div>
          <div className="cs-viewport" ref={viewport} tabIndex={0} role="region" aria-label="สายแข่งขัน เลื่อนดูแต่ละรอบ">
            <div className="cs-frame" style={{ width: width * scale, height: height * scale }}>
              <div className="cs-draw" style={{ width, height, transform: 'scale(' + scale + ')' }}>
                <svg width={width} height={height} aria-hidden="true">
                  {edges.map(({ from, to, slot }) => {
                    const start = x(from.column) + cardWidth;
                    const end = x(to.column);
                    const a = y(from.row) + cardHeight / 2;
                    const b = y(to.row) + cardHeight / 2 + (slot ? 21 : -21);
                    const mid = end - columnGap / 2;
                    return (
                      <g key={from.game.id} className={from.game.winner ? 'cs-advanced' : 'cs-waiting'}>
                        <path d={`M ${start} ${a} H ${mid - 16} C ${mid + 16} ${a} ${mid - 16} ${b} ${mid + 16} ${b} H ${end}`} />
                        <circle cx={end - 3} cy={b} r="4" />
                      </g>
                    );
                  })}
                </svg>
                {nodes.map(({ game, column, row }) => (
                  <div
                    key={game.id}
                    className="cs-position"
                    style={{ left: x(column), top: y(row), width: cardWidth, height: cardHeight }}
                  >
                    {tile(game, true)}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}
      {standalone.length > 0 && (
        <>
          <div className="cs-unlinked">
            <h3>{connected ? 'คู่แข่งขันอื่น ๆ' : 'คู่แข่งขันแยกตามรอบ'}</h3>
            {manager && <small>เชื่อมสายโดยเลือก “ผู้ชนะคู่…” ในช่องทีมของคู่รอบถัดไป</small>}
          </div>
          <div className="cs-tree">
            {groups.map((r) => (
              <section key={r}>
                <h3><Flag size={16} />{r}</h3>
                {standalone.filter((g) => rank(g) === r).map((g) => tile(g))}
              </section>
            ))}
          </div>
        </>
      )}
    </>
  );
}

function Badge({ name, data }: { name?: string | null; data: Data }) {
  const src = name && data.logos[name];
  return src && src.startsWith('data:image/png;base64,') ? (
    <img className="cs-badge" src={src} alt="" />
  ) : (
    <span className="cs-badge">{name ? name.replace(/^คณะ/, '').slice(0, 2) : <CircleHelp size={17} />}</span>
  );
}
function Teams({ game: g, data }: { game: Match; data: Data }) {
  return (
    <div className="cs-teams">
      {[g.a, g.b].map((v, i) => {
        const name = g.removed && g.played ? g.played[i] : slotName(data, v);
        const src = linked(v) ? data.games.find((p) => p.id === +v.slice(1) && !p.removed) : null;
        return (
          <div key={i} className={name && g.winner === name ? 'cs-winner' : !name ? 'cs-pending' : undefined}>
            <Badge name={name} data={data} />
            <span title={name}>
              {name || (!src ? 'รอจัดทีม' : 'รอผู้ชนะคู่ ' + code(src.id))}
              {(i ? g.byeb : g.byea) && <small>ผ่านรอบแรก</small>}
              {name && src && <small>ชนะคู่ {code(src.id)}</small>}
            </span>
            {name && g.winner === name && <Trophy size={16} />}
            <b>{g.total?.[i]}</b>
          </div>
        );
      })}
    </div>
  );
}
function Results({ g, data }: { g: Match; data: Data }) {
  if (!g.points) return null;
  return (
    <>
      <h3>
        ผลราย{formats[g.format]}{' '}
        {g.format === 'sets' ? ' · ชนะ ' + g.goal + ' ใน ' + (2 * (g.goal || 2) - 1) : ''}
      </h3>
      <table>
        <thead>
          <tr>
            <th>ช่วงแข่งขัน</th>
            {g.played?.map((n) => (
              <th key={n}>
                <Badge name={n} data={data} />
                {n}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {g.points.map(([a, b], i) => (
            <tr key={i}>
              <th>
                {part(g.format, i)}
                {g.partial && i === g.points!.length - 1 && <small>กำลังแข่ง</small>}
              </th>
              <td className={a > b ? 'lead' : ''}>{a}</td>
              <td className={b > a ? 'lead' : ''}>{b}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th>{g.format === 'sets' ? 'เซตที่ชนะ' : 'รวม'}</th>
            <td>{g.total?.[0]}</td>
            <td>{g.total?.[1]}</td>
          </tr>
        </tfoot>
      </table>
      {g.winner && <p className="cs-ok">ผู้ชนะ · {g.winner}</p>}
      {g.reason && <p>{g.reason}</p>}
    </>
  );
}
function Logos({ data, save, fail }: { data: Data; save: Save; fail: (s: string) => void }) {
  const [loading, setLoading] = useState(false);
  async function upload(faculty: string, file: File) {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024)
      return fail('เลือก PNG, JPG หรือ WebP ไม่เกิน 5 MB');
    setLoading(true);
    try {
      const img = await createImageBitmap(file);
      const c = document.createElement('canvas');
      c.width = c.height = 144;
      const scale = 144 / Math.max(img.width, img.height),
        w = img.width * scale,
        h = img.height * scale;
      c.getContext('2d')!.drawImage(img, (144 - w) / 2, (144 - h) / 2, w, h);
      img.close();
      await save('logo', { faculty, logo: c.toDataURL('image/png') }, 'บันทึกโลโก้แล้ว');
    } catch {
      fail('อ่านภาพไม่ได้ กรุณาลองรูปใหม่');
    } finally {
      setLoading(false);
    }
  }
  return (
    <>
      <p>ใช้โลโก้เดียวกันทุกกีฬาในกิจกรรมนี้ · PNG, JPG หรือ WebP ไม่เกิน 5 MB</p>
      {data.faculties.map((name) => (
        <div key={name} className="cs-logo">
          <div className="cs-row">
            <Badge name={name} data={data} />
            <b>{name}</b>
          </div>
          <div className="cs-actions">
            <label>
              เลือกรูป
              <input
                disabled={loading}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void upload(name, f);
                  e.target.value = '';
                }}
              />
            </label>
            {data.logos[name] && (
              <button
                disabled={loading}
                onClick={() => void save('logo', { faculty: name, logo: '' }, 'คืนค่าแล้ว')}
              >
                คืนค่าเดิม
              </button>
            )}
          </div>
        </div>
      ))}
    </>
  );
}
function Editor({
  game: g,
  data,
  day,
  sport,
  venue,
  save,
}: {
  game?: Match;
  data: Data;
  day: string;
  sport: string;
  venue: string;
  save: Save;
}) {
  const [discipline, setDiscipline] = useState(g?.sport || sport),
    [round, setRound] = useState<string>(g?.round || 'group');
  const [format, setFormat] = useState<Format>(g?.format || suggest(sport));
  function suggest(s: string): Format {
    return /วอลเลย์|ตะกร้อ|แบด|เทนนิส/.test(s)
      ? 'sets'
      : /ฟุตบอล|ฟุตซอล/.test(s)
        ? 'half'
        : /บาส/.test(s)
          ? 'quarter'
          : 'round';
  }
  const before = data.games
    .filter(
      (p) =>
        p.sport === discipline.trim() &&
        !p.removed &&
        p.status !== 'cancel' &&
        p.id !== g?.id &&
        !['final', 'third'].includes(p.round),
    )
    .sort(order);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget));
    void save(
      'save',
      { ...f, id: g?.id, byea: f.byea === 'on', byeb: f.byeb === 'on', format, round },
      'บันทึกคู่แข่งขันแล้ว',
    );
  }
  return (
    <form onSubmit={submit} className="cs-form cs-editor">
      <label>
        วันแข่งขัน
        <select name="day" required defaultValue={g?.day || day}>
          {data.days.map((d) => (
            <option value={d} key={d}>
              {date(d)}
            </option>
          ))}
        </select>
      </label>
      <div>
        <label>
          เวลาเริ่ม
          <input name="start" type="time" defaultValue={g?.start || '09:00'} required />
        </label>
        <label>
          เวลาจบ
          <input name="end" type="time" defaultValue={g?.end || '10:00'} required />
        </label>
      </div>
      <label>
        กีฬา
        <input
          required
          maxLength={120}
          name="sport"
          list="csSport"
          placeholder="เช่น ฟุตบอลชาย"
          value={discipline}
          onChange={(e) => {
            setDiscipline(e.target.value);
            if (!g) setFormat(suggest(e.target.value));
          }}
        />
      </label>
      <datalist id="csSport">
        {unique([
          ...data.games.map((x) => x.sport),
          'ฟุตบอลชาย',
          'ฟุตซอลหญิง',
          'วอลเลย์บอลหญิง',
          'บาสเกตบอลชาย',
        ]).map((v) => (
          <option key={v}>{v}</option>
        ))}
      </datalist>
      <label>
        สนาม
        <input required maxLength={140} name="venue" list="csVenues" defaultValue={g?.venue || venue} />
      </label>
      <datalist id="csVenues">
        {unique(data.games.map((x) => x.venue)).map((v) => (
          <option key={v}>{v}</option>
        ))}
      </datalist>
      <div>
        <label>
          รอบ
          <select value={round} onChange={(e) => setRound(e.target.value)}>
            {Object.entries(rounds).map(([v, label]) => (
              <option value={v} key={v}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {round === 'group' && (
          <label>
            สาย
            <select name="group" defaultValue={g?.group || 'A'}>
              {'ABCDEFGH'.split('').map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
        )}
      </div>
      {(['a', 'b'] as const).map((key, i) => (
        <section key={key}>
          <label>
            ทีมที่ {i + 1}
            <select name={key} required defaultValue={g?.[key] || ''}>
              <option value="">เลือกทีม</option>
              {g && linked(g[key]) && !before.some((p) => '@' + p.id === g[key]) && (
                <option value={g[key]}>รอจัดทีม</option>
              )}
              <optgroup label="คณะ">
                {data.faculties.map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </optgroup>
              {round !== 'group' && (
                <optgroup label="ผู้ชนะจากคู่ก่อนหน้า">
                  {before.map((p) => (
                    <option key={p.id} value={'@' + p.id}>
                      ผู้ชนะคู่ {code(p.id)} · {rank(p)} · {date(p.day, 'short')} {p.start}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </label>
          {!['group', 'first'].includes(round) && (
            <label className="cs-inline">
              <input name={'bye' + key} type="checkbox" defaultChecked={i ? g?.byeb : g?.byea} />
              ผ่านรอบแรก รอผู้ชนะอีกคู่
            </label>
          )}
        </section>
      ))}
      <div>
        <label>
          รูปแบบคะแนน
          <select value={format} onChange={(e) => setFormat(e.target.value as Format)}>
            {Object.entries(formats).map(([v, label]) => (
              <option value={v} key={v}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          สถานะ
          <select name="status" defaultValue={g?.status || 'planned'}>
            {Object.entries(labels)
              .filter(([v]) => !['live', 'done'].includes(v) || v === g?.status)
              .map(([v, label]) => (
                <option value={v} key={v}>
                  {label}
                </option>
              ))}
          </select>
        </label>
      </div>
      <label>
        หมายเหตุ
        <input
          name="note"
          defaultValue={g?.note}
          maxLength={300}
          placeholder="เช่น เปลี่ยนเวลา หรือย้ายสนาม"
        />
      </label>
      <button className="cs-main">บันทึกการแข่งขัน</button>
    </form>
  );
}
function Score({ game: g, data, save }: { game: Match; data: Data; save: Save }) {
  const sets = g.format === 'sets';
  const [goal, setGoal] = useState(g.goal || 2),
    [partial, setPartial] = useState(!!g.partial),
    [error, setError] = useState('');
  const [rows, setRows] = useState(
    Math.max(g.points?.length || 0, g.format === 'quarter' ? 4 : g.format === 'half' ? 2 : 3),
  );
  const count = sets ? goal * 2 - 1 : rows;
  const [scores, setScores] = useState(() =>
    Array.from({ length: 12 }, (_, i) => [0, 1].map((j) => String(g.points?.[i]?.[j] ?? ''))),
  );
  const teams = [g.a, g.b].map((v) => slotName(data, v)!);
  const pairs = scores.slice(0, count).filter((p) => p.some(Boolean));
  const totals = [0, 0];
  pairs.forEach(([a, b], i) => {
    if (!a || !b) return;
    if (sets) {
      if (+a !== +b && (!partial || i !== pairs.length - 1)) totals[+a > +b ? 0 : 1]++;
    } else {
      totals[0] += +a;
      totals[1] += +b;
    }
  });
  const tie = !sets && totals[0] === totals[1];
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const final = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'done';
    if (pairs.length === 0 || scores.slice(0, pairs.length).some((p) => !p.every(Boolean)))
      return setError('กรอกคะแนนให้ครบทั้งสองทีม เรียงจากช่วงแรก');
    if (final && partial) return setError('เอาเครื่องหมายเซตที่ยังไม่จบออกก่อนยืนยัน');
    setError('');
    void save(
      'score',
      {
        ...Object.fromEntries(new FormData(e.currentTarget)),
        id: g.id,
        points: pairs.map((p) => p.map(Number)),
        final,
        partial,
        goal,
      },
      final ? 'ยืนยันผลแล้ว' : 'บันทึกคะแนนแล้ว',
    );
  }
  return (
    <form className="cs-form" onSubmit={submit}>
      <h3>
        {g.sport} · {code(g.id)}
      </h3>
      {sets ? (
        <label>
          เกณฑ์ชนะ
          <select
            value={goal}
            onChange={(e) => {
              if (e.target.value === '2' && scores.slice(3).some((r) => r.some(Boolean)))
                return setError('กรุณาเอาคะแนนเซต 4–5 ออกก่อน');
              setGoal(+e.target.value);
              setError('');
            }}
          >
            <option value="2">2 ใน 3 เซต</option>
            <option value="3">3 ใน 5 เซต</option>
          </select>
        </label>
      ) : (
        <p>กรอกคะแนนที่ทำได้ในแต่ละช่วง ระบบจะบวกคะแนนรวมให้</p>
      )}
      <table>
        <thead>
          <tr>
            <th>ช่วงแข่งขัน</th>
            {teams.map((name) => (
              <th key={name}>
                <Badge name={name} data={data} />
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {scores.slice(0, count).map((p, i) => (
            <tr key={i}>
              <th>{part(g.format, i)}</th>
              {p.map((v, j) => (
                <td key={j}>
                  <input
                    aria-label={part(g.format, i) + ' ' + teams[j]}
                    type="number"
                    min="0"
                    max="999"
                    inputMode="numeric"
                    value={v}
                    onChange={(e) => {
                      const next = scores.map((row) => [...row]);
                      next[i][j] = e.target.value;
                      setScores(next);
                    }}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th>{sets ? 'เซตที่ชนะ' : 'รวม'}</th>
            <td>{totals[0]}</td>
            <td>{totals[1]}</td>
          </tr>
        </tfoot>
      </table>
      {sets ? (
        <label className="cs-inline">
          <input type="checkbox" checked={partial} onChange={(e) => setPartial(e.target.checked)} />
          เซตล่าสุดกำลังแข่ง
        </label>
      ) : (
        rows < 12 && (
          <button type="button" onClick={() => setRows(rows + 1)}>
            + เพิ่มช่วงแข่งขัน
          </button>
        )
      )}
      {tie && (
        <>
          <label>
            ผู้ชนะกรณีคะแนนเสมอ
            <select
              name="decide"
              defaultValue={g.winner === teams[0] ? 'a' : g.winner === teams[1] ? 'b' : ''}
            >
              <option value="">เสมอ</option>
              <option value="a">{teams[0]}</option>
              <option value="b">{teams[1]}</option>
            </select>
          </label>
          <input
            name="reason"
            aria-label="วิธีตัดสิน"
            placeholder="เช่น ชนะจุดโทษ 4–3"
            maxLength={140}
            defaultValue={g.reason || ''}
          />
        </>
      )}
      {error && (
        <p role="alert" className="cs-warn">
          {error}
        </p>
      )}
      <div className="cs-actions">
        <button value="live">บันทึกระหว่างแข่ง</button>
        <button value="done" className="cs-main">
          ยืนยันจบเกม
        </button>
      </div>
    </form>
  );
}
