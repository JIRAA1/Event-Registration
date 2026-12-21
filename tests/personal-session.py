"""Local Next build with NEXT_PUBLIC_SUPABASE_URL=https://meet-test.invalid and mock data."""
import subprocess
import time
from pathlib import Path
from playwright.sync_api import sync_playwright

origin = 'http://127.0.0.1:31867'
token = 'a' * 64
account = dict(id='demo', student_id='admin001', role='ADMIN', full_name='Demo Admin',
               faculty='', major='', phone='', enrollment_year=0, study_year=0, class_group='')
workspace = dict(user=account, success=True, users=[account], events=[], registrations=[], passcodes=[])


def test(browser):
    context = browser.new_context(service_workers='block')
    state = {'active': True, 'logins': 0, 'offline': False}
    errors = []

    def mock(route):
        q = route.request
        if q.url.startswith(origin + '/'):
            return route.continue_()
        if not q.url.startswith('https://meet-test.invalid/'):
            return route.abort()
        headers = {'access-control-allow-origin': '*', 'access-control-allow-headers': '*',
                   'access-control-allow-methods': 'POST,GET,OPTIONS'}
        if q.method == 'OPTIONS':
            return route.fulfill(headers=headers, status=200)
        result = {}
        if q.url.endswith('login_workspace'):
            state['logins'] += 1
            result = dict(success=True, user=account, workspace=workspace, session_token=token)
        elif q.url.endswith('load_workspace'):
            assert q.post_data_json['p_session_token'] == token
            if state['offline']:
                return route.fulfill(headers=headers, json=dict(message='offline'), status=503)
            result = workspace if state['active'] else dict(success=False)
        elif q.url.endswith(('logout_event_session', 'heartbeat_session')):
            result = dict(success=True)
        elif q.url.endswith('ops_ping'):
            result = True
        route.fulfill(headers=headers, json=result)

    def visit():
        page = context.new_page()
        page.set_default_timeout(12000)
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(origin)
        return page

    def login(page, remember=True):
        page.fill('#login-id', 'admin001')
        page.fill('#login-password', 'test-only')
        page.locator('input[name="remember"]').set_checked(remember)
        page.locator('#login-card .login-action').click()
        page.locator('.admin-workspace').wait_for()
        assert not page.evaluate('(t)=>JSON.stringify(localStorage).includes(t)', token)

    context.route('**/*', mock)
    context.route_web_socket('**/*', lambda ws: None)
    p = visit()
    login(p)
    cookie = next(c for c in context.cookies() if c['path'] == '/api/session')
    assert cookie['httpOnly'] and cookie['sameSite'] == 'Strict'
    assert token not in p.evaluate('document.cookie')
    assert p.evaluate("""async()=> (await fetch('/api/session',{method:'POST',body:'{}'})).status""") == 403
    p.close()
    p = visit()
    p.locator('.admin-workspace').wait_for()
    assert state['logins'] == 1
    p.close()
    state['offline'] = True
    p = visit()
    p.get_by_text('ลองอีกครั้ง', exact=True).wait_for()
    state['offline'] = False
    p.get_by_text('ลองอีกครั้ง', exact=True).click()
    p.locator('.admin-workspace').wait_for()
    p.get_by_role('button', name='ออกจากระบบ', exact=True).first.click()
    p.locator('#login-id').wait_for()
    p.close()
    p = visit()
    p.locator('#login-id').wait_for()
    login(p, False)
    p.close()
    p = visit()
    p.locator('#login-id').wait_for()
    assert not p.locator('input[name="remember"]').is_checked()
    login(p)
    p.close()
    state['active'] = False
    p = visit()
    p.get_by_text('เซสชันหมดอายุ', exact=False).wait_for()
    assert not p.locator('.admin-workspace').count()
    assert not p.evaluate("localStorage.getItem('aru-resume-v1')")
    assert not errors, errors
    context.close()
    print('PASS reopen tab, temporary outage, logout, shared browser, expired session')


if __name__ == '__main__':
    server = subprocess.Popen(['node', 'node_modules/next/dist/bin/next', 'start',
                               '-H', '127.0.0.1', '-p', '31867'], cwd=Path(__file__).resolve().parents[1],
                              stdout=subprocess.DEVNULL)
    try:
        time.sleep(2)
        with sync_playwright() as pw:
            test(pw.chromium.launch(channel='chrome'))
    finally:
        server.terminate()
