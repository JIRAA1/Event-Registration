'use client';
import { useState } from 'react';

type Day = {
  id: string;
  day: string;
  closed: boolean;
  starts: string;
  ends: string;
  scan_extra?: Record<string, number | boolean>;
};
const thaiTime = (ms: number) => new Date(ms + 7 * 3600_000).toISOString().slice(11, 16);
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
  const [minutes, setMinutes] = useState<Record<string, string>>({});
  const midnight = Date.parse(day.day + 'T00:00:00+07:00');
  const endOfDay = midnight + 86400000;
  const locked = day.closed || day.scan_extra?.transferred || now >= endOfDay;
  return (
    <details className="ep-extensions" open>
      <summary>
        สแกนนอกเวลา · {thaiTime(Date.parse(day.starts))} – {thaiTime(Date.parse(day.ends))} น.
      </summary>
      {locked ? (
        <small>วันสิ้นสุดแล้ว ปิดรอบแล้ว หรือโอนรหัสแล้ว</small>
      ) : (
        <>
          <small>
            เฉพาะวันที่เลือกและผู้ที่ได้รับมอบหมายถึงต้นหรือท้ายรอบ เปลี่ยนจำนวนนาทีก่อนเปิดสวิตช์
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
                  const max = Math.min(1439, Math.floor((early ? base - midnight : endOfDay - base) / 60000));
                  const value = saved ? String(saved) : (minutes[key] ?? String(Math.min(30, max)));
                  const amount = Number(value);
                  const valid = Number.isInteger(amount) && amount >= 1 && amount <= max;
                  const edge = base + (early ? -1 : 1) * amount * 60000;
                  const name = early ? 'ก่อนเวลา' : 'หลังเวลา';
                  const description = label + ' ' + name;
                  return (
                    <div className="ep-extra-row" key={key}>
                      <div>
                        {name}
                        <small>
                          {valid
                            ? (early ? 'เริ่ม ' : 'ถึง ') +
                              (edge === endOfDay ? '24:00' : thaiTime(edge)) +
                              ' น.'
                            : max > 0
                              ? 'ระบุ 1–' + max + ' นาที'
                              : 'สุดขอบวัน'}
                        </small>
                      </div>
                      <label>
                        <input
                          aria-label={description + ' (นาที)'}
                          type="number"
                          inputMode="numeric"
                          min={1}
                          max={max}
                          value={value}
                          disabled={!!saved || max <= 0}
                          onChange={(e) => setMinutes({ ...minutes, [key]: e.target.value })}
                        />{' '}
                        นาที
                      </label>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={!!saved}
                        aria-label={description}
                        disabled={!saved && !valid}
                        onClick={() =>
                          void save({ day: day.id, role, side, minutes: saved ? 0 : amount, previous: saved })
                        }
                      >
                        <span />
                      </button>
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
