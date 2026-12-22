"""Download and read real workbooks using synthetic RPC data only (Playwright + openpyxl)."""
import io
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path
from urllib.request import urlopen

from openpyxl import load_workbook
from playwright.sync_api import sync_playwright

LIVE = '--production-assets' in sys.argv
ORIGIN = 'https://event-registration-six-amber.vercel.app' if LIVE else 'http://127.0.0.1:31887'
EVENT = 'cfba1120-319a-495b-b6d8-b7c2001967ab'
NOW = '2099-01-01T10:30:00+07:00'


def day(n):
    date = '2099-01-%02d' % n
    return dict(day=date, id=str(n), minutes=[0, 0], threshold=30, radius=100, cap=[800, 0],
                years=[2], hours=1.5, venue='สนามมหาวิทยาลัย', counts=[3 if n < 3 else 0, 0],
                overflow=[False, False], opens='2098-12-01', closes='2098-12-31', edits='2098-12-30',
                starts=date+'T08:00:00+07:00', ends=date+'T17:00:00+07:00', closed=n == 1)


def record(n, state, i, phone=False):
    base = dict(did=str(n), sid='%08d' % i, name='=1+1' if i == 2 else 'นักศึกษา ตัวอย่าง',
                faculty='คณะทดสอบ', major='ภาษาไทย', group='001', year=2, enrollment=2641,
                state=state, stamp='2098-12-17T18:05:06Z', eligible=True,
                arrived=NOW if state in ('IN', 'DONE') else None, finished=NOW if state == 'DONE' else None,
                issued=NOW if state == 'DONE' else None)
    if phone:
        base['phone'] = '0123456789'
    return base


