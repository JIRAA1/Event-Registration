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
                 title='กีฬาภายใน/มหาวิทยาลัย', competition=True, max_days=16, daily_feedback=False)
    states = ['BOOKED', 'IN', 'DONE', 'WAIT', 'PENDING', 'CANCEL']
    failure = False
    quota = dict(catalog=[dict(id='f', name='คณะทดสอบ', majors=[
        dict(name='ภาษาไทย', aliases=['การศึกษา (วิชาเอกภาษาไทย)', 'ภาษาไทย (4 ปี)'])
    ])], rules=[])
    changes = []
    bookings = []
    day_changes=[]
    help_forms=[]
    if '--readiness' in sys.argv:
        for d in days:
            d.update(closes='2099-01-02',require_fixture=True,opens='2098-12-01')
        days[0]['closed']=True
    previews=[]
    policy=dict(passcode_years=[2,3,4,5,6,7,8], revision=3,registered_count=3,capacity=800,
                allow_overflow=False, onsite_overflow=False, reopen_when_available=True)
    general=[dict(id=EVENT,title='ปฐมนิเทศนักศึกษาใหม่',activity_hours=4,location='หอประชุม',
                  status='ACTIVE',redirect_url_year1='',scan_mode='CHECKIN')] if '--years' in sys.argv else []
    trash = [dict(id=str(n), title='กิจกรรมทดสอบ', deleted='2098-12-0%dT10:00:00Z' % n)
             for n in range(1, 5)] if '--trash' in sys.argv else []
    purged = []
    browser_policy = dict(required=True, fail=False, reads=0, writes=[])

    def intercept(route):
        q = route.request
        if q.method == 'GET' and (q.url == ORIGIN+'/' or q.url in (ORIGIN+'/meet/'+EVENT, ORIGIN+'/register/'+EVENT, ORIGIN+'/kiosk') or q.url.startswith(ORIGIN+'/_next/static/')):
            return route.continue_()
        if '/rest/v1/rpc/' not in q.url:
            return route.abort()
        h = {'access-control-allow-origin': '*', 'access-control-allow-headers': '*',
             'access-control-allow-methods': 'POST,GET,OPTIONS'}
        if q.method == 'OPTIONS':
            return route.fulfill(status=200, headers=h)
        method = q.url.split('/')[-1]
        result = {}
        if method=='browser_required':
            browser_policy['reads'] += 1
            if browser_policy['fail']:
                return route.fulfill(status=503, headers=h, json=dict(message='offline'))
            result=browser_policy['required']
        elif method=='admin_set_browser_required':
            args=q.post_data_json
            assert args['p_token']=='only-test'
            browser_policy['writes'].append(args['p_required'])
            result=browser_policy['required']=args['p_required']
        elif method=='ops_ping':
            result=True
        elif method == 'student_online_count':
            result=128
        elif method == 'load_workspace':
            result = dict(success=True, user=account, users=[account], events=general, registrations=[], passcodes=[])
        elif method == 'heartbeat_session':
            result = dict(success=True)
        elif method in ('competition_schedule', 'student_open_events', 'ops_history'):
            result = []
        elif method=='admin_passcode_defaults':
            result=dict(academic_year=2569,enrollment_years=None)
        elif method=='admin_event_policy':
            args=q.post_data_json
            if args.get('p_settings'):
                previews.append(args)
                if args.get('p_confirm'):
                    policy.update(args['p_settings'])
            result=dict(affected_count=2,preserved_codes=1,registered_count=3) if args.get('p_settings') and not args.get('p_confirm') else policy
        elif method in ['ops_monitor','passcode_round_info','admin_event_dashboard']:
            result=None
            return route.fulfill(body='null',content_type='application/json',headers=h)
        elif method=='admin_passcode_round':
            result=dict(closed_at=None,available_count=0,candidates=[])
        elif method=='admin_system_presence':
            result=dict(students=3,staff=1,admins=1)
        elif method=='meet_registration_info':
            result=dict(event,role='STUDENT',time=NOW)
        elif method=='meet_api':
            action = q.post_data_json['p_action']
            if action=='fixture_overlap':
                v=q.post_data_json['p']
                days[int(v['day'])-1]['allow_fixture_overlap']=v['allow']
                result=dict(ok=True)
            elif action=='require_fixture':
                v = q.post_data_json['p']
                days[int(v['day'])-1]['require_fixture']=v['required']
                result=dict(ok=True)
            elif action=='book':
                bookings.append(q.post_data_json['p']['rows'])
                result=dict(ok=True)
            elif action=='year_policy':
                args=q.post_data_json['p']
                previews.append(args)
                result=dict(changed=3,preserved=1,issued=1,days=16,revision='sample')
            elif action in ('quota_set', 'quota_view'):
                if action == 'quota_set':
                    v = q.post_data_json['p']
                    changes.append(v)
                    for target in v['before']:
                        quota['rules'] = [r for r in quota['rules'] if r['did'] != target]
                        if v['cap'] is not None:
                            quota['rules'].append(dict(faculty_id='f', faculty='คณะทดสอบ', program=v['program'],
                                did=target, cap=v['cap'], used=3))
                result = quota
            elif action == 'report':
                result = dict(entries=[record(n, s, i) for n in [1, 2] for i, s in enumerate(states)],
                              scanners=[], log=[], codes=[], feedback=[])
            else:
                result = dict(events=[event], time=NOW, trash=trash)
        elif method=='admin_day_controls':
            day_changes.append(q.post_data_json)
            result=len(day_changes[-1]['p_days'])
        elif method=='field_center':
            args=q.post_data_json
            action=args['p_action']
            if action=='health':
                result=dict(measured=NOW,cpu=97,ram=42,disk=20,latency=12,backup=NOW,restored=NOW)
            if action=='inbox':
                result=[dict(id='t1',created=NOW,student_id='mock',full_name='Test',note='เข้าไม่ได้',title='กีฬาสี')]
            if action=='student':
                result=dict(now=NOW,alerts=[dict(at=NOW,title='กีฬาสี',info='ยกเลิกการแข่งขัน M2')],
                    games=[dict(day='2099-01-01',event='กีฬาสี',sport='ฟุตบอล',id=3,a='A',b='B',start='09:00',end='11:00',venue='สนาม')],
                    days=[dict(day='2099-01-01',event='กีฬาสี',id='1',state='IN',venue='สนาม',remind=15,
                               starts='2099-01-01T08:00:00+07:00',ends='2099-01-01T10:40:00+07:00')])
            if action=='help':
                help_forms.append(args['p'])
                result=True
            if action=='exceptions':
                result=dict(rows=[dict(id='sample1',name='Demo',day='2099-01-02',issue='รอ Passcode')],duplicates=0)
        elif method=='admin_meet_readiness':
            fixture=dict(id=1,sport='ฟุตบอล',start='12:00',end='13:00',a='A',b='B',audience='all',
                         capacity=20,total=2,held=False,limits=[],until='2099-01-02')
            fixture['from']='2098-12-01'
            result=dict(time=NOW,catalog=quota['catalog'],
                rules=[dict(did='4',faculty_id='f',program='ภาษาไทย',cap=1,used=1,faculty='คณะทดสอบ')],
                days=[dict(id=d['id'],assigned=0 if i==1 else 1,need=4,free=2 if i==1 else 5,
                           games=[] if i==1 else [fixture]) for i,d in enumerate(days)])
        elif method == 'meet_empty_trash':
            args = q.post_data_json
            rows = args['p_items']
            if args['p_confirm'] is None:
                result = [dict(r, days=16, entries=10, codes=99, issued=3, fixtures=3, feedback=1) for r in rows]
            else:
                assert args['p_confirm'] == 'ลบถาวร ' + str(len(rows))
                for r in rows:
                    assert r['entries'] == 10
                    trash.remove(next(item for item in trash if item['id'] == r['id']))
                    purged.append(r['id'])
                result = dict(removed=len(rows))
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
    p.locator('select[aria-label="เมนูผู้ดูแลระบบ"]').select_option('events')
    def check_width(label):
        for width in [320,390,768,1366]:
            p.set_viewport_size({'width':width,'height':920})
            p.wait_for_timeout(180)
            if '--shots' in sys.argv and width in (390,1366):
                p.screenshot(path=f'tmp/ui063/{label}-{width}.png')
            assert p.evaluate('document.documentElement.scrollWidth<=innerWidth'),(label,width)
    if '--center' in sys.argv:
        p.locator('select[aria-label="เมนูผู้ดูแลระบบ"]').select_option('dashboard')
        p.get_by_text('CPU 97%',exact=True).wait_for()
        p.get_by_text('โหลดสูงหรือ API ตอบช้า',exact=False).wait_for()
        p.get_by_text('นักศึกษาแจ้งปัญหา',exact=False).click()
        p.get_by_text('เข้าไม่ได้',exact=True).wait_for()
        check_width('health')
        p.locator('.aru-rail').get_by_role('button',name='กิจกรรม',exact=True).click()
        p.get_by_role('button',name='หลายวันและกีฬา',exact=True).click()
        p.locator('.meet-title').first.click()
        p.get_by_role('button',name='ตั้งค่าหลายวัน',exact=True).click()
        p.get_by_text('เลือกทุกวันที่แก้ไขได้',exact=True).click()
        p.locator('[name=match_limit]').fill('3')
        p.locator('[name=allow_cancel]').select_option('no')
        check_width('batch')
        p.get_by_role('button',name='ตรวจสอบและบันทึก 15 วัน').click()
        p.locator('dialog[open]').get_by_role('button',name='บันทึก',exact=True).click()
        p.get_by_text('บันทึกแล้ว 15 วัน',exact=True).wait_for()
        assert day_changes[0]['p_changes']==dict(match_limit=3,allow_cancel=False)
        p.get_by_role('button',name='หน้างาน',exact=True).click()
        p.get_by_role('button',name='รายการตกหล่น',exact=True).click()
        p.get_by_text('sample1',exact=False).first.wait_for()
        account.update(role='STUDENT')
        p.evaluate("u=>sessionStorage.setItem('aru-user-v1',JSON.stringify(u))",account)
        p.reload()
        p.get_by_text('ยกเลิกการแข่งขัน M2',exact=False).wait_for()
        p.get_by_text('เหลือ 10 นาที',exact=False).wait_for()
        check_width('today')
        p.get_by_text('แจ้งปัญหาให้สตาฟ',exact=True).click()
        p.get_by_role('button',name='ระบุปัญหา').click()
        p.locator('dialog[open]').get_by_role('textbox').fill('test field')
        p.locator('dialog[open]').get_by_role('button',name='ส่งให้สตาฟ').click()
        p.get_by_text('ส่งให้สตาฟตรวจสอบแล้ว',exact=True).wait_for()
        assert help_forms==[dict(day='1',note='test field')] and not errors,(help_forms,errors)
        print('PASS dashboard, alerts, help, bulk edits, exceptions, student agenda and reminders')
        return
    if '--browser' in sys.argv:
        assert browser_policy['reads']==0
        p.locator('select[aria-label="เมนูผู้ดูแลระบบ"]').select_option('settings')
        p.get_by_role('button',name='ความปลอดภัย',exact=True).click()
        switch=p.get_by_role('switch',name='บังคับใช้ Chrome หรือ Safari')
        switch.wait_for()
        assert switch.get_attribute('aria-checked')=='true'
        check_width('browser')
        switch.click()
        p.locator('dialog[open]').get_by_role('button',name='ยกเลิก',exact=True).click()
        assert not browser_policy['writes']
        for value in (False, True):
            switch.click()
            p.locator('dialog[open]').get_by_role('button',name='บันทึก',exact=True).click()
            p.locator(f'[role=switch][aria-checked="{str(value).lower()}"]').first.wait_for()
            assert switch.get_attribute('aria-checked')==str(value).lower()
        assert browser_policy['writes']==[False,True]
        p.add_init_script("Object.defineProperty(navigator,'userAgent',{value:'Mozilla/5.0 Chrome/130.0 Line/15'})")
        for path in ['/', '/meet/'+EVENT, '/register/'+EVENT, '/kiosk']:
            p.goto(ORIGIN+path)
            p.get_by_text('กรุณาเปิดด้วย Chrome หรือ Safari',exact=True).wait_for()
            assert p.locator('input[readonly]').input_value()==ORIGIN+path
        browser_policy['fail']=True
        p.goto(ORIGIN)
        retry=p.get_by_role('button',name='ลองอีกครั้ง')
        retry.wait_for()
        browser_policy.update(fail=False,required=False)
        retry.click()
        p.locator('select[aria-label="เมนูผู้ดูแลระบบ"]').wait_for(state='attached')
        p.goto(ORIGIN+'/meet/'+EVENT)
        p.locator('.ep-days button').first.wait_for()
        assert not errors,errors
        print('PASS admin browser switch, cancel, Chrome fast path, embedded browser gate, retry and multi-day signup')
        return
    if '--years' in sys.argv:
        p.locator('.aru-tabs').get_by_text('Passcode',exact=True).click()
        picker=p.locator('.aru-years')
        picker.wait_for()
        check_width('general')
        picker.get_by_text('ปี 2',exact=True).click()
        p.get_by_role('button',name='ตรวจสอบและบันทึก',exact=True).click()
        p.locator('dialog[open]').get_by_role('button',name='บันทึก',exact=True).click()
        p.get_by_text('บันทึกสิทธิ์ Passcode แล้ว').wait_for()
        assert len(previews)==2 and previews[-1]['p_settings']['passcode_years']==[3,4,5,6,7,8]
        assert previews[-1]['p_confirm'] and previews[-1]['p_settings']['capacity']==800
        p.locator('.aru-rail').get_by_role('button',name='ตั้งค่าระบบ',exact=True).click()
        p.locator('.aru-years').get_by_text('ไม่แจก',exact=True).click()
        assert 'ไม่แจก' in p.locator('.aru-years .aru-note').inner_text()
        p.locator('.aru-rail').get_by_role('button',name='กิจกรรม',exact=True).click()
    p.get_by_role('button', name='หลายวันและกีฬา', exact=True).click()
    if '--years' in sys.argv:
        p.locator('.meet-title').first.click()
        p.locator('.meet .aru-tabs').get_by_text('Passcode',exact=True).click()
        p.locator('.meet .aru-years').wait_for()
        p.locator('.aru-paper label select').first.select_option('all')
        p.locator('.aru-year-list label').first.click()
        p.locator('.aru-paper label select').last.select_option('1')
        check_width('years')
        p.get_by_role('button',name='ตรวจสอบและบันทึกสิทธิ์').click()
        p.locator('dialog[open]').get_by_role('button',name='ยืนยันบันทึก').click()
        p.get_by_text('บันทึกเรียบร้อย',exact=True).wait_for()
        assert previews[-1]['years']==[1,2] and previews[-1]['limit']==1 and previews[-1]['confirm']=='sample'
        assert not previews[-1]['day'] and 'hours' not in previews[-1]
        assert not errors,errors
        print('PASS default, ordinary and multi-day year eligibility, unchanged capacity, preview and confirmation')
        p.close()
        return
    if '--trash' in sys.argv:
        bin_ui = p.locator('.meet-trash')
        bin_ui.locator('summary').click()
        dialog = bin_ui.locator('dialog')
        confirm = dialog.get_by_role('button', name='ยืนยันลบถาวร')
        bin_ui.get_by_role('button', name='ล้างถังขยะ').click()
        dialog.wait_for()
        assert dialog.locator('li').count() == 4
        for w in [320, 375, 768, 1366]:
            p.set_viewport_size({'width': w, 'height': 812})
            p.wait_for_timeout(200)
            assert dialog.evaluate('e=>e.scrollWidth<=e.clientWidth+1'), w
        dialog.get_by_role('textbox').fill('ลบถาวร 2')
        assert confirm.is_disabled()
        dialog.get_by_role('button', name='ยกเลิก').click()
        assert not purged
        bin_ui.get_by_role('button', name='เลือก', exact=True).click()
        bin_ui.get_by_role('checkbox').nth(1).check()
        bin_ui.get_by_role('button', name='ลบถาวร (1)').click()
        dialog.get_by_role('textbox').fill('ลบถาวร 1')
        confirm.click()
        bin_ui.locator('summary').filter(has_text='(3)').wait_for()
        assert purged == ['2']
        bin_ui.get_by_role('button', name='ล้างถังขยะ').click()
        dialog.get_by_role('textbox').fill('ลบถาวร 3')
        confirm.click()
        bin_ui.wait_for(state='detached')
        assert len(purged) == 4 and not errors, errors
        assert p.locator('.meet-title').count() == 1
        print('PASS admin trash review, cancel, wrong phrase, selected only, clear all, mobile and desktop')
        p.close()
        return
    p.locator('.meet-title').first.click()
    if '--readiness' in sys.argv:
        p.locator('.meet .aru-subtabs').get_by_text('ตรวจความพร้อม',exact=True).click()
        review=p.locator('.meet-review')
        review.locator('.mr-grid article').first.wait_for()
        assert review.locator('.mr-grid article').count()==16
        assert 'อาจขาด 2 รหัส' in review.inner_text() and 'ไม่มีคู่ให้จอง' in review.inner_text()
        review.get_by_role('checkbox').check()
        assert review.locator('.mr-grid article').count()==1
        check_width('checks')
        review.get_by_text('ลองเป็นนักศึกษา',exact=True).click()
        review.get_by_label('ชั้นปี').select_option('2')
        check_width('preview')
        assert 'อยู่ในชั้นปีที่รับ Passcode' in review.inner_text()
        review.locator('.ep-days button').nth(3).click()
        assert 'โควตาสาขาเต็ม' in review.inner_text()
        review.locator('.ep-days button').nth(2).click()
        p.locator('.fp-game').first.click()
        p.locator('.fp-apply').click()
        review.get_by_text('ตรวจรายการจำลอง',exact=True).click()
        review.get_by_text('ทดลองเลือกได้',exact=False).first.wait_for()
        assert not bookings and not errors,(bookings,errors)
        print('PASS 16-day readiness, missing scanner/match/codes, preview year, quota, responsive and no bookings')
        return
    card = p.locator('.ep-roster')
    card.wait_for()
    assert '3 คน' in card.inner_text()
    select = p.locator('.ep-day-choice select')
    def panel(name):
        p.locator('.meet .aru-tabs').get_by_role('button', name=name, exact=True).click()
    for tab in ['รับสมัคร', 'ข้อมูลงาน', 'หน้างาน']:
        panel(tab)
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
    if '--quotas' in sys.argv:
        p.set_viewport_size({'width': 375, 'height': 812})
        panel('รับสมัคร')
        toggle = p.get_by_role('switch',name='บังคับเลือกคู่แข่งขัน')
        toggle.click()
        p.get_by_role('button',name='บันทึกเงื่อนไข').click()
        p.locator('.ep-game-policy [aria-checked=true]').wait_for()
        assert days[2]['require_fixture'] and not days[1].get('require_fixture')
        select.select_option('4')
        overlap=p.get_by_role('switch',name='อนุญาตให้จองเวลาซ้อนกัน')
        overlap.click()
        p.get_by_role('button',name='บันทึกเงื่อนไข').click()
        p.wait_for_function('''()=>document.querySelector('[aria-label="อนุญาตให้จองเวลาซ้อนกัน"]')?.ariaChecked==='true' ''')
        assert days[3]['allow_fixture_overlap'] and not days[2].get('allow_fixture_overlap')
        select.select_option('3')
        p.get_by_role('button', name='กำหนดโควตาคณะและสาขา').click()
        panel = p.locator('.ep-quotas')
        panel.locator('select').nth(0).select_option('f')
        panel.locator('select').nth(1).select_option('ภาษาไทย')
        assert 'ภาษาไทย (4 ปี)' in panel.inner_text()
        panel.get_by_role('spinbutton').fill('3')
        panel.get_by_role('checkbox').check()
        for width in [320, 375, 768, 1366]:
            p.set_viewport_size({'width': width, 'height': 812})
            p.wait_for_timeout(220)
            assert p.evaluate('document.documentElement.scrollWidth<=innerWidth'), width
        panel.get_by_role('button', name='บันทึกโควตา').click()
        p.get_by_role('dialog').get_by_role('button', name='บันทึกโควตา').click()
        panel.locator('.ep-quota-line').wait_for()
        assert 'เต็มแล้ว' in panel.inner_text()
        assert changes[0]['all'] and len(changes[0]['before']) == 16 and changes[0]['program'] == 'ภาษาไทย'
        panel.get_by_role('spinbutton').fill('')
        panel.get_by_role('button', name='บันทึกโควตา').click()
        p.get_by_role('dialog').get_by_role('button', name='บันทึกโควตา').click()
        panel.locator('.ep-quota-line').wait_for(state='detached')
        assert changes[1]['cap'] is None and changes[1]['before'] == {'3': 3}
        account.update(role='STUDENT', study_year=2, faculty='คณะทดสอบ', major='ภาษาไทย')
        for d in days:
            d.update(closed=False, opens='2098-12-01', closes='2099-01-01T12:30:00+07:00', waitlist=True,
                     edits='2099-01-01T12:00:00+07:00', overflow=[True, False])
        game=dict(id=7,sport='ฟุตบอล',start='12:00',end='13:00',a='คณะทดสอบ',b='ผู้ชนะ M02',
                  active=True,capacity=29,total=19,held=False,audience='confirmed')
        simultaneous=dict(game,id=8,sport='บาสเกตบอล',a='คณะมนุษยศาสตร์และสังคมศาสตร์',b='คณะวิทยาศาสตร์และเทคโนโลยี',start='12:15')
        following=dict(game,id=9,sport='วอลเลย์บอล',start='13:00',end='14:00')
        days[2]['join_fixtures']=[dict(game,id=6,quota=dict(cap=2,used=2,full=True)),game,simultaneous,following]
        days[3]['join_fixtures']=[dict(game,id=10),dict(simultaneous,id=11)]
        for n,kind in enumerate(['major','faculty']):
            days[n]['limits'] = [dict(kind=kind, cap=3, used=3, name='ภาษาไทย' if not n else 'คณะทดสอบ')]
        p.evaluate("u=>sessionStorage.setItem('aru-user-v1',JSON.stringify(u))", account)
        p.set_viewport_size({'width': 375, 'height': 812})
        p.reload()
        online=p.get_by_text('นักศึกษาออนไลน์ 128 คน',exact=True)
        online.wait_for(state='visible')
        assert online.bounding_box()['x']+online.bounding_box()['width'] <= 375
        p.locator('.student-mobile-nav').get_by_role('button',name='กิจกรรม',exact=True).click()
        p.locator('.meet-title').first.click()
        days_ui = p.locator('.ep-days button')
        for i,t in enumerate(['โควตาสาขาเต็มแล้ว','โควตาคณะเต็มแล้ว']):
            days_ui.nth(i).click()
            assert p.locator('.ep-seat').is_disabled() and t in p.locator('.ep-seat').inner_text()
            assert days_ui.nth(i).get_attribute('aria-pressed') == 'false'
        p.get_by_role('button', name='ตัวเลือก', exact=True).click()
        p.get_by_role('button', name='เลือกวันที่ว่างทั้งหมด').click()
        assert days_ui.nth(2).get_attribute('aria-pressed') == 'true'
        assert all(days_ui.nth(i).get_attribute('aria-pressed') == 'false' for i in [0,1])
        dialog = p.locator('dialog.fp-dialog')
        match = lambda number: dialog.locator('[data-match="'+str(number)+'"]')
        p.locator('.ep-save').get_by_role('button',name='เลือกคู่เข้าชม').click()
        assert not bookings
        assert match(6).is_disabled()
        match(7).click()
        assert match(8).is_disabled() and 'M7' in match(8).inner_text()
        assert not match(9).is_disabled()
        for width in (320,390,1366):
            p.set_viewport_size(dict(width=width,height=844))
            p.wait_for_timeout(150)
            assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
            assert dialog.evaluate('e=>e.scrollWidth<=e.clientWidth+1 && e.querySelector("footer").getBoundingClientRect().bottom<=innerHeight+1')
            if '--capture' in sys.argv: p.screenshot(path='tmp/ui065/match068-'+str(width)+'.png')
        p.set_viewport_size(dict(width=740,height=360))
        assert dialog.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
        p.set_viewport_size(dict(width=390,height=844))
        dialog.get_by_role('button',name='วอลเลย์บอล',exact=True).click()
        assert dialog.locator('.fp-game').count()==1
        match(9).click()
        dialog.locator('.fp-apply').click()
        p.locator('.fp-summary').nth(1).click()
        match(10).click()
        assert match(11).is_enabled()
        match(11).click()
        dialog.locator('.fp-apply').click()
        p.locator('.ep-save').get_by_role('button',name='ยืนยันการลงทะเบียน').click()
        p.locator('.ep-game-picker').wait_for(state='detached')
        assert bookings[0][0]['fixtures']==[7,9] and bookings[0][1]['fixtures']==[10,11]
        p.set_viewport_size(dict(width=375,height=812))
        p.goto(ORIGIN+'/meet/'+EVENT)
        p.locator('.ep-days button').nth(2).click()
        dialog.get_by_role('searchbox').fill('M7')
        assert dialog.locator('.fp-game').count()==1
        match(7).click()
        dialog.locator('.fp-apply').click()
        p.wait_for_timeout(280)
        if '--capture' in sys.argv: p.screenshot(path='tmp/ui065/signup068.png',full_page=True)
        p.locator('.fp-summary').first.click()
        dialog.locator('.fp-reset').click()
        dialog.get_by_role('button',name='ปิดโดยไม่บันทึก').click()
        p.locator('.ep-save').get_by_role('button',name='ยืนยันการลงทะเบียน').click()
        p.locator('.ep-game-picker').wait_for(state='detached')
        assert len(bookings)==2 and bookings[-1][0]['fixtures']==[7]
        print('PASS overlap switch, time conflicts, adjacent slots, multi-match, filter and cancel')
        print('PASS direct registration link')
        print('PASS required and optional registration fixtures, blocked faculty and mobile widths')
        print('PASS admin and student quotas, all dates, unlimited, blocked groups, select all, responsive')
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
