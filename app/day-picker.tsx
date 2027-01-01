'use client';

import { confirmAction } from '@/app/action-dialog';
import { useState, useRef, type ReactNode } from 'react';
import {
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Clock3,
  MapPin,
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
  | 'scan_start'
  | 'scan_end'
  | 'opens'
  | 'closes'
  | 'edits'
  | 'closed'
  | 'cap'
  | 'counts'
  | 'waitlist'
  | 'overflow'
> &
  Partial<Day>;
export type JoinFixture = {
  id: number; sport: string; start: string; end: string; a: string; b: string;
  capacity: number | null; total: number; audience: string; active: boolean; held: boolean;
  quota?: import('./match-seats').FixtureQuota | null;
};
type Choice = { cat: 0 | 1; date: string; stamp?: string; fixture?: number };
type Props = {
  event: Pick<Meet, 'max_days' | 'accepting'> & { days: Schedule[] };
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
const weekdays = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];
const legend = [
  ['free', 'ว่าง'],
  ['low', 'ใกล้เต็ม'],
  ['full', 'เต็ม'],
  ['off', 'ปิด'],
  ['picked', 'เลือกแล้ว'],
  ['mine', 'สมัครแล้ว'],
] as const;
const fixed = (d: Schedule, now: number) =>
  d.closed ||
  now >= Date.parse(d.ends) ||
  now < Date.parse(d.opens) ||
  now >= Date.parse(d.closes) ||
  !!(d.mine && (now >= Date.parse(d.edits) || ['IN', 'DONE'].includes(d.mine.state)));
const quotaBlock = (d: Schedule) => {
  if (booked(d)) return '';
  const rule = d.limits?.find((r) => r.used >= r.cap);
  if (!rule) return '';
  if (rule.kind === 'unknown') return 'กรุณาติดต่อสตาฟเพื่อตรวจสอบคณะและสาขา';
  return rule.kind === 'major' ? 'โควตาสาขาเต็มแล้ว' : 'โควตาคณะเต็มแล้ว';
};
const full = (d: Schedule) =>
  !!quotaBlock(d) || (!d.overflow[0] && d.counts[0] >= d.cap[0] && d.mine?.state !== 'BOOKED');
const unavailable = (d: Schedule) => !!quotaBlock(d) || (full(d) && !d.waitlist);

function fixtureBlock(day: Schedule, game: JoinFixture) {
  if (!game.active) return 'นอกเวลาจอง';
  if (game.held) return '';
  if (full(day) && game.audience === 'confirmed') return 'ไม่รับคิวสำรอง';
  if (game.quota?.unknown) return 'ตรวจสอบคณะกับสตาฟ';
  if (game.quota?.full) return 'โควตาคณะเต็ม';
  if (game.capacity !== null && game.total >= game.capacity) return 'ที่นั่งเต็ม';
  return '';
}
function fixtureText(day: Schedule, game: JoinFixture) {
  const remaining = Math.min(
    game.capacity === null ? Infinity : game.capacity - game.total,
    game.quota ? game.quota.cap - game.quota.used : Infinity,
  );
  const status=fixtureBlock(day,game)||(game.held?'จองแล้ว':Number.isFinite(remaining)?'เหลือ '+remaining+' ที่':'ว่าง');
  return [game.start+'–'+game.end,game.sport,'M'+game.id,game.a+' พบ '+game.b,status].filter(Boolean).join(' · ');
}

export function DayPicker({ event: e, now, signed, preview, login, save, extra }: Props) {
  const days = e.days;
  const [focus, select] = useState(
    () =>
      days.find(
        (d) =>
          booked(d) &&
          !d.closed &&
          now >= Date.parse(d.scan_start || d.starts) &&
          now < Date.parse(d.scan_end || d.ends),
      )?.day ||
      days.find((d) => !fixed(d, now))?.day ||
      days[0]?.day,
  );
  const [edits, change] = useState<Record<string, Choice>>({});
  const [filter, setFilter] = useState('all');
  const [showTools, toggleTools] = useState(false);
  const detail = useRef<HTMLElement>(null);
  const fixtures = useRef<HTMLDivElement>(null);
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
      cat: booked(x) ? 1 : 0,
      stamp: x.mine?.stamp || undefined,
    };
  const selected = days.filter((x) => choice(x).cat);
  const rows = Object.values(edits);
  const invalid = days.find((x) => {
    const v = edits[x.day];
    return v && (conflict(x) || locked(x) || (v.cat > 0 && unavailable(x)));
  });
  const matchDays = days.filter(x=>edits[x.day]?.cat && !conflict(x) && (x.require_fixture || x.join_fixtures?.length || edits[x.day].fixture));
  const incomplete = matchDays.find(x=>{
    const id=edits[x.day].fixture;
    if(!id) return x.require_fixture;
    const game=x.join_fixtures?.find(g=>g.id===id);
    return !game||!!fixtureBlock(x,game);
  });
  const active = choice(d);
  function update(x: Schedule, next = { ...edits }) {
    next[x.day] = { cat: 1, date: x.day, stamp: x.mine?.stamp || undefined };
    return next;
  }
  function pick(x: Schedule) {
    if (locked(x) || preview) return;
    if (!choice(x).cat && selected.length >= e.max_days) {
      tell('เลือกได้สูงสุด ' + e.max_days + ' วัน กรุณาเอาวันอื่นออกก่อน');
      return;
    }
    if (unavailable(x)) {
      tell(quotaBlock(x) || 'ที่นั่งเต็มแล้ว');
      return;
    }
    change(update(x));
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
      else pick(x);
      return;
    }
    if (!signed) return;
    const date = fmt(x.day, { dateStyle: 'long' });
    if (
      !(await confirmAction('ยืนยันยกเลิกการสมัครเฉพาะวันที่ ' + date + ' หรือไม่?' +
        (x.require_fixture || x.join_fixtures?.length ? ' ที่นั่งที่ผูกกับการสมัครวันนี้จะถูกคืนด้วย' : ''), {
        title: 'ยกเลิกวันเข้าร่วม',
        accept: 'ยกเลิกวันนี้',
        danger: true,
      }))
    )
      return;
    // Cancel this booking without submitting pending selections for other dates.
    if (await persist([{ date: x.day, cat: 0, stamp: x.mine?.stamp }])) {
      resetDay(x.day);
      tell('ยกเลิกวันที่ ' + date + ' แล้ว');
    }
  }
  function chooseAll() {
    const next = { ...edits };
    let left = e.max_days - selected.length;
    for (const x of days) {
      if (left <= 0) break;
      if (locked(x) || choice(x).cat || booked(x) || full(x)) continue;
      update(x, next);
      left--;
    }
    change(next);
    tell('เลือกเฉพาะวันที่มีที่ว่าง ตามจำนวนวันที่สมัครได้');
  }
  function tone(x: Schedule): (typeof legend)[number][0] {
    if (edits[x.day] && !conflict(x)) return 'picked';
    if (booked(x)) return 'mine';
    if (locked(x)) return 'off';
    if (full(x)) return 'full';
    if (!x.overflow[0] && x.counts[0] < x.cap[0] && x.counts[0] > x.cap[0] * 0.8) return 'low';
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
          : quotaBlock(invalid) || 'ตรวจสอบวัน เวลา และที่ว่างของวันที่แสดง',
      );
      return;
    }
    if (!signed) {
      login?.();
      return;
    }
    if (incomplete) {
      select(incomplete.day);
      tell('กรุณาตรวจสอบคู่เข้าชมวันที่ '+fmt(incomplete.day,{dateStyle:'medium'}));
      const field=fixtures.current?.querySelector<HTMLSelectElement>('select[data-day="'+incomplete.day+'"]');
      field?.focus();
      field?.scrollIntoView({block:'center'});
      return;
    }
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
  const ended = d.closed || now >= Date.parse(d.scan_end || d.ends);
  return (
    <fieldset className="ep-picker" disabled={saving}>
      {!e.accepting && <p role="alert">ปิดรับสมัครออนไลน์แล้ว</p>}
      <div className="ep-heading">
        <h2>
          <CalendarDays /> เลือกวันเข้าร่วม
        </h2>
        <span>สูงสุด {e.max_days} วัน</span>
      </div>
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
                    filter === 'all' ||
                    (filter === 'mine' ? booked(x) : !locked(x) && (!full(x) || !!edits[x.day]));
                const state = legend.find((l) => l[0] === t)![1];
                let action = '';
                if (!preview && !locked(x) && !conflict(x)) {
                  if (booked(x)) action = ' แตะเพื่อยกเลิกการสมัคร';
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
                    ) : t === 'full' ? (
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
                <span key={k} data-present={displayedTones.has(k)}>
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
        </div>
        <article className="ep-detail" ref={detail}>
          <h3>{fmt(d.day, { dateStyle: 'full' })}</h3>
          <small>
            <MapPin /> {d.venue}
          </small>
          <small>
            <Clock3 /> {clock(d.starts)} – {clock(d.ends)} น. · เวลาไทย
          </small>
          {!d.closed &&
            d.scan_start &&
            d.scan_end &&
            (Date.parse(d.scan_start) !== Date.parse(d.starts) ||
              Date.parse(d.scan_end) !== Date.parse(d.ends)) && (
              <small>
                ช่วงเปิด QR {deadline(d.scan_start)} – {deadline(d.scan_end)} น.
              </small>
            )}
          {extra?.(d)}
          {edits[d.day] && (conflict(d) || locked(d) || unavailable(d)) && (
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
            <button
              type="button"
              className="ep-seat"
              aria-pressed={!!active.cat}
              disabled={preview || locked(d) || (!booked(d) && unavailable(d) && !edits[d.day])}
              onClick={() => void chooseDay(d)}
            >
              <span>ผู้เข้าร่วม {active.cat === 1 && <Check size={15} />}</span>
              <b>
                {d.counts[0]} / {d.cap[0]}
              </b>
              <progress max={Math.max(1, d.cap[0])} value={d.counts[0]} aria-label="ผู้เข้าร่วม" />
              <span>
                {quotaBlock(d) || (d.counts[0] < d.cap[0]
                  ? 'เหลือ ' + (d.cap[0] - d.counts[0]) + ' ที่'
                  : d.overflow[0]
                    ? 'รับเกินได้'
                    : d.waitlist && !locked(d)
                      ? 'เต็ม · คิวสำรอง'
                      : 'เต็ม')}
              </span>
            </button>
          </div>
          {d.require_fixture && <small>วันนี้ต้องเลือกดู 1 คู่ {!signed && '· เข้าสู่ระบบเพื่อเลือกคู่'}</small>}
          {!signed && d.has_limits && <small>เข้าสู่ระบบเพื่อตรวจสอบโควตาคณะและสาขา</small>}
          {d.limits?.filter((r) => r.kind !== 'unknown').map((r) => (
            <div key={r.kind} className="ep-quota-balance" data-full={r.used >= r.cap}>
              <span>{r.kind === 'major' ? 'สาขา' : ''}{r.name}</span>
              <b>{r.used} / {r.cap} · {r.used >= r.cap ? 'เต็ม' : 'เหลือ ' + (r.cap - r.used) + ' ที่'}</b>
            </div>
          ))}
          {edits[d.day] && (
            <small>
              {conflict(d) ? 'พบรายการเดิม โปรดตรวจสอบก่อนบันทึก' : quotaBlock(d) || 'เลือกวันนี้แล้ว · รอยืนยันการลงทะเบียน'}
            </small>
          )}
        </article>
      </div>
      {!!selected.length && (
        <div className="ep-chips">
          {selected.map((x) => (
            <button key={x.day} type="button" className="light" onClick={() => select(x.day)}>
              {fmt(x.day, { day: 'numeric', month: 'short' })}
            </button>
          ))}
        </div>
      )}
      {signed && matchDays.length>0 && <div className="ep-game-picker" ref={fixtures}>
        <b>เลือกคู่เข้าชม</b>
        {matchDays.map(x=>{
          const games=x.join_fixtures??[];
          const game=games.find(g=>g.id===edits[x.day].fixture);
          const available=games.some(g=>!fixtureBlock(x,g));
          return <label key={x.day}>
            <span>{fmt(x.day,{dateStyle:'medium'})} · {x.require_fixture?'ต้องเลือก 1 คู่':'ไม่บังคับ'}</span>
            <select data-day={x.day} aria-label={'คู่เข้าชม '+x.day} aria-required={!!x.require_fixture}
              value={edits[x.day].fixture??''} onChange={ev=>{
                const fixture=Number(ev.target.value)||undefined;
                change(prev=>({...prev,[x.day]:{...prev[x.day],fixture}}));
                tell('');
              }}>
              <option value="">{x.require_fixture?'เลือกคู่แข่งขัน':'ไม่จองที่นั่งเข้าชม'}</option>
              {!!edits[x.day].fixture&&!game&&<option value={edits[x.day].fixture} disabled>คู่เดิมปิดรับแล้ว กรุณาเลือกใหม่</option>}
              {games.map(g=><option key={g.id} value={g.id} disabled={!!fixtureBlock(x,g)}>{fixtureText(x,g)}</option>)}
            </select>
            {game&&<small>{fixtureText(x,game)}</small>}
            {!available&&x.require_fixture&&<small role="alert">ไม่มีคู่ที่จองได้ในขณะนี้ เลือกวันอื่นหรือติดต่อสตาฟ</small>}
          </label>;
        })}
        <small>บันทึกที่นั่งพร้อมการสมัคร การจองไม่เพิ่มชั่วโมงหรือ Passcode</small>
      </div>}
      {note && <p role="status">{note}</p>}
      {!preview && e.accepting && (
        <div className="save ep-save" data-changed={rows.length > 0}>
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