def run(browser):
    p = browser.new_page(service_workers='block', viewport={'width': 375, 'height': 844},
                         timezone_id='America/New_York')
    p.set_default_timeout(15000)
    errors, requests = [], []
    p.on('pageerror', lambda e: errors.append(str(e)))
    account = dict(id='demo', role='ADMIN', student_id='demo', full_name='Demo')
    days = [day(n) for n in range(1, 17)]
    event = dict(id=EVENT, days=days, published=True, accepting=True,
                 title='กีฬาภายใน/มหาวิทยาลัย', max_days=16, daily_feedback=False)
    states = ['BOOKED', 'IN', 'DONE', 'WAIT', 'PENDING', 'CANCEL']
    failure = False

    def intercept(route):
        q = route.request
        if q.method == 'GET' and (q.url == ORIGIN+'/' or q.url.startswith(ORIGIN+'/_next/static/')):
            return route.continue_()
        if '/rest/v1/rpc/' not in q.url:
            return route.abort()
        h = {'access-control-allow-origin': '*', 'access-control-allow-headers': '*',
             'access-control-allow-methods': 'POST,GET,OPTIONS'}
        if q.method == 'OPTIONS':
            return route.fulfill(status=200, headers=h)
        method = q.url.split('/')[-1]
        result = {}
        if method == 'load_workspace':
            result = dict(success=True, user=account, users=[account], events=[], registrations=[], passcodes=[])
        elif method == 'heartbeat_session':
            result = dict(success=True)
        elif method in ('competition_schedule', 'student_open_events', 'ops_history'):
            result = []
        elif method == 'meet_api':
            if q.post_data_json['p_action'] == 'report':
                result = dict(entries=[record(n, s, i) for n in [1, 2] for i, s in enumerate(states)],
                              scanners=[], log=[], codes=[], feedback=[])
            else:
                result = dict(events=[event], time=NOW, trash=[])
        elif method == 'meet_daily_roster':
            args = q.post_data_json
            requests.append(args)
            if failure:
                return route.fulfill(json={'message': 'ทดสอบข้อผิดพลาด'}, headers=h, status=400)
            result = dict(id=EVENT, title=event['title'], generated=NOW, days=[])
            for d in days:
                if args['p_day'] and args['p_day'] != d['id']:
                    continue
                n = int(d['id'])
                size = 800 if '--large' in sys.argv else (3 if n < 3 else 0)
                students = [record(n, states[i % 3], i, args['p_phone']) for i in range(size)]
                result['days'].append(dict(d, students=students, cap=800, overflow=False))
        route.fulfill(json=result, headers=h)

    p.route_web_socket('**/*', lambda ws: None)
    p.route('**/*', intercept)
    p.goto(ORIGIN)
    p.locator('#login-id').wait_for()
    p.evaluate("""u=>{sessionStorage.setItem('aru-user-v1',JSON.stringify(u));
                  sessionStorage.setItem('aru-session-token','only-test');}""", account)
    p.reload()
    p.locator('select[aria-label="เมนูผู้ดูแลระบบ"]').select_option('multi')
    p.locator('.meet-title').first.click()
    card = p.locator('.ep-roster')
    card.wait_for()
    assert '3 คน' in card.inner_text()
    select = p.locator('.ep-day-choice select')
    menu = p.get_by_label('เมนูกิจกรรมหลายวัน')
    for tab in ['ลงทะเบียน', 'ภาพรวม', 'ผู้เข้าร่วม']:
        menu.select_option(tab)
        assert card.is_visible()
    select.select_option('2')
    p.locator('.meet input[placeholder="ค้นหาชื่อ / รหัส"]:visible').first.fill('nobody')
    assert '3 คน' in card.inner_text()
    for w in [320, 375, 430, 768, 1366]:
        p.set_viewport_size({'width': w, 'height': 850})
        p.wait_for_timeout(250)
        assert p.evaluate('document.documentElement.scrollWidth<=innerWidth'), w
        assert card.evaluate('e=>e.scrollWidth<=e.clientWidth'), w
    assert not requests

    def download(label, selected, phone):
        with p.expect_download(timeout=90000) as pending:
            card.get_by_role('button', name=label).click()
            card.locator('[role="alert"], [role="status"]').first.wait_for(timeout=70000)
            assert not card.get_by_role('alert').count(), card.inner_text()
        f = pending.value
        assert not f.failure(), f.failure()
        assert 'กีฬาภายใน-มหาวิทยาลัย' in f.suggested_filename
        assert requests[-1] == dict(p_token='only-test', p_event=EVENT, p_day=selected, p_phone=phone)
        return load_workbook(io.BytesIO(f.path().read_bytes()), read_only=True)

    single = download('โหลด Excel วันที่เลือก', '2', False)
    assert single.sheetnames == ['2099-01-02', 'สรุปรายวัน']
    values = list(single.active.values)
    assert 'เบอร์โทรศัพท์' not in values[0]
    item = dict(zip(values[0], values[1]))
    assert item['รหัสนักศึกษา'] == '00000000' and item['หมู่เรียน'] == '001'
    assert item['ลงทะเบียน / ได้ที่นั่งล่าสุด'] == datetime(2098, 12, 18, 1, 5, 6)
    assert item['สถานะเข้าร่วม'] == 'ลงทะเบียนแล้ว'
    assert single.active['C4'].data_type == 's' and single.active['C4'].value == '=1+1'
    assert values[3][12] == 1.5 and values[3][14] == 'ได้รับแล้ว'
    card.get_by_role('checkbox').check()
    full = download('โหลดทุกวันแยกชีต', None, True)
    assert full.sheetnames == ['สรุปรายวัน'] + [x['day'] for x in days]
    assert full.worksheets[1]['I2'].value == '0123456789'
    assert full.worksheets[1]['K2'].value == 'ไม่มาร่วมงาน'
    assert full.worksheets[1]['K3'].value == 'ไม่สแกนออก'
    if '--large' in sys.argv:
        assert full.active['E17'].value == 800 and full.worksheets[-1]['B801'].value == '00000799'
    else:
        assert len(values) == 4 and full.active['E2'].value == 3 and full.active['E4'].value == 0
        assert len(list(full.worksheets[3].values)) == 1
        assert '6 รายการ · 3 คนไม่ซ้ำ' in card.inner_text()
    select.select_option('3')
    assert not card.get_by_role('checkbox').is_checked()
    failure = True
    card.get_by_role('button', name='โหลด Excel วันที่เลือก').click()
    card.get_by_role('alert').wait_for()
    assert card.get_by_role('button', name='โหลด Excel วันที่เลือก').is_enabled()
    assert not errors, errors
    p.close()
    print('PASS daily XLSX, 16 dates, filters, leading zeros, Bangkok, optional phone, error recovery, layout')


if __name__ == '__main__':
    server = None
    try:
        if not LIVE:
            server = subprocess.Popen(['node', 'node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1',
                                       '-p', '31887'], cwd=Path(__file__).resolve().parents[1], stdout=subprocess.DEVNULL)
            for _ in range(50):
                try:
                    with urlopen(ORIGIN, timeout=2) as response:
                        if response.status == 200:
                            break
                except OSError:
                    time.sleep(.2)
        with sync_playwright() as pw:
            run(pw.chromium.launch(channel='chrome'))
    finally:
        if server:
            server.terminate()
            server.wait()
