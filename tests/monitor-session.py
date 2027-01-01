"""Run against a local Next production build with Supabase configured to https://meet-test.invalid.
Requires Python Playwright and Chrome. All RPCs are intercepted and use synthetic records.
"""
import subprocess
import time
from urllib.request import urlopen
from urllib.error import URLError
from pathlib import Path
from playwright.sync_api import sync_playwright

ORIGIN = 'http://127.0.0.1:31853'
FIRST = 'd1b6846a-8973-46dd-9c30-161eca600111'
SECOND = '2dd59fb5-fdcb-4208-8a41-199ac1fbea22'


def test_monitor(browser):
    page = browser.new_page(service_workers='block')
    page.set_default_timeout(12000)
    page.add_init_script("window.pulses=[];Object.defineProperty(navigator,'vibrate',{value:x=>{pulses.push(x);return true}})")
    errors, waiting, monitor, heartbeat = [], [], [], []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('dialog', lambda dialog: (errors.append(dialog.type), dialog.dismiss()))
    scans = []
    sports_days, delayed = [], []
    hold = None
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
        if method == 'field_board':
            data = dict(at='2026-12-01T10:00:00Z', total=123, own=7, entered=100, remaining=77,
                        complete=23, recoverable=60, missing=2, mismatch=0, duplicates=0,
                        stations=[dict(name='station-private', point=1, total=123, rate=5)],
                        latest=[dict(name='student-private', kind='ok', reason='OK', at='2026-12-01T10:00:00Z')]*5,
                        series=list(range(86, 101)))
        if method == 'field_window':
            data = dict(at='2026-12-01T10:00:00Z', starts='2026-12-01T08:00:00Z', ends='2026-12-01T13:00:00Z')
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
            action = req.post_data_json.get('p_action')
            if student and hold == action and hold:
                delayed.append(route)
                return
            sports = [dict(id=SECOND, title='กีฬาภายในมหาวิทยาลัยราชภัฏพระนครศรีอยุธยา ประจำปีการศึกษา 2569',
                           accepting=True, max_days=16, sports=False, days=sports_days)] if student else []
            data = dict(ticket='mock-day') if action == 'qr' else dict(events=sports, time='2026-12-01T10:00:00Z')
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
    page.get_by_role('button', name='เปิดจอแสดงผล', exact=True).click()
    wall = page.locator('.field-wall[open]')
    wall.wait_for()
    assert 'จุด 1' in wall.inner_text() and 'private' not in wall.inner_text()
    assert wall.locator('circle').count() >= 15
    page.keyboard.press('Escape')
    wall.wait_for(state='hidden')
    page.locator('select').filter(has=page.locator(f'option[value="{SECOND}"]')).first.select_option(SECOND)
    page.wait_for_timeout(500)
    assert monitor == [FIRST, SECOND], monitor
    page.locator('.aru-rail').get_by_role('button', name='กิจกรรม', exact=True).click()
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
    page.get_by_role('button', name='เต็มจอ', exact=True).click()
    page.locator('.field-station[data-focus=true] .field-row').last.wait_for()
    assert page.locator('.field-row').count() == 5
    page.get_by_role('button', name='ย่อจอ', exact=True).click()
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
    page.get_by_role('button', name='ใช้โหมดมืด').click()
    page.locator('html.field-dark').wait_for(state='attached')
    page.get_by_role('button', name='เปิดเมนู', exact=True).click()
    page.locator('.field-sheet[open]').wait_for()
    page.keyboard.press('Escape')
    page.get_by_role('button', name='ขยาย QR เต็มหน้าจอ').click()
    page.locator('.qr-presentation-expanded').wait_for()
    workspace['registrations'][0].update(status='ATTENDING', checkin_at='2026-12-01T10:02:03Z')
    page.evaluate("window.dispatchEvent(new Event('pageshow'))")
    receipt = page.locator('.field-visit[open]')
    receipt.wait_for()
    assert 'เช็กอินสำเร็จ' in receipt.inner_text()
    assert page.evaluate('pulses') == [100]
    page.keyboard.press('Escape')
    print('PASS station, anonymous live board, theme, mobile menu, expanded ticket and receipt')

    # Two valid tickets on the same phone. Hold the daily RPC to test the loading frame.
    sports_days.extend(dict(
        day=f'2026-12-{i:02d}', id=str(i), sports=['ฟุตบอล'], approved=[], minutes=[0, 0],
        threshold=30, radius=100, cap=[800, 0], years=[2], hours=1, venue='สนามกีฬามหาวิทยาลัย',
        counts=[387, 0], overflow=[False, False], opens='2026-11-01', closes='2026-11-30',
        edits='2026-11-30', starts=f'2026-12-{i:02d}T08:00:00Z', ends=f'2026-12-{i:02d}T17:00:00Z'
    ) for i in range(1, 17))
    sports_days[0]['mine'] = dict(cat=1, state='BOOKED', stamp='2026-11-20', sports=[])
    restore('STUDENT', [FIRST])
    nav.get_by_text('QR', exact=True).click()
    page.locator('.qr-jump').click()
    hold = 'qr'
    page.locator('#sports-tickets').get_by_role('button', name='เปิด QR', exact=True).click()
    card = page.locator('.ep-meet-ticket')
    loading = card.locator('.ep-ticket-loading')
    loading.wait_for()
    for _ in range(50):
        if delayed:
            break
        page.wait_for_timeout(50)
    assert len(delayed) == 1
    page.wait_for_timeout(250)
    placeholder = loading.bounding_box()
    hold = None
    delayed.pop().fulfill(json=dict(ticket='mock-day'), headers=headers)
    frame = card.locator('.ep-ticket-frame')
    frame.wait_for()
    assert abs(frame.bounding_box()['height'] - placeholder['height']) < 2
    assert not loading.count()

    def check_ticket(fullscreen=False):
        page.wait_for_timeout(180)
        bounds = card.locator('canvas').bounding_box()
        width, height = page.viewport_size['width'], page.viewport_size['height']
        assert page.evaluate('document.documentElement.scrollWidth') <= width
        assert abs(bounds['width'] - bounds['height']) < 1 and bounds['width'] >= 175, bounds
        assert bounds['x'] >= 0 and bounds['x'] + bounds['width'] <= width, bounds
        top = 0 if fullscreen else page.locator('.app-header').bounding_box()['height']
        bottom = height if fullscreen else nav.bounding_box()['y']
        assert bounds['y'] >= top and bounds['y'] + bounds['height'] <= bottom, (bounds, top, bottom)
        button = card.locator('.qr-resize').bounding_box()
        assert button['x'] >= 0 and button['x'] + button['width'] <= width, button
        if fullscreen:
            modal = card.locator('dialog:modal').bounding_box()
            assert modal['width'] == width and modal['height'] == height, modal

    check_ticket()
    live_canvas = card.locator('canvas').element_handle()
    card.locator('.qr-resize').click()
    for width, height in [(320, 568), (568, 320), (390, 844), (768, 1024)]:
        page.set_viewport_size(dict(width=width, height=height))
        check_ticket(True)
    page.keyboard.press('Escape')
    for width, height in [(768, 1024), (430, 932), (375, 812), (320, 568)]:
        page.set_viewport_size(dict(width=width, height=height))
        check_ticket()
    assert live_canvas.evaluate('canvas => canvas.isConnected')
    nav.get_by_text('กิจกรรม', exact=True).click()
    page.locator('.aru-tabs').get_by_text('ลงทะเบียนแล้ว',exact=True).click()
    page.locator('.meet-title').first.click()
    save = page.locator('.ep-picker .ep-save')
    save.wait_for()
    seats = page.locator('.ep-picker .ep-seat')
    assert seats.count() == 1 and 'ผู้เข้าร่วม' in seats.inner_text() and '800' in seats.inner_text()
    assert not page.locator('.ep-roles, .ep-games').count()
    assert save.evaluate("e => getComputedStyle(e).position") == 'static'
    assert page.evaluate('document.documentElement.scrollWidth') == 320
    print('PASS sports ticket loading, rotation, full-screen return, mobile calendar and QR clearance')
    assert page.evaluate('pulses') == []
    sports_days[0]['mine'].update(state='IN',arrived='2026-12-01T10:00:00Z')
    page.evaluate("window.dispatchEvent(new Event('field-meet-update'))")
    receipt.wait_for()
    page.keyboard.press('Escape')
    page.evaluate("window.dispatchEvent(new Event('field-meet-update'))")
    page.wait_for_timeout(250)
    assert page.evaluate('pulses') == [100]
    sports_days[0]['mine'].update(state='DONE',finished='2026-12-01T10:01:00Z',code='TEST-ONLY')
    page.evaluate("window.dispatchEvent(new Event('online'))")
    receipt.wait_for()
    assert 'TEST-ONLY' in receipt.inner_text() and page.evaluate('pulses') == [100,[100,60,100]]
    page.keyboard.press('Escape')
    print('PASS confirmed visits, no duplicate vibrations, reconnect and code')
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
        for _ in range(50):
            if server.poll() is not None:
                raise RuntimeError('Test server stopped before startup')
            try:
                with urlopen(ORIGIN, timeout=2) as response:
                    if response.status == 200:
                        break
            except (URLError, TimeoutError):
                time.sleep(0.2)
        else:
            raise RuntimeError('Test server did not become ready')
        with sync_playwright() as pw:
            test_monitor(pw.chromium.launch(channel='chrome'))
    finally:
        server.terminate()
        server.wait(timeout=10)
