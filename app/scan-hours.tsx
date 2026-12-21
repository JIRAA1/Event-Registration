'use client';
import { useState } from 'react';
import { confirmAction } from './action-dialog';

type Day = {
  id: string;
  day: string;
  closed: boolean;
  starts: string;
  ends: string;
  scan_extra?: Record<string, number | boolean>;
};
const localTime = (ms: number) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 16);
const labelTime = (ms: number) =>
  new Date(ms).toLocaleString('th-TH', {
    timeZone: 'Asia/Bangkok',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
const thaiTime = (ms: number) => localTime(ms).slice(11);
const groups = [
  ['CLUB', 'สตาฟสโมสร'],
  ['STAFF', 'สตาฟส่วนกลาง'],
] as const;

export function ScanHours({
  day,
  now,
  save,
}: {
  day: Day;
  now: number;
  save: (params: Record<string, unknown>) => Promise<boolean>;
}) {
  const [draft, edit] = useState<Record<string, { minutes: string; dateTime: string }>>({});
  const locked = day.closed || day.scan_extra?.transferred;
  return (
    <details className="ep-extensions" open>
      <summary>
        สแกนนอกเวลา · {thaiTime(Date.parse(day.starts))} – {thaiTime(Date.parse(day.ends))} น.
      </summary>
      {locked ? (
        <small>ปิดรอบหรือโอนรหัสแล้ว จึงเปิดสแกนเพิ่มไม่ได้</small>
      ) : (
        <>
          <small>
            เลือกวันและเวลาไทย หรือใส่จำนวนนาที แล้วเปิดสวิตช์ สิทธิ์และ Passcode ยึดตามรอบวันที่เลือก
          </small>
          <div className="ep-extra-groups">
            {groups.map(([role, label]) => (
              <section key={role}>
                <b>{label}</b>
                {(['early', 'late'] as const).map((side) => {
                  const key = role + '_' + side;
                  const early = side === 'early';
                  const saved = Number(day.scan_extra?.[key] || 0);
                  const base = Date.parse(early ? day.starts : day.ends);
                  const unit = early ? -60000 : 60000;
                  const entry = saved ? undefined : draft[key];
                  const value = entry?.minutes ?? String(saved || 30);
                  const amount = Number(value);
                  const edge = base + amount * unit;
                  const numeric = Number.isInteger(amount) && amount > 0 && amount <= 2147483647;
                  const valid = numeric && (early ? base : edge) > now;
                  const dateTime = entry?.dateTime ?? (numeric ? localTime(edge) : '');
                  const cross = numeric && localTime(edge).slice(0, 10) !== day.day;
                  function byMinutes(minutes: string) {
                    const n = Number(minutes);
                    edit({
                      ...draft,
                      [key]: {
                        minutes,
                        dateTime:
                          Number.isInteger(n) && n > 0 && n <= 2147483647 ? localTime(base + n * unit) : '',
                      },
                    });
                  }
                  function byDate(dateTime: string) {
                    const n = (Date.parse(dateTime + ':00+07:00') - Math.floor(base / 60000) * 60000) / unit;
                    edit({
                      ...draft,
                      [key]: { minutes: Number.isInteger(n) && n > 0 ? String(n) : '', dateTime },
                    });
                  }
                  const name = early ? 'ก่อนเวลา' : 'หลังเวลา';
                  const description = label + ' ' + name;
                  return (
                    <div className="ep-extra-row" key={key}>
                      <div>{name}</div>
                      <label>
                        <input
                          aria-label={description + ' (นาที)'}
                          type="number"
                          inputMode="numeric"
                          min={1}
                          value={value}
                          disabled={!!saved}
                          onChange={(e) => byMinutes(e.target.value)}
                        />{' '}
                        นาที
                      </label>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={!!saved}
                        aria-label={description}
                        disabled={!saved && !valid}
                        onClick={async () => {
                          if (!saved && cross) {
                            const other = Number(
                              day.scan_extra?.[role + '_' + (early ? 'late' : 'early')] || 0,
                            );
                            const start = early ? edge : Date.parse(day.starts) - other * 60000;
                            const end = early ? Date.parse(day.ends) + other * 60000 : edge;
                            if (
                              !(await confirmAction(
                                [
                                  label +
                                    ' · รอบ ' +
                                    new Date(day.day).toLocaleDateString('th-TH', {
                                      timeZone: 'Asia/Bangkok',
                                      dateStyle: 'medium',
                                    }),
                                  'เปิดต่อเนื่องตั้งแต่ ' + labelTime(start) + ' น.',
                                  'ถึง ' + labelTime(end) + ' น.',
                                  'รวมช่วงกลางคืน หากมีหลายรอบให้เลือก QR ให้ตรงวันกิจกรรม',
                                ].join('\n'),
                                { title: 'เปิดสแกนข้ามวัน?', accept: 'เปิดสแกนข้ามวัน' },
                              ))
                            )
                              return;
                          }
                          await save({
                            day: day.id,
                            role,
                            side,
                            minutes: saved ? 0 : amount,
                            previous: saved,
                            ...(!saved && cross ? { edge: new Date(edge).toISOString() } : {}),
                          });
                        }}
                      >
                        <span />
                      </button>
                      <div className="ep-extra-date">
                        <input
                          type="datetime-local"
                          aria-label={description + ' (วันและเวลาไทย)'}
                          disabled={!!saved}
                          min={early ? undefined : localTime(base + 60000)}
                          max={early ? localTime(base - 60000) : undefined}
                          value={dateTime}
                          onChange={(e) => byDate(e.target.value)}
                        />
                        {!saved && (
                          <button
                            type="button"
                            className="light"
                            aria-label={description + ' เลื่อนอีก 1 วัน'}
                            onClick={() => byMinutes(String((entry && numeric ? amount : 0) + 1440))}
                          >
                            {early ? '−1 วัน' : '+1 วัน'}
                          </button>
                        )}
                      </div>
                      <small className="ep-extra-note" data-cross={cross}>
                        {numeric
                          ? (saved
                              ? valid
                                ? 'เปิดแล้ว · '
                                : 'สิ้นสุดแล้ว · '
                              : valid
                                ? ''
                                : 'เวลาผ่านไปแล้ว · ') +
                            (early ? 'เริ่ม ' : 'ถึง ') +
                            labelTime(edge) +
                            ' น.'
                          : early
                            ? 'เลือกเวลาก่อนเริ่มรอบ'
                            : 'เลือกเวลาหลังสิ้นสุดรอบ'}
                      </small>
                    </div>
                  );
                })}
              </section>
            ))}
          </div>
          <small>
            เวลาไทย · เมื่อครบเวลาจะหยุดรับสแกนเอง หากแก้เวลาเริ่มหรือสิ้นสุด ระบบจะรีเซ็ตสวิตช์ของวันนั้น
          </small>
        </>
      )}
    </details>
  );
}
