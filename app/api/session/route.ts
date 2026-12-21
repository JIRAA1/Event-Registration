import { NextRequest, NextResponse } from 'next/server';

const path = '/api/session';
const lifetime = 12 * 60 * 60;
const headers = { 'Cache-Control': 'private, no-store', Vary: 'Cookie, Origin' };

// The browser must present both its local selector and the scoped cookie.
// This route never creates or extends a database session or returns profile data.
export async function POST(request: NextRequest) {
  const host = request.headers.get('host');
  const local =
    !!host && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) && request.nextUrl.protocol === 'http:';
  const origin = (local ? 'http://' : 'https://') + host;
  if (
    !host ||
    request.headers.get('origin') !== origin ||
    request.headers.get('content-type') !== 'application/json' ||
    request.headers.get('x-aru-session') !== '1' ||
    Number(request.headers.get('content-length')) > 512
  ) {
    return new NextResponse(null, { status: 403, headers });
  }
  const body = await request.json().catch(() => null);
  if (
    typeof body?.id !== 'string' ||
    !/^[0-9a-f]{32}$/.test(body.id) ||
    !['save', 'read', 'clear'].includes(body.op)
  )
    return new NextResponse(null, { status: 400, headers });
  const name = local ? 'aru-local-session' : '__Secure-aru-session';
  const [id, token] = (request.cookies.get(name)?.value || '').split('.');
  const matches = id === body.id && /^[0-9a-f]{64}$/.test(token);
  if (body.op === 'read') return NextResponse.json({ token: matches ? token : null }, { headers });
  const save = body.op === 'save';
  if (save && (typeof body.token !== 'string' || !/^[0-9a-f]{64}$/.test(body.token)))
    return new NextResponse(null, { status: 400, headers });
  const response = new NextResponse(null, { status: 204, headers });
  if (save || matches)
    response.cookies.set(name, save ? body.id + '.' + body.token : '', {
      secure: !local,
      httpOnly: true,
      path,
      sameSite: 'strict',
      maxAge: save ? lifetime : 0,
    });
  return response;
}
