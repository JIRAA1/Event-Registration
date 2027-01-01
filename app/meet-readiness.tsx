'use client';

import { useEffect, useState } from 'react';
import { CheckCircle2, Eye, RefreshCw, TriangleAlert } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { DayPicker, type JoinFixture } from './day-picker';
import type { Meet } from './meet';
import './meet-readiness.css';

type Day = Meet['days'][number];
type Limit = { id:string; cap:number|null; used:number };
type Game = JoinFixture & {from:string; until:string; limits:Limit[]};
type Review = {
  time:string;
  days:{id:string; games:Game[]; assigned:number; free:number; need:number}[];
  catalog:{id:string; name:string; majors:{name:string}[]}[];
  rules:{did:string; faculty_id:string; program:string; faculty:string; cap:number; used:number}[];
};
type Props = {event:Meet; token:string; open:(panel:string,day:string)=>void};
const stamp = Date.parse;
const date = (s:string) => new Date(s).toLocaleDateString('th-TH',{day:'numeric',month:'short',timeZone:'Asia/Bangkok'});
const clock = (s:string) => new Date(s).toLocaleTimeString('th-TH',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Bangkok'});

function check(day:Day, row:Review['days'][number], now:number) {
  const issues:{text:string; panel:string}[]=[];
  const ended=day.closed || stamp(day.scan_end || day.ends)<=now;
  if (!ended && !row.assigned) issues.push({text:'ยังไม่มอบหมายผู้สแกน',panel:'ผู้สแกน'});
  const left=row.free-row.need;
  if (left<0) issues.push({text:'อาจขาด '+(-left)+' รหัส',panel:'Passcode'});
  else if (!ended && day.years.length && !row.free && !row.need)
    issues.push({text:'ไม่มีรหัสสำรอง',panel:'Passcode'});
  const open=!ended && stamp(day.closes)>now && (day.overflow[0] || day.counts[0]<day.cap[0] || day.waitlist);
  const available=row.games.filter(g=>stamp(g.from)<stamp(g.until) && stamp(g.until)>now &&
    (g.capacity===null || g.total<g.capacity) && (!g.limits.length || g.limits.some(q=>q.cap===null || q.used<q.cap)) &&
    (g.audience!=='confirmed' || day.overflow[0] || day.counts[0]<day.cap[0]));
  if(open && day.require_fixture) {
    if (!available.length) issues.push({text:'บังคับเลือกคู่ แต่ไม่มีคู่ให้จอง',panel:'ตารางแข่ง'});
    else if(!available.some(g=>stamp(g.from)<=Math.max(now,stamp(day.opens))))
      issues.push({text:'ช่วงเปิดรับสมัครยังไม่มีคู่ให้จอง',panel:'ตารางแข่ง'});
  }
  return {day,row,issues,ended,available};
}

export function MeetReadiness({event,token,open}:Props) {
  const [review,setReview]=useState<Review>();
  const [revision,refresh]=useState(0);
  const [error,fail]=useState(false);
  const [preview,show]=useState(false);
  const [problems,only]=useState(false);
  useEffect(()=>{
    let active=true;
    async function load(){
      if(!supabase) throw Error();
      const {data,error}=await supabase.rpc('admin_meet_readiness',{p_token:token,p_event:event.id});
      if(error || !data?.days) throw Error();
      if(active) setReview(data);
    }
    void load().catch(()=>{if(active) fail(true)});
    return ()=>{active=false};
  },[event.id,token,revision]);
  function retry(){fail(false);setReview(undefined);refresh(v=>v+1)}
  if(error || review && event.days.some(d=>!review.days.some(r=>r.id===d.id)))
    return <p role="alert">โหลดข้อมูลไม่ครบ <button onClick={retry}>ตรวจอีกครั้ง</button></p>;
  if(!review) return <p role="status">กำลังตรวจความพร้อมทุกวัน…</p>;
  const rows=event.days.map(d=>check(d,review.days.find(r=>r.id===d.id)!,stamp(review.time)));
  const warnings=rows.filter(x=>x.issues.length);
  return <section className="meet-review">
    <header>
      <div><h3>ตรวจความพร้อม · {rows.length} วัน</h3>
        <small>ตรวจเมื่อ {clock(review.time)} น. · {event.published?'เผยแพร่แล้ว':'ยังไม่เผยแพร่'} · {event.accepting?'เปิดระบบรับสมัคร':'พักรับสมัคร'}</small>
      </div>
      <button type="button" className="light" onClick={retry}><RefreshCw size={15}/>ตรวจอีกครั้ง</button>
    </header>
    <div className="mr-actions">
      <button type="button" className={preview?'light':''} onClick={()=>show(false)}>ต้องตรวจ {warnings.length} วัน</button>
      <button type="button" className={preview?'':'light'} onClick={()=>show(true)}><Eye size={16}/>ลองเป็นนักศึกษา</button>
    </div>
    {preview ? <Simulation event={event} review={review}/> : <>
      <small>ประมาณรหัสจากผู้มีสิทธิ์ที่ได้ที่นั่งและยังไม่ได้รหัส หากจำกัดรหัสต่อคน จำนวนที่ใช้จริงอาจลดลง ผู้สแกนนับเฉพาะบัญชีที่มอบหมายรายวัน</small>
      <label className="mr-filter"><input type="checkbox" checked={problems} onChange={ev=>only(ev.target.checked)}/>เฉพาะวันที่ต้องตรวจ</label>
      <div className="mr-grid">
        {(problems?warnings:rows).map(({day,row,issues,ended,available})=><article key={day.id} data-warn={!!issues.length}>
          <b>{issues.length?<TriangleAlert size={17}/>:<CheckCircle2 size={17}/>}{date(day.day)} · {ended?'จบรอบ':issues.length?'ต้องตรวจ':'ไม่พบปัญหา'}</b>
          <div>ผู้สแกน {row.assigned} คน {event.competition && ' · คู่ที่ยังมีที่ '+available.length+' คู่'}</div>
          <div>รหัสเหลือ {row.free} · คาดว่าใช้ {row.need}</div>
          {issues.map(i=><button type="button" className="light" key={i.panel} onClick={()=>open(i.panel,day.id)}>{i.text} →</button>)}
        </article>)}
      </div>
      {problems&&!warnings.length&&<p>ไม่มีวันที่ต้องตรวจ</p>}
    </>}
  </section>;
}

function Simulation({event,review}:{event:Meet;review:Review}) {
  const [faculty,pick]=useState(review.catalog[0]?.id || '');
  const [major,subject]=useState('');
  const [year,level]=useState(1);
  const [when,change]=useState('');
  const fac=review.catalog.find(f=>f.id===faculty);
  const program=major||fac?.majors[0]?.name||'';
  const now=stamp(when?when+':00+07:00':review.time);
  const days=event.days.map(d=>{
    const row=review.days.find(r=>r.id===d.id)!;
    const limits:Day['limits']=review.rules.filter(r=>r.did===d.id&&r.faculty_id===faculty&&(!r.program||r.program===program))
      .map(r=>({kind:r.program?'major':'faculty',cap:r.cap,used:r.used,name:r.program||r.faculty}));
    if(!faculty && review.rules.some(r=>r.did===d.id)) limits.push({kind:'unknown',cap:0,used:0,name:''});
    const games=row.games.map(g=>{
      const q=g.limits.find(x=>x.id===faculty);
      const quota=q && q.cap!==null?{used:q.used,cap:q.cap,full:q.used>=q.cap}:
        !faculty&&g.limits.length?{unknown:true,full:true,cap:0,used:0}:null;
      return {...g,active:now>=stamp(g.from)&&now<stamp(g.until),quota};
    });
    return {...d,limits,mine:undefined,join_fixtures:games};
  });
  return <>
    <p className="mr-note">จำลองผู้สมัครใหม่ · ทดลองเลือกวันและคู่แข่งขันได้โดยไม่จองที่นั่ง ใช้ยอดปัจจุบันและสมมติว่าเปิดรับสมัครแล้ว</p>
    <div className="mr-inputs">
      <label>คณะ<select value={faculty} onChange={e=>{pick(e.target.value);subject('')}}>
        {!review.catalog.length&&<option value="">ไม่ระบุ</option>}
        {review.catalog.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}
      </select></label>
      <label>สาขา<select value={program} disabled={!fac?.majors.length} onChange={e=>subject(e.target.value)}>
        {!fac?.majors.length&&<option value="">ไม่มีสาขา</option>}
        {fac?.majors.map(m=><option key={m.name}>{m.name}</option>)}
      </select></label>
      <label>ชั้นปี<select value={year} onChange={e=>level(+e.target.value)}>
        {[1,2,3,4,5,6,7,8].map(n=><option value={n} key={n}>ปี {n}</option>)}
      </select></label>
      <label>เวลาจำลอง (ไทย)<input type="datetime-local" value={when} onChange={e=>change(e.target.value)}/></label>
    </div>
    <small>{when?'กำลังจำลองตามเวลาที่เลือก':'เว้นเวลาไว้เพื่อใช้เวลาที่ตรวจ'} · เมื่อเปลี่ยนตัวเลือก ระบบจะล้างวันที่ทดลองเลือก</small>
    <DayPicker key={JSON.stringify([faculty,program,year,when])} event={{...event,days,accepting:true}}
      now={now} signed simulation save={async()=>false}
      extra={day=><p className="mr-note">ปี {year} · {day.years?.includes(year)?'อยู่ในชั้นปีที่รับ Passcode ได้เมื่อเข้าร่วมครบเงื่อนไข':'ไม่มีสิทธิ์รับ Passcode ตามชั้นปี'}</p>}/>
  </>;
}
