'use client';

import {useEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {CalendarDays, Check, ChevronRight, Clock3, Search, X} from 'lucide-react';
import type {JoinFixture, Schedule} from './day-picker';
import './fixture-picker.css';

function dateText(day: string) {
  return new Date(day).toLocaleDateString('th-TH', {
    weekday:'short', day:'numeric', month:'short', timeZone:'Asia/Bangkok',
  });
}

function reason(day: Schedule, game: JoinFixture, ids: number[]) {
  if (!game.active) return 'นอกเวลาจอง';
  if (game.held) return '';
  if(day.match_limit && !ids.includes(game.id) && ids.length>=day.match_limit) return 'เลือกครบ '+day.match_limit+' คู่แล้ว';
  if (game.quota?.unknown) return 'ตรวจสอบคณะกับสตาฟ';
  if (game.quota?.full) return 'โควตาคณะเต็ม';
  if (game.capacity!==null && game.total>=game.capacity) return 'ที่นั่งเต็ม';
  if (game.time_conflict) return 'ชนกับคู่ที่จองแล้ว';
  if (!day.allow_fixture_overlap) {
    const hit=day.join_fixtures?.find(other=>other.id!==game.id && ids.includes(other.id) &&
      other.start<game.end && other.end>game.start);
    if (hit) return 'เวลาชนกับ M'+hit.id;
  }
  if (!day.overflow[0] && day.counts[0]>=day.cap[0] && game.audience==='confirmed') return 'ไม่รับคิวสำรอง';
  return '';
}

function availability(game: JoinFixture) {
  if (game.held) return 'จองแล้ว';
  const seats=game.capacity===null?Infinity:game.capacity-game.total;
  const quota=game.quota?game.quota.cap-game.quota.used:Infinity;
  if (Number.isFinite(quota) && quota<=seats) return 'คณะคุณเหลือ '+quota+' ที่';
  return Number.isFinite(seats)?'เหลือ '+seats+' ที่':'ไม่จำกัดที่นั่ง';
}

export function fixtureIssue(day: Schedule, ids: number[]) {
  if(day.match_limit && ids.length>day.match_limit) return 'จองได้สูงสุด '+day.match_limit+' คู่';
  if (!ids.length && day.require_fixture) return 'เลือกอย่างน้อย 1 คู่';
  for (const id of ids) {
    const game=day.join_fixtures?.find(g=>g.id===id);
    if (!game) return 'คู่ที่เลือกปิดรับแล้ว';
    const issue=reason(day,game,ids);
    if (issue) return issue;
  }
  return '';
}

export function FixtureSummary({day, ids, open}: {day:Schedule; ids:number[]; open:()=>void}) {
  const games=day.join_fixtures?.filter(g=>ids.includes(g.id))??[];
  const issue=fixtureIssue(day,ids);
  return <button type="button" className="fp-summary" data-day={day.day} onClick={open}
    data-state={issue?'needed':ids.length?'done':'optional'} aria-haspopup="dialog">
    <span className="fp-badge">{ids.length&&!issue?<Check size={18}/>:<CalendarDays size={18}/>}</span>
    <span className="fp-overview">
      <b>{dateText(day.day)}</b>
      <small>{issue||(games.length?games.map(g=>g.start+' '+g.sport+' M'+g.id).join(' · '):'ไม่บังคับ')}</small>
    </span>
    <span className="fp-link">{ids.length?'แก้ไข '+ids.length+' คู่':'เลือกคู่'} <ChevronRight size={16}/></span>
  </button>;
}

export function FixturePicker({day, initial, cancel, apply}: {
  day:Schedule; initial:number[]; cancel:()=>void; apply:(ids:number[])=>void;
}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const [ids,setIds]=useState(initial);
  const [query,search]=useState('');
  const [sport,filter]=useState('');
  useEffect(()=>{
    const node=dialog.current!;
    node.showModal();
    return ()=>node.close();
  },[]);
  const games=day.join_fixtures??[];
  const sports=Array.from(new Set(games.map(g=>g.sport).filter(Boolean)));
  const visible=games.filter(g=>(!sport||g.sport===sport) &&
    [g.a,g.b,g.sport,'M'+g.id,g.start].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const issue=fixtureIssue(day,ids);
  const missing=ids.filter(id=>!games.some(g=>g.id===id));
  const remove=(id:number)=>setIds(prev=>prev.filter(n=>n!==id));
  return createPortal(<dialog ref={dialog} className="fp-dialog" aria-label="เลือกคู่เข้าชม"
    onCancel={e=>{e.preventDefault();cancel()}}>
    <header>
      <div className="fp-title">
        <div><small>เลือกคู่เข้าชม</small><h2>{dateText(day.day)}</h2></div>
        <button type="button" onClick={cancel} aria-label="ปิดโดยไม่บันทึก"><X size={20}/></button>
      </div>
      <p>{day.require_fixture?'เลือกอย่างน้อย 1 คู่':'เลือกได้ตามต้องการ'} · {day.allow_fixture_overlap?'เลือกเวลาซ้อนกันได้':'เวลาแข่งต้องไม่ซ้อนกัน'}</p>
      <label className="fp-search"><Search size={17}/><input type="search" aria-label="ค้นหาคู่แข่ง"
        placeholder="ค้นหาทีม กีฬา หรือหมายเลขคู่" value={query} onChange={e=>search(e.target.value)}/></label>
      {sports.length>1&&<div className="fp-sports" role="group" aria-label="กรองกีฬา">
        {['',...sports].map(s=><button type="button" key={s} aria-pressed={sport===s}
          onClick={()=>filter(s)}>{s||'ทั้งหมด'}</button>)}
      </div>}
    </header>
    <div className="fp-list" key={sport+':'+query}>
      {missing.map(id=><button key={id} className="fp-missing" type="button" onClick={()=>remove(id)}>M{id} ปิดรับแล้ว · เอาออก <X size={16}/></button>)}
      {visible.map(game=>{
        const selected=ids.includes(game.id);
        const blocked=reason(day,game,ids);
        return <button type="button" key={game.id} className="fp-game" data-match={game.id} aria-pressed={selected}
          disabled={!!blocked&&!selected} onClick={()=>selected?remove(game.id):setIds(prev=>[...prev,game.id])}>
          <span className="fp-time"><Clock3 size={15}/>{game.start} – {game.end}</span>
          <span className="fp-meta">{game.sport} · M{game.id}</span>
          <span className="fp-teams"><b>{game.a}</b><span>พบ</span><b>{game.b}</b></span>
          <span className="fp-check">{selected&&<Check size={16}/>}</span>
          <span className="fp-status" data-blocked={!!blocked}>{blocked||availability(game)}</span>
        </button>;
      })}
      {!visible.length&&<p>{games.length?'ไม่พบคู่แข่งขัน ลองเปลี่ยนคำค้นหาหรือประเภทกีฬา':'ยังไม่มีคู่ให้จองในวันนี้'}</p>}
    </div>
    <footer>
      {issue&&ids.length>0&&<p role="alert">{issue} · เอาคู่ที่มีปัญหาออกก่อนบันทึก</p>}
      <div>
        <button type="button" className="fp-reset" disabled={!ids.length} onClick={()=>{setIds([]);filter('');search('')}}>ล้างที่เลือก</button>
        <button type="button" className="fp-apply" disabled={!!issue} onClick={()=>apply(ids)}>
          {ids.length?'ใช้รายการนี้ · '+ids.length+' คู่':day.require_fixture?'เลือกอย่างน้อย 1 คู่':'ไม่จองคู่แข่งขัน'}
        </button>
      </div>
    </footer>
  </dialog>,document.body);
}
