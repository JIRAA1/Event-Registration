'use client';

import { useEffect, useState } from 'react';
import { Landmark, RefreshCw } from 'lucide-react';
import { confirmAction } from './action-dialog';
import type { Meet, api } from './meet';

type Rule = { did: string; faculty_id: string; faculty: string; program: string; cap: number; used: number };
type Directory = {
  catalog: { id: string; name: string; majors: { name: string; aliases: string[] | null }[] }[];
  rules: Rule[];
};
type Props = {
  event: Meet;
  day: Meet['days'][number];
  token: string;
  request: typeof api;
  refresh: () => void;
};
const date = (day: string) =>
  new Date(day).toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok', dateStyle: 'medium' });
const limit = (cap: number | null) => (cap === null ? 'ไม่จำกัด' : cap === 0 ? 'ปิดรับ' : cap + ' คน');
const message = (e: unknown) => (e instanceof Error ? e.message : 'โหลดข้อมูลไม่ได้');

export function MeetQuotas({ event, day, token, request, refresh }: Props) {
  const [data, setData] = useState<Directory>();
  const [error, fail] = useState('');
  const [notice, tell] = useState('');
  const [faculty, setFaculty] = useState('');
  const [program, setProgram] = useState('');
  const [capacity, setCapacity] = useState('');
  const [also, setAlso] = useState<string[]>([]);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [revision, reload] = useState(0);

  useEffect(() => {
    let current = true;
    request(token, 'quota_view', { event: event.id })
      .then((next: Directory) => {
        if (!current) return;
        setData(next);
        fail('');
      })
      .catch((e) => {
        if (current) fail(message(e));
      });
    return () => {
      current = false;
    };
  }, [token, event.id, request, revision]);

  const current = data?.catalog.find((f) => f.id === faculty);
  const aliases = current?.majors.find((m) => m.name === program)?.aliases;
  const rules = data?.rules.filter((r) => r.did === day.id) ?? [];
  const find = (id: string, fac: string, name: string) =>
    data?.rules.find((r) => r.did === id && r.faculty_id === fac && r.program === name);
  const affected = all ? event.days : event.days.filter(d=>d.id===day.id||also.includes(d.id));
  const before = Object.fromEntries(affected.map((d) => [d.id, find(d.id, faculty, program)?.cap ?? null]));
  const cap = capacity === '' ? null : Number(capacity);
  const changed = Object.values(before).filter((old) => old !== cap).length;
  const invalid = cap !== null && (!Number.isInteger(cap) || cap < 0 || cap > 999999999);

  function select(fac: string, name: string) {
    setFaculty(fac);
    setProgram(name);
    setCapacity(String(find(day.id, fac, name)?.cap ?? ''));
    setAlso([]);
    setAll(false);
    tell('');
    fail('');
  }
  function reset() {
    setData(undefined);
    select('', '');
    reload((n) => n + 1);
  }
  async function save() {
    if (busy || invalid || !changed || !current) return;
    const scope = all ? 'ทั้ง ' + event.days.length + ' วัน' : affected.map(d=>date(d.day)).join(', ');
    const title = current.name + (program ? ' · ' + program : ' · ทั้งคณะ');
    setBusy(true);
    try {
      if (
        !(await confirmAction(
          title +
            ' · ' +
            scope +
            ' · ' +
            limit(cap) +
            ' ต่อวัน เปลี่ยน ' +
            changed +
            ' วัน ผู้ได้ที่นั่งแล้วจะยังอยู่ครบ หากว่างเพิ่ม ระบบจะเลื่อนคิวสำรองตามสิทธิ์',
          { title: 'ยืนยันโควตารับสมัคร', accept: 'บันทึกโควตา' },
        ))
      )
        return;
      const next: Directory = await request(token, 'quota_set', {
        event: event.id,
        day: day.id,
        faculty,
        program,
        cap,
        all,
        also:all?[]:also,
        before,
      });
      setData(next);
      setAlso([]);
    setAll(false);
      fail('');
      tell('บันทึกแล้ว · ' + title + ' · ' + scope + ' · ' + limit(cap));
      refresh();
    } catch (e) {
      fail(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <article className="ep-quotas">
      <header>
        <h3>
          <Landmark size={18} />
          โควตาคณะและสาขา
        </h3>
        <button className="light" type="button" disabled={busy} onClick={reset}>
          <RefreshCw size={15} /> โหลดใหม่
        </button>
      </header>
      <small>
        {date(day.day)} · ลงทะเบียน {day.counts[0]} / {day.cap[0]} คน
        {day.overflow[0] && ' · กิจกรรมรับเกินได้'}
      </small>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <small>กำลังโหลดโควตา…</small>}
      {data && (
        <fieldset disabled={busy}>
          <p>
            กลุ่มที่ไม่ได้กำหนดโควตาจะใช้จำนวนรับของกิจกรรม หากคณะหรือสาขาเต็มจะปิดรับเฉพาะกลุ่มนั้น
            รวมถึงคิวสำรองใหม่
          </p>
          <div className="ep-quota-fields">
            <label>
              คณะ
              <select value={faculty} onChange={(e) => select(e.target.value, '')}>
                <option value="">เลือกคณะ</option>
                {data.catalog.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              สาขา
              <select value={program} disabled={!current} onChange={(e) => select(faculty, e.target.value)}>
                <option value="">ทั้งคณะ</option>
                {current?.majors.map((m) => (
                  <option key={m.name} value={m.name}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              จำนวนรับต่อวัน
              <input
                type="number"
                inputMode="numeric"
                min={0}
                max={999999999}
                step={1}
                placeholder="ไม่จำกัด"
                disabled={!current}
                value={capacity}
                onChange={(e) => {
                  setCapacity(e.target.value);
                  tell('');
                }}
              />
            </label>
          </div>
          {!!aliases?.length && <small>นับรวม {aliases.join(' · ')}</small>}
          <small>เว้นว่างเพื่อไม่จำกัด · ใส่ 0 เพื่อปิดรับเพิ่ม · ผู้สมัครเดิมยังได้ที่นั่ง</small>
          {event.days.length > 1 && (
            <label className="ep-quota-all">
              <input
                type="checkbox"
                checked={all}
                onChange={(e) => {
                  setAll(e.target.checked);
                  tell('');
                }}
              />
              ใช้กับกลุ่มนี้ทั้ง {event.days.length} วัน
            </label>
          )}
          {!all&&event.days.length>1&&<details>
            <summary>เพิ่มวันที่ใช้โควตานี้ · เลือกไว้ {affected.length} วัน</summary>
            {event.days.filter(d=>d.id!==day.id).map(d=><label className="ep-quota-all" key={d.id}>
              <input type="checkbox" checked={also.includes(d.id)}
                onChange={ev=>setAlso(ev.target.checked?[...also,d.id]:also.filter(v=>v!==d.id))}/>{date(d.day)}
            </label>)}
          </details>}
          {invalid && <p role="alert">กรอกจำนวนเต็มตั้งแต่ 0 ถึง 999999999</p>}
          <button type="button" disabled={!current || invalid || !changed} onClick={() => void save()}>
            {busy ? 'กำลังบันทึก…' : 'บันทึกโควตา'}
          </button>
          {notice && <small role="status">{notice}</small>}
          <h4>โควตาวันที่เลือก · {rules.length} กลุ่ม</h4>
          {!rules.length && <small>ยังไม่จำกัดคณะหรือสาขาในวันนี้</small>}
          {rules.map((r) => (
            <div className="ep-quota-line" key={r.faculty_id + ':' + r.program}>
              <div>
                <strong>{r.program || r.faculty}</strong>
                <small>
                  {r.program ? r.faculty : 'ทั้งคณะ'} · {r.used} / {r.cap} คน
                </small>
              </div>
              <b data-full={r.used >= r.cap}>{r.used >= r.cap ? 'เต็มแล้ว' : 'เหลือ ' + (r.cap - r.used)}</b>
              <button type="button" className="light" onClick={() => select(r.faculty_id, r.program)}>
                แก้ไข
              </button>
            </div>
          ))}
        </fieldset>
      )}
    </article>
  );
}
