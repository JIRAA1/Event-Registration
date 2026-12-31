'use client';

import { useEffect, useState } from 'react';
import { Check, Ticket } from 'lucide-react';
import { signupRpc, errorText } from '@/lib/event-registration';
import { confirmAction } from './action-dialog';
import { LoadingMark } from './feedback';

const years = [1,2,3,4,5,6,7,8];
export function describeYears(value: number[]) {
  return !value.length ? 'ไม่แจก Passcode' : value.length === 8 ? 'ทุกชั้นปี' : 'ปี ' + value.join(', ');
}

export function YearPicker({value,onChange}:{value:number[];onChange:(next:number[])=>void}) {
  const [custom, setCustom] = useState(value.length > 0 && value.length < 8);
  const mode = custom ? 2 : value.length ? 1 : 0;
  return <fieldset className="aru-years">
    <legend><Ticket size={18}/> ชั้นปีที่รับ Passcode</legend>
    <div className="aru-segments">
      {['ไม่แจก','ทุกชั้นปี','เลือกชั้นปี'].map((label,i)=><button type="button" key={label}
        aria-pressed={mode===i} onClick={()=>{
          setCustom(i===2);
          if (i!==2) onChange(i===0 ? [] : years);
        }}>{label}</button>)}
    </div>
    {custom && <div className="aru-year-list">{years.map(y=>
      <label key={y}><input type="checkbox" checked={value.includes(y)}
        onChange={e=>onChange(years.filter(k=>k===y?e.target.checked:value.includes(k)))}/>ปี {y}</label>)}</div>}
    <p className="aru-note" aria-live="polite">{describeYears(value)} · ไม่มีผลต่อการสมัครและชั่วโมงกิจกรรม</p>
  </fieldset>;
}

// Keep the existing academic-year / entry-cohort storage format.
type Defaults = {enrollment_years: number[] | null; academic_year: number};
export function useNewYears(token?:string) {
  const [value, setValue]=useState<number[]>();
  const [academic, setAcademic]=useState(0);
  const [error, setError]=useState('');
  useEffect(()=>{
    if (!token) return;
    let active=true;
    signupRpc<Defaults>('admin_passcode_defaults',{p_token:token}).then(d=>{
      if(!active)return;
      setAcademic(d.academic_year);
      setValue(d.enrollment_years==null?years.slice(1):years.filter(y=>d.enrollment_years!.includes(d.academic_year-y+1)));
    }).catch(e=>{if(active) setError(errorText(e))});
    return ()=>{active=false};
  },[token]);
  return {value,setValue,academic,error};
}

export function DefaultYears({token}:{token:string}){
  const {value,setValue,academic,error}=useNewYears(token);
  const [busy,wait]=useState(false);
  const [note,tell]=useState('');
  if(error)return <p role="alert">{error}</p>;
  if(!value)return <LoadingMark label="กำลังโหลดสิทธิ์"/>;
  async function save(){
    if(!value||busy)return;
    wait(true);tell('');
    try{
      if(!await confirmAction(describeYears(value)+' · ใช้กับกิจกรรมใหม่เท่านั้น',{title:'บันทึกค่าเริ่มต้น',accept:'บันทึก'}))return;
      await signupRpc('admin_passcode_defaults',{p_token:token,p_settings:{academic_year:academic,enrollment_years:value.map(y=>academic-y+1)}});
      tell('บันทึกแล้ว กิจกรรมเดิมยังใช้สิทธิ์เดิม');
    }catch(e){tell(errorText(e))}finally{wait(false)}
  }
  return <section className="aru-paper"><h2>ค่าเริ่มต้นสำหรับกิจกรรมใหม่</h2>
    <fieldset disabled={busy}><YearPicker value={value} onChange={v=>{setValue(v);tell('')}}/>
    <button className="action-primary" type="button" onClick={save}>บันทึกค่าเริ่มต้น</button></fieldset>
    <p role="status">{note}</p></section>;
}

type Preview = {changed:number;days:number;preserved:number;issued:number;revision:string};
type Day = {id:string;day:string;years:number[]};
export function DayYears({token,event,day,save}:{token:string;event:{id:string;days:Day[];code_limit?:number|null};day:Day;save:(p:Record<string,unknown>)=>Promise<boolean>}) {
  const [selected,select]=useState(day.years);
  const [all,setAll]=useState(event.days.length===1);
  const [limit,change]=useState(String(event.code_limit??''));
  const [busy,wait]=useState(false);
  const [error,tell]=useState('');
  async function preview(){
    if(busy)return;
    wait(true);tell('');
    try{
      const p={day:all?null:day.id,years:selected,limit:limit?Number(limit):null};
      const x=await signupRpc<Preview>('meet_api',{p_token:token,p_action:'year_policy',p:{...p,event:event.id}});
      if(!await confirmAction([describeYears(selected)+' · '+(all?'ทั้ง '+x.days+' วัน':day.day),
        limit?'สูงสุด '+limit+' ครั้งต่อกิจกรรม':'วันละ 1 รหัส',
        'รายการสมัครที่เปลี่ยนสิทธิ์ '+x.changed+' รายการ',
        'คงสิทธิ์ผู้สแกนแล้ว '+x.preserved+' รายการ รวมรหัสที่แจกแล้ว '+x.issued+' รหัส'
      ].join('\n'),{title:'ตรวจสอบสิทธิ์ก่อนบันทึก',accept:'ยืนยันบันทึก'}))return;
      await save({...p,confirm:x.revision});
    }catch(e){tell(errorText(e))}finally{wait(false)}
  }
  return <fieldset disabled={busy} className="aru-paper">
    <h3>สิทธิ์ของผู้เข้าร่วม</h3>
    {event.days.length>1 && <label>ใช้กับ
      <select value={all?'all':'day'} onChange={e=>{setAll(e.target.value==='all');change(String(event.code_limit??''))}}>
        <option value="day">เฉพาะวันที่ {day.day}</option><option value="all">ทุกวัน ({event.days.length} วัน)</option>
      </select></label>}
    <YearPicker value={selected} onChange={select}/>
    {event.days.length>1 && <label>จำนวนครั้งต่อคนตลอดกิจกรรม
      <select value={limit} disabled={!all} onChange={e=>change(e.target.value)}>
        <option value="">ทุกวันที่เข้าร่วม วันละ 1 รหัส</option>
        {event.days.map((d,i)=><option key={d.id} value={i+1}>ไม่เกิน {i+1} ครั้ง</option>)}
      </select>
      <small>ปรับได้เมื่อเลือกทุกวันและยังไม่มีผู้สแกนเข้า</small>
    </label>}
    {error&&<p role="alert">{error}</p>}
    <button type="button" className="action-primary" onClick={preview}><Check size={16}/> ตรวจสอบและบันทึกสิทธิ์</button>
  </fieldset>;
}
