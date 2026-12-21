'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { CalendarDays, QrCode, ScanLine, Check, CopyCheck, LogOut, X } from 'lucide-react';

export function LoadingMark({ label, overlay = false }: { label: string; overlay?: boolean }) {
  const content = (
    <div className={overlay ? 'ep-wait-layer' : 'ep-wait-inline'} role="status">
      <div className="ep-wait-card">
        <span className="ep-wait-mark" aria-hidden="true">
          <QrCode size={27} strokeWidth={2.3} />
          <i />
        </span>
        <span className="ep-wait-text">
          {label}
          <span className="ep-wait-track" aria-hidden="true" />
        </span>
      </div>
    </div>
  );
  // A transformed page or sticky panel must not clip the fixed progress layer.
  if (!overlay) return content;
  return typeof document === 'undefined' ? null : createPortal(content, document.body);
}

export function MeetLoading({ label = 'กำลังโหลดกิจกรรม' }: { label?: string }) {
  return (
    <div className="ep-meet-loading">
      <span className="ep-loading-calendar" aria-hidden="true">
        <CalendarDays size={24} />
      </span>
      <div role="status">
        {label}
        <div className="ep-skeleton" aria-hidden="true" />
        <div className="ep-skeleton" aria-hidden="true" />
      </div>
    </div>
  );
}

export function TicketLoading({ label }: { label: string }) {
  return (
    <div className="ep-ticket-loading">
      <LoadingMark label={label} />
    </div>
  );
}

// Put decorations outside the white square, including the QR's quiet zone.
export function TicketFrame({ children, out }: { children: ReactNode; out?: boolean }) {
  return (
    <div className="qr-frame ep-ticket-frame" data-out={out || undefined}>
      <div className="qr-ticket">{children}</div>
      <i aria-hidden />
      <i aria-hidden />
      <i aria-hidden />
      <i aria-hidden />
    </div>
  );
}

export function Viewfinder({ active, checking = false }: { active: boolean; checking?: boolean }) {
  return (
    <div aria-hidden className="ep-finder" data-active={active} data-checking={checking}>
      <div className="ep-target">
        <i />
        <i />
        <i />
        <i />
        <span />
      </div>
      {!active && (
        <div className="ep-standby">
          <QrCode size={40} strokeWidth={1.7} />
          <b>พร้อมสแกน QR</b>
        </div>
      )}
      {checking && (
        <span className="ep-checking">
          <ScanLine size={16} />
          กำลังตรวจสอบ
        </span>
      )}
    </div>
  );
}

export type ScanKind = 'success' | 'checkout' | 'done' | 'duplicate' | 'error';
const states = {
  success: { label: 'สแกนเข้าสำเร็จ', Icon: Check },
  checkout: { label: 'สแกนออกสำเร็จ', Icon: LogOut },
  done: { label: 'เข้าร่วมสำเร็จ', Icon: Check },
  duplicate: { label: 'สแกนซ้ำ', Icon: CopyCheck },
  error: { label: 'สแกนไม่ผ่าน', Icon: X },
};
export function ScanFlash({
  kind,
  title,
  detail,
  signal,
}: {
  kind?: ScanKind;
  title?: string;
  detail?: string;
  signal: object | null;
}) {
  const [sequence, setSequence] = useState(0);
  const [visible, show] = useState(false);
  useEffect(() => {
    if (!kind || !signal) {
      show(false);
      return;
    }
    setSequence((n) => n + 1);
    show(true);
    const timeout = setTimeout(() => show(false), 1650);
    return () => clearTimeout(timeout);
  }, [kind, signal]);
  if (!visible || !kind) return null;
  const { label, Icon } = states[kind];
  return (
    <div key={sequence} aria-hidden className="ep-scan-flash" data-result={kind}>
      <div className="ep-seal">
        <svg viewBox="0 0 100 100" fill="none" aria-hidden>
          <circle cx="50" cy="50" r="42" stroke="currentColor" strokeWidth="2" opacity=".22" />
          <circle
            className="ep-draw"
            cx="50"
            cy="50"
            r="42"
            pathLength="1"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinecap="round"
          />
          <circle
            cx="50"
            cy="50"
            r="48"
            stroke="currentColor"
            strokeDasharray="1 8.42"
            strokeWidth="3"
            opacity=".8"
          />
        </svg>
        <span>
          <Icon size={30} strokeWidth={3} />
        </span>
      </div>
      <strong>{label}</strong>
      {title && <b>{title}</b>}
      {detail && <small>{detail}</small>}
    </div>
  );
}

export function ScanReceipt({ kind, title, detail }: { kind?: ScanKind; title: string; detail?: string }) {
  const { label, Icon } = kind ? states[kind] : { label: 'สถานะเครื่องสแกน', Icon: ScanLine };
  return (
    <div className="ep-receipt" data-result={kind} role="status" aria-atomic="true">
      <span>
        <Icon size={21} />
      </span>
      <div>
        <small>{label}</small>
        <b>{title}</b>
        {detail && <p>{detail}</p>}
      </div>
    </div>
  );
}
