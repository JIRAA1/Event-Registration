'use client';
import { LoadingMark } from '@/app/feedback';
import { confirmAction } from '@/app/action-dialog';
import { useEffect, useState } from 'react';
import { signupRpc, errorText } from '@/lib/event-registration';

type Policy = { capacity: number | null; registered_count: number; allow_overflow: boolean; onsite_overflow: boolean; reopen_when_available: boolean; passcode_years: number[]; revision: number; message: string };
export function EventPolicySettings({ token, eventId, refresh }: { token: string; eventId: string; refresh: () => Promise<void> }) {
  const [policy, setPolicy] = useState<Policy>();
  const [capacity, setCapacity] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [cohorts, setCohorts] = useState('');
  const [useCohorts, setUseCohorts] = useState(false);
  const [academicYear, setAcademicYear] = useState(new Date().getFullYear() + 543);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let active = true;
    void Promise.all([
      signupRpc<Policy>('admin_event_policy', { p_token: token, p_event: eventId }),
      signupRpc<{ enrollment_years: number[] | null; academic_year: number }>('admin_passcode_defaults', { p_token: token }),
    ]).then(([p, d]) => {
      if (!active) return;
      setPolicy(p); setCapacity(p.capacity === null ? '' : String(p.capacity));
      setCohorts(d.enrollment_years?.join(', ') || ''); setUseCohorts(d.enrollment_years !== null); setAcademicYear(d.academic_year); setLoaded(true);
    }).catch(e => { if (active) setNotice(errorText(e)); });
    return () => { active = false; };
  }, [token, eventId]);
  async function save() {
    if (!policy || busy) return;
    setBusy(true); setNotice('');
    try {
      const settings = { ...policy, capacity: capacity.trim() ? Number(capacity) : null };
      const preview = await signupRpc<{ affected_count: number; preserved_codes: number; registered_count: number }>('admin_event_policy', { p_token: token, p_event: eventId, p_settings: settings });
      if (!(await confirmAction(`ลงทะเบียนแล้ว ${preview.registered_count} คน\nสิทธิ์ Passcode ที่จะเปลี่ยน ${preview.affected_count} คน\nเก็บรหัสที่จับคู่แล้ว ${preview.preserved_codes} รหัสตามเดิม\nยืนยันบันทึกการตั้งค่า?`, { title: 'ตรวจสอบสิทธิ์ Passcode', accept: 'บันทึก' }))) return;
      const result = await signupRpc<Policy>('admin_event_policy', { p_token: token, p_event: eventId, p_settings: settings, p_confirm: true });
      setPolicy(result); setNotice('บันทึกจำนวนรับและสิทธิ์ Passcode แล้ว'); await refresh();
    } catch (e) { setNotice(errorText(e)); } finally { setBusy(false); }
  }
  async function saveDefaults() {
    setBusy(true); setNotice('');
    try {
      const years = cohorts.trim() ? cohorts.split(/[,\s]+/).map(Number) : [];
      if (!(await confirmAction('บันทึกค่าเริ่มต้นสำหรับกิจกรรมที่สร้างใหม่? กิจกรรมเดิมจะไม่เปลี่ยน', { title: 'ค่าเริ่มต้นกิจกรรม', accept: 'บันทึก' }))) return;
      await signupRpc('admin_passcode_defaults', { p_token: token, p_settings: { academic_year: academicYear, enrollment_years: useCohorts ? years : null } });
      setNotice('บันทึกค่าเริ่มต้นสำหรับกิจกรรมใหม่แล้ว');
    } catch (e) { setNotice(errorText(e)); } finally { setBusy(false); }
  }
  const input = 'mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3';
  return <section className="space-y-4 rounded-2xl border border-slate-200 bg-slate-50 p-4">
    <h3 className="text-lg font-bold">จำนวนรับและสิทธิ์ Passcode</h3>
    {notice && <p role="status" className="rounded-xl bg-amber-50 p-3 text-sm">{notice}</p>}
    {!loaded || !policy ? <LoadingMark label="กำลังโหลดการตั้งค่า" /> : <>
      <p className="text-sm">ลงทะเบียน {policy.registered_count} คน{policy.capacity !== null ? ` / จำนวนรับ ${policy.capacity} คน` : ' · ไม่จำกัดจำนวน'}{policy.capacity !== null && policy.registered_count > policy.capacity ? ` · เกิน ${policy.registered_count - policy.capacity} คน` : ''}<br />{policy.message}</p>
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); void save(); }}>
        <fieldset disabled={busy} className="space-y-4">
          <label className="block text-sm font-semibold">จำนวนรับ (เว้นว่าง = ไม่จำกัด)<input type="number" min="1" max="1000000" step="1" value={capacity} onChange={e => setCapacity(e.target.value)} className={input} placeholder="เช่น 600" /></label>
          <label className="block text-sm font-semibold">เมื่อครบจำนวน<select className={input} value={String(policy.allow_overflow)} onChange={e => setPolicy({ ...policy, allow_overflow: e.target.value === 'true' })}><option value="false">ปิดรับออนไลน์เมื่อเต็ม</option><option value="true">รับเกินได้ ไม่ปิดรับสมัคร</option></select></label>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 h-5 w-5 shrink-0" checked={policy.onsite_overflow} onChange={e => setPolicy({ ...policy, onsite_overflow: e.target.checked })} />ให้เจ้าหน้าที่หน้างานยืนยันรับเกินจำนวนได้ (บันทึกประวัติการยืนยัน)</label>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 h-5 w-5 shrink-0" checked={policy.reopen_when_available} onChange={e => setPolicy({ ...policy, reopen_when_available: e.target.checked })} />เปิดรับกลับอัตโนมัติเมื่อมีที่ว่าง โดยไม่เปิดทับการปิดออนไลน์ด้วยตนเอง</label>
          <fieldset><legend className="mb-2 text-sm font-bold">ชั้นปีที่ได้รับ Passcode</legend><div className="flex flex-wrap gap-3">{Array.from({ length: 8 }, (_, i) => i + 1).map(year => <label key={year} className="flex min-h-11 items-center gap-2 rounded-lg border bg-white px-3"><input type="checkbox" checked={policy.passcode_years.includes(year)} onChange={e => setPolicy({ ...policy, passcode_years: e.target.checked ? [...policy.passcode_years, year].sort() : policy.passcode_years.filter(y => y !== year) })} />ปี {year}</label>)}</div><p className="mt-2 text-sm text-slate-600">ไม่เลือกชั้นปี = ไม่แจก Passcode · การเปลี่ยนสิทธิ์จะมีสรุปให้ยืนยันก่อน และไม่ถอนรหัสที่จับคู่แล้ว</p></fieldset>
          <button className="action-primary w-full" type="submit">{busy ? 'กำลังบันทึก…' : 'ตรวจสอบและบันทึก'}</button>
        </fieldset>
      </form>
      <details className="rounded-xl border bg-white p-3"><summary className="cursor-pointer font-bold">ค่าเริ่มต้นตามรุ่นปีเข้า สำหรับกิจกรรมใหม่</summary>
        <div className="mt-3 space-y-3 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" checked={useCohorts} onChange={e => setUseCohorts(e.target.checked)} />กำหนดตามรุ่นปีเข้า (หากไม่เลือก ใช้ปี 2–8)</label>
          <label className="block">ปีการศึกษา พ.ศ.<input type="number" min="2500" max="2700" value={academicYear} onChange={e => setAcademicYear(Number(e.target.value))} className={input} /></label>
          <label className="block">รุ่นปีเข้าที่รับรหัส คั่นด้วยจุลภาค<input value={cohorts} onChange={e => setCohorts(e.target.value)} placeholder="2566, 2567, 2568" className={input} disabled={!useCohorts} /></label>
          <p>ชั้นปีเริ่มต้นคำนวณจากปีการศึกษา − รุ่นปีเข้า + 1 โปรดปรับปีการศึกษาเมื่อขึ้นปีใหม่ และตรวจชั้นปีของแต่ละกิจกรรมก่อนเปิดรับสมัคร</p>
          <button type="button" disabled={busy} onClick={() => void saveDefaults()} className="action-secondary">บันทึกค่าเริ่มต้น</button>
        </div>
      </details>
    </>}
  </section>;
}
