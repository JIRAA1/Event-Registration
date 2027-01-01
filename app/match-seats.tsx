'use client';

import {useEffect, useState, useRef} from 'react';
import {signupRpc,errorText} from '@/lib/event-registration';
import {LoadingMark} from './feedback';
import {confirmAction} from './action-dialog';

type State = {enabled:boolean; opens:string; closes:string; capacity:number|null; total:number; mine:boolean; enrolled:boolean; in_window:boolean};
const localTime=(value:string)=>new Date(Date.parse(value)+7*3600000).toISOString().slice(0,16);
const display=(value:string)=>new Date(value).toLocaleString('th-TH',{timeZone:'Asia/Bangkok',dateStyle:'short',timeStyle:'short'});

export default function MatchSeats({token,eventId,match,role}:{token:string;eventId:string;match:number;role:string}) {
  const [state,set]=useState<State>();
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
        if(active&&seq.current===n){set(next);if(n===0)tell('')}
      }catch(e){if(active&&seq.current===n)tell(errorText(e))}
    };
    void load();
    const timer=setInterval(()=>{if(!document.hidden&&!admin&&!busy)void load()},30000);
    return ()=>{active=false;clearInterval(timer)};
  },[token,eventId,match,admin,busy]);
  async function apply(action:string,p_data:Record<string,unknown>={}){
    if(busy)return;
    if(action==='cancel'&&!await confirmAction('การลงทะเบียนรายวันยังคงอยู่',{title:'ยกเลิกการจองคู่นี้?',accept:'ยกเลิกที่นั่ง',danger:true}))return;
    wait(true);seq.current++;tell('');notify('');
    try{
      const next=await signupRpc<State>('match_seats',{...args,p_action:action,p_data});
      set(next);notify(action==='configure'?'บันทึกที่นั่งแล้ว':next.mine?'จองที่นั่งเรียบร้อย':'ยกเลิกที่นั่งแล้ว');
    } catch(e) {tell(errorText(e))} finally{seq.current++;wait(false)}
  }
  if(!state)return error?<p role="alert">{error}</p>:<LoadingMark label="ตรวจสอบที่นั่ง"/>;
  if(!admin&&!state.enabled&&!state.mine)return null;
  const full=state.capacity!==null&&state.total>=state.capacity;
  return <section className="aru-seats">
    <h3>จองเข้าชม · {state.total} {state.capacity!==null?'/ '+state.capacity:'คน'}</h3>
    {admin?<form onSubmit={e=>{
      e.preventDefault();
      const f=new FormData(e.currentTarget);
      void apply('configure',{enabled:f.has('enabled'),capacity:f.get('capacity')||null,
        opens:f.get('opens')+'+07:00',closes:f.get('closes')+'+07:00'});
    }}>
      <label><input type="checkbox" name="enabled" defaultChecked={state.enabled}/> เปิดจองเฉพาะผู้ลงทะเบียนรายวันแล้ว</label>
      <label>จำนวนที่นั่ง (เว้นว่างหากไม่จำกัด)<input name="capacity" type="number" min={Math.max(1,state.total)} max="1000000" defaultValue={state.capacity??''}/></label>
      <label>เปิดจอง (เวลาไทย)<input name="opens" required type="datetime-local" defaultValue={localTime(state.opens)}/></label>
      <label>ปิดจอง (ไม่เกินเวลาเริ่มแข่ง)<input name="closes" required type="datetime-local" defaultValue={localTime(state.closes)}/></label>
      <button type="submit" disabled={busy}>บันทึกการจอง</button>
    </form>:<>
      <small>{display(state.opens)} – {display(state.closes)} น.</small>
      {role==='STUDENT'&&<><p>{state.mine?'คุณจองคู่นี้แล้ว':!state.enrolled?'ลงทะเบียนและได้รับที่นั่งของวันนี้ก่อนจองคู่แข่ง':!state.in_window?'อยู่นอกเวลาจอง':full?'ที่นั่งเต็มแล้ว':'เปิดให้จองแล้ว'}</p>
        <small>การจองที่นั่งไม่ให้ชั่วโมงหรือ Passcode ต้องสแกนเข้าร่วมตามเงื่อนไขของวันนั้น</small>
        {state.in_window&&(state.mine||state.enrolled&&!full)&&<button className="cs-main" disabled={busy} type="button" onClick={()=>void apply(state.mine?'cancel':'reserve')}>{state.mine?'ยกเลิกที่นั่ง':'จองเข้าชมคู่นี้'}</button>}</>}
    </>}
    {saved&&<p role="status">{saved}</p>}{error&&<p role="alert">{error}</p>}
  </section>
}
