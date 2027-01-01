'use client';

import { LiveBoard } from './field-live';
import { showNotice } from '@/app/action-dialog';
import { useEffect, useState } from 'react';
import {Metrics,ScanCounts} from './visuals';
import { createPortal } from 'react-dom';
import { Activity, History, Printer, Star } from 'lucide-react';
import { supabase } from '@/lib/supabase';

export const isCloudEventId = (value: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

type Access = { token: string; eventId: string };
const time = (v: string) => new Date(v).toLocaleString('th-TH', {timeZone:'Asia/Bangkok'});
const button = 'min-h-11 rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50';

export function StudentOnline({token}: {token: string}) {
  const [count, setCount] = useState<number | null | undefined>(undefined);
  useEffect(() => {
    const client = supabase;
    if (!client) return;
    let pending: AbortController | undefined;
    async function refresh() {
      if (document.hidden || pending || !client) return;
      const request = pending = new AbortController();
      const timeout = window.setTimeout(() => request.abort(), 8000);
      try {
        const {data, error} = await client.rpc('student_online_count', {p_token:token}).abortSignal(request.signal);
        if (pending === request) setCount(!error && Number.isInteger(data) && data >= 0 ? data : null);
      } catch {
        if (pending === request) setCount(null);
      } finally {
        window.clearTimeout(timeout);
        pending = undefined;
      }
    }
    void refresh();
    const timer = window.setInterval(refresh, 30000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('online', refresh);
    return () => {
      pending?.abort();
      pending = undefined;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('online', refresh);
    };
  }, [token]);
  return <div className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs" data-student-online="">
    <span className="inline-flex items-center gap-2 rounded-full border border-current/10 px-3 py-1.5 font-semibold tabular-nums" role="status">
      <span aria-hidden="true" className={'size-2 rounded-full '+(count == null ? 'bg-slate-400' : 'bg-emerald-500')}/>
      {count === undefined ? 'กำลังดูจำนวนออนไลน์…' : count === null ? 'รอข้อมูลออนไลน์' : `นักศึกษาออนไลน์ ${count.toLocaleString('th-TH')} คน`}
    </span>
    <span className="opacity-75">ทั้งระบบ · 2 นาทีล่าสุด</span>
  </div>;
}

export function NetworkStatus() {
  const [status,setStatus] = useState('กำลังเชื่อมต่อ');
  useEffect(() => {
    const client = supabase;
    if (!client) return;
    let controller: AbortController | undefined;
    const ping = async () => {
      controller?.abort();
      if (!navigator.onLine) { setStatus('ออฟไลน์ · ตรวจสอบอินเทอร์เน็ต'); return; }
      if (document.hidden) return;
      const request = controller = new AbortController();
      const timeout = setTimeout(() => request.abort(), 6500);
      let ok = false;
      try {
        const {data,error} = await client.rpc('ops_ping').abortSignal(request.signal);
        ok = data === true || error?.code === 'PGRST202';
      } catch { /* Transport failure */ }
      finally { clearTimeout(timeout); }
      if (controller === request) setStatus(ok ? 'เชื่อมต่อแล้ว' : 'ติดต่อเซิร์ฟเวอร์ไม่ได้ · ตรวจสอบผลก่อนสแกนซ้ำ');
    };
    void ping();
    const timer = setInterval(ping,30000);
    window.addEventListener('online',ping);
    window.addEventListener('offline',ping);
    document.addEventListener('visibilitychange',ping);
    return () => {
      controller?.abort(); controller=undefined; clearInterval(timer);
      window.removeEventListener('online',ping);
      window.removeEventListener('offline',ping);
      document.removeEventListener('visibilitychange',ping);
    };
  },[]);
  const failed = status.includes('·');
  if (failed) return createPortal(<div role="alert" className="pointer-events-none fixed inset-x-2 top-2 z-[200] rounded-xl bg-red-800 p-3 text-center text-sm font-bold text-white shadow-lg">{status}</div>,document.body);
  return <span role="status" className="ep-network rounded-full bg-emerald-50 px-3 py-2 text-sm font-bold text-emerald-800 inline-flex">{supabase ? status : 'โหมดสาธิต'}</span>;
}

type Entry = {at:string; student?:string; reason:string; kind:string; mode:string; alert?:string};
export function localScanFailure(eventId:string,reason:string) {
  window.dispatchEvent(new CustomEvent('aru-scan-failure',{detail:{eventId,reason}}));
}
export function ScanHistory({token,eventId,change}:Access & {change:unknown}) {
  const [open,setOpen]=useState(false);
  const [rows,setRows]=useState<Entry[]>([]);
  const [error,setError]=useState(false);
  const [local,setLocal]=useState<Entry[]>([]);
  useEffect(()=>{
    function receive(e:Event) {
      const info=(e as CustomEvent).detail;
      if(info.eventId===eventId) setLocal(old=>[{at:new Date().toISOString(),reason:info.reason,kind:'error',mode:'เฉพาะหน้าจอนี้'},...old].slice(0,50));
    }
    window.addEventListener('aru-scan-failure',receive);
    return ()=>window.removeEventListener('aru-scan-failure',receive);
  },[eventId]);
  useEffect(()=>{
    if (!open || !supabase || !token || !isCloudEventId(eventId)) return;
    let current=true;
    void supabase.rpc('ops_history',{p_token:token,p_event:eventId}).then(({data,error})=>{
      if (current) {if(data)setRows(data);setError(!!error);}
    });
    return ()=>{current=false;};
  },[token,eventId,open,change]);
  if (!token) return null;
  const entries=[...rows,...local].sort((a,b)=>Date.parse(b.at)-Date.parse(a.at)).slice(0,50);
  return <details className="mt-4 rounded-2xl border border-slate-200 bg-white p-3 text-sm text-slate-800" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary className="cursor-pointer py-2 font-bold"><History className="mr-2 inline" size={17}/>ประวัติที่ฉันสแกน · 50 รายการล่าสุด</summary>
    <ScanCounts kinds={entries.map(x=>x.kind)}/>
    {error && <p>อัปเดตประวัติจากเซิร์ฟเวอร์ไม่ได้</p>}
    <div className="max-h-72 divide-y overflow-auto">{!entries.length ? 'ยังไม่มีรายการ' : entries.map((r,i)=><div key={i} className="py-2">
      <small>{time(r.at)} · {r.mode}</small>
      <div className={r.kind==='ok'?'text-emerald-700':r.kind==='duplicate'?'text-amber-800':'text-red-700'}>{r.student} {r.reason}</div>
      {r.alert && <b className="text-amber-800">{r.alert}</b>}
    </div>)}</div>
  </details>;
}

export function Survey({token,eventId}:Access) {
  const [score,setScore]=useState(0);
  const [note,setNote]=useState('');
  const [busy,setBusy]=useState(false);
  const [loaded,setLoaded]=useState(false);
  const [message,setMessage]=useState('');
  async function submit(save:boolean) {
    if (!supabase || busy) return;
    setBusy(true);
    try {
      const {data,error}=await supabase.rpc('event_feedback',{p_event:eventId,p_token:token,...(save?{p_score:score,p_note:note}:{})});
      if (error) throw error;
      setLoaded(true);
      setScore(data?.score || 0);setNote(data?.note || '');
      setMessage(save?'บันทึกผลประเมินแล้ว':data?'คุณประเมินแล้ว แก้ไขได้':'');
    } catch {setMessage('ติดต่อระบบประเมินไม่ได้ กรุณาลองใหม่');}
    finally {setBusy(false);}
  }
  return <details className="mt-3 rounded-xl bg-amber-50 p-3" onToggle={e=>{if(e.currentTarget.open && !loaded) void submit(false);}}>
    <summary className="cursor-pointer font-bold text-amber-950">ประเมินความพึงพอใจหลังร่วมกิจกรรม</summary>
    <fieldset disabled={busy || !loaded} className="mt-3 min-w-0">
      <legend>1 น้อยที่สุด ถึง 5 มากที่สุด</legend>
      <div className="flex">{[1,2,3,4,5].map(n=><button key={n} type="button" aria-label={n+' คะแนน'} aria-pressed={score===n} className="p-2 text-amber-600" onClick={()=>{setScore(n);setMessage('');}}><Star fill={score>=n?'currentColor':'none'}/></button>)}</div>
      <textarea aria-label="ข้อเสนอแนะ" maxLength={500} className="w-full rounded-xl border bg-white p-3" value={note} onChange={e=>{setNote(e.target.value);setMessage('');}} placeholder="ข้อเสนอแนะ (ไม่บังคับ)" />
      <button className={button} type="button" disabled={!score} onClick={()=>void submit(true)}>ส่งแบบประเมิน</button>
    </fieldset>
    <p role="status">{busy?'กำลังดำเนินการ…':message}</p>
  </details>;
}

type Stats = {at:string;capacity:number|null;pending:number;codes:number;reserve:number;returned:number;
  attendance:{total:number;entered:number;active:number;done:number;absent:number;missed:number};
  feedback:{total:number;average:number|null;scores:number[]};notes:string[];
  alerts:Entry[];audit:(Entry & {actor_name:string;action:string})[]};
type EventInfo={title:string;activity_hours:number;location:string};

function printReport(event:EventInfo,stats:Stats,counts:[string,string|number][]) {
  const win=window.open('','_blank');
  if (!win) {void showNotice('เปิดรายงานไม่ได้', 'กรุณาอนุญาตหน้าต่างใหม่เพื่อพิมพ์รายงาน');return;}
  win.opener=null;
  const doc=win.document;
  doc.title='รายงานสรุปกิจกรรม '+event.title;
  doc.documentElement.lang='th';
  function add(tag:string,value:string,parent:HTMLElement=doc.body) {
    const el=doc.createElement(tag);el.textContent=value;parent.append(el);return el;
  }
  add('style','@page{size:A4;margin:18mm}body{font:15px/1.5 Tahoma,sans-serif;color:#15243a;overflow-wrap:anywhere}h1,h2{text-align:center;font-size:21px}table{border-collapse:collapse;width:100%}td{padding:4px 12px;border:1px solid #aaa}td+td{text-align:right}footer{margin-top:42px;text-align:right}',doc.head);
  add('h1','มหาวิทยาลัยราชภัฏพระนครศรีอยุธยา');
  add('h2','รายงานสรุปผลการจัดกิจกรรม');
  add('p','กิจกรรม '+event.title+' · สถานที่ '+(event.location||'–')+' · '+event.activity_hours+' ชั่วโมง');
  add('p','ข้อมูล ณ '+time(stats.at)+' น. (เวลาไทย)');
  const table=add('table','');
  for(const [name,value] of counts){const row=add('tr','',table);add('td',name,row);add('td',String(value),row);}
  const f=stats.feedback;
  add('p','ผู้ตอบแบบประเมิน '+f.total+' คน · คะแนนเฉลี่ย '+(f.average??'–')+' / 5');
  add('p',f.scores.map((count,i)=>(i+1)+' คะแนน '+count+' คน').join('  |  '));
  add('footer','ลงชื่อ ................................................... ผู้จัดทำรายงาน');
  win.focus();win.print();
}

export function Monitor({token,eventId,event}:Access & {event:EventInfo}) {
  const [stats,setStats]=useState<Stats>();
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    const client=supabase;
    if (!client || !token || !isCloudEventId(eventId)) return;
    let active=true,running=false;
    async function load(){
      if (document.hidden || running) return;
      running=true;
      try {
        const {data,error}=await client!.rpc('ops_monitor',{p_token:token,p_event:eventId});
        if (active) {setFailed(!!error);if(data)setStats(data);}
      } finally {running=false;}
    }
    void load();
    const timer=setInterval(load,15000);
    document.addEventListener('visibilitychange',load);
    return ()=>{active=false;clearInterval(timer);document.removeEventListener('visibilitychange',load);};
  },[token,eventId]);
  if (!token || !isCloudEventId(eventId)) return null;
  if (!stats) return <p role="status" className={failed?undefined:"ep-skeleton"}>{failed?'โหลดข้อมูลกิจกรรมไม่ได้ กรุณาตรวจสอบการเชื่อมต่อและเวอร์ชันฐานข้อมูล':'กำลังโหลดข้อมูลกิจกรรม…'}</p>;
  const a=stats.attendance,f=stats.feedback;
  const counts:[string,string|number][]=[
    ['จำนวนรับสมัคร',stats.capacity??'ไม่จำกัด'],['ลงทะเบียนแล้ว',a.total],['สแกนเข้าแล้วสะสม',a.entered],['กำลังเข้าร่วม',a.active],
    ['สแกนออกแล้ว',a.done],['ยังไม่มาร่วมงาน',a.absent],['ไม่สแกนออกหลังปิดรอบ',a.missed],['รายการสมัครรอตรวจสอบ',stats.pending],
    ['Passcode คงเหลือ (ไม่รวมรหัสคืน)',stats.codes+stats.reserve],['ในจำนวนนี้เป็นรหัสสำรอง',stats.reserve],['รหัสที่คืนมา',stats.returned]
  ];
  return <section className="bento min-w-0 space-y-4 p-4 text-slate-900 sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-lg font-bold"><Activity size={20} className="mr-2 inline text-emerald-600"/>{event.title}</h2>
      <p className="text-sm text-slate-600">{failed?'อัปเดตไม่ได้ · ข้อมูลล่าสุด ':'อัปเดตทุก 15 วินาที · '}{time(stats.at)}</p></div>
      <button type="button" disabled={failed} className={button} onClick={()=>printReport(event,stats,counts)}><Printer size={16} className="mr-2 inline"/>รายงานสรุป / PDF</button>
    </div>
    <Metrics items={counts}/>
    <LiveBoard key={eventId} token={token} eventId={eventId} title={event.title}/>
    <details open={stats.alerts.length>0} className="rounded-xl bg-amber-50 p-3 text-amber-950">
      <summary className="cursor-pointer font-bold">แจ้งเตือนอุปกรณ์ · {stats.alerts.length} รายการล่าสุด (สูงสุด 30)</summary>
      <div className="max-h-56 overflow-auto">{stats.alerts.map((r,i)=><p className="py-1 text-sm" key={i}>{time(r.at)} · {r.student} · {r.alert}</p>)}</div>
    </details>
    <details><summary className="cursor-pointer font-semibold">ความพึงพอใจ {f.average??'–'} / 5 · ผู้ตอบ {f.total} คน</summary>
      <div className="max-h-56 overflow-auto break-words text-sm">{f.scores.map((n,i)=><p key={i}>{i+1} คะแนน · {n} คน</p>)}
      <b>ข้อเสนอแนะล่าสุด (สูงสุด 20)</b>{stats.notes.map((note,i)=><p key={i}>{note}</p>)}</div>
    </details>
    <details><summary className="cursor-pointer font-semibold">ประวัติการจัดการและสแกน · กิจกรรมนี้และรายการส่วนกลาง (100 ล่าสุด)</summary>
      <div className="max-h-80 divide-y overflow-auto break-words text-sm">{stats.audit.map((r,i)=><div key={i} className="py-2">
        <small>{time(r.at)} · {r.actor_name||'ระบบ'}</small><p>{r.action} · {r.student} {r.reason}</p>
      </div>)}</div>
    </details>
  </section>;
}
