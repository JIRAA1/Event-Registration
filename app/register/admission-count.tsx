'use client';
import { useEffect, useState } from 'react';
import { signupRpc, type SignupInfo, type AdmissionInfo } from '@/lib/event-registration';

export function useRegistrationInfo(eventId: string) {
  const [result, setResult] = useState<{ id: string; info?: SignupInfo; error: boolean }>({ id: eventId, error: false });
  useEffect(() => {
    let active = true, running = false;
    const load = async () => {
      if (document.hidden || running) return;
      running = true;
      try {
        const info = await signupRpc<SignupInfo>('registration_info', { p_event: eventId });
        if (active) setResult({ id: eventId, info, error: false });
      } catch { if (active) setResult(previous => ({ ...previous, error: true })); }
      finally { running = false; }
    };
    void load();
    const timer = window.setInterval(() => void load(), 30000);
    const visible = () => { if (!document.hidden) void load(); };
    document.addEventListener('visibilitychange', visible);
    return () => { active = false; clearInterval(timer); document.removeEventListener('visibilitychange', visible); };
  }, [eventId]);
  return result.id === eventId ? result : { info: undefined, error: false };
}

export function AdmissionCount({ admission, stale = false }: { admission?: AdmissionInfo; stale?: boolean }) {
  if (!admission) return <p className="mt-3 text-sm text-slate-500">{stale ? 'โหลดจำนวนผู้สมัครไม่สำเร็จ กำลังรออัปเดตใหม่' : 'กำลังโหลดจำนวนผู้สมัคร…'}</p>;
  const count = admission.registered_count.toLocaleString('th-TH');
  const cap = admission.capacity;
  const full = cap !== null && admission.registered_count >= cap && !admission.allow_overflow;
  const detail = !admission.open ? (full ? 'ผู้เข้าร่วมเต็มแล้ว' : admission.message)
    : cap === null ? 'ไม่จำกัดจำนวนรับ'
    : admission.allow_overflow ? 'ยังเปิดรับสมัคร · รับเกินจำนวนได้'
    : `เหลือ ${Math.max(0, cap - admission.registered_count).toLocaleString('th-TH')} ที่`;
  return <div className="ep-admission mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700" data-stale={stale} role="status">
    <p className="font-bold">ลงทะเบียนแล้ว {count}{cap !== null ? ` / ${cap.toLocaleString('th-TH')}` : ''} คน</p>
    <p className={full ? 'mt-1 font-semibold text-amber-800' : 'mt-1'}>{detail}</p>
    <p className="mt-1 text-xs text-slate-500">{stale ? 'ข้อมูลล่าสุดที่โหลดได้ · กำลังลองอัปเดตใหม่' : 'นับเฉพาะผู้ยืนยันแล้ว · อัปเดตทุก 30 วินาที'}</p>
  </div>;
}
export function LiveAdmissionCount({ eventId }: { eventId: string }) {
  const { info, error } = useRegistrationInfo(eventId);
  return <AdmissionCount admission={info?.event?.admission} stale={error} />;
}
