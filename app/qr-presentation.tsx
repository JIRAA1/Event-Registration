'use client';

import { useScreenAwake } from './field-tools';
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';

// Keep the live QR mounted while changing its presentation, so enlarging it
// never starts a second ticket request or displays a stale copy.
export function QrPresentation({
  title,
  round,
  children,
}: {
  title: string;
  round?: string;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const [expanded, setExpanded] = useState(false);
  useScreenAwake(expanded);
  const returning = useRef(false);
  useEffect(() => {
    const element = dialog.current;
    if (!element || expanded) return;
    // Keep the scan target between the sticky header and phone navigation.
    // Only follow a card that was in view, never a background ticket refresh.
    let width = window.innerWidth;
    let visible = false;
    let frame = 0;
    const track = () => {
      const box = element.getBoundingClientRect();
      visible = box.bottom > 0 && box.top < window.innerHeight;
    };
    const reveal = () => {
      const target = element.querySelector('.ep-ticket-frame, .ep-ticket-loading');
      if (!target || element.matches(':modal')) return;
      const box = target.getBoundingClientRect();
      const top = document.querySelector('.app-header')?.getBoundingClientRect().bottom ?? 0;
      const bottom =
        document.querySelector('.student-mobile-nav')?.getBoundingClientRect().top || window.innerHeight;
      if (box.top < top || box.bottom > bottom)
        target.scrollIntoView({ block: 'center', behavior: 'instant' });
    };
    const rotate = () => {
      if (width === window.innerWidth) return;
      width = window.innerWidth;
      if (visible) {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(reveal);
      }
    };
    track();
    if (round || returning.current) frame = requestAnimationFrame(reveal);
    returning.current = false;
    window.addEventListener('resize', rotate);
    window.addEventListener('scroll', track, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', rotate);
      window.removeEventListener('scroll', track);
    };
  }, [expanded, round]);
  function resize(next: boolean) {
    const element = dialog.current;
    if (!element) return;
    returning.current = !next;
    element.close();
    if (next) element.showModal();
    else element.show();
    setExpanded(next);
    trigger.current?.focus({ preventScroll: true });
  }
  const color = ['#881634', '#006c63', '#3751a1', '#8041a0', '#a05216'][
    Array.from(title).reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 0) % 5
  ];
  return (
    <dialog
      style={{ '--ticket': color } as CSSProperties}
      ref={dialog}
      open
      aria-labelledby={titleId}
      aria-modal={expanded || undefined}
      className={`qr-presentation ${expanded ? 'qr-presentation-expanded' : ''}`}
      onCancel={(event) => {
        event.preventDefault();
        resize(false);
      }}
    >
      <div className="qr-head">
        <div className="min-w-0">
          <p>{round ? (expanded ? 'รอบวันที่ ' + round : 'บัตรประจำวัน') : 'บัตรเข้าร่วมกิจกรรม'}</p>
          <h2 id={titleId} title={title}>
            {round && !expanded ? 'รอบวันที่ ' + round : title}
          </h2>
        </div>
        <button
          ref={trigger}
          type="button"
          className="action-secondary qr-resize"
          onClick={() => resize(!expanded)}
          aria-label={expanded ? 'ย่อ QR กลับ' : 'ขยาย QR เต็มหน้าจอ'}
        >
          {expanded ? <Minimize2 size={20} /> : <Maximize2 size={20} />}
          <span className="hidden sm:inline">{expanded ? 'ย่อกลับ' : 'ขยาย QR'}</span>
        </button>
      </div>
      {children}
    </dialog>
  );
}
