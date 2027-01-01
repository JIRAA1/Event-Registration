'use client';

import {useEffect, useState, useRef} from 'react';
import {signupRpc,errorText} from '@/lib/event-registration';
import {LoadingMark} from './feedback';
import {confirmAction} from './action-dialog';

const audiences = {
  confirmed: {label:'ผู้ได้ที่นั่งรายวัน', help:'ต้องได้ที่นั่งของวันแข่งหรือสแกนเข้าแล้ว คิวสำรองยังจองไม่ได้'},
  waitlist: {label:'ผู้ได้ที่นั่งและคิวสำรอง', help:'รวมผู้รอคิวของวันแข่ง การจองคู่แข่งไม่ทำให้เลื่อนคิว'},
  attended: {label:'ผู้สแกนเข้าแล้ว', help:'ต้องสแกนเข้าในวันแข่งก่อน รวมผู้ที่เข้าร่วมครบแล้ว'},
  all: {label:'นักศึกษาทุกคน', help:'จองได้แม้ไม่ได้สมัครรายวัน ที่นั่งเข้าชมแยกจากโควตากิจกรรม'},
} as const;
type Audience = keyof typeof audiences;
type Faculty = {id:string; name:string; used:number; cap:number|null};
export type FixtureQuota = {unknown?:boolean; full:boolean; used:number; cap:number};
type State = {enabled:boolean;match_limit?:number;reserved_today?:number;allow_cancel?:boolean;time_conflict?:boolean;allow_overlap?:boolean; faculties?:Faculty[]; quota?:FixtureQuota; linked?:boolean; audience:Audience; eligible:boolean; opens:string; closes:string; capacity:number|null; total:number; mine:boolean; enrolled:boolean; in_window:boolean};
const localTime=(value:string)=>new Date(Date.parse(value)+7*3600000).toISOString().slice(0,16);
const display=(value:string)=>new Date(value).toLocaleString('th-TH',{timeZone:'Asia/Bangkok',dateStyle:'short',timeStyle:'short'});

