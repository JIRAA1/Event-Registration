// Only supply a static connection notice when navigation fails. Never store tickets,
// account pages, personal data or API requests, and never queue a scan for replay.
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (event) => {
  if (
    event.request.method !== 'GET' ||
    event.request.mode !== 'navigate' ||
    new URL(event.request.url).origin !== self.location.origin
  )
    return;
  event.respondWith(
    fetch(event.request).catch(
      () =>
        new Response(
          '<!doctype html><html lang="th"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Event Pass · ออฟไลน์</title>' +
            '<body style="font:16px system-ui;color:#203048;background:#f6f7fa;padding:12vh 6vw;text-align:center"><h1>ออฟไลน์</h1><p>เชื่อมต่ออินเทอร์เน็ตเพื่อเปิดบัตรหรือสแกน</p><p>หากเพิ่งสแกน ให้ตรวจสอบสถานะก่อนลองซ้ำ</p><a style="display:inline-block;padding:12px 22px;border-radius:14px;background:#77162b;color:white" href="">ลองอีกครั้ง</a></body></html>',
          {
            status: 503,
            headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
          },
        ),
    ),
  );
});
