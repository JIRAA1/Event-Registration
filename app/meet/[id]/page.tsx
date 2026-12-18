'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {useParams} from 'next/navigation';
import Link from 'next/link';
import {CalendarDays} from 'lucide-react';
import {supabase} from '@/lib/supabase';
import {getDeviceSecret} from '@/lib/device-identity';
import {bannerBackground} from '@/lib/event-banner';
import {Booking,api,type Meet} from '../../meet';
import styles from './registration.module.css';

type Info = Pick<Meet,'title'|'id'|'published'|'accepting'|'banner'|'description'|'sports'|'max_days'> & {
  days: Pick<Meet['days'][number],'day'|'venue'|'starts'|'ends'|'opens'|'closes'|'edits'|'closed'|'cap'|'counts'|'sports'|'waitlist'|'overflow'>[];
  role:string|null; time:string;
};
const date = (s:string,clock=false)=>new Date(s).toLocaleString('th-TH',{timeZone:'Asia/Bangkok',dateStyle:'medium',timeStyle:clock?'short':undefined});
const errorText = (e:unknown)=>e instanceof Error ? e.message : 'เชื่อมต่อระบบไม่ได้ กรุณาลองอีกครั้ง';

export default function Registration(){
  const {id}=useParams<{id:string}>();
  return <RegistrationForm key={id} id={id}/>;
}
function RegistrationForm({id}:{id:string}){
  const [info,setInfo]=useState<Info|null>();
  const [personal,setPersonal]=useState<Meet>();
  const [message,tell]=useState('');
  const [error,fail]=useState('');
  const [busy,wait]=useState(false);
  const revision=useRef(0);
  const token=useRef('');
  const reload=useCallback(async()=>{
    const n=++revision.current;
    try{
      if(!/^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id)){setInfo(null);return;}
      if(!supabase)throw Error('เชื่อมต่อระบบไม่ได้');
      const key=sessionStorage.getItem('aru-session-token')||'';
      const {data,error}=await supabase.rpc('meet_registration_info',{p_event:id,p_token:key||null});
      if(error)throw Error('โหลดกิจกรรมไม่ได้ กรุณาลองอีกครั้ง');
      const mine=data?.role==='STUDENT' ? (await api(key,'list')).events.find((e:Meet)=>e.id===id):undefined;
      if(n!==revision.current)return;
      token.current=key;
      setPersonal(mine);
      setInfo(data);
      fail('');
    }catch(e){if(n===revision.current)fail(errorText(e));}
  },[id]);
  useEffect(()=>{
    void reload();
    const timer=setInterval(()=>void reload(),30000);
    return ()=>{clearInterval(timer);revision.current++};
  },[reload]);
  async function login(ev:React.FormEvent<HTMLFormElement>){
    ev.preventDefault();
    if(busy||!supabase)return;
    wait(true);tell('');
    const form=new FormData(ev.currentTarget);
    try{
      const {data,error}=await supabase.rpc('login_device',{p_student_id:String(form.get('student')).trim(),p_password:String(form.get('password')),p_device:getDeviceSecret()});
      if(error||!data?.success||!data.session_token)throw Error(data?.message||'เข้าสู่ระบบไม่สำเร็จ กรุณาตรวจสอบรหัสนักศึกษาและรหัสผ่าน');
      sessionStorage.setItem('aru-session-token',data.session_token);
      sessionStorage.setItem('aru-user-v1',JSON.stringify(data.user));
      await reload();
    }catch(e){tell(errorText(e));}finally{wait(false);}
  }
  async function run(action:string,p={}){
    if(busy)return false;
    wait(true);tell('');
    try{
      await api(token.current,action,{...p,event:id});
      tell(action==='book'?'บันทึกแล้ว ตรวจสอบสถานะของแต่ละวันด้านล่าง':'บันทึกแล้ว');
      await reload();
      return true;
    }catch(e){tell(errorText(e));await reload();return false;}
    finally{wait(false);}
  }
  const now=Date.parse(info?.time||'');
  const banner=bannerBackground(info?.banner)||'url(/aru-banner.jpg)';
  return <main className={styles.wrap}>
    <header><Link href="/">ARU Event Pass</Link><span>ลงทะเบียนกิจกรรม</span></header>
    {error && <p role="alert">{error} <button onClick={reload}>ลองอีกครั้ง</button></p>}
    {info===null ? <p>ไม่พบกิจกรรมหรือยังไม่เผยแพร่ กรุณาตรวจสอบลิงก์กับผู้จัดงาน</p> : !info ? !error && <p>กำลังโหลดกิจกรรม…</p> :
    <>
      <section className={styles.hero} style={{backgroundImage:'linear-gradient(110deg,#440914f7,#751328b5 60%,#23061170),'+banner}}>
        <strong>{!info.published?'ตัวอย่างฉบับร่าง':info.sports?'กิจกรรมกีฬา':'กิจกรรมหลายวัน'}</strong>
        <h1>{info.title}</h1>
        {info.days.length>0 && <p>{date(info.days[0].day)} – {date(info.days[info.days.length-1].day)}</p>}
        <p>{info.days.length} วัน · เลือกได้สูงสุด {info.max_days} วัน</p>
      </section>
      {info.description && <p className={styles.intro}>{info.description}</p>}
      <section className="meet">
        {message && <div className="notice" role="status">{message}<button onClick={()=>tell('')}>ปิด</button></div>}
        {personal ? <Booking event={personal} token={token.current} role="STUDENT" run={run} reload={reload} now={now}/> :
        <>
          {!info.accepting && <p role="alert">ปิดรับสมัครออนไลน์แล้ว</p>}
          {info.role ? <p>กำลังดูตัวอย่าง · สมัครได้เฉพาะบัญชีนักศึกษา</p> :
          <form className={styles.login} onSubmit={login}>
            <h2>เข้าสู่ระบบเพื่อเลือกวันหรือดูใบสมัคร</h2>
            <label>รหัสนักศึกษา<input name="student" autoComplete="username" inputMode="numeric" required/></label>
            <label>รหัสผ่าน<input name="password" type="password" autoComplete="current-password" required/></label>
            <button disabled={busy}>{busy?'กำลังเข้าสู่ระบบ…':'เข้าสู่ระบบ'}</button>
            <small>ใช้บัญชี ARU Event Pass หากยังไม่มีบัญชี กรุณาติดต่อผู้จัดกิจกรรม</small>
          </form>}
          <h2>กำหนดการและที่ว่าง</h2>
          <small>เวลาไทย · อัปเดตทุก 30 วินาที</small>
          {info.days.map(d=>{
            const closed=!info.accepting||d.closed||now>=Date.parse(d.closes)||now>=Date.parse(d.ends);
            return <article key={d.day}>
              <h3><CalendarDays size={18}/>{date(d.day)} · {d.venue}</h3>
              <p>{d.sports.join(' · ')}</p>
              <small>{closed?'ปิดรับสมัครแล้ว':now<Date.parse(d.opens)?'เปิดรับ '+date(d.opens,true):'ปิดรับ '+date(d.closes,true)+' · แก้ไขถึง '+date(d.edits,true)}</small>
              <div className={styles.seats}>
              {['ผู้ชม','นักกีฬา'].slice(0,info.sports?2:1).map((label,i)=>{
                const free=d.cap[i]-d.counts[i];
                return <div key={label}><b>{label} · {d.counts[i]}/{d.cap[i]}</b>
                  <progress max={Math.max(1,d.cap[i])} value={d.counts[i]} aria-label={label}/>
                  {free>0?'เหลือ '+free+' ที่':d.overflow[i]?'รับเกินจำนวนได้':d.waitlist&&!closed?'เต็ม · เปิดคิวสำรอง':'เต็ม'}
                </div>
              })}
              </div>
            </article>
          })}
        </>}
      </section>
    </>}
  </main>
}
