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
    # A bye, an uneven draw and a resolved slot with another winner still pending.
    first, semi = state['games'][0], state['games'][3]
    faculties.append('คณะเทคโนโลยีอุตสาหกรรม')
    first.update(a=faculties[0], b=faculties[1], status='done', points=[[1, 1], [2, 0]],
                 total=[3, 1], winner=faculties[0])
    semi.update(round='semi')
    state['games'].extend([
        dict(semi, id=5, a=faculties[3], b=faculties[4], byea=False, start='11:00', end='12:00'),
        dict(semi, id=6, a='@4', b='@5', byea=False, day=dates[2], round='final'),
    ])

    seat = dict(enabled=True, capacity=600, total=18, mine=False, enrolled=False, in_window=True,
                opens='2098-12-01T00:00:00Z', closes='2098-12-31T00:00:00Z', audience='all')

    seat['faculties']=[dict(id='faculty1', name='คณะวิทยาศาสตร์และเทคโนโลยี',cap=None,used=5)]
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
        elif method == 'match_seats':
            args = q.post_data_json
            if args.get('p_action') == 'configure':
                seat.update(args['p_data'])
            if args.get('p_action') == 'reserve':
                seat.update(mine=True, total=19)
            result = dict(seat, eligible=seat['audience']=='all')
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
                if action == 'score':
                    assert body['id'] == 5 and body['final'] and body['points'] == [[1, 0], [1, 1]]
                    state['games'][4].update(points=body['points'], total=[2, 1], status='done', winner=faculties[3])
                result = dict(revision=state['revision'])
        route.fulfill(json=result, headers=h)

    def check_navigation():
        # A squeezed logo or overlapping role badge can leave the page width unchanged.
        original = p.viewport_size
        for width in (320, 375, 639, 640, 641, 768, 1024, 1279, 1280, 1366):
            p.set_viewport_size(dict(width=width, height=844))
            problems = p.locator('.app-header').evaluate("""header => {
                const logo = header.querySelector('.app-brand img').getBoundingClientRect();
                const title = header.querySelector('.app-brand b');
                const errors = [];
                if (header.scrollWidth > header.clientWidth + 1) errors.push('header');
                if (logo.width < 30 || Math.abs(logo.width - logo.height) > 1) errors.push('logo');
                if (title.scrollWidth > title.clientWidth + 1) errors.push('title');
                for (const el of header.querySelectorAll('button, a, nav, .app-controls')) {
                    if (!el.clientWidth) continue;
                    if (el.scrollWidth > el.clientWidth + 1) errors.push(el.innerText);
                    const box = el.getBoundingClientRect();
                    for (const svg of el.querySelectorAll('svg.lucide')) {
                        const r = svg.getBoundingClientRect();
                        if (r.width && (r.left < box.left - 1 || r.right > box.right + 1 ||
                            r.top < box.top - 1 || r.bottom > box.bottom + 1)) errors.push(svg.getAttribute('class'));
                    }
                }
                return errors;
            }""")
            assert not problems, (role, width, problems)
            if role == 'STAFF' and width <= 640:
                assert p.locator('.staff-workspace .ep-scan-actions').evaluate("""row => {
                    const ready = row.closest('.field-station').querySelector('.field-ready');
                    return row.getBoundingClientRect().top >= ready.getBoundingClientRect().bottom &&
                        row.clientWidth === ready.clientWidth && row.scrollWidth <= row.clientWidth + 1;
                }"""), (role, width)
        p.set_viewport_size(original)

    def login(r):
        nonlocal role, account
        role = r
        account = dict(id='demo', role=role, student_id='demo-user-1234567890',
                       full_name='นักศึกษาทดสอบ ชื่อและนามสกุลยาว')
        p.evaluate("""u=>{sessionStorage.setItem('aru-user-v1',JSON.stringify(u));
                      sessionStorage.setItem('aru-session-token','only-test');}""",account)
        p.reload(wait_until='domcontentloaded')
        p.locator('.student-mobile-nav, .cs-bar, .staff-workspace, .aru-rail').first.wait_for(state='attached')
        p.wait_for_timeout(400)
        check_navigation()

    def button(name):
        return p.locator('.cs-box').last.get_by_role('button', name=name, exact=True)

    def clean():
        bad = p.evaluate("""()=>Array.from(document.querySelectorAll(
            'dialog[open],.cs-card,.cs-tools,.cs-check,.cs-body,.cs-bar,.cs-form,.cs-controls,.cs-calendar,'+
            '.cs-manage button,.cs-tabs button,.cs-zoom,.cs-title,.cs-legend,.cs-bracket,.cs-node .cs-row'
        )).filter(e=>e.scrollWidth>e.clientWidth+1 || e.scrollHeight>e.clientHeight+1 && e.matches('.cs-node'))
        .map(e=>e.className)""")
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
    p.locator('.cs-bracket').wait_for()
    assert p.locator('.cs-advanced path').count() == 1
    assert p.locator('.cs-waiting path').count() == 2
    assert p.locator('.cs-node').count() == 4
    semis = p.locator('.cs-node').filter(has_text='รอบรองชนะเลิศ')
    assert semis.nth(0).bounding_box()['x'] == semis.nth(1).bounding_box()['x']
    assert faculties[0] in p.locator('.cs-node').filter(has_text='ชนะคู่ M01').inner_text()
    assert 'รอผู้ชนะคู่ M04' in p.locator('.cs-final').inner_text()
    button('พอดีจอ').click()
    assert p.locator('.cs-viewport').evaluate('e=>e.scrollWidth<=e.clientWidth+1')
    button('ขนาดจริง').click()
    assert p.locator('.cs-viewport').evaluate('e=>e.scrollWidth>e.clientWidth')
    p.locator('.cs-final').click()
    p.locator('dialog').last.get_by_text('จองเข้าชม · 18 / 600').wait_for()
    p.keyboard.press('Escape')
    p.locator('.cs-bracket').wait_for()
    p.locator('.cs-filter select').select_option('วอลเลย์บอลหญิง')
    assert not p.locator('.cs-node').count() and p.locator('.cs-tree .cs-card').count() == 1
    p.locator('.cs-filter select').select_option('ฟุตบอลชาย')
    button('เลือก').click()
    p.locator('.cs-final input').check()
    assert button('ลบ (1)').is_enabled()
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
        button('สายแข่งขัน').click()
        p.locator('.cs-final').wait_for()
        assert not button('เลือก').count()
        button('รายวัน').click()
        p.locator('.cs-card').nth(1).click()
        if r == 'STUDENT':
            button('จองเข้าชมคู่นี้').click()
            button('ยกเลิกที่นั่ง').wait_for()
            assert seat['mine'] and not seat['enrolled']
            assert 'ไม่ให้ชั่วโมงหรือ Passcode' in p.locator('.aru-seats').inner_text()
            clean()
            seat.update(mine=False, audience='confirmed')
        else:
            assert not p.locator('.cs-box .cs-main').count()
    login('ADMIN')
    p.set_viewport_size({'width':390,'height':860})
    p.locator('.aru-rail select').select_option('events')
    p.get_by_role('button',name='หลายวันและกีฬา',exact=True).click()
    p.locator('.meet-title').click()
    p.locator('.meet .aru-tabs').get_by_role('button',name='ตารางแข่ง').click()
    p.locator('.cs-config').click()
    p.locator('.cs-manage').wait_for()
    for w in [320, 375, 390, 420, 768, 1024, 1366, 1536, 1920]:
        p.set_viewport_size(dict(width=w, height=900))
        p.wait_for_function("""() => {
            const row = document.querySelector('.cs-dates');
            const {left, right} = row.getBoundingClientRect();
            return Array.from(row.children).every(btn => {
                const r = btn.getBoundingClientRect();
                return (r.left >= left - 1 && r.right <= right + 1) || r.left >= right - 1 || r.right <= left + 1;
            });
        }""")
        clean()
        assert p.locator('.cs-wide').bounding_box()['width'] >= min(w * .90, 1600), w
    button('ขยายเต็มจอ').click()
    assert p.locator('.cs-wide').bounding_box()['width'] == 1920
    button('คืนขนาดหน้าต่าง').click()
    button('วันถัดไป').click()
    assert p.locator('.cs-cards .cs-card').count() == 2
    button('วันก่อนหน้า').click()
    button('สายแข่งขัน').click()
    p.locator('.cs-bracket').wait_for()
    for w in [1536, 1366, 1024, 768, 430, 390, 320]:
        p.set_viewport_size(dict(width=w, height=900))
        clean()
    p.set_viewport_size(dict(width=1280, height=540))
    button('พอดีจอ').click()
    p.wait_for_function("""() => {
        const el = document.querySelector('.cs-viewport');
        return el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1 &&
            el.getBoundingClientRect().bottom <= innerHeight;
    }""")
    p.set_viewport_size(dict(width=320, height=900))
    button('ขนาดจริง').click()
    p.locator('.cs-final').click()
    p.locator('.aru-seats form').wait_for()
    audience = p.locator('.aru-seats select')
    assert audience.input_value()=='confirmed'
    p.locator('.fixture-caps summary').click()
    p.locator('.fixture-caps input').fill('25')
    for policy in ['waitlist','attended','all','confirmed']:
        audience.select_option(policy)
        button('บันทึกการจอง').click()
        p.get_by_text('บันทึกที่นั่งแล้ว',exact=True).wait_for()
        assert seat['audience']==policy
        assert seat['faculty_caps']=={'faculty1':25}
    for width in [320,390,768,1366]:
        p.set_viewport_size(dict(width=width, height=800))
        clean()
    p.set_viewport_size(dict(width=390, height=860))
    clean()
    button('แก้ไขการแข่งขัน').click()
    for w in [320, 768, 1366]:
        p.set_viewport_size(dict(width=w, height=800))
        clean()
    button('ปิด').click()
    semis.nth(1).click()
    button('บันทึกผลรายครึ่ง').click()
    for field, value in zip(p.locator('.cs-form table input').all(), [1, 0, 1, 1]):
        field.fill(str(value))
    button('ยืนยันจบเกม').click()
    p.locator('.cs-final').get_by_text('ชนะคู่ M05', exact=True).wait_for()
    assert faculties[3] in p.locator('.cs-final').inner_text()
    assert p.locator('.cs-advanced path').count() == 2
    assert p.locator('.cs-waiting path').count() == 1
    p.locator('.cs-manage [role=switch]').click()
    button('ยืนยันซ่อนตารางแข่ง').click()
    p.locator('.cs-manage [aria-checked=false]').wait_for()
    login('STUDENT')
    assert not p.locator('.cs-entry').count()
    assert not errors, errors
    print('PASS all roles, responsive dialogs, dates, bracket, zoom, multi-select, cancel, restore, visibility')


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
