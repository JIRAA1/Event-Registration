'use client';

import { useState, useRef, type ReactNode } from 'react';
import {
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Clock3,
  MapPin,
  Trophy,
  Users,
  X,
  ListChecks,
  SlidersHorizontal,
  ArrowRight,
  LockKeyhole,
} from 'lucide-react';
import type { Meet } from './meet';

type Day = Meet['days'][number];
export type Schedule = Pick<
  Day,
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
  | 'sports'
  | 'waitlist'
  | 'overflow'
> &
  Partial<Day>;
type Choice = { cat: number; sports: string[]; date: string; stamp?: string };
type Props = {
  event: Pick<Meet, 'sports' | 'max_days' | 'accepting'> & { days: Schedule[] };
  now: number;
  signed: boolean;
  preview?: boolean;
  login?: () => void;
  save: (rows: Choice[]) => Promise<boolean>;
  extra?: (day: Schedule) => ReactNode;
};
const fmt = (s: string, opt: Intl.DateTimeFormatOptions) =>
  new Date(s).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', ...opt });
const clock = (v: string) => fmt(v, { hour: '2-digit', minute: '2-digit' });
const deadline = (v: string) => fmt(v, { dateStyle: 'short', timeStyle: 'short' });
const booked = (d: Schedule) => !!d.mine && d.mine.state !== 'CANCEL';
const labels = ['ผู้ชม', 'นักกีฬา'];
const weekdays = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];
const legend = [
  ['free', 'ว่าง'],
  ['low', 'ใกล้เต็ม'],
  ['full', 'เต็ม'],
  ['off', 'ปิด'],
  ['picked', 'เลือกแล้ว'],
  ['mine', 'สมัครแล้ว'],
  ['remove', 'รอยกเลิก'],
] as const;
const fixed = (d: Schedule, now: number) =>
  d.closed ||
  now >= Date.parse(d.ends) ||
  now < Date.parse(d.opens) ||
  now >= Date.parse(d.closes) ||
  !!(d.mine && (now >= Date.parse(d.edits) || ['IN', 'DONE'].includes(d.mine.state)));
const full = (d: Schedule, i: number) =>
  !d.overflow[i] && d.counts[i] >= d.cap[i] && !(d.mine?.cat === i + 1 && d.mine.state === 'BOOKED');

