"""Admin-only unfinished carrier orders, using isolated synthetic HTTP fixtures.

Run python3 tests/browser/carrier-pending.py --chromium /usr/bin/chromium.
Requires Python Playwright; never connects to Google or a production database.
"""
import argparse
import datetime
import json
import pathlib
import shutil
import socket
import subprocess
import tempfile
import time
import traceback
import urllib.error
import urllib.request

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]
FIXED_NOW = datetime.datetime(2026, 10, 5, 12, tzinfo=datetime.timezone.utc)


def start_fixture(output):
    with socket.socket() as listener:
        listener.bind(('127.0.0.1', 0))
        port = listener.getsockname()[1]
    log = (output / 'fixture.log').open('w')
    process = subprocess.Popen(['node', str(ROOT / 'tests/browser/fixture-server.mjs'),
                                str(port), '--pending-cases'], cwd=ROOT,
                               stdout=log, stderr=subprocess.STDOUT)
    base = f'http://127.0.0.1:{port}'
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise RuntimeError('Fixture exited: ' + (output / 'fixture.log').read_text())
        try:
            with urllib.request.urlopen(base + '/api/health', timeout=1):
                return process, log, base
        except (OSError, urllib.error.URLError):
            time.sleep(0.05)
    process.terminate()
    process.wait(timeout=5)
    log.close()
    raise RuntimeError('Fixture did not start within 30 seconds.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--chromium', default=shutil.which('chromium'))
    parser.add_argument('--output', type=pathlib.Path,
                        default=pathlib.Path(tempfile.gettempdir()) / 'smena-carrier-pending')
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    process, fixture_log, base = start_fixture(args.output)
    report = {'isolation': 'Real HTTP authentication, shipments and pagination; synthetic CSV and in-memory sessions.',
              'runs': [], 'checks': [], 'failures': []}

    def check(name, actual, expected=True):
        result = {'name': name, 'actual': actual, 'expected': expected, 'pass': actual == expected}
        report['checks'].append(result)
        if not result['pass']:
            report['failures'].append(result)

    def ready(page):
        page.wait_for_load_state('networkidle')
        page.wait_for_function("typeof state!=='undefined'&&!state.busy&&!!state.dashboard")

    def open_pending(page, carrier='Яндекс'):
        if page.locator('.shipments-disclosure').get_attribute('open') is None:
            page.locator('.shipments-disclosure > summary').click()
        button = page.get_by_role('button', name='Несобранные заказы: ' + carrier, exact=True)
        button.click()
        page.locator('#carrierPendingModal.open').wait_for()
        page.wait_for_function("document.querySelector('#carrierPendingStatus').textContent!=='Загрузка заказов…'")
        return button

    def close_pending(page):
        page.keyboard.press('Escape')
        page.wait_for_function("!document.querySelector('#carrierPendingModal').classList.contains('open')")

    def fit(page):
        return page.locator('.carrier-pending-dialog').evaluate(
            'e=>{const r=e.getBoundingClientRect();return r.x>=0&&r.right<=innerWidth&&r.y>=0&&r.bottom<=innerHeight}')

    try:
        with sync_playwright() as playwright:
            options = {'headless': True}
            if args.chromium:
                options['executable_path'] = args.chromium
            browser = playwright.chromium.launch(**options)
            for theme in ('light', 'dark'):
                for width in (320, 375, 1440):
                    context = browser.new_context(viewport={'width': width, 'height': 900},
                                                  timezone_id='Europe/Moscow')
                    context.add_init_script("localStorage.setItem('smenaThemeV1'," + json.dumps(theme) + ')')
                    page = context.new_page()
                    page.clock.install(time=FIXED_NOW)
                    page.set_default_timeout(7000)
                    prefix = f'{theme}-{width}'
                    errors = []
                    page.on('pageerror', lambda error, target=errors: target.append(str(error)))
                    run = {'theme': theme, 'width': width, 'pageErrors': errors}
                    report['runs'].append(run)
                    try:
                        page.goto(base + '/#collectors')
                        ready(page)
                        page.evaluate('document.fonts.ready')
                        check(prefix + ' anonymous buttons hidden', page.locator('.carrier-pending').count(), 0)
                        response = context.request.get(base + '/api/shipments/pending?carrier=yandex')
                        check(prefix + ' anonymous API protected', response.status, 401)
                        public_data = context.request.get(base + '/api/dashboard?type=today&live=true').json()
                        check(prefix + ' public payload has no private orders', 'pendingCarriers' in public_data, False)
                        baseline = page.evaluate('JSON.stringify(state.dashboard)')
                        page.locator('#settingsMenu > summary').click()
                        page.locator('#adminOpen').click()
                        page.locator('#adminPassword').fill('unused-browser-fixture')
                        page.locator('#loginBtn').click()
                        page.wait_for_function('isAdmin()')
                        check(prefix + ' authenticated API works',
                              context.request.get(base + '/api/shipments/pending?carrier=yandex').status, 200)
                        page.locator('#adminClose').click()
                        check(prefix + ' all four carrier actions present', page.locator('.carrier-pending').count(), 4)
                        open_pending(page)
                        check(prefix + ' modal fits', fit(page))
                        check(prefix + ' document no overflow', page.evaluate('document.documentElement.scrollWidth<=innerWidth'))
                        check(prefix + ' initial focus inside modal', page.evaluate("document.querySelector('#carrierPendingModal').contains(document.activeElement)"))
                        check(prefix + ' first page has fifty orders', page.locator('.carrier-pending-order').count(), 50)
                        check(prefix + ' assembled-only order absent', 'FULLY-READY' in page.locator('#carrierPendingOrders').inner_text(), False)
                        empty = page.locator('.carrier-pending-order').filter(has_text='BLOCKED-EMPTY')
                        check(prefix + ' empty status labelled', 'Статус не указан' in empty.inner_text())
                        check(prefix + ' collector shown', 'Анна Иванова' in empty.inner_text())
                        unassigned = page.locator('.carrier-pending-order').filter(has_text='UNASSIGNED')
                        check(prefix + ' missing collector labelled', 'Сборщик не назначен' in unassigned.inner_text())
                        partial = page.locator('.carrier-pending-order').filter(has_text='PARTIAL')
                        check(prefix + ' partial order one unfinished line', partial.locator('li').count(), 1)
                        check(prefix + ' partial only unfinished collector', 'Борис Петров' in partial.inner_text() and 'Анна Иванова' not in partial.inner_text())
                        escaped = page.locator('.carrier-pending-order').filter(has_text='<b>ESCAPE</b>')
                        check(prefix + ' order code escaped', escaped.locator('h3 b').count(), 0)
                        page.locator('#carrierPendingClose').focus()
                        page.keyboard.press('Shift+Tab')
                        check(prefix + ' Shift Tab wraps to last action', page.evaluate('document.activeElement.id'), 'carrierPendingNext')
                        page.keyboard.press('Tab')
                        check(prefix + ' Tab wraps to close', page.evaluate('document.activeElement.id'), 'carrierPendingClose')
                        page.screenshot(path=str(args.output / f'{prefix}.png'), full_page=True)
                        total = context.request.get(base + '/api/shipments/pending?carrier=yandex').json()['total']
                        page.locator('#carrierPendingNext').click()
                        page.wait_for_function("document.querySelector('#carrierPendingPageLabel').textContent.startsWith('51–')")
                        check(prefix + ' second page count', page.locator('.carrier-pending-order').count(), total - 50)
                        check(prefix + ' second page previous enabled', page.locator('#carrierPendingPrevious').is_enabled())
                        check(prefix + ' second page next disabled', page.locator('#carrierPendingNext').is_disabled())
                        page.locator('#carrierPendingPrevious').click()
                        page.wait_for_function("document.querySelector('#carrierPendingPageLabel').textContent.startsWith('1–50')")
                        close_pending(page)
                        check(prefix + ' close clears order data', page.locator('#carrierPendingOrders').inner_text(), '')
                        check(prefix + ' Escape restores carrier button focus', page.evaluate("document.activeElement.classList.contains('carrier-pending')"))
                        open_pending(page, 'Самовывоз')
                        check(prefix + ' ready carrier empty state', 'Все заказы собраны' in page.locator('#carrierPendingStatus').inner_text())
                        check(prefix + ' empty carrier no order cards', page.locator('.carrier-pending-order').count(), 0)
                        close_pending(page)
                        check(prefix + ' rankings and points unchanged', page.evaluate('JSON.stringify(state.dashboard)'), baseline)
                        if width == 375:
                            # A response arriving after close must never restore sensitive rows.
                            held = []
                            pattern = '**/api/shipments/pending?**'
                            page.route(pattern, lambda route: held.append(route))
                            page.get_by_role('button', name='Несобранные заказы: Яндекс', exact=True).click()
                            page.wait_for_function("document.querySelector('#carrierPendingModal').classList.contains('open')")
                            page.wait_for_timeout(50)
                            check(prefix + ' pending request held', len(held), 1)
                            close_pending(page)
                            held.pop().continue_()
                            page.wait_for_load_state('networkidle')
                            check(prefix + ' late response cannot reopen', page.locator('#carrierPendingModal').get_attribute('class'), 'modal')
                            check(prefix + ' late response cannot restore rows', page.locator('#carrierPendingOrders').inner_text(), '')
                            page.unroute(pattern)
                            # Session expiration while the dialog is open clears data and actions.
                            open_pending(page)
                            response = context.request.post(base + '/api/logout', headers={'Origin': base}, data={})
                            check(prefix + ' real server logout', response.status, 200)
                            page.evaluate("openCarrierPending('yandex')")
                            page.wait_for_function("!isAdmin()&&!document.querySelector('#carrierPendingModal').classList.contains('open')")
                            check(prefix + ' session expiration clears rows', page.locator('#carrierPendingOrders').inner_text(), '')
                            check(prefix + ' session expiration hides buttons', page.locator('.carrier-pending').count(), 0)
                        else:
                            # Normal logout from the existing admin controls clears access.
                            page.locator('#settingsMenu > summary').click()
                            page.locator('#adminOpen').click()
                            page.locator('#logoutBtn').click()
                            page.wait_for_function('!isAdmin()')
                            check(prefix + ' logout hides actions', page.locator('.carrier-pending').count(), 0)
                        check(prefix + ' logged-out API protected',
                              context.request.get(base + '/api/shipments/pending?carrier=yandex').status, 401)
                    except Exception as error:
                        check(prefix + ' browser workflow completed', repr(error), 'no error')
                        run['traceback'] = traceback.format_exc()
                        page.screenshot(path=str(args.output / f'{prefix}-failure.png'), full_page=True)
                    finally:
                        check(prefix + ' no JavaScript errors', errors, [])
                        context.close()
            browser.close()
    finally:
        (args.output / 'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2))
        process.terminate()
        process.wait(timeout=5)
        fixture_log.close()
    print(json.dumps({'checks': len(report['checks']), 'failures': len(report['failures']),
                      'output': str(args.output)}, ensure_ascii=False))
    if report['failures']:
        print(json.dumps(report['failures'], ensure_ascii=False, indent=2))
        raise SystemExit(1)


if __name__ == '__main__':
    main()
