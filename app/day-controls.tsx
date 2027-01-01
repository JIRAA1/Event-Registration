'use client';
import {useState} from 'react';
import {supabase} from '@/lib/supabase';
import {confirmAction} from './action-dialog';
import type {Meet} from './meet';

const switches=[
  ['require_gps','บังคับตรวจ GPS'],['lock_device','ห้ามหลายบัญชีเข้าร่วมพร้อมกันบนเครื่องเดียว'],
  ['allow_cancel','ให้ยกเลิกวันและที่นั่ง'],['allow_walkin','ให้แอดมินเพิ่มคนหลังปิดรับ'],
  ['overflow','รับเกินจำนวน'],['waitlist','เปิดคิวสำรอง'],
  ['require_fixture','บังคับเลือกคู่'],['allow_fixture_overlap','ให้จองเวลาซ้อนกัน']
] as const;
const values=[
  ['capacity','จำนวนรับ','number',9999999],['remind_minutes','เตือนก่อนปิดสแกน (นาที) · 0 ปิด','number',1440],
  ['match_limit','คู่ต่อวัน · 0 ไม่จำกัด','number',999],['start','เริ่มสแกน','time',0],['end','ปิดสแกน','time',0]
] as const;
const date=(s:string)=>new Date(s).toLocaleDateString('th-TH',{day:'numeric',month:'short',timeZone:'Asia/Bangkok'});
export function DayControls({token,event,now,refresh}:{token:string;event:Meet;now:number;refresh:()=>void}){
  const available=event.days.filter(d=>!d.closed && Date.parse(d.ends)>now&&!d.scan_extra?.transferred);
  const [ids,set]=useState<string[]>([]);
  const [saving,busy]=useState(false);
  const [notice,tell]=useState('');
  const selected=available.filter(d=>ids.includes(d.id));
  const fields=switches.filter(([key])=>event.competition || !['require_fixture','allow_fixture_overlap'].includes(key));
  const numbers=values.filter(([key])=>event.competition||key!=='match_limit');
  async function save(form:HTMLFormElement){
    if(!supabase||saving||!selected.length)return;
    const data=new FormData(form);
    const changes:Record<string,unknown>={};
    const labels:string[]=[];
    for(const [key,title] of fields){
      const v=data.get(key);
      if(v){changes[key]=v==='yes';labels.push(title+' '+(v==='yes'?'เปิด':'ปิด'))}
    }
    for(const [key,title,type] of numbers){
      const v=data.get(key);
      if(v){changes[key]=type==='time'?v:key==='match_limit'&&v==='0'?null:Number(v);labels.push(title.split(' ·')[0]+' '+(changes[key]===null?'ไม่จำกัด':v))}
    }
    if(!labels.length){tell('เลือกอย่างน้อยหนึ่งค่าที่ต้องการเปลี่ยน');return}
    const question=[selected.map(d=>date(d.day)).join(', '),...labels,
      'การเพิ่มจำนวนรับอาจเลื่อนคิวสำรอง การเปลี่ยนเวลาจะปรับเวรที่ตรงรอบเต็มด้วย เวรที่กำหนดเองยังเท่าเดิม'].join('\n');
    if(!await confirmAction(question,{title:'บันทึกการตั้งค่า '+selected.length+' วัน?',accept:'บันทึก'}))return;
    busy(true);
    try{
      const {data:count,error}=await supabase.rpc('admin_day_controls',{p_token:token,p_event:event.id,p_days:selected.map(d=>d.id),p_changes:changes});
      if(error)throw Error(error.code==='23514'?'ตรวจสอบเวลาสแกนและเวลาปิดลงทะเบียนอีกครั้ง':error.message);
      tell('บันทึกแล้ว '+count+' วัน');form.reset();set([]);refresh();
    }catch(e){tell(e instanceof Error?e.message:'บันทึกไม่ได้')}finally{busy(false)}
  }
  return <form className="ep-center" onSubmit={e=>{e.preventDefault();void save(e.currentTarget)}}>
    <header><b>ตั้งค่าหลายวัน · เลือก {selected.length}/{available.length} วัน</b>
      <button type="button" onClick={()=>set(selected.length===available.length?[]:available.map(d=>d.id))}>
        {selected.length===available.length?'ล้างที่เลือก':'เลือกทุกวันที่แก้ไขได้'}</button></header>
    <small>เลือกเฉพาะค่าที่จะเปลี่ยน เว้นช่องอื่นไว้เพื่อใช้ค่าเดิม การจำกัดอุปกรณ์ใช้กับการสแกนระหว่างเข้าร่วม กฎเข้าสู่ระบบหนึ่งบัญชีต่อหนึ่งเครื่องยังคงเดิม</small>
    <div className="fc-days">{available.map(d=><label key={d.id}>
      <input checked={ids.includes(d.id)} type="checkbox" onChange={e=>set(e.target.checked?[...ids,d.id]:ids.filter(x=>x!==d.id))}/>{date(d.day)}
    </label>)}</div>
    <div className="fc-fields">
      {fields.map(([key,label])=>{
        const options=new Set(selected.map(d=>key==='overflow'?d.overflow[0]:d[key]));
        return <label key={key}>{label}
          <select name={key} defaultValue=""><option value="">คงเดิม{options.size===1?(options.has(true)?' · เปิด':' · ปิด'):options.size?' · ต่างกัน':''}</option>
            <option value="yes">เปิด</option><option value="no">ปิด</option></select></label>
      })}
      {numbers.map(([key,label,type,max])=><label key={key}>{label}<input name={key} type={type} placeholder="คงเดิม" min={max?0:undefined} max={max||undefined}/></label>)}
    </div>
    <button type="submit" disabled={!selected.length||saving}>ตรวจสอบและบันทึก {selected.length} วัน</button>
    <div role="status">{notice}</div>
  </form>;
}
