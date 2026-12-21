'use client';
import { useEffect, useState } from 'react';
import { rememberByDefault } from '@/lib/personal-session';

export default function RememberLogin() {
  const [checked, set] = useState(false);
  useEffect(() => set(rememberByDefault()), []);
  return (
    <label
      style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '.86rem', cursor: 'pointer' }}
    >
      <input
        name="remember"
        type="checkbox"
        checked={checked}
        onChange={(e) => set(e.target.checked)}
        style={{ width: 18, height: 18, minHeight: 18, margin: 0, accentColor: '#881921', flexShrink: 0 }}
      />
      จำการเข้าสู่ระบบบนเครื่องส่วนตัว
    </label>
  );
}
