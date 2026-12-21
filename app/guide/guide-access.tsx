'use client';

import { useEffect, useState } from 'react';
import {personalToken} from '@/lib/personal-session';
import { readStaffGuide } from './staff-guide';
import PrintButton from './print-button';

import { ArrowLeft, ChevronRight, GraduationCap, ScanLine, Settings2, Trash2, CircleHelp } from 'lucide-react';
import css from './guide.module.css';

const icons = { student: GraduationCap, scan: ScanLine, admin: Settings2, remove: Trash2, help: CircleHelp };

export default function GuideAccess() {
  const [content, setContent] = useState<Awaited<ReturnType<typeof readStaffGuide>>>(null);
  const [message, setMessage] = useState('กำลังตรวจสอบสิทธิ์…');
  useEffect(() => {
    let active = true;

    async function load() {
      try {
        const token = await personalToken();
        const guide = token && (await readStaffGuide(token));
        if (!active) return;
        if (guide && token === sessionStorage.getItem('aru-session-token')) setContent(guide);
        else setMessage('เฉพาะบัญชีสตาฟที่เข้าสู่ระบบแล้วเท่านั้น');
      } catch {
        if (active) setMessage('ตรวจสอบสิทธิ์ไม่ได้ กรุณาโหลดหน้าใหม่');
      }
    }
    void load();
    function restore(event: PageTransitionEvent) {
      if (event.persisted) window.location.reload();
    }
    window.addEventListener('pageshow', restore);
    return () => {
      active = false;
      window.removeEventListener('pageshow', restore);
    };
  }, []);
  if (!content)
    return (
      <main className={css.guide}>
        <div className={css.bar}>
          <a href="/">กลับหน้าหลัก</a>
        </div>
        <p role="status">{message}</p>
      </main>
    );
  const sections = content.map((section) => ({ ...section, icon: icons[section.id] }));
  return (
    <main className={css.guide} lang="th">
      <header className={css.bar}>
        <a href="/">
          <ArrowLeft size={17} /> กลับหน้าหลัก
        </a>
        <PrintButton />
      </header>
      <div className={css.hero}>
        <p>ARU EVENT PASS</p>
        <h1>คู่มือการใช้งาน</h1>
        <span>กิจกรรมทั่วไป · กิจกรรมหลายวันและกีฬา</span>
      </div>
      <div className={css.layout}>
        <nav aria-label="สารบัญ">
          {sections.map(({ id, title, icon: Icon }) => (
            <a key={id} href={'#' + id}>
              <Icon size={19} />
              {title}
              <ChevronRight size={15} />
            </a>
          ))}
        </nav>
        <div>
          {sections.map(({ id, title, icon: Icon, steps, tip }) => (
            <section key={id} id={id}>
              <h2>
                <Icon size={22} />
                {title}
              </h2>
              <ol>
                {steps.map(([heading, description]) => (
                  <li key={heading}>
                    <h3>{heading}</h3>
                    <p>{description}</p>
                  </li>
                ))}
              </ol>
              {tip && <aside className={id === 'remove' ? css.warning : undefined}>{tip}</aside>}
              <a className={css.back} href="#">
                กลับไปสารบัญ ↑
              </a>
            </section>
          ))}
        </div>
      </div>
    </main>
  );
}
