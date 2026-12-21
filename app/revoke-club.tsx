'use client';
import { useState, useRef } from 'react';
import { confirmAction } from './action-dialog';
import { ScanDays, ScannerPicker, type ScanDay, type ScannerAccount } from './scanner-picker';
import { supabase } from '@/lib/supabase';

type Grant = { actor: string; sid: string; did: string; enabled: boolean };

export function RevokeClub({
  days,
  current,
  eventId,
  now,
  token,
  scanners,
  directory,
  refresh,
}: {
  days: ScanDay[];
  current: ScanDay;
  eventId: string;
  now: number;
  token: string;
  scanners: Grant[];
  directory: Map<string, ScannerAccount>;
  refresh: () => Promise<void>;
}) {
  const [selection, select] = useState<string[] | null>(() => days.map((d) => d.id));
  const [ids, pick] = useState<string[]>([]);
  const [busy, wait] = useState(false);
  const [notice, tell] = useState('');
  const pending = useRef(false);
  const selected = new Set(selection ?? [current.id]);
  const club = new Map<string, ScannerAccount>();
  const counts = new Map<string, number>();
  const grants: { did: string; actor: string }[] = [];
  for (const row of scanners) {
    const account = directory.get(row.sid);
    if (!row.enabled || account?.role !== 'CLUB' || account.id !== row.actor) continue;
    club.set(row.sid, account);
    if (!selected.has(row.did)) continue;
    counts.set(row.actor, (counts.get(row.actor) ?? 0) + 1);
    if (ids.includes(row.sid)) grants.push({ did: row.did, actor: row.actor });
  }
  const dates = days.filter((day) => grants.some((g) => g.did === day.id));
  const people = Array.from(club.values()).filter((a) => ids.includes(a.student_id) && counts.has(a.id));
  const summary = people.map((a) => a.full_name + ' (' + a.student_id + ') · ' + counts.get(a.id) + ' วัน');
  const label = people.length + ' คน · ' + dates.length + ' วัน · ' + grants.length + ' สิทธิ์';
  async function revoke() {
    if (!supabase || !grants.length || pending.current) return;
    pending.current = true;
    wait(true);
    tell('');
    try {
      if (
        !(await confirmAction(
          [
            label,
            ...summary,
            dates.length === days.length ? 'ทุกวันของกิจกรรม' : dates.map((d) => d.day).join(', '),
            'บัญชียังอยู่ในระบบและเก็บประวัติการสแกนไว้',
          ].join('\n'),
          { title: 'ถอนสิทธิ์สแกนของสตาฟสโมสร?', accept: 'ยืนยันถอนสิทธิ์', danger: true },
        ))
      )
        return;
      if (sessionStorage.getItem('aru-session-token') !== token) throw Error('กรุณาตรวจสอบบัญชีแอดมิน');
      const { data, error } = await supabase.rpc('meet_revoke_club_days', {
        p_token: token,
        p_event: eventId,
        p_grants: grants,
      });
      if (error || data?.revoked !== grants.length)
        throw Error(error?.code === 'P0001' ? error.message : 'ยังยืนยันผลไม่ได้ กรุณาตรวจสอบรายการอีกครั้ง');
      pick([]);
      tell('ถอนสิทธิ์แล้ว ' + label);
    } catch (err) {
      tell(err instanceof Error ? err.message : 'ถอนสิทธิ์ไม่สำเร็จ');
    } finally {
      pending.current = false;
      wait(false);
    }
    await refresh();
  }
  return (
    <fieldset disabled={busy} className="ep-assign ep-revoke">
      {notice && <p role="status">{notice}</p>}
      {!club.size ? (
        <p>ยังไม่มีสตาฟสโมสรที่มีสิทธิ์สแกนในกิจกรรมนี้</p>
      ) : (
        <>
          <ScanDays
            revoke
            days={days}
            current={current}
            selected={selection}
            now={now}
            onChange={(value) => {
              select(value);
              tell('');
            }}
          />
          <ScannerPicker
            grantCounts={counts}
            directory={club}
            ids={ids}
            onChange={(value) => {
              pick(value);
              tell('');
            }}
          />
          {!!grants.length && (
            <div className="ep-grant-info">
              {summary.map((line) => (
                <div key={line}>{line}</div>
              ))}
            </div>
          )}
          <button type="button" disabled={!grants.length} onClick={revoke}>
            ถอนสิทธิ์{grants.length ? ' · ' + label : ''}
          </button>
        </>
      )}
    </fieldset>
  );
}
