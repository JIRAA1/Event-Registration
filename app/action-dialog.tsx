'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Check, Info, PenLine, ShieldCheck, TriangleAlert, X } from 'lucide-react';

type Options = {
  title: string;
  accept: string;
  danger?: boolean;
};
type Field = { label: string; placeholder?: string; min?: number; max?: number; strictMin?: boolean };
type Request = Options & {
  message: string;
  field?: Field;
  notice?: boolean;
  resolve: (answer: string | null) => void;
};

// The capacity RPC helper also needs a decision, outside React. Only one decision
// can be pending, and a second click must never queue another destructive action.
let present: ((request: Request) => void) | undefined;
function request(options: Omit<Request, 'resolve'>) {
  return new Promise<string | null>((resolve) => {
    if (present) present({ ...options, resolve });
    else resolve(null);
  });
}

export async function confirmAction(message: string, options: Options) {
  return (await request({ ...options, message })) !== null;
}
export function askText(message: string, options: Options & { field: Field }) {
  return request({ ...options, message });
}
export function showNotice(title: string, message: string) {
  return request({ title, message, accept: 'รับทราบ', notice: true });
}

export function ActionDialogs() {
  const path = usePathname();
  useFieldHints(path);
  const [item, setItem] = useState<Request | null>(null);
  const pending = useRef<Request | null>(null);
  useEffect(() => {
    setItem(null);
    present = (next) => {
      if (pending.current) return next.resolve(null);
      pending.current = next;
      setItem(next);
    };
    return () => {
      present = undefined;
      pending.current?.resolve(null);
      pending.current = null;
    };
  }, [path]);
  if (!item) return null;
  return (
    <Decision
      key={item.title}
      item={item}
      finish={(value) => {
        if (pending.current !== item) return;
        pending.current = null;
        setItem(null);
        item.resolve(value);
      }}
    />
  );
}

function Decision({ item, finish }: { item: Request; finish: (value: string | null) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [value, setValue] = useState('');
  const { field, notice, danger, title, message, accept } = item;
  const Icon = danger ? TriangleAlert : notice ? Info : field ? PenLine : ShieldCheck;
  const min = field?.min ?? 1;
  const valid = !field || (field.strictMin ? value.replace(/\s/g, '') : value.trim()).length >= min;
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    node
      .querySelector<HTMLElement>(field ? 'textarea' : notice ? '[type="submit"]' : '.ep-decision-cancel')
      ?.focus();
    return () => node.close();
  }, [field, notice]);
  function settle(answer: string | null) {
    dialog.current?.close();
    finish(answer);
  }
  return (
    <dialog
      ref={dialog}
      className="ep-decision"
      data-danger={danger || undefined}
      aria-labelledby="decision-title"
      aria-describedby="decision-message"
      onCancel={(e) => {
        e.preventDefault();
        settle(null);
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) settle(value.trim());
        }}
      >
        <header>
          <span className="ep-decision-icon">
            <Icon size={24} aria-hidden />
          </span>
          <h2 id="decision-title">{title}</h2>
          <button
            type="button"
            aria-label="ปิดหน้าต่าง"
            className="ep-decision-close"
            onClick={() => settle(null)}
          >
            <X size={19} />
          </button>
        </header>
        <div className="ep-decision-body">
          <p id="decision-message">{message}</p>
          {field && (
            <div className="ep-decision-field">
              <label htmlFor="decision-input">{field.label}</label>
              <textarea
                id="decision-input"
                rows={3}
                required
                aria-describedby="decision-help"
                value={value}
                maxLength={field.max}
                placeholder={field.placeholder}
                onChange={(e) => setValue(e.target.value)}
              />
              <small id="decision-help">
                <span>
                  {min > 1
                    ? 'อย่างน้อย ' + min + ' ตัวอักษร' + (field.strictMin ? ' ไม่รวมช่องว่าง' : '')
                    : ''}
                </span>
                {field.max && (
                  <span>
                    {value.length} / {field.max}
                  </span>
                )}
              </small>
            </div>
          )}
        </div>
        <footer>
          {!notice && (
            <button type="button" className="ep-decision-cancel" onClick={() => settle(null)}>
              {accept.startsWith('ยกเลิก') ? 'ย้อนกลับ' : 'ยกเลิก'}
            </button>
          )}
          <button type="submit" disabled={!valid}>
            <Check size={17} />
            {accept}
          </button>
        </footer>
      </form>
    </dialog>
  );
}

// Keep the browser's constraints and reportValidity() return value. Replace
// only the native validation bubble, focusing the first invalid visible field.
function useFieldHints(path: string) {
  useEffect(() => {
    const hint = document.createElement('div');
    hint.className = 'ep-field-hint';
    hint.id = 'ep-field-hint';
    hint.setAttribute('role', 'alert');
    let first = false;
    let clear = () => {};
    function onInvalid(event: Event) {
      const field = event.target;
      if (
        !(
          field instanceof HTMLInputElement ||
          field instanceof HTMLTextAreaElement ||
          field instanceof HTMLSelectElement
        )
      )
        return;
      if (!field.getClientRects().length || event.defaultPrevented) return;
      event.preventDefault();
      if (first) return;
      first = true;
      window.setTimeout(() => {
        first = false;
      }, 0);
      clear();
      const v = field.validity;
      hint.textContent = v.customError
        ? field.validationMessage
        : v.valueMissing
          ? field instanceof HTMLSelectElement || ['checkbox', 'radio', 'file'].includes(field.type)
            ? 'กรุณาเลือกรายการนี้'
            : 'กรุณากรอกข้อมูลในช่องนี้'
          : v.typeMismatch && field.type === 'email'
            ? 'กรุณากรอกอีเมลให้ถูกต้อง'
            : v.tooShort && 'minLength' in field
              ? 'กรุณากรอกอย่างน้อย ' + field.minLength + ' ตัวอักษร'
              : field.validationMessage;
      const previous = field.getAttribute('aria-describedby');
      field.setAttribute('aria-describedby', [previous, hint.id].filter(Boolean).join(' '));
      field.classList.add('ep-invalid');
      field.focus();
      field.scrollIntoView({ block: 'nearest' });
      const slot = field.closest('label')?.querySelector('.ep-field-slot');
      hint.removeAttribute('popover');
      (slot ?? field.closest('dialog') ?? document.body).append(hint);
      if (!slot && typeof hint.showPopover === 'function') {
        hint.popover = 'manual';
        hint.showPopover();
      }
      const position = () => {
        if (slot) return;
        const box = field.getBoundingClientRect();
        const left = Math.max(8, Math.min(innerWidth - hint.offsetWidth - 8, box.left));
        const top =
          box.bottom + 8 + hint.offsetHeight <= innerHeight
            ? box.bottom + 8
            : box.top - hint.offsetHeight - 8;
        hint.style.left = left + 'px';
        hint.style.top = Math.max(4, top) + 'px';
      };
      position();
      clear = () => {
        hint.remove();
        field.classList.remove('ep-invalid');
        if (previous === null) field.removeAttribute('aria-describedby');
        else field.setAttribute('aria-describedby', previous);
        field.removeEventListener('input', clear);
        field.removeEventListener('blur', clear);
        window.removeEventListener('scroll', position, true);
        window.removeEventListener('resize', position);
        clear = () => {};
      };
      field.addEventListener('input', clear);
      field.addEventListener('blur', clear);
      window.addEventListener('scroll', position, true);
      window.addEventListener('resize', position);
    }
    document.addEventListener('invalid', onInvalid, true);
    return () => {
      clear();
      document.removeEventListener('invalid', onInvalid, true);
    };
  }, [path]);
}
