"""Run against a local Next build. Only static pages are fetched. All RPCs use synthetic data."""
import subprocess
import time
from pathlib import Path
from urllib.request import urlopen
from playwright.sync_api import sync_playwright

ORIGIN = 'http://127.0.0.1:31886'
EVENT = 'f91ce308-c77c-4b25-b909-1420fa1f5e6f'


def run(browser):
    p = browser.new_page(service_workers='block', viewport={'width': 390, 'height': 844})
    errors, writes = [], []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.set_default_timeout(6000)
    role = 'STAFF'
    faculties = ['คณะครุศาสตร์', 'คณะวิทยาการจัดการ', 'คณะวิทยาศาสตร์และเทคโนโลยี', 'คณะมนุษยศาสตร์และสังคมศาสตร์']
    dates = [f'2099-01-{i:02d}' for i in range(1, 17)]
    state = dict(enabled=True, revision=0, days=dates, logos={}, faculties=faculties, games=[])
    for i in range(1, 5):
        state['games'].append(dict(id=i, day=dates[0 if i < 4 else 1], start='09:30', end='10:30',
                                   sport=['ฟุตบอลชาย', 'วอลเลย์บอลหญิง', 'บาสเกตบอลชาย', 'ฟุตบอลชาย'][i-1],
                                   venue='สนาม '+str(i), a=faculties[2], b=faculties[3] if i != 4 else '@1',
                                   byea=i == 4, byeb=False, round='first' if i != 4 else 'final',
                                   group='', format='sets' if i == 2 else 'half', status='planned', removed=False))

    def intercept(route):
        q = route.request
        if q.url.startswith(ORIGIN+'/') and q.method == 'GET' and '/rest/' not in q.url and '/api/' not in q.url:
            return route.continue_()
        if '/rest/v1/rpc/' not in q.url:
            return route.abort()
        h = {'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'POST,GET,OPTIONS'}
        if q.method == 'OPTIONS':
            return route.fulfill(status=200, headers=h)
        method = q.url.split('/')[-1]
        result = {}
        if method == 'load_workspace':
            result = dict(success=True, user=account, users=[account], events=[], registrations=[], passcodes=[])
        elif method == 'heartbeat_session':
            result = dict(success=True)
        elif method == 'student_open_events':
            result = []
        elif method == 'meet_api':
            result = dict(events=[], time='2099-01-01T10:00:00Z')
            if role=='ADMIN':
                if q.post_data_json['p_action']=='report':
                    result=dict(entries=[],log=[],codes=[],feedback=[],scanners=[])
                else:
                    day=dict(id='d',day=dates[0],cap=[800,0],counts=[0,0],minutes=[0,0],overflow=[False,False],
                             years=[2,3],opens='2098-12-01',closes='2098-12-31',edits='2098-12-31',hours=3,
                             threshold=30,radius=100,venue='สนาม',starts='2099-01-01T10:00:00Z',ends='2099-01-01T20:00:00Z')
                    result['events']=[dict(id=EVENT,competition=True,days=[day],title='กีฬาภายใน',published=True,max_days=1)]
        elif method == 'competition_schedule':
            params = q.post_data_json
            action, body = params['p_action'], params['p_data']
            if action == 'index':
                result = [dict(title='กีฬาภายในมหาวิทยาลัย', id=EVENT, enabled=state['enabled'],
                               published=state['enabled'], eventPublished=True, revision=state['revision'])] if state['enabled'] or role in ('ADMIN','STAFF') else []
            elif action == 'read':
                result = state
            else:
                assert role in ('STAFF','ADMIN') and body['revision'] == state['revision']
                writes.append((action, body))
                state['revision'] += 1
                if action in ('trash','restore'):
                    for game in state['games']:
                        if game['id'] in body['ids']:
                            game['removed'] = action == 'trash'
                if action == 'publish':
                    state['enabled'] = body['enabled']
                result = dict(revision=state['revision'])
        route.fulfill(json=result, headers=h)

    def login(r):
        nonlocal role, account
        role = r
        account = dict(id='demo', role=role, student_id='demo', full_name='Demo')
        p.evaluate("""u=>{sessionStorage.setItem('aru-user-v1',JSON.stringify(u));
                      sessionStorage.setItem('aru-session-token','only-test');}""",account)
        p.reload(wait_until='domcontentloaded')
        p.locator('.student-mobile-nav, .cs-bar, .staff-workspace, .aru-rail').first.wait_for(state='attached')
        p.wait_for_timeout(400)

    def button(name):
        return p.locator('.cs-box').last.get_by_role('button', name=name, exact=True)

    def clean():
        bad = p.evaluate("""()=>Array.from(document.querySelectorAll('dialog[open],.cs-card,.cs-tools,.cs-check,.cs-body,.cs-bar,.cs-form')).filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>e.className)""")
        assert not bad, bad

    account = {}
    p.route_web_socket('**/*',lambda ws:None)
    p.route('**/*',intercept)
    p.goto(ORIGIN)
    p.locator('#login-id').wait_for()
    login('STAFF')
    p.locator('.cs-config').click()
    button('เลือก').click()
    assert p.locator('.cs-danger').count()==1 and p.locator('.cs-danger').is_disabled()
    checks = p.locator('.cs-check input')
    checks.first.check()
    checks.nth(1).check()
    for w in [320,375,430,768,1366]:
        p.set_viewport_size(dict(width=w,height=800))
        clean()
    p.set_viewport_size(dict(width=390,height=844))
    button('ลบ (2)').click()
    assert 'รอจัดทีม' in p.locator('dialog.cs-box').last.inner_text()
    button('ยกเลิก').click()
    assert not writes
    button('ลบ (2)').click()
    button('ยืนยันลบ 2 คู่').click()
    button('รายการที่ลบ (2)').wait_for()
    assert writes[-1][0]=='trash' and writes[-1][1]['ids']==[1,2]
    button('รายการที่ลบ (2)').click()
    button('เลือก').click()
    button('เลือกที่แสดง').click()
    button('กู้คืน (2)').click()
    button('ยืนยันกู้คืน 2 คู่').click()
    button('กลับตาราง').click()
    button('สายแข่งขัน').click()
    button('เลือก').click()
    clean()
    assert p.locator('.cs-check').count() and writes[-1][0]=='restore'
    button('ยกเลิก').click()
    button('เพิ่มคู่แข่ง').click()
    p.locator('input[name=sport]').fill('วอลเลย์บอล')
    clean()
    button('ปิด').click()
    p.locator('dialog.cs-wide').get_by_role('button', name='ปิด',exact=True).click()
    for r in ['STUDENT','CLUB']:
        login(r)
        p.locator('.cs-entry').first.click()
        assert not p.locator('.cs-config,.cs-manage,.cs-danger').count()
        p.locator('.cs-card').nth(1).click()
        assert not p.locator('.cs-box .cs-main').count()
    login('ADMIN')
    p.set_viewport_size({'width':390,'height':860})
    p.locator('.aru-rail select').select_option('events')
    p.get_by_role('button',name='หลายวันและกีฬา',exact=True).click()
    p.locator('.meet-title').click()
    p.locator('.meet .aru-tabs').get_by_role('button',name='ตารางแข่ง').click()
    p.locator('.cs-config').click()
    p.locator('.cs-manage [role=switch]').click()
    button('ยืนยันซ่อนตารางแข่ง').click()
    p.locator('.cs-manage [aria-checked=false]').wait_for()
    login('STUDENT')
    assert not p.locator('.cs-entry').count()
    assert not errors, errors
    print('PASS all roles, phone and desktop, multi-select, single batch, cancel, restore, visibility')


if __name__ == '__main__':
    server=subprocess.Popen(['node','node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p','31886'],
                            cwd=Path(__file__).resolve().parents[1], stdout=subprocess.DEVNULL)
    try:
        for _ in range(60):
            try:
                with urlopen(ORIGIN,timeout=2) as response:
                    if response.status==200: break
            except OSError: time.sleep(.2)
        with sync_playwright() as pw:
            run(pw.chromium.launch(channel='chrome'))
    finally:
        server.terminate()
        server.wait()
