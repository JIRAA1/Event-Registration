import { confirmAction } from '@/app/action-dialog';
import { supabase } from './supabase';

const operatorEndpoints = new Set(['register_walkin_student', 'admin_import_event_students', 'admin_enroll_roster_to_event', 'registration_review', 'registration_approve_many', 'registration_station_checkin']);
export async function capacityRpc(name: string, params: Record<string, unknown>) {
  if (!supabase) throw new Error('ยังไม่ได้เชื่อมต่อฐานข้อมูล');
  let confirmed = false;
  if (name === 'admin_import_event_students' || name === 'admin_enroll_roster_to_event') {
    const students = params.p_students as { student_id: string }[] | undefined;
    const preview = await supabase.rpc('admin_capacity_preview', {
      p_token: params.p_admin_token, p_event: params.p_event_id,
      p_student_ids: students ? students.map(s => s.student_id.trim()) : null,
      p_faculty: params.p_faculty || null,
    });
    if (preview.error) return preview;
    if (preview.data?.over > 0 && !preview.data?.allow_overflow) {
      confirmed = (await confirmAction(`ลงทะเบียนแล้ว ${preview.data.registered_count} คน\nกำลังเพิ่ม ${preview.data.requested} คน\nจะเกินจำนวนรับ ${preview.data.over} คน\nยืนยันรับเกินจำนวน? การยืนยันจะถูกบันทึก`, { title: 'เกินจำนวนรับสมัคร', accept: 'รับเกินจำนวน' }));
      if (!confirmed) return { data: { success: false, message: 'ยกเลิกการเพิ่มรายชื่อ' }, error: null };
    }
  }
  let result = await supabase.rpc(name, { ...params, ...(confirmed ? { p_confirm_capacity: true } : {}) });
  const message = result.error?.message || result.data?.message || '';
  if (!confirmed && operatorEndpoints.has(name) && message.includes('CAPACITY_FULL:') &&
    (await confirmAction(`${message.replace('CAPACITY_FULL:', '').trim()}\nยืนยันรับเกินจำนวน? ระบบจะตรวจสิทธิ์และบันทึกการยืนยัน`, { title: 'เกินจำนวนรับสมัคร', accept: 'รับเกินจำนวน' }))) {
    result = await supabase.rpc(name, { ...params, p_confirm_capacity: true });
  }
  return result;
}
