'use client';
import { YearPicker } from './passcode-years';
import { LoadingMark } from '@/app/feedback';
import { confirmAction } from '@/app/action-dialog';
import { useEffect, useState } from 'react';
import { signupRpc, errorText } from '@/lib/event-registration';

type Policy = { capacity: number | null; registered_count: number; allow_overflow: boolean; onsite_overflow: boolean; reopen_when_available: boolean; passcode_years: number[]; revision: number; message: string };
export function EventPolicySettings({ token, eventId, refresh, codes }: { codes:boolean; token: string; eventId: string; refresh: () => Promise<void> }) {
  const [policy, setPolicy] = useState<Policy>();
  const [capacity, setCapacity] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let active = true;
    void signupRpc<Policy>('admin_event_policy',{p_token:token,p_event:eventId}).then(p=>{
      if (!active) return;
      setPolicy(p); setCapacity(p.capacity === null ? '' : String(p.capacity)); setLoaded(true);
    }).catch(e => { if (active) setNotice(errorText(e)); });
    return () => { active = false; };
  }, [token, eventId]);
  async function save() {
    if (!policy || busy) return;
    setBusy(true); setNotice('');
    try {
      const settings = { revision:policy.revision, passcode_years:policy.passcode_years, allow_overflow:policy.allow_overflow, onsite_overflow:policy.onsite_overflow, reopen_when_available:policy.reopen_when_available, capacity: capacity.trim() ? Number(capacity) : null };
      const preview = await signupRpc<{ affected_count: number; preserved_codes: number; registered_count: number }>('admin_event_policy', { p_token: token, p_event: eventId, p_settings: settings });
      if (!(await confirmAction(`ลงทะเบียนแล้ว ${preview.registered_count} คน · จำนวนรับ ${settings.capacity??"ไม่จำกัด"}\nสิทธิ์ Passcode ที่จะเปลี่ยน ${preview.affected_count} คน\nเก็บรหัสที่จับคู่แล้ว ${preview.preserved_codes} รหัสตามเดิม\nยืนยันบันทึกการตั้งค่า?`, { title: codes?'ตรวจสอบสิทธิ์ Passcode':'ตรวจสอบจำนวนรับ', accept: 'บันทึก' }))) return;
      const result = await signupRpc<Policy>('admin_event_policy', { p_token: token, p_event: eventId, p_settings: settings, p_confirm: true });
      setPolicy(result); setNotice(codes?'บันทึกสิทธิ์ Passcode แล้ว':'บันทึกจำนวนรับแล้ว'); await refresh();
    } catch (e) { setNotice(errorText(e)); } finally { setBusy(false); }
  }
  const input = 'mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3';
  return <section className="space-y-4 rounded-2xl border border-slate-200 bg-slate-50 p-4">
    <h3 className="text-lg font-bold">{codes?'การแจก Passcode':'จำนวนรับสมัคร'}</h3>
    {notice && <p role="status" className="rounded-xl bg-amber-50 p-3 text-sm">{notice}</p>}
    {!loaded && notice ? null : !loaded || !policy ? <LoadingMark label="กำลังโหลดการตั้งค่า" /> : <>
      <p className="text-sm">ลงทะเบียน {policy.registered_count} คน{policy.capacity !== null ? ` / จำนวนรับ ${policy.capacity} คน` : ' · ไม่จำกัดจำนวน'}{policy.capacity !== null && policy.registered_count > policy.capacity ? ` · เกิน ${policy.registered_count - policy.capacity} คน` : ''}<br />{policy.message}</p>
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); void save(); }}>
        <fieldset disabled={busy} className="space-y-4">
          {!codes && <>
          <label className="block text-sm font-semibold">จำนวนรับ (เว้นว่าง = ไม่จำกัด)<input type="number" min="1" max="1000000" step="1" value={capacity} onChange={e => setCapacity(e.target.value)} className={input} placeholder="เช่น 600" /></label>
          <label className="block text-sm font-semibold">เมื่อครบจำนวน<select className={input} value={String(policy.allow_overflow)} onChange={e => setPolicy({ ...policy, allow_overflow: e.target.value === 'true' })}><option value="false">ปิดรับออนไลน์เมื่อเต็ม</option><option value="true">รับเกินได้ ไม่ปิดรับสมัคร</option></select></label>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 h-5 w-5 shrink-0" checked={policy.onsite_overflow} onChange={e => setPolicy({ ...policy, onsite_overflow: e.target.checked })} />ให้เจ้าหน้าที่หน้างานยืนยันรับเกินจำนวนได้ (บันทึกประวัติการยืนยัน)</label>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 h-5 w-5 shrink-0" checked={policy.reopen_when_available} onChange={e => setPolicy({ ...policy, reopen_when_available: e.target.checked })} />เปิดรับกลับอัตโนมัติเมื่อมีที่ว่าง โดยไม่เปิดทับการปิดออนไลน์ด้วยตนเอง</label>
          </>}
          {codes && <YearPicker value={policy.passcode_years} onChange={v=>setPolicy({...policy,passcode_years:v})}/>}
          <button className="action-primary w-full" type="submit">{busy ? 'กำลังบันทึก…' : 'ตรวจสอบและบันทึก'}</button>
        </fieldset>
      </form>
    </>}
  </section>;
}
