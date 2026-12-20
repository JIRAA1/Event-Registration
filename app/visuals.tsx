'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowDownLeft,
  ArrowUpRight,
  CalendarDays,
  CheckCircle2,
  CircleAlert,
  Clock3,
  DoorOpen,
  Hourglass,
  Ticket,
  Users,
  UserRoundCheck,
  XCircle,
  type LucideIcon,
} from 'lucide-react';

const icons = [
  Users,
  UserRoundCheck,
  ArrowDownLeft,
  Activity,
  ArrowUpRight,
  Clock3,
  DoorOpen,
  CircleAlert,
  Ticket,
  Ticket,
  Ticket,
];
function Counter({ value }: { value: number }) {
  const [count, set] = useState(value);
  const previous = useRef(value);
  useEffect(() => {
    const from = previous.current;
    previous.current = value;
    if (from === value || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      set(value);
      return;
    }
    const start = performance.now();
    let frame = 0;
    function step(now: number) {
      const t = Math.min(1, Math.max(0, (now - start) / 420));
      set(Math.round(from + (value - from) * (1 - (1 - t) ** 3)));
      if (t < 1) frame = requestAnimationFrame(step);
    }
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return (
    <span className="field-number" aria-label={String(value)}>
      {count.toLocaleString('th-TH')}
    </span>
  );
}
export function Metrics({ items }: { items: (readonly [string, string | number, LucideIcon?])[] }) {
  return (
    <div className="ep-metrics">
      {items.map(([label, n, icon], i) => {
        const Icon = icon || icons[i % icons.length];
        return (
          <div key={label}>
            <Icon size={19} />
            <strong>{typeof n === 'number' ? <Counter value={n} /> : n}</strong>
            <span>{label}</span>
          </div>
        );
      })}
    </div>
  );
}

type Visit = { time?: string; faculty?: string; day?: string };
export function Analytics({
  visits,
  total,
  entered,
  complete,
  days,
  codes,
  issued,
}: {
  visits: Visit[];
  total: number;
  entered: number;
  complete: number;
  days?: string[];
  codes: number;
  issued: number;
}) {
  const [tab, setTab] = useState('รายชั่วโมง');
  const hours = Array<number>(24).fill(0);
  const faculties = new Map<string, number>();
  const daily = new Map<string, number>((days || []).map((x) => [x, 0]));
  for (const row of visits) {
    if (!row.time) continue;
    const hour = (new Date(row.time).getUTCHours() + 7) % 24;
    if (Number.isFinite(hour)) hours[hour]++;
    const name = row.faculty || 'ไม่ระบุคณะ';
    faculties.set(name, (faculties.get(name) || 0) + 1);
    if (row.day) daily.set(row.day, (daily.get(row.day) || 0) + 1);
  }
  const peak = Math.max(1, ...hours);
  const bars = tab === 'รายวัน' ? [...daily] : [...faculties].sort((a, b) => b[1] - a[1]);
  const high = Math.max(1, ...bars.map((x) => x[1]));
  const percent = total ? Math.min(100, Math.round((100 * entered) / total)) : 0;
  return (
    <div className="ep-analytics">
      <div>
        <h3>
          <Users size={18} /> สัดส่วนผู้มางาน
        </h3>
        <div className="ep-donut-row">
          <div
            className="ep-donut"
            style={{ background: 'conic-gradient(#117963 ' + percent + '%,#e5eaf0 0)' }}
          >
            <b>{total ? percent + '%' : '–'}</b>
          </div>
          <div>
            <b>
              {entered.toLocaleString()} / {total.toLocaleString()}
            </b>
            <p>สแกนเข้าสะสม</p>
            <p>สำเร็จ {complete.toLocaleString()}</p>
          </div>
        </div>
        <small>
          Passcode คงเหลือ {Math.max(0, codes - issued).toLocaleString()} / {codes.toLocaleString()}
        </small>
        <progress
          value={Math.max(0, codes - issued)}
          max={Math.max(1, codes)}
          aria-label="Passcode คงเหลือ"
        />
      </div>
      <div>
        <h3>
          <CalendarDays size={18} /> จำนวนสแกนเข้า
        </h3>
        <div className="ep-graph-tabs">
          {['รายชั่วโมง', 'รายคณะ', ...(days ? ['รายวัน'] : [])].map((x) => (
            <button type="button" key={x} aria-pressed={x === tab} onClick={() => setTab(x)}>
              {x}
            </button>
          ))}
        </div>
        {tab === 'รายชั่วโมง' ? (
          <>
            <svg viewBox="0 0 300 105" role="img" aria-label={'จำนวนสแกนเข้ารายชั่วโมง ' + hours.join(', ')}>
              {[10, 50, 90].map((y) => (
                <path key={y} d={'M8 ' + y + ' H292'} stroke="#e5e7eb" strokeDasharray="3 3" />
              ))}
              <polyline
                points={hours.map((v, i) => 9 + i * 12 + ',' + (90 - (80 * v) / peak)).join(' ')}
                stroke="#9b1831"
                strokeWidth="2.5"
                fill="none"
                strokeLinejoin="round"
              />
              {hours.map((v, i) => (
                <circle key={i} cx={9 + i * 12} cy={90 - (80 * v) / peak} r={v ? 3 : 1.6} fill="#98102b">
                  <title>
                    {i} น. · {v} คน
                  </title>
                </circle>
              ))}
            </svg>
            <div className="ep-axis">
              <span>00</span>
              <span>06</span>
              <span>12</span>
              <span>18</span>
              <span>23 น.</span>
            </div>
            <small>
              {hours.includes(peak)
                ? 'สูงสุดช่วง ' + hours.indexOf(peak) + ':00 น. · ' + peak + ' ครั้ง (เวลาไทย)'
                : 'ยังไม่มีข้อมูลสแกนเข้า'}
            </small>
          </>
        ) : (
          <div className="ep-bars">
            {!bars.length && 'ยังไม่มีข้อมูล'}
            {bars.map(([k, n]) => (
              <div key={k}>
                <b>{n}</b>
                {k}
                <progress max={high} value={n} aria-label={k} />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function ScanCounts({ kinds }: { kinds: string[] }) {
  return (
    <div className="ep-scan-counts">
      {[CheckCircle2, Hourglass, XCircle].map((Icon, i) => (
        <div key={i}>
          <Icon size={18} />
          <b>{kinds.filter((k) => k === ['ok', 'duplicate', 'error'][i]).length}</b>
          <span>{['สำเร็จ', 'ซ้ำ', 'ไม่ผ่าน'][i]}</span>
        </div>
      ))}
    </div>
  );
}
