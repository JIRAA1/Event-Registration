const temporaryHost = /(^|\.)fbcdn\.net$/i;

export function bannerWarning(raw?: string | null) {
  if (!raw?.trim()) return '';
  try {
    const url = new URL(raw);
    if (temporaryHost.test(url.hostname)) {
      return 'ลิงก์รูปจาก Facebook มีวันหมดอายุ กรุณาใช้ลิงก์รูปถาวร หรือล้างช่องนี้เพื่อใช้พื้นหลังเริ่มต้น';
    }
    if (url.protocol === 'https:' || url.protocol === 'http:') return '';
  } catch { /* report the same message for malformed and unsupported URLs */ }
  return 'กรุณาระบุ URL รูปภาพที่ขึ้นต้นด้วย https:// หรือ http://';
}

// Preserve existing banners until the signed CDN URL expires.
export function bannerBackground(raw?: string | null, now = Date.now()) {
  if (!raw?.trim()) return '';
  try {
    const url = new URL(raw);
    if (!['http:', 'https:'].includes(url.protocol)) return '';
    if (temporaryHost.test(url.hostname)) {
      const expiry = url.searchParams.get('oe');
      if (!expiry || !/^[a-f0-9]{8}$/i.test(expiry) || parseInt(expiry, 16) * 1000 <= now) return '';
    }
    return 'url(' + JSON.stringify(url.href) + ')';
  } catch { return ''; }
}
