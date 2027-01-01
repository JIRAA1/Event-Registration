'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { askText,confirmAction } from './action-dialog';
import type { Meet } from './meet';
import { CalendarDays, Activity, CircleAlert, QrCode } from 'lucide-react';
import './field-center.css';

const date=(s:string)=>new Date(s).toLocaleDateString('th-TH',{day:'numeric',month:'short',timeZone:'Asia/Bangkok'});
const clock=(s:string)=>new Date(s).toLocaleTimeString('th-TH',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Bangkok'});
const local=(s:string)=>new Date(Date.parse(s)+25200000).toISOString().slice(0,10);
const errorText=(e:unknown)=>e instanceof Error?e.message:'ติดต่อเซิร์ฟเวอร์ไม่ได้';
async function call<T>(token:string,action:string,p:Record<string,unknown>={}):Promise<T>{
  if(!supabase) throw Error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
  const {error,data}=await supabase.rpc('field_center',{p_token:token,p_action:action,p});
  if(error) throw Error(error.message);
  return data as T;
}
function useField<T>(token:string,action:string,event?:string,interval=30000){
  const [data,set]=useState<T>(), [error,fail]=useState('');
  const request=useRef(0);
  const load=useCallback(async()=>{
    const rev=++request.current;
    try{
      const result=await call<T>(token,action,{event});
      if(request.current===rev){set(result);fail('')}
    }catch{if(request.current===rev) fail('โหลดข้อมูลไม่ได้')}
  },[action,token,event]);
  useEffect(()=>{
    set(undefined);
    void load();
    const refresh=()=>{if(!document.hidden) void load()};
    const id=window.setInterval(refresh,interval);
    document.addEventListener('visibilitychange',refresh);
    window.addEventListener('field-meet-update',refresh);
    return ()=>{request.current++;clearInterval(id);document.removeEventListener('visibilitychange',refresh);window.removeEventListener('field-meet-update',refresh)};
  },[load,interval]);
  return {data,load,error};
}
type Today={
 now:string; games:{day:string;event:string;id:number;sport:string;start:string;end:string;venue:string;a:string;b:string}[];
 days:{day:string;event:string;id:string;state:string;starts:string;ends:string;closed:boolean;remind:number;venue:string}[];
 alerts:{at:string;title:string;info:string}[];
};
export function StudentToday({token,openQr,ordinary,home}:{token:string;openQr:()=>void;ordinary:{id:string;title:string;status:string}[];home:boolean}){
  const {data,error,load}=useField<Today>(token,'student');
  const [message,tell]=useState('');
  const [target,select]=useState('');
  const sent=useRef(new Set<string>());
  const now=Date.parse(data?.now||'');
  const reminders=data?.days?.filter(d=>!d.closed && d.state==='IN' && d.remind>0 && Date.parse(d.ends)>now && Date.parse(d.ends)-now<=d.remind*60000) || [];
  useEffect(()=>{
    if(!data?.now) return;
    for(const d of reminders){
      const key=d.id+d.ends;
      if(!sent.current.has(key)){
        sent.current.add(key);
        try{navigator.vibrate?.([80,70,80])}catch{}
      }
    }
  },[data,reminders]);
  const days=data?.days||[];
  const active=days.filter(d=>d.day===local(data!.now)||(!d.closed&&Date.parse(d.starts)<=now&&Date.parse(d.ends)>now));
  const choices=[...active,...days.filter(d=>!active.includes(d))].map(d=>({id:'d'+d.id,title:date(d.day)+' · '+d.event}))
    .concat(ordinary.map(o=>({id:'e'+o.id,title:o.title})));
  async function report(){
    const id=target||choices[0]?.id;
    if(!choices.some(c=>c.id===id))return;
    const note=await askText('ระบบจะส่งชื่อ รหัสนักศึกษา และกิจกรรมที่เลือกให้สตาฟส่วนกลาง อย่าใส่รหัสผ่านหรือ Passcode',
      {title:'แจ้งปัญหาให้สตาฟ',accept:'ส่งให้สตาฟ',field:{label:'รายละเอียด',min:3,max:500}});
    if(!note)return;
    try{await call(token,'help',{[id[0]==='d'?'day':'event']:id.slice(1),note});tell('ส่งให้สตาฟตรวจสอบแล้ว')}
    catch(e){tell(errorText(e))}
  }
  const games=data?.games||[];
  const alerts=data?.alerts||[];
  if(!home&&!reminders.length)return null;
  if(!error&&!choices.length&&!games.length&&!alerts.length&&!reminders.length)return null;
  return <section className="ep-center">
    {error&&<button onClick={load}>โหลดตารางอีกครั้ง</button>}
    {reminders.map(d=><p className="fc-alert" role="alert" key={d.id}>อย่าลืมสแกนออก · {d.event} ก่อน {clock(d.ends)} น. เหลือ {Math.ceil((Date.parse(d.ends)-now)/60000)} นาที</p>)}
    {home&&<>
      <header><b><CalendarDays size={18}/>กิจกรรมวันนี้</b><button onClick={openQr}><QrCode size={16}/>แสดง QR</button></header>
      {active.map(d=><div key={d.id}><strong>{d.event}</strong> · {({BOOKED:'ได้ที่นั่งแล้ว',IN:'กำลังเข้าร่วม',DONE:'เข้าร่วมสำเร็จ',WAIT:'คิวสำรอง'} as Record<string,string>)[d.state]||'รอตรวจสอบ'}
         <small>{d.venue} · {d.closed?'ปิดรอบแล้ว':clock(d.starts)+' – '+clock(d.ends)+' น.'}</small></div>)}
      {!active.length&&!games.some(g=>g.day===local(data!.now))&&<small>ยังไม่มีรอบหลายวันหรือกีฬาที่สมัครไว้วันนี้</small>}
      {ordinary.length>0&&<details><summary>กิจกรรมทั่วไปของฉัน ({ordinary.length})</summary>
        {ordinary.map(o=><p key={o.id}>{o.title} · {o.status}</p>)}</details>}
      {alerts.length>0&&<details open><summary>ตารางเปลี่ยนใน 7 วันที่ผ่านมา ({alerts.length})</summary>
        {alerts.map((a,i)=><p className="fc-alert" key={i}>{date(a.at)} · {a.title} · {a.info}</p>)}</details>}
      {!!games.length&&<details open><summary>คู่ที่จองไว้ ({games.length})</summary>
        {games.map((g,i)=><div className="fc-match" key={i}><b>{date(g.day)} · {g.start} – {g.end} · {g.sport} M{g.id}</b>
          {g.a} พบ {g.b}<small>{g.event} · {g.venue}</small></div>)}</details>}
      {!!choices.length&&<details><summary>แจ้งปัญหาให้สตาฟ</summary>
        <select aria-label="กิจกรรมที่ต้องการแจ้ง" value={target||choices[0].id} onChange={e=>select(e.target.value)}>{choices.map(c=><option key={c.id} value={c.id}>{c.title}</option>)}</select>
        <button onClick={report}>ระบุปัญหา</button> <span role="status">{message}</span>
      </details>}
    </>}
  </section>;
}

type Help={id:string;note:string;full_name:string;student_id:string;day?:string;title:string;created:string};
export function Inbox({token}:{token:string}){
  const {data,error,load}=useField<Help[]>(token,'inbox');
  const [message,tell]=useState('');
  async function resolve(row:Help){
    if(!await confirmAction(row.title+' · '+row.student_id,{title:'ตรวจสอบและช่วยเหลือแล้ว?',accept:'ปิดรายการ'}))return;
    try{await call(token,'resolve',{id:row.id});await load()}catch(e){tell(errorText(e))}
  }
  return <details className="ep-center"><summary>นักศึกษาแจ้งปัญหา · {data?.length||0} รายการ</summary>
    {(error||message)&&<p role="alert">{error||message}</p>}
    {Array.isArray(data)&&data.map(x=><article key={x.id}>
      <strong>{x.full_name} · {x.student_id}</strong><small>{x.title} {x.day&&date(x.day)} · แจ้ง {date(x.created)} {clock(x.created)}</small>
      <p>{x.note}</p><button onClick={()=>resolve(x)}>ปิดรายการ</button></article>)}
    <button onClick={load}>โหลดอีกครั้ง</button>
  </details>;
}
type Health={cpu:number;disk:number;ram:number;latency:number;measured:string;backup?:string;restored?:string;failed:boolean};
export function HostStatus({token}:{token:string}){
  const {data:h,error,load}=useField<Health|null>(token,'health');
  const stale=!h?.measured||Date.now()-Date.parse(h.measured)>180000;
  const overload=h&&(h.cpu>=90||h.ram>=90||h.disk>=85||h.latency>1500||h.latency<0);
  return <section className="ep-center">
    <header><b><Activity size={18}/>สถานะเซิร์ฟเวอร์</b><button onClick={load}>รีเฟรชสถานะ</button></header>
    {(stale||error||overload)&&<p className="fc-alert" role="alert">{error||(stale?'ยังไม่มีข้อมูลล่าสุด':'โหลดสูงหรือ API ตอบช้า โปรดตรวจเซิร์ฟเวอร์')}</p>}
    {h?.measured&&<>
      <div className="fc-stats">{['CPU '+h.cpu+'%','RAM '+h.ram+'%','ดิสก์ '+h.disk+'%',h.latency<0?'API ติดต่อไม่ได้':'API '+h.latency+' ms'].map(x=><b key={x}>{x}</b>)}</div>
      <small>วัดเมื่อ {clock(h.measured)} น. · API จากเซิร์ฟเวอร์</small>
      <p className={h.failed||!h.restored||Date.now()-Date.parse(h.restored)>36*3600000?'fc-alert':''}>
        สำรอง {h.backup?date(h.backup)+' '+clock(h.backup):'ยังไม่มีผล'} · ทดสอบกู้คืน {h.restored?date(h.restored)+' '+clock(h.restored):'ยังไม่มีผล'} {h.failed&&' · รอบล่าสุดไม่สำเร็จ'}
      </p>
    </>}
  </section>;
}

type Issue={id:string;name:string;day:string;issue:string};
export function Exceptions({token,event}:{token:string;event:string}){
  const {data,error,load}=useField<{rows:Issue[];duplicates:number}>(token,'exceptions',event);
  const [search,find]=useState('');
  const list=data?.rows?.filter(r=>[r.id,r.name,r.issue].join(' ').includes(search))||[];
  return <section className="ep-center">
    <header><b><CircleAlert size={18}/>ตรวจสอบก่อนปิดรอบ</b><button onClick={load}>ตรวจอีกครั้ง</button></header>
    {error&&<p role="alert">{error}</p>}
    {data?.rows&&<>
      <b>รหัสซ้ำ {data.duplicates} · รายการต้องตรวจ {data.rows.length}</b>
      <small>ตรวจทั้งงาน เทียบรหัสกับกิจกรรมทั่วไปด้วย ไม่มีการแก้สถานะหรือแจกรหัสอัตโนมัติ</small>
      <input placeholder="ค้นหาชื่อ รหัส หรือปัญหา" value={search} onChange={e=>find(e.target.value)}/>
      {list.slice(0,100).map((r,i)=><p key={i}>{date(r.day)} · {r.name} ({r.id}) · {r.issue}</p>)}
      {list.length>100&&<small>แสดง 100 รายการแรก กรุณาค้นหาเพื่อจำกัดผลลัพธ์</small>}
    </>}
  </section>;
}
type Change={id:number;at:string;full_name:string;area:string;target:string;changes:Record<string,[unknown,unknown]>};
export function SettingLog({token}:{token:string}){
  const {data,error,load}=useField<Change[]>(token,'changes');
  const show=(v:unknown)=>v===null?'—':v===true?'เปิด':v===false?'ปิด':JSON.stringify(v);
  return <section className="ep-center">
    <header><b>ประวัติการตั้งค่า 80 รายการล่าสุด</b><button onClick={load}>โหลดอีกครั้ง</button></header>
    {error&&<p>{error}</p>}
    {Array.isArray(data)&&data.map(row=><details key={row.id}>
      <summary>{date(row.at)} {clock(row.at)} · {row.full_name||'ระบบ'} · {row.area} · {row.target}</summary>
      {Object.entries(row.changes||{}).map(([k,[a,b]])=><div key={k}>{k} · {show(a)} → {show(b)}</div>)}
    </details>)}
  </section>;
}

export function GeneralGps({token,event}:{token:string;event:string}){
  const [value,set]=useState<boolean>();
  const [error,fail]=useState('');
  useEffect(()=>{let active=true;void call<boolean>(token,'gps',{event}).then(v=>{if(active)set(v)}).catch(()=>{if(active)fail('โหลดการตั้งค่าไม่ได้')});return ()=>{active=false}},[token,event]);
  async function toggle(){
    if(!await confirmAction('มีผลกับการสแกนครั้งต่อไปของกิจกรรมนี้',{title:value?'หยุดบังคับตรวจ GPS?':'บังคับตรวจ GPS?',accept:'บันทึก'}))return;
    try{set(await call<boolean>(token,'gps',{event,required:!value}));fail('')}catch(e){fail(errorText(e))}
  }
  return <section className="ep-center"><header><b>บังคับตรวจ GPS · กิจกรรมทั่วไป</b>
    <button role="switch" disabled={typeof value!=='boolean'} aria-checked={value===true} onClick={toggle}>{value?'บังคับ':'ไม่บังคับ'}</button></header>{error}</section>;
}
