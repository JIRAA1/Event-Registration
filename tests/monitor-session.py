"""Run against a local Next production build with Supabase configured to https://meet-test.invalid.
Requires Python Playwright and Chrome. All RPCs are intercepted and use synthetic records.
"""
import subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright

ORIGIN = 'http://127.0.0.1:31853'
FIRST = 'd1b6846a-8973-46dd-9c30-161eca600111'
SECOND = '2dd59fb5-fdcb-4208-8a41-199ac1fbea22'


def test_monitor(browser):
    page = browser.new_page(service_workers='block')
    page.set_default_timeout(8000)
    errors, waiting, monitor, heartbeat = [], [], [], []
    page.on('pageerror', lambda e: errors.append(str(e)))
    workspace = {}
    headers = {'access-control-allow-origin': '*', 'access-control-allow-headers': '*',
               'access-control-allow-methods': 'POST,GET,OPTIONS'}

    def intercept(route):
        req = route.request
        if req.url.startswith(ORIGIN + '/') and req.method == 'GET' and '/rest/v1/' not in req.url:
            return route.continue_()
        if '/rest/v1/rpc/' not in req.url:
            return route.abort()
        if req.method == 'OPTIONS':
            return route.fulfill(status=200, headers=headers)
        method = req.url.split('/')[-1]
        data = {}
        if method == 'load_workspace':
            if workspace:
                return route.fulfill(json=workspace, headers=headers)
            waiting.append(route)
            return
        if method == 'ops_monitor':
            monitor.append(req.post_data_json['p_event'])
            data = dict(at='2026-12-01', attendance=dict(total=0, entered=0, active=0, done=0, absent=0, missed=0),
                        codes=0, reserve=0, returned=0, pending=0, alerts=[], audit=[], notes=[],
                        feedback=dict(total=0, scores=[], average=None))
        if method == 'heartbeat_session':
            heartbeat.append(req.post_data_json['p_active_event_id'])
            data = dict(success=True)
        if method == 'ops_ping':
            data = True
        if method == 'meet_api':
            data = dict(events=[], time='2026-12-01')
        route.fulfill(json=data, headers=headers)

    def restore(role, ids, status=200, retry=False, expired=False):
        print('Restore',role,len(ids),status,flush=True)
        workspace.clear()
        monitor.clear()
        heartbeat.clear()
        account = dict(id='test', role=role, student_id='mock', full_name='Test User')
        if retry:
            page.get_by_role('button', name='ลองอีกครั้ง', exact=True).click()
        else:
            page.evaluate("""u => {
                sessionStorage.setItem('aru-user-v1', JSON.stringify(u));
                sessionStorage.setItem('aru-session-token', 'mock-only');
                localStorage.removeItem('aru-event-demo-v1');
            }""", account)
            page.reload(wait_until='domcontentloaded')
        for _ in range(80):
            if waiting:
                break
            page.wait_for_timeout(100)
        assert waiting, 'Expected session restoration'
        page.wait_for_timeout(400)
        assert not monitor and not heartbeat, ('RPC before workspace loaded', monitor, heartbeat)
        events = [dict(id=i, title='Event '+i, location='Hall', activity_hours=1,
                       scan_mode='CHECKIN', status='ACTIVE') for i in ids]
        workspace.update(success=not expired, user=account, users=[account], events=events,
                         registrations=[], passcodes=[])
        waiting.pop(0).fulfill(json=workspace, status=status, headers=headers)
        page.wait_for_timeout(600)

    page.route_web_socket('**/*', lambda socket: None)
    page.route('**/*', intercept)
    page.goto(ORIGIN)
    page.locator('#login-id').wait_for()
    restore('ADMIN', [FIRST, SECOND])
    page.get_by_text('รายงานสรุป / PDF', exact=True).first.wait_for()
    assert monitor == [FIRST] and heartbeat == [None], (monitor, heartbeat)
    page.locator('select').filter(has=page.locator(f'option[value="{SECOND}"]')).first.select_option(SECOND)
    page.wait_for_timeout(500)
    assert monitor == [FIRST, SECOND], monitor
    restore('ADMIN', [])
    page.locator('.admin-workspace').wait_for()
    assert monitor == []
    restore('ADMIN', ['evt-aru-01'])
    assert monitor == []
    restore('CLUB', [])
    assert not monitor and heartbeat == [None], heartbeat
    restore('STAFF', [FIRST])
    assert not monitor and heartbeat == [FIRST], heartbeat
    restore('ADMIN', [], 503)
    assert not monitor and not heartbeat
    page.get_by_role('button', name='ลองอีกครั้ง', exact=True).wait_for()
    restore('ADMIN', [SECOND], retry=True)
    assert monitor == [SECOND], monitor
    restore('ADMIN', [], expired=True)
    page.locator('#login-id').wait_for()
    assert not monitor and not heartbeat
    assert not page.evaluate("sessionStorage.getItem('aru-session-token')")
    assert not errors, errors
    page.close()
    print('PASS delayed workspace, admin monitor, switching, empty and invalid IDs, club/staff heartbeat, retry')


if __name__ == '__main__':
    server = subprocess.Popen(['node', 'node_modules/next/dist/bin/next', 'start',
                               '-H', '127.0.0.1', '-p', '31853'], cwd=Path(__file__).resolve().parents[1],
                              stdout=subprocess.DEVNULL)
    try:
        with sync_playwright() as pw:
            test_monitor(pw.chromium.launch(channel='chrome'))
    finally:
        server.terminate()
        server.wait(timeout=10)
