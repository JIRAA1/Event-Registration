'use client';

import { useRef, useState } from 'react';
import { RotateCcw, Trash2 } from 'lucide-react';
import { confirmAction } from './action-dialog';
import { supabase } from '@/lib/supabase';

export type RemovedMeet = { id: string; title: string; deleted: string };
type Review = RemovedMeet & {
  days: number;
  entries: number;
  codes: number;
  issued: number;
  fixtures: number;
  feedback: number;
};
type Props = {
  items: RemovedMeet[];
  token: string;
  restore: (record: RemovedMeet) => void;
  reload: () => Promise<void>;
  notify: (text: string) => void;
};
const key = (r: RemovedMeet) => r.id + ':' + r.deleted;
const time = (v: string) => new Date(v).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' });

export function MeetTrash({ items, token, restore, reload, notify }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [selecting, select] = useState(false);
  const [picked, pick] = useState<string[]>([]);
  const [review, setReview] = useState<Review[]>([]);
  const [typed, type] = useState('');
  const [busy, wait] = useState(false);
  const [error, fail] = useState('');
  const selected = items.filter((r) => picked.includes(key(r)));
  const phrase = 'ลบถาวร ' + review.length;
  const matches = typed.trim() === phrase && review.length > 0;
  const reset = () => {
    select(false);
    pick([]);
    fail('');
  };
  async function submit(confirm: boolean) {
    const rows = confirm ? review : selecting ? selected : items;
    if (!rows.length || busy || (confirm && !matches)) return;
    wait(true);
    fail('');
    try {
      if (!supabase) throw Error('เชื่อมต่อระบบไม่ได้');
      const { data, error } = await supabase.rpc('meet_empty_trash', {
        p_token: token,
        p_items: rows,
        p_confirm: confirm ? typed.trim() : null,
      });
      if (error) throw Error(error.message);
      if (confirm) {
        if (data?.removed !== rows.length) throw Error('ตรวจสอบผลการลบไม่ได้ กรุณาโหลดใหม่');
        dialog.current?.close();
        reset();
        notify('ลบถาวรแล้ว ' + data.removed + ' กิจกรรม');
        await reload();
      } else {
        if (!Array.isArray(data) || data.length !== rows.length)
          throw Error('ตรวจสอบรายการไม่ได้ กรุณาโหลดใหม่');
        setReview(data);
        type('');
        dialog.current?.showModal();
      }
    } catch (e) {
      fail(e instanceof Error ? e.message : 'ติดต่อระบบไม่ได้ กรุณาโหลดใหม่');
      await reload();
    } finally {
      wait(false);
    }
  }
  return (
    <details
      className="meet-trash"
      onToggle={(e) => {
        if (!e.currentTarget.open) reset();
      }}
    >
      <summary>
        <Trash2 size={17} /> ถังขยะ ({items.length})
      </summary>
      <small>
        {items.length ? 'กู้คืนแล้วต้องเผยแพร่อีกครั้ง จึงจะเปิดลิงก์และสแกนได้' : 'ยังไม่มีกิจกรรมในถังขยะ'}
      </small>
      {items.length > 0 && (
        <nav aria-label="จัดการถังขยะ">
          <button
            type="button"
            className="light"
            disabled={busy}
            onClick={() => (selecting ? reset() : select(true))}
          >
            {selecting ? 'ยกเลิก' : 'เลือก'}
          </button>
          {selecting && (
            <button
              type="button"
              className="light"
              disabled={busy}
              onClick={() => pick(selected.length === items.length ? [] : items.map(key))}
            >
              {selected.length === items.length ? 'เอาติ๊กออก' : 'เลือกทั้งหมด'}
            </button>
          )}
          <button
            type="button"
            className="meet-remove"
            disabled={busy || (selecting && !selected.length)}
            onClick={() => void submit(false)}
          >
            <Trash2 size={16} />
            {busy ? 'กำลังตรวจสอบ…' : selecting ? 'ลบถาวร (' + selected.length + ')' : 'ล้างถังขยะ'}
          </button>
        </nav>
      )}
      {error && !review.length && <p role="alert">{error}</p>}
      {items.map((record) => (
        <div className="meet-removed" key={key(record)}>
          <label className="meet-bin-entry">
            {selecting && (
              <input
                type="checkbox"
                disabled={busy}
                checked={picked.includes(key(record))}
                onChange={(ev) =>
                  pick(ev.target.checked ? [...picked, key(record)] : picked.filter((v) => v !== key(record)))
                }
              />
            )}
            <span>
              <b>{record.title}</b>
              <small>ลบเมื่อ {time(record.deleted)}</small>
            </span>
          </label>
          {!selecting && (
            <button
              type="button"
              className="light"
              disabled={busy}
              onClick={async () => {
                if (
                  await confirmAction('กู้คืน “' + record.title + '” เป็นฉบับร่างพร้อมข้อมูลเดิมหรือไม่?', {
                    title: 'กู้คืนกิจกรรม',
                    accept: 'กู้คืน',
                  })
                )
                  restore(record);
              }}
            >
              <RotateCcw size={16} /> กู้คืน
            </button>
          )}
        </div>
      ))}
      <dialog
        ref={dialog}
        aria-labelledby="purge-title"
        aria-describedby="purge-note"
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
        onClose={() => {
          setReview([]);
          type('');
          fail('');
        }}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit(true);
          }}
        >
          <h3 id="purge-title">
            <Trash2 size={20} /> ลบถาวร {review.length} กิจกรรม?
          </h3>
          <p id="purge-note">
            จะลบรายชื่อ ประวัติสแกน โควตา Passcode ผลประเมิน และตารางแข่งของงานด้านล่างทุกวัน
            กู้คืนจากเว็บไม่ได้ บัญชีผู้ใช้ยังอยู่
          </p>
          <ul className="meet-bin-review">
            {review.map((r) => (
              <li key={key(r)}>
                <b>{r.title}</b>
                <small>ลบเมื่อ {time(r.deleted)}</small>
                <small>
                  {r.days} วัน · ลงทะเบียน {r.entries} รายการ · แข่งขัน {r.fixtures} คู่
                </small>
                <small>
                  Passcode {r.codes} รหัส (แจกแล้ว {r.issued}) · ผลประเมิน {r.feedback} รายการ
                </small>
              </li>
            ))}
          </ul>
          <label>
            พิมพ์ <strong>{phrase}</strong> เพื่อยืนยัน
            <input
              value={typed}
              required
              autoComplete="off"
              disabled={busy}
              onChange={(e) => type(e.target.value)}
            />
          </label>
          {error && <p role="alert">{error}</p>}
          <div className="save">
            <button type="button" className="light" disabled={busy} onClick={() => dialog.current?.close()}>
              ยกเลิก
            </button>
            <button type="submit" className="meet-confirm" disabled={!matches || busy || !!error}>
              {busy ? 'กำลังลบ…' : 'ยืนยันลบถาวร'}
            </button>
          </div>
        </form>
      </dialog>
    </details>
  );
}
