const tokenKey = 'aru-session-token';
const accountKey = 'aru-user-v1';
const preference = 'aru-shared-browser';
export const selectorKey = 'aru-resume-v1';
const unavailable = 'เรียกคืนการเข้าสู่ระบบไม่ได้ กรุณาตรวจสอบการเชื่อมต่อ';

async function request(op: 'save' | 'read' | 'clear', id: string, token?: string) {
  const response = await fetch('/api/session', {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    keepalive: op !== 'read',
    headers: { 'content-type': 'application/json', 'x-aru-session': '1' },
    body: JSON.stringify({ op, id, token }),
    signal: AbortSignal.timeout(6500),
  });
  if (!response.ok) throw Error(unavailable);
  return op === 'read' ? ((await response.json()).token as string | null) : null;
}
export function rememberByDefault() {
  try {
    return !localStorage.getItem(preference) && !sessionStorage.getItem('aru-station');
  } catch {
    return false;
  }
}
function selector() {
  try {
    return localStorage.getItem(selectorKey);
  } catch {
    return null;
  }
}
function forget(id: string | null) {
  if (!id || selector() !== id) return;
  localStorage.removeItem(selectorKey);
  void request('clear', id).catch(() => {});
}
export function markSharedBrowser() {
  try {
    localStorage.setItem(preference, '1');
  } catch {
    // Station credentials are always kept in this tab only.
  }
}
export function clearPersonalSession() {
  const id = sessionStorage.getItem(selectorKey);
  sessionStorage.removeItem(selectorKey);
  sessionStorage.removeItem(tokenKey);
  sessionStorage.removeItem(accountKey);
  forget(id);
}
export function sessionChanged() {
  const id = sessionStorage.getItem(selectorKey);
  return !!id && id !== selector();
}
export function hasPersonalSession() {
  return !!sessionStorage.getItem(tokenKey) || (!sessionStorage.getItem('aru-station') && !!selector());
}
export async function savePersonalSession(token: string, remember: boolean) {
  sessionStorage.removeItem(selectorKey);
  sessionStorage.setItem(tokenKey, token);
  try {
    remember = remember && !sessionStorage.getItem('aru-station');
    if (!remember) {
      localStorage.setItem(preference, '1');
      forget(selector());
      return true;
    }
    localStorage.removeItem(preference);
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
      n.toString(16).padStart(2, '0'),
    ).join('');
    // Publish only after the cookie is in place. An open tab reacts to the storage event immediately.
    const previous = selector();
    try {
      await request('save', id, token);
      if (sessionStorage.getItem(tokenKey) !== token) return false;
      localStorage.setItem(selectorKey, id);
      sessionStorage.setItem(selectorKey, id);
      return true;
    } catch {
      forget(previous);
      return false;
    }
  } catch {
    return false;
  }
}
export async function personalToken(): Promise<string> {
  if (sessionChanged()) {
    sessionStorage.removeItem(selectorKey);
    sessionStorage.removeItem(tokenKey);
    sessionStorage.removeItem(accountKey);
  }
  const current = sessionStorage.getItem(tokenKey);
  if (current) return current;
  const id = selector();
  if (!id || sessionStorage.getItem('aru-station')) return '';
  const token = await request('read', id);
  if (selector() !== id || sessionStorage.getItem(tokenKey)) return sessionStorage.getItem(tokenKey) || '';
  if (!token) {
    localStorage.removeItem(selectorKey);
    return '';
  }
  // The caller validates the session with its existing RPC before displaying account data.
  sessionStorage.setItem(selectorKey, id);
  sessionStorage.setItem(tokenKey, token);
  return token;
}