export function DayPicker({ event: e, now, signed, preview, login, save, extra }: Props) {
  const days = e.days;
  const [cat, setCat] = useState(1);
  const [focus, select] = useState(
    () =>
      days.find((d) => booked(d) && now >= Date.parse(d.starts) && now < Date.parse(d.ends))?.day ||
      days.find((d) => !fixed(d, now))?.day ||
      days[0]?.day,
  );
  const [edits, change] = useState<Record<string, Choice>>({});
  const [filter, setFilter] = useState('all');
  const [showTools, toggleTools] = useState(false);
  const detail = useRef<HTMLElement>(null);
  const [note, tell] = useState('');
  const [saving, wait] = useState(false);
  const pending = useRef(false);
  const d = days.find((x) => x.day === focus) || days[0];
  if (!d) return <p>ยังไม่มีรอบกิจกรรม</p>;
  const months = Array.from(new Set(days.map((x) => x.day.slice(0, 7))));
  const month = d.day.slice(0, 7),
    m = months.indexOf(month);
  const offset = new Date(month + '-01').getUTCDay();
  const length = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
  const index = new Map(days.map((x) => [x.day, x]));
  const locked = (x: Schedule) => !e.accepting || fixed(x, now);
  // Never overwrite a booking that was invisible before sign-in or changed by another session.
  const conflict = (x: Schedule) => !!edits[x.day] && edits[x.day].stamp !== (x.mine?.stamp || undefined);
  const choice = (x: Schedule): Choice =>
    (!conflict(x) && edits[x.day]) || {
      date: x.day,
      cat: booked(x) ? x.mine!.cat : 0,
      sports: x.mine?.sports || [],
      stamp: x.mine?.stamp || undefined,
    };
  const selected = days.filter((x) => choice(x).cat);
  const rows = Object.values(edits).sort((a, b) => a.cat - b.cat);
  const invalid = days.find((x) => {
    const v = edits[x.day];
    return (
      v &&
      (conflict(x) ||
        locked(x) ||
        (v.cat === 2 && (!v.sports.length || v.sports.some((s) => !x.sports.includes(s)))) ||
        (v.cat > 0 && full(x, v.cat - 1) && !x.waitlist))
    );
  });
  const active = choice(d);
  function update(x: Schedule, k: number, sports: string[], next = { ...edits }) {
    if (k === 0 && !booked(x)) delete next[x.day];
    else next[x.day] = { cat: k, date: x.day, sports, stamp: x.mine?.stamp || undefined };
    return next;
  }
  function pick(x: Schedule, k: number) {
    if (locked(x) || preview) return;
    if (!choice(x).cat && selected.length >= e.max_days) {
      tell('เลือกได้สูงสุด ' + e.max_days + ' วัน กรุณาเอาวันอื่นออกก่อน');
      return;
    }
    if (full(x, k - 1) && !x.waitlist) return;
    change(update(x, k, k === 2 && choice(x).cat === 2 ? choice(x).sports : []));
    tell('');
  }
  function resetDay(day: string) {
    change((current) => {
      const next = { ...current };
      delete next[day];
      return next;
    });
    tell('');
  }
  async function chooseDay(x: Schedule) {
    select(x.day);
    tell('');
    if (pending.current || preview || locked(x) || conflict(x)) return;
    if (!booked(x)) {
      if (choice(x).cat) resetDay(x.day);
      else pick(x, cat);
      return;
    }
    if (edits[x.day]?.cat === 0) {
      resetDay(x.day);
      return;
    }
    if (!signed) return;
    const date = fmt(x.day, { dateStyle: 'long' });
    if (!window.confirm('ยืนยันยกเลิกการสมัครเฉพาะวันที่ ' + date + ' หรือไม่?')) return;
    // Submit only this booking, leaving other dates (including incomplete sports choices) untouched.
    if (await persist([{ date: x.day, cat: 0, sports: [], stamp: x.mine?.stamp }])) {
      resetDay(x.day);
      tell('ยกเลิกวันที่ ' + date + ' แล้ว');
    }
  }
  function chooseAll() {
    const next = { ...edits };
    let left = e.max_days - selected.length;
    for (const x of days) {
      if (left <= 0) break;
      if (locked(x) || choice(x).cat || booked(x) || full(x, cat - 1)) continue;
      update(x, cat, cat === 2 ? active.sports.filter((s) => x.sports.includes(s)) : [], next);
      left--;
    }
    change(next);
    tell(
      cat === 2 ? 'ตรวจสอบชนิดกีฬาให้ครบทุกวันที่เลือก' : 'เลือกเฉพาะวันที่มีที่ว่าง ตามจำนวนวันที่สมัครได้',
    );
  }
  function tone(x: Schedule): (typeof legend)[number][0] {
    if (edits[x.day] && !conflict(x)) return choice(x).cat ? 'picked' : 'remove';
    if (booked(x)) return 'mine';
    if (locked(x)) return 'off';
    if (full(x, cat - 1)) return 'full';
    if (!x.overflow[cat - 1] && x.counts[cat - 1] < x.cap[cat - 1] && x.counts[cat - 1] > x.cap[cat - 1] * 0.8)
      return 'low';
    return 'free';
  }
  async function confirmDays() {
    if (pending.current) return;
    if (invalid) {
      select(invalid.day);
      if (window.matchMedia('(max-width: 640px)').matches)
        requestAnimationFrame(() => detail.current?.scrollIntoView({ block: 'start' }));
      setFilter('all');
      tell(
        conflict(invalid)
          ? 'พบใบสมัครเดิม กรุณาตรวจสอบและคืนค่าหรือเลือกใหม่'
          : 'ตรวจสอบวัน เวลา ที่ว่าง และชนิดกีฬาของวันที่แสดง',
      );
      return;
    }
    if (!signed) {
      login?.();
      return;
    }
    if (
      rows.some((x) => !x.cat) &&
      !window.confirm('ยืนยันยกเลิก ' + rows.filter((x) => !x.cat).length + ' วัน และบันทึกการเปลี่ยนแปลง?')
    )
      return;
    if (await persist(rows)) {
      change({});
      tell('บันทึกแล้ว ตรวจสอบสถานะรายวันได้ที่ “วันของฉัน”');
    }
  }
  async function persist(changes: Choice[]) {
    if (pending.current) return false;
    pending.current = true;
    wait(true);
    try {
      return await save(changes);
    } finally {
      pending.current = false;
      wait(false);
    }
  }
  const displayedTones = new Set(days.filter((x) => x.day.startsWith(month)).map(tone));
  const ended = d.closed || now >= Date.parse(d.ends);
  return (
    <fieldset className="ep-picker" disabled={saving}>
      {!e.accepting && <p role="alert">ปิดรับสมัครออนไลน์แล้ว</p>}
      <div className="ep-heading">
        <h2>
          <CalendarDays /> เลือกวันเข้าร่วม
        </h2>
        <span>สูงสุด {e.max_days} วัน</span>
      </div>
      {e.sports && (
        <div className="ep-roles">
          {[Users, Trophy].map((Icon, i) => (
            <button
              key={i}
              type="button"
              aria-pressed={cat === i + 1}
              onClick={() => {
                setCat(i + 1);
                tell('');
              }}
            >
              <Icon size={19} />
              {labels[i]}
            </button>
          ))}
        </div>
      )}
      {!preview && e.accepting && (
        <small className="ep-calendar-hint">แตะวันเพื่อเลือก แตะซ้ำเพื่อเอาออก</small>
      )}
      <div className="ep-columns">
        <div>
          <div className="ep-month" data-single={months.length === 1}>
            <button
              aria-label="เดือนก่อนหน้า"
              disabled={!m}
              onClick={() => select(days.find((x) => x.day.startsWith(months[m - 1]))!.day)}
            >
              <ChevronLeft />
            </button>
            <strong>{fmt(month + '-01', { month: 'long', year: 'numeric' })}</strong>
            <button
              aria-label="เดือนถัดไป"
              disabled={m === months.length - 1}
              onClick={() => select(days.find((x) => x.day.startsWith(months[m + 1]))!.day)}
            >
              <ChevronRight />
            </button>
          </div>
          <div className="ep-days">
            {weekdays.map((w) => (
              <span key={w}>{w}</span>
            ))}
            {Array.from({ length: offset }, (_, i) => (
              <i key={'empty' + i} />
            ))}
            {Array.from(
              {
                length:
                  month === months[months.length - 1]
                    ? Math.ceil((offset + Number(days[days.length - 1].day.slice(-2))) / 7) * 7 - offset
                    : length,
              },
              (_, i) => {
                const x = index.get(month + '-' + String(i + 1).padStart(2, '0'));
                if (!x) return <span key={i}>{i + 1}</span>;
                const t = tone(x),
                  visible =
                    filter === 'all' || (filter === 'mine' ? booked(x) : !locked(x) && !full(x, cat - 1));
                const state = legend.find((l) => l[0] === t)![1];
                let action = '';
                if (!preview && !locked(x) && !conflict(x)) {
                  if (t === 'remove') action = ' แตะเพื่อคืนค่า';
                  else if (booked(x)) action = ' แตะเพื่อยกเลิกการสมัคร';
                  else if (t === 'picked') action = ' แตะเพื่อเอาออก';
                }
                return (
                  <button
                    key={i}
                    type="button"
                    data-tone={t}
                    disabled={!visible}
                    aria-label={x.day + ' ' + state + action}
                    aria-current={d === x ? 'date' : undefined}
                    aria-pressed={!!choice(x).cat}
                    onClick={() => chooseDay(x)}
                  >
                    {i + 1}
                    {t === 'mine' ? (
                      <CircleCheck />
                    ) : t === 'picked' ? (
                      <Check />
                    ) : t === 'off' ? (
                      <LockKeyhole />
                    ) : t === 'remove' || t === 'full' ? (
                      <X />
                    ) : t === 'low' ? (
                      <b>!</b>
                    ) : (
                      <i />
                    )}
                  </button>
                );
              },
            )}
          </div>
          <div className="ep-calendar-foot">
            <div className="ep-legend">
              {legend.map(([k, v]) => (
                <span
                  key={k}
                  data-present={displayedTones.has(k)}
                  hidden={k === 'remove' && !displayedTones.has(k)}
                >
                  <i data-tone={k} />
                  {v}
                </span>
              ))}
            </div>
            <button
              type="button"
              className="ep-toggle-tools"
              aria-expanded={showTools}
              onClick={() => toggleTools(!showTools)}
            >
              <SlidersHorizontal size={15} />{' '}
              {filter === 'free' ? 'วันที่ว่าง' : filter === 'mine' ? 'วันของฉัน' : 'ตัวเลือก'}
            </button>
          </div>
          <div className="ep-tools" data-expanded={showTools}>
            <select aria-label="กรองวัน" value={filter} onChange={(ev) => setFilter(ev.target.value)}>
              <option value="all">ทุกวัน</option>
              <option value="free">เฉพาะวันที่ว่าง</option>
              {signed && <option value="mine">วันของฉัน ({days.filter(booked).length})</option>}
            </select>
            {!preview && e.accepting && (
              <button type="button" className="light" onClick={chooseAll}>
                <ListChecks size={16} /> เลือกวันที่ว่างทั้งหมด
              </button>
            )}
          </div>
          {filter === 'mine' && !days.some(booked) && <small>ยังไม่ได้สมัครกิจกรรมนี้</small>}
          {e.sports && (
            <small className="ep-sport-help" data-athlete={cat === 2 || active.cat === 2}>
              <span>เลือกประเภทก่อนแตะวัน เปลี่ยนประเภทแยกแต่ละวันได้ </span>นักกีฬาต้องได้รับการรับรองก่อนสแกน
            </small>
          )}
        </div>
        <article className="ep-detail" ref={detail}>
          <h3>{fmt(d.day, { dateStyle: 'full' })}</h3>
          <small>
            <MapPin /> {d.venue}
          </small>
          <small>
            <Clock3 /> {clock(d.starts)} – {clock(d.ends)} น. · เวลาไทย
          </small>
          {extra?.(d)}
          {edits[d.day] && (conflict(d) || locked(d)) && (
            <button className="light" onClick={() => resetDay(d.day)}>
              คืนค่าใบสมัครวันนี้
            </button>
          )}
          <small>
            {ended
              ? 'ปิดรอบแล้ว'
              : now < Date.parse(d.opens)
                ? 'เปิดรับ ' + deadline(d.opens)
                : locked(d)
                  ? 'ปิดรับหรือแก้ไขแล้ว'
                  : 'ปิดรับ ' + deadline(d.closes) + ' · แก้ไขถึง ' + deadline(d.edits)}
          </small>
          <div className="ep-capacity">
            {labels.slice(0, e.sports ? 2 : 1).map((label, i) => {
              const free = d.cap[i] - d.counts[i];
              return (
                <button
                  type="button"
                  className="ep-seat"
                  key={i}
                  aria-pressed={active.cat === i + 1}
                  disabled={preview || locked(d) || (full(d, i) && !d.waitlist)}
                  onClick={() => {
                    setCat(i + 1);
                    pick(d, i + 1);
                  }}
                >
                  <span>
                    {label} {active.cat === i + 1 && <Check size={15} />}
                  </span>
                  <b>
                    {d.counts[i]} / {d.cap[i]}
                  </b>
                  <progress max={Math.max(1, d.cap[i])} value={d.counts[i]} aria-label={label} />
                  <span>
                    {free > 0
                      ? 'เหลือ ' + free + ' ที่'
                      : d.overflow[i]
                        ? 'รับเกินได้'
                        : d.waitlist && !locked(d)
                          ? 'เต็ม · คิวสำรอง'
                          : 'เต็ม'}
                  </span>
                </button>
              );
            })}
          </div>
          {e.sports && active.cat !== 2 && <small>{d.sports.join(' · ')}</small>}
          {active.cat === 2 && (
            <div className="ep-games">
              <strong>เลือกกีฬา</strong>
              {d.sports.map((game) => (
                <label key={game}>
                  <input
                    type="checkbox"
                    disabled={preview || locked(d)}
                    checked={active.sports.includes(game)}
                    onChange={(ev) =>
                      change(
                        update(
                          d,
                          2,
                          ev.target.checked
                            ? [...active.sports, game]
                            : active.sports.filter((s) => s !== game),
                        ),
                      )
                    }
                  />
                  {game} {d.approved?.includes(game) && '✓'}
                </label>
              ))}
            </div>
          )}
          {!preview && !locked(d) && !conflict(d) && !!active.cat && (
            <button type="button" className="light" onClick={() => change(update(d, 0, []))}>
              <X size={16} />
              {booked(d) ? 'ยกเลิกวันนี้' : 'เอาวันนี้ออก'}
            </button>
          )}
          {edits[d.day] && (
            <small>
              {conflict(d)
                ? 'พบรายการเดิม โปรดตรวจสอบก่อนบันทึก'
                : !active.cat
                  ? 'รอยืนยันยกเลิก'
                  : 'รอบันทึก · ' + (active.cat === 1 ? 'ผู้ชม' : active.sports.join(', ') || 'กรุณาเลือกกีฬา')}
            </small>
          )}
        </article>
      </div>
      {!!selected.length && (
        <div className="ep-chips">
          {selected.map((x) => (
            <button key={x.day} type="button" className="light" onClick={() => select(x.day)}>
              {fmt(x.day, { day: 'numeric', month: 'short' })} · {labels[choice(x).cat - 1]}
            </button>
          ))}
        </div>
      )}
      {note && <p role="status">{note}</p>}
      {!preview && e.accepting && (
        <div className="save ep-save">
          <b>
            <span>เลือก </span>
            {selected.length} / {e.max_days} วัน
          </b>
          {!!rows.length && (
            <button
              type="button"
              className="light ep-clear-days"
              aria-label="ล้างที่เลือก"
              title="ล้างที่เลือก"
              onClick={() => {
                change({});
                tell('');
              }}
            >
              ล้าง<span>ที่เลือก</span>
            </button>
          )}
          <button
            type="button"
            onClick={confirmDays}
            disabled={selected.length > e.max_days || (signed && !rows.length)}
          >
            {saving
              ? 'กำลังบันทึก…'
              : invalid
                ? 'ตรวจสอบรายการ'
                : signed
                  ? 'ยืนยันการลงทะเบียน'
                  : 'เข้าสู่ระบบเพื่อยืนยัน'}
            <ArrowRight size={16} />
          </button>
        </div>
      )}
    </fieldset>
  );
}
