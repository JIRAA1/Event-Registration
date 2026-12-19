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
    page.on('dialog', lambda dialog: (errors.append(dialog.type), dialog.dismiss()))
    scans = []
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
        if method == 'ops_scan':
            scans.append(req.post_data_json['p_ticket'])
            data = [
                dict(success=True, new_status='ATTENDING', full_name='Test User'),
                dict(success=True, new_status='COMPLETED', full_name='Test User'),
                dict(success=False, duplicate=True, message='สแกนซ้ำแล้ว'),
                dict(success=False, message='รหัสหมดอายุ'),
            ][len(scans) - 1]
        if method == 'admin_delete_event':
            errors.append('delete_event called after cancel')
        if method == 'meet_api':
            student = workspace.get('user', {}).get('role') == 'STUDENT'
            sports = [dict(id=SECOND, title='Sports', days=[])] if student else []
            data = dict(events=sports, time='2026-12-01')
        if method == 'issue_location_qr':
            data = dict(success=True, token='demo-ticket', ttl_ms=25000, mode='CHECKIN')
        if method == 'student_open_events':
            data = []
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
        if role == 'STUDENT':
            workspace['registrations'] = [dict(event_id=FIRST, user_id='test', status='REGISTERED')]
        waiting.pop(0).fulfill(json=workspace, status=status, headers=headers)
        if status == 200 and not expired:
            for _ in range(80):
                if heartbeat:
                    break
                page.wait_for_timeout(100)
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
    page.get_by_role('button', name='กิจกรรมทั่วไป', exact=True).click()
    delete = page.get_by_role('button', name='ลบกิจกรรมนี้', exact=True)
    delete.click()
    decision = page.locator('dialog.ep-decision[open]')
    decision.wait_for()
    assert SECOND in decision.inner_text()
    page.keyboard.press('Escape')
    decision.wait_for(state='detached')
    assert delete.evaluate('e => document.activeElement === e')
    restore('ADMIN', [])
    page.locator('.admin-workspace').wait_for()
    assert monitor == []
    restore('ADMIN', ['evt-aru-01'])
    assert monitor == []
    restore('CLUB', [])
    assert not monitor and heartbeat == [None], heartbeat
    restore('STAFF', [FIRST])
    assert not monitor and heartbeat == [FIRST], heartbeat
    page.get_by_text('ทดสอบด้วยข้อมูล QR', exact=True).click()
    entry = page.get_by_placeholder('วางข้อมูล QR จากบัตรกิจกรรม')
    for i, kind in enumerate(['success', 'checkout', 'duplicate', 'error']):
        entry.fill('ARU1:' + FIRST[:-1] + str(i))
        entry.press('Enter')
        page.locator(f'.ep-scan-flash[data-result="{kind}"]').wait_for()
        page.locator(f'.ep-receipt[data-result="{kind}"]').wait_for()
    assert len(scans) == 4
    restore('ADMIN', [], 503)
    assert not monitor and not heartbeat
    page.get_by_role('button', name='ลองอีกครั้ง', exact=True).wait_for()
    restore('ADMIN', [SECOND], retry=True)
    assert monitor == [SECOND], monitor
    page.set_viewport_size(dict(width=320, height=568))
    page.emulate_media(reduced_motion='reduce')
    restore('STUDENT', [FIRST])
    nav = page.locator('.student-mobile-nav')
    nav.get_by_text('QR', exact=True).click()
    page.locator('.ep-empty-qr').wait_for()
    page.locator('.ep-ticket-frame canvas').wait_for()
    ticket = page.locator('.ep-ticket-frame').bounding_box()
    assert ticket['y'] + ticket['height'] < nav.bounding_box()['y'], ticket
    assert page.locator('.ep-ticket-frame i').first.evaluate("e => getComputedStyle(e).animationName") == 'none'
    print('PASS small phone QR clearance and reduced motion')
    restore('ADMIN', [], expired=True)
    page.locator('#login-id').wait_for()
    assert not monitor and not heartbeat
    assert not page.evaluate("sessionStorage.getItem('aru-session-token')")
    page.locator('#login-card').get_by_role('button', name='เข้าสู่ระบบ', exact=True).click()
    page.locator('.ep-field-hint').wait_for()
    assert page.locator('#login-id').evaluate('e => document.activeElement === e')
    page.fill('#login-id', 'Test User')
    page.locator('.ep-field-hint').wait_for(state='detached')
    assert not errors, errors
    page.close()
    print('PASS delayed workspace, admin monitor, switching, empty and invalid IDs, club/staff heartbeat, retry')
    print('PASS login validation, cancel and focus restoration, scan feedback')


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
