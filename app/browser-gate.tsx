'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';

import { supabase } from '@/lib/supabase';
import { confirmAction } from './action-dialog';
import { Globe, Loader2 } from 'lucide-react';

async function readPolicy(signal: AbortSignal) {
  if (!supabase) return null;
  const {data, error} = await supabase.rpc('browser_required').abortSignal(signal);
  return !error && typeof data === 'boolean' ? data : null;
}

function useBrowserPolicy(enabled: boolean) {
  const [required, setRequired] = useState<boolean | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let active = true;
    const timeout = window.setTimeout(() => controller.abort(), 8000);
    void readPolicy(controller.signal).catch(() => null).then(value => {
      clearTimeout(timeout);
      if (!active) return;
      setRequired(value);
      setFailed(value === null);
    });
    return () => { active = false; clearTimeout(timeout); controller.abort(); };
  }, [enabled, attempt]);
  return {required, setRequired, failed, retry() { setFailed(false); setAttempt(n => n+1); }};
}

export function BrowserPolicySettings({token}: {token: string}) {
  const {required, setRequired, failed, retry} = useBrowserPolicy(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  async function toggle() {
    if (busy || required === null || !supabase) return;
    const next = !required;
    const confirmed = await confirmAction(next
      ? 'ทุกคนต้องเปิดเว็บด้วย Chrome หรือ Safari เมื่อเข้าครั้งถัดไป รวมถึงแอดมินที่ใช้เบราว์เซอร์อื่นอยู่'
      : 'เปิดลิงก์ใน LINE, Facebook และเบราว์เซอร์อื่นได้ บางแอปอาจใช้กล้องหรือ GPS ไม่ได้',
      {title: next ? 'บังคับใช้ Chrome หรือ Safari ทั้งระบบ?' : 'อนุญาตทุกเบราว์เซอร์ทั้งระบบ?', accept:'บันทึก'});
    if (!confirmed) return;
    setBusy(true);
    setNotice('');
    try {
      const {data, error} = await supabase.rpc('admin_set_browser_required', {p_token:token, p_required:next});
      if (error || data !== next) throw new Error();
      setRequired(next);
      setNotice('บันทึกแล้ว มีผลเมื่อเปิดเว็บหรือโหลดหน้าใหม่');
    } catch {
      setNotice('ยืนยันผลการบันทึกไม่ได้ กรุณาโหลดหน้าใหม่เพื่อตรวจสอบ');
    } finally {
      setBusy(false);
    }
  }

  return <section className="rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-800 sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="flex items-center gap-2 font-bold"><Globe size={18}/>เบราว์เซอร์ทั้งระบบ</h2>
      {failed ? <button type="button" className="font-bold underline" onClick={retry}>โหลดการตั้งค่าอีกครั้ง</button>
        : required === null ? <span role="status">กำลังโหลด…</span>
        : <button type="button" role="switch" aria-checked={required} aria-label="บังคับใช้ Chrome หรือ Safari"
            disabled={busy} onClick={toggle} className="flex min-h-11 items-center gap-2 rounded-full border border-slate-200 px-3 font-semibold">
            {busy && <Loader2 size={16} className="animate-spin"/>}
            {required ? 'บังคับ' : 'ไม่บังคับ'}
            <span aria-hidden className={`flex h-6 w-11 rounded-full p-1 ${required?'justify-end bg-emerald-700':'bg-slate-500'}`}>
              <span className="size-4 rounded-full bg-white"/>
            </span>
          </button>}
    </div>
    <p className="mt-2 font-semibold">บังคับใช้ Chrome หรือ Safari</p>
    <p className="mt-1 leading-6 text-slate-600">ใช้กับหน้าเข้าสู่ระบบ หน้าลงทะเบียนทุกกิจกรรม และคีออสก์ หากปิดจะเปิดผ่าน LINE หรือ Facebook ได้ แต่บางแอปอาจใช้กล้องหรือ GPS ไม่ได้</p>
    {notice && <p role="status" className="mt-2 font-semibold">{notice}</p>}
  </section>;
}

type BrowserInfo = Pick<Navigator, 'userAgent' | 'vendor'> & {
  userAgentData?: { brands: readonly { brand: string }[] };
  brave?: unknown;
};

export function acceptsBrowser(browser: BrowserInfo) {
  const ua = browser.userAgent;
  const embedded = /\b(?:Line\/|FBAN|FBAV|FB_IAB|Instagram|Messenger|GSA\/|wv\b)/i;
  const alternative = /(?:Edg(?:A|iOS|e)?|OPR|OPiOS|SamsungBrowser|Firefox|FxiOS|Chromium|DuckDuckGo|YaBrowser|Vivaldi|UCBrowser)\//i;
  if (embedded.test(ua) || alternative.test(ua) || browser.brave) return false;
  const brands = browser.userAgentData?.brands;
  if (brands?.length) return brands.some(({brand}) => brand === 'Google Chrome');
  if (/\bCriOS\/\d/.test(ua)) return true;
  if (/\bChrome\/\d/.test(ua)) return browser.vendor === 'Google Inc.';
  return browser.vendor === 'Apple Computer, Inc.' && /Version\/\d/.test(ua) && /Safari\/\d/.test(ua);
}

export default function BrowserGate({children}: {children: ReactNode}) {
  const [supported,setSupported] = useState<boolean | null>(null);
  const {required, failed, retry} = useBrowserPolicy(supported === false);
  const [address,setAddress] = useState('');
  const [feedback,setFeedback] = useState('');
  const linkInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const address=new URL(window.location.pathname,window.location.origin);
    const eventId=new URLSearchParams(window.location.search).get('event');
    if(address.pathname==='/' && eventId && /^[a-f0-9-]{36}$/i.test(eventId))address.searchParams.set('event',eventId);
    setAddress(address.href);
    setSupported(Boolean(process.env.NEXT_PUBLIC_NATIVE_PUBLIC_SITE) || acceptsBrowser(navigator));
  }, []);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(address);
      setFeedback('คัดลอกแล้ว เปิด Chrome หรือ Safari แล้ววางลิงก์ได้เลย');
    } catch {
      linkInput.current?.focus();
      linkInput.current?.select();
      setFeedback('แตะค้างที่ลิงก์แล้วเลือกคัดลอก');
    }
  }

  if (supported || required === false) return children;
  return <main className="canvas-grid grid min-h-screen place-items-center p-4">
    {failed ? <section className="bento space-y-4 p-6 text-center">
      <p role="alert">ตรวจสอบการตั้งค่าเบราว์เซอร์ไม่ได้ กรุณาตรวจสอบอินเทอร์เน็ต</p>
      <button type="button" className="rounded-xl bg-[#7c0a02] px-5 py-3 font-bold text-white" onClick={retry}>ลองอีกครั้ง</button>
    </section> : required === null ? <p role="status">กำลังตรวจสอบเบราว์เซอร์…</p> :
      <section className="bento w-full max-w-md space-y-4 p-6 sm:p-8">
        <img src="/aru-icon.jpg" alt="ARU Event Pass" width={48} height={48} className="rounded-xl"/>
        <h1 className="text-2xl font-bold text-slate-900">กรุณาเปิดด้วย Chrome หรือ Safari</h1>
        <p className="text-sm leading-6 text-slate-700">หากเปิดจาก LINE หรือ Facebook ให้แตะเมนูและเลือกเปิดในเบราว์เซอร์ภายนอก หรือคัดลอกลิงก์ไปวางใน Chrome หรือ Safari</p>
        <input ref={linkInput} aria-label="ลิงก์ Event Pass" readOnly value={address} onFocus={e=>e.target.select()} className="w-full rounded-xl border border-slate-300 bg-white p-3"/>
        <button type="button" onClick={copyLink} className="w-full rounded-xl bg-[#7c0a02] p-3 font-bold text-white">คัดลอกลิงก์</button>
        <p role="status" className="text-sm text-slate-700">{feedback}</p>
      </section>}
  </main>;
}
