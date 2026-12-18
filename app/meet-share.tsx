'use client';
import { useRef, useState, useEffect } from 'react';
import { QRCodeCanvas } from 'qrcode.react';
import { bannerWarning } from '@/lib/event-banner';
import type { Meet } from './meet';

type ShareProps = {
  event: Meet;
  run: (action: string, params: Record<string, unknown>) => Promise<boolean>;
};

export function MeetShare({ event, run }: ShareProps) {
  const [url, setUrl] = useState('');
  const [message, tell] = useState('');
  const canvas = useRef<HTMLCanvasElement>(null);
  const link = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setUrl(window.location.origin + '/meet/' + event.id);
  }, [event.id]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      tell('คัดลอกลิงก์แล้ว');
    } catch {
      link.current?.select();
      tell('เลือกข้อความแล้ว กดคัดลอกจากช่องลิงก์');
    }
  }
  function download() {
    if (!canvas.current) return;
    const a = document.createElement('a');
    a.href = canvas.current.toDataURL('image/png');
    a.download = 'registration-' + event.id + '.png';
    a.click();
  }

  return (
    <article className="ep-share">
      <h3>หน้าลงทะเบียนหลายวัน</h3>
      {!event.published && <p>ฉบับร่าง · เผยแพร่กิจกรรมก่อนแชร์ลิงก์และ QR</p>}
      {url && (
        <>
          <input
            aria-label="ลิงก์ลงทะเบียน"
            readOnly
            value={url}
            ref={link}
            onFocus={(ev) => ev.target.select()}
          />
          <div className="choices">
            <button type="button" disabled={!event.published} onClick={copy}>
              คัดลอกลิงก์
            </button>
            <button type="button" disabled={!event.published} onClick={download}>
              ดาวน์โหลด QR (PNG)
            </button>
            <a href={url} target="_blank" rel="opener">
              ดูตัวอย่าง ↗
            </a>
          </div>
          <div hidden={!event.published}>
            <QRCodeCanvas ref={canvas} level="M" marginSize={4} size={1024} value={url} />
          </div>
        </>
      )}
      <span role="status">{message}</span>
      <details>
        <summary>ตั้งค่าหน้าสมัคร · {event.accepting ? 'เปิดตามเวลารายวัน' : 'ปิดรับออนไลน์'}</summary>
        <form
          key={JSON.stringify([event.description, event.banner, event.accepting])}
          onSubmit={async (ev) => {
            ev.preventDefault();
            const data = new FormData(ev.currentTarget);
            const banner = String(data.get('banner')).trim();
            const warning = bannerWarning(banner);
            if (warning || (banner && !banner.startsWith('https://')))
              return tell(warning || 'กรุณาใช้ลิงก์ HTTPS');
            tell('');
            if (
              await run('page', {
                description: data.get('description'),
                banner,
                accepting: data.has('accepting'),
              })
            )
              tell('บันทึกหน้าสมัครแล้ว');
          }}
        >
          <label>
            รายละเอียดกิจกรรม
            <textarea name="description" maxLength={2000} defaultValue={event.description} />
          </label>
          <label>
            ลิงก์รูปปก HTTPS (ถ้ามี)
            <input name="banner" type="url" maxLength={2048} defaultValue={event.banner} />
          </label>
          <label>
            <input name="accepting" type="checkbox" defaultChecked={event.accepting} />{' '}
            เปิดรับสมัครและแก้ไขตามกำหนดของแต่ละวัน
          </label>
          <button>บันทึกหน้าสมัคร</button>
        </form>
      </details>
    </article>
  );
}