export default function MatchSeats({token,eventId,match,role}:{token:string;eventId:string;match:number;role:string}) {
  const [state,set]=useState<State>();
  const [choice,choose]=useState<Audience>('confirmed');
  const [error,tell]=useState('');
  const [busy,wait]=useState(false);
  const [saved,notify]=useState('');
  const seq=useRef(0);
  const admin=role==='ADMIN';
  const args={p_token:token,p_event:eventId,p_match:match};
  useEffect(()=>{
    if(busy)return;
    let active=true;
    const load=async()=>{
      const n=seq.current;
      try{
        const next=await signupRpc<State>('match_seats',{p_token:token,p_event:eventId,p_match:match});
        if(active&&seq.current===n){set(next);if(n===0){choose(next.audience??'confirmed');tell('')}}
      }catch(e){if(active&&seq.current===n)tell(errorText(e))}
    };
    void load();
    const timer=setInterval(()=>{if(!document.hidden&&!admin&&!busy)void load()},30000);
    return ()=>{active=false;clearInterval(timer)};
  },[token,eventId,match,admin,busy]);
  async function apply(action:string,p_data:Record<string,unknown>={}){
    if(busy)return;
    if(action==='cancel'&&!await confirmAction('ยกเลิกเฉพาะที่นั่งเข้าชมคู่นี้ ไม่มีผลต่อการลงทะเบียนรายวัน',{title:'ยกเลิกการจองคู่นี้?',accept:'ยกเลิกที่นั่ง',danger:true}))return;
    wait(true);seq.current++;tell('');notify('');
    try{
      const next=await signupRpc<State>('match_seats',{...args,p_action:action,p_data});
      set(next);notify(action==='configure'?'บันทึกที่นั่งแล้ว':next.mine?'จองที่นั่งเรียบร้อย':'ยกเลิกที่นั่งแล้ว');
    } catch(e) {tell(errorText(e))} finally{seq.current++;wait(false)}
  }
  if(!state)return error?<p role="alert">{error}</p>:<LoadingMark label="ตรวจสอบที่นั่ง"/>;
  if(!admin&&!state.enabled&&!state.mine)return null;
  const audience=audiences[state.audience]??audiences.confirmed;
  const eligible=state.eligible??state.enrolled;
  const blocked=state.match_limit&&(state.reserved_today||0)>=state.match_limit?'จองครบ '+state.match_limit+' คู่แล้ว':state.time_conflict?'เวลาชนกับคู่ที่จองแล้ว':state.quota?.unknown?'กรุณาติดต่อสตาฟเพื่อตรวจสอบคณะ':state.quota?.full?'โควตาคณะสำหรับคู่นี้เต็มแล้ว':'';
  const full=state.capacity!==null&&state.total>=state.capacity;
  return <section className="aru-seats">
    <h3>จองเข้าชม · {state.total} {state.capacity!==null?'/ '+state.capacity:'คน'}</h3>
    {admin?<form onSubmit={e=>{
      e.preventDefault();
      const f=new FormData(e.currentTarget);
      const faculty_caps: Record<string,number|null>={};
      for(const row of state.faculties??[]){
        const value=f.get('cap-'+row.id);
        if(value===null)continue;
        const cap=value===''?null:Number(value);
        if(cap!==row.cap)faculty_caps[row.id]=cap;
      }
      void apply('configure',{faculty_caps,enabled:f.has('enabled'),audience:choice,capacity:f.get('capacity')||null,
        opens:f.get('opens')+'+07:00',closes:f.get('closes')+'+07:00'});
    }}>
      <label><input type="checkbox" name="enabled" defaultChecked={state.enabled}/> เปิดจองที่นั่งคู่นี้</label>
      <label>ผู้มีสิทธิ์จอง
        <select name="audience" value={choice} disabled={busy} onChange={e=>{choose(e.target.value as Audience);notify('')}}>
          {(Object.keys(audiences) as Audience[]).map(key=><option key={key} value={key}>{audiences[key].label}</option>)}
        </select>
      </label>
      <small>{audiences[choice].help} · การจองไม่ให้ชั่วโมงหรือ Passcode</small>
      {state.total>0&&<small>เปลี่ยนเงื่อนไขหรือปิดรับจองแล้ว ที่นั่งเดิมยังคงอยู่</small>}
      <label>จำนวนที่นั่ง (เว้นว่างหากไม่จำกัด)<input name="capacity" type="number" min={Math.max(1,state.total)} max="1000000" defaultValue={state.capacity??''}/></label>
      {!!state.faculties?.length&&<details className="fixture-caps">
        <summary>โควตาคณะรายคู่ · {state.faculties.filter(row=>row.cap!==null).length} คณะที่จำกัด</summary>
        <small>เว้นว่างเพื่อไม่จำกัดคณะ ใส่ 0 เพื่อปิดรับเพิ่ม ทุกคณะยังใช้จำนวนที่นั่งรวมของคู่นี้</small>
        {state.faculties.map(row=><label key={row.id}>
          <span>{row.name}<small>จองแล้ว {row.used} คน</small></span>
          <input type="number" name={'cap-'+row.id} aria-label={'โควตา '+row.name} min="0" max="1000000"
            onInvalid={ev=>{ev.currentTarget.closest('details')?.setAttribute('open','')}}
            placeholder="ไม่จำกัด" defaultValue={row.cap??''}/>
        </label>)}
      </details>}
      <label>เปิดจอง (เวลาไทย)<input name="opens" required type="datetime-local" defaultValue={localTime(state.opens)}/></label>
      <label>ปิดจอง (ไม่เกินเวลาเริ่มแข่ง)<input name="closes" required type="datetime-local" defaultValue={localTime(state.closes)}/></label>
      <button type="submit" disabled={busy}>บันทึกการจอง</button>
    </form>:<>
      <small>{display(state.opens)} – {display(state.closes)} น.</small>
      {role==='STUDENT'&&<>
        <p>{state.mine?'คุณจองคู่นี้แล้ว':!state.in_window?'อยู่นอกเวลาจอง':full?'ที่นั่งเต็มแล้ว':blocked?blocked:!eligible?'ยังไม่เข้าเงื่อนไขการจอง':'เปิดให้จองแล้ว'}</p>
        {state.mine&&state.allow_cancel===false&&<small>วันนี้ไม่อนุญาตให้ยกเลิก</small>}
        {state.linked&&state.allow_cancel!==false&&<small>ที่นั่งนี้ผูกกับวันสมัคร หากต้องการยกเลิก ให้ยกเลิกวันนั้นในหน้าลงทะเบียน</small>}
        {state.quota&&!state.quota.unknown&&<small>โควตาคณะของคุณ · จองแล้ว {state.quota.used} / {state.quota.cap} คน</small>}
        {!state.mine&&<small>{state.allow_overlap?'วันนี้อนุญาตให้จองคู่ที่เวลาซ้อนกัน':'เวลาแข่งต้องไม่ซ้อนกับคู่ที่จองไว้'}</small>}
        {!state.mine&&<small><b>{audience.label}</b> · {audience.help}</small>}
        <small>การจองเข้าชมไม่ให้ชั่วโมงหรือ Passcode ต้องได้สิทธิ์รายวันและสแกนตามเงื่อนไขกิจกรรม</small>
        {state.in_window&&(!state.mine||state.allow_cancel!==false)&&!state.linked&&(state.mine||state.enabled&&eligible&&!full&&!blocked)&&
          <button className="cs-main" disabled={busy} type="button" onClick={()=>void apply(state.mine?'cancel':'reserve')}>
            {state.mine?'ยกเลิกที่นั่ง':'จองเข้าชมคู่นี้'}
          </button>}
      </>}
    </>}
    {saved&&<p role="status">{saved}</p>}{error&&<p role="alert">{error}</p>}
  </section>
}
