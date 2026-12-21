'use client';
import { Search, Users, CalendarDays } from 'lucide-react';
import { useMemo, useState } from 'react';

export type ScannerAccount = {
  id: string;
  student_id: string;
  full_name: string;
  role: string;
  faculty: string;
};
export type ScanDay = {
  id: string;
  day: string;
  starts: string;
  ends: string;
  closed: boolean;
  scan_end?: string;
};

const dateLabel = new Intl.DateTimeFormat('th-TH', {
  day: 'numeric',
  month: 'short',
  weekday: 'short',
  timeZone: 'Asia/Bangkok',
});
const timeLabel = new Intl.DateTimeFormat('th-TH', {
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Asia/Bangkok',
});
export const availableDay = (d: ScanDay, now: number) => !d.closed && Date.parse(d.scan_end || d.ends) > now;

export function ScanDays({
  days,
  current,
  revoke = false,
  selected,
  now,
  onChange,
}: {
  days: ScanDay[];
  current: ScanDay;
  revoke?: boolean;
  selected: string[] | null;
  now: number;
  onChange: (days: string[] | null) => void;
}) {
  if (days.length < 2) return null;
  const available = revoke ? days : days.filter((day) => availableDay(day, now));
  const all = available.map((day) => day.id);
  const picked = new Set(selected);
  const total = all.filter((id) => picked.has(id)).length;
  const label = revoke ? 'วันที่ถอนสิทธิ์' : 'วันที่มอบหมาย';
  return (
    <section className="ep-grant-box" aria-label={label}>
      <div className="ep-grant-heading">
        <CalendarDays size={17} /> {label}
      </div>
      <div className="ep-grant-modes">
        <button type="button" aria-pressed={selected === null} onClick={() => onChange(null)}>
          เฉพาะ {dateLabel.format(new Date(current.day))}
        </button>
        <button
          type="button"
          aria-pressed={selected !== null && total === all.length}
          disabled={!all.length}
          onClick={() => onChange(all)}
        >
          เลือกทุกวัน ({all.length})
        </button>
      </div>
      {selected !== null && (
        <>
          <div className="ep-grant-heading">
            <span>
              เลือก {total} จาก {days.length} วัน
            </span>
            <button type="button" className="ep-grant-reset light" onClick={() => onChange([])}>
              ล้างวันที่
            </button>
          </div>
          <div className="ep-grant-days">
            {days.map((day) => {
              const available = revoke || availableDay(day, now);
              return (
                <label key={day.id} data-picked={available && picked.has(day.id)} data-disabled={!available}>
                  <input
                    type="checkbox"
                    disabled={!available}
                    checked={available && picked.has(day.id)}
                    onChange={(e) =>
                      onChange(
                        e.target.checked ? [...selected, day.id] : selected.filter((id) => id !== day.id),
                      )
                    }
                  />
                  <span>
                    {dateLabel.format(new Date(day.day))}
                    <small>
                      {available
                        ? timeLabel.format(new Date(day.starts)) + '–' + timeLabel.format(new Date(day.ends))
                        : 'ปิดรอบแล้ว'}
                    </small>
                  </span>
                </label>
              );
            })}
          </div>
          <small>
            {revoke
              ? 'เอาเครื่องหมายออกในวันที่ต้องการเก็บสิทธิ์ไว้'
              : 'ใช้เวลาเปิด–ปิดสแกนของแต่ละวัน เอาเครื่องหมายออกในวันที่ไม่มาปฏิบัติงานได้'}
          </small>
        </>
      )}
    </section>
  );
}

export function ScannerPicker({
  directory,
  grantCounts,
  ids,
  onChange,
}: {
  directory: Map<string, ScannerAccount>;
  grantCounts?: Map<string, number>;
  ids: string[];
  onChange: (value: string[]) => void;
}) {
  const [query, search] = useState('');
  const [role, filter] = useState('');
  const staff = useMemo(
    () =>
      Array.from(directory.values())
        .filter((a) => a.role === 'CLUB' || a.role === 'STAFF')
        .sort((a, b) => a.role.localeCompare(b.role) || a.full_name.localeCompare(b.full_name, 'th')),
    [directory],
  );
  const term = query.trim().toLowerCase();
  const visible = staff.filter(
    (a) =>
      (!role || role === a.role) &&
      [a.student_id, a.full_name, a.faculty].some((field) => field?.toLowerCase().includes(term)),
  );
  const selected = new Set(ids);
  return (
    <section className="ep-grant-box" aria-label="เลือกบัญชีผู้สแกน">
      <div className="ep-grant-heading">
        <Users size={17} /> บัญชีผู้สแกน <span className="ep-grant-total">{ids.length} คน</span>
        {!!ids.length && (
          <button type="button" className="ep-grant-reset light" onClick={() => onChange([])}>
            ล้างรายชื่อ
          </button>
        )}
      </div>
      <div className="ep-grant-filter" data-club-only={!!grantCounts}>
        <label>
          <Search size={16} />
          <input
            type="search"
            aria-label="ค้นหาบัญชีผู้สแกน"
            placeholder="ชื่อ รหัส หรือคณะ"
            value={query}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.preventDefault();
            }}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        {!grantCounts && (
          <select aria-label="ประเภทสตาฟ" value={role} onChange={(e) => filter(e.target.value)}>
            <option value="">สตาฟทั้งหมด</option>
            <option value="CLUB">สตาฟสโมสร</option>
            <option value="STAFF">ส่วนกลาง</option>
          </select>
        )}
      </div>
      <div className="ep-grant-accounts">
        {visible.map((a) => (
          <label key={a.id} data-picked={selected.has(a.student_id)}>
            <input
              type="checkbox"
              value={a.student_id}
              checked={selected.has(a.student_id)}
              disabled={!!grantCounts && !grantCounts.get(a.id) && !selected.has(a.student_id)}
              onChange={(e) =>
                onChange(e.target.checked ? [...ids, a.student_id] : ids.filter((id) => id !== a.student_id))
              }
            />
            <span>
              <b>{a.full_name}</b>
              <small>
                {a.student_id}
                {a.faculty ? ' · ' + a.faculty : ''}
              </small>
            </span>
            <span className="ep-scanner-role" data-club={a.role === 'CLUB'}>
              {grantCounts ? (grantCounts.get(a.id) || 0) + ' วัน' : a.role === 'CLUB' ? 'สโมสร' : 'ส่วนกลาง'}
            </span>
          </label>
        ))}
        {!visible.length && <small>ไม่พบบัญชีสตาฟ{staff.length ? 'ที่ตรงกับตัวกรอง' : 'ในระบบ'}</small>}
      </div>
    </section>
  );
}
