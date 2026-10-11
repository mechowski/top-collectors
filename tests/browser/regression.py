"""Optional browser regressions: pip install playwright; playwright install chromium.

Run python tests/browser/regression.py. It starts an isolated Node fixture and never
connects to a real database or Google Sheet. --chromium /usr/bin/chromium uses an
existing system Chromium instead of the Playwright browser download.
"""
import argparse
import datetime
import hashlib
import json
import os
import pathlib
import shutil
import socket
import subprocess
import tempfile
import time
import traceback
import urllib.request
import zipfile

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]
FIXED_NOW = datetime.datetime(2026, 10, 5, 12, tzinfo=datetime.timezone.utc)


def arguments():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=pathlib.Path,
                        default=pathlib.Path(tempfile.gettempdir()) / 'smena-browser-regression')
    parser.add_argument('--chromium', default=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'))
    parser.add_argument('--quick', action='store_true', help='Use 375 and 1440 px instead of all five widths.')
    return parser.parse_args()


def start_fixture(output):
    with socket.socket() as listener:
        listener.bind(('127.0.0.1', 0))
        port = listener.getsockname()[1]
    log = (output / 'fixture.log').open('w')
    process = subprocess.Popen(['node', str(ROOT / 'tests/browser/fixture-server.mjs'), str(port)],
                               cwd=ROOT, stdout=log, stderr=subprocess.STDOUT)
    base = f'http://127.0.0.1:{port}'
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        if process.poll() is not None:
            log.close()
            raise RuntimeError('Browser fixture exited: ' + (output / 'fixture.log').read_text())
        try:
            with urllib.request.urlopen(base + '/api/health', timeout=1):
                return process, log, base
        except (OSError, urllib.error.URLError):
            time.sleep(0.05)
    process.terminate()
    process.wait(timeout=5)
    log.close()
    raise RuntimeError('Browser fixture did not become ready within 30 seconds.')


def main():
    args = arguments()
    args.output.mkdir(parents=True, exist_ok=True)
    process, fixture_log, base = start_fixture(args.output)
    report = {'isolation': 'Real createApp, StaticAssets, calculate and workbook; synthetic read-only DB/CSV/calendar.',
              'fixedNow': FIXED_NOW.isoformat(), 'runs': [], 'checks': [], 'failures': []}

    def check(name, actual, expected=True):
        entry = {'name': name, 'actual': actual, 'expected': expected, 'pass': actual == expected}
        report['checks'].append(entry)
        if not entry['pass']:
            report['failures'].append(entry)

    def ready(page):
        page.wait_for_load_state('networkidle')
        page.wait_for_function("typeof state !== 'undefined' && !state.busy && !!state.dashboard")

    def focus(page):
        return page.evaluate("({id:document.activeElement.id,tag:document.activeElement.tagName,"
                             "visible:!!document.activeElement.getClientRects().length})")

    def save_report():
        (args.output / 'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2))

    def accessible_text(page, selector):
        # aria_snapshot omits descriptions; inspect Chromium's actual accessibility tree.
        session = page.context.new_cdp_session(page)
        try:
            document = session.send('DOM.getDocument')
            node = session.send('DOM.querySelector', {'nodeId': document['root']['nodeId'], 'selector': selector})
            tree = session.send('Accessibility.getPartialAXTree', {'nodeId': node['nodeId'], 'fetchRelatives': False})
            return ' '.join(str(item.get(field, {}).get('value', ''))
                            for item in tree['nodes'] for field in ('name', 'description', 'value'))
        finally:
            session.detach()

    try:
        with sync_playwright() as playwright:
            launch = {'headless': True}
            if args.chromium:
                launch['executable_path'] = args.chromium
            browser = playwright.chromium.launch(**launch)
            try:
                # Binary font integrity checks use the same router as the production site.
                font_context = browser.new_context()
                for file in sorted((ROOT / 'public/fonts').glob('*.woff2')):
                    response = font_context.request.get(base + '/fonts/' + file.name)
                    check(file.name + ' HTTP status', response.status, 200)
                    if response.status == 200:
                        check(file.name + ' MIME', response.headers.get('content-type', '').split(';')[0], 'font/woff2')
                        check(file.name + ' binary integrity', hashlib.sha256(response.body()).hexdigest(),
                              hashlib.sha256(file.read_bytes()).hexdigest())
                        check(file.name + ' conditional response',
                              font_context.request.get(base + '/fonts/' + file.name,
                                                       headers={'If-None-Match': response.headers['etag']}).status, 304)
                font_context.close()

                widths = (375, 1440) if args.quick else (320, 375, 390, 768, 1440)
                for theme in ('light', 'dark'):
                    for width in widths:
                        context = browser.new_context(viewport={'width': width, 'height': 900},
                                                      timezone_id='Europe/Moscow', accept_downloads=True)
                        context.add_init_script("localStorage.setItem('smenaThemeV1'," + json.dumps(theme) + ')')
                        page = context.new_page()
                        page.clock.install(time=FIXED_NOW)
                        page.set_default_timeout(5000)
                        prefix = f'{theme}-{width}'
                        errors = []
                        http_failures = []
                        dashboard_requests = []
                        page.on('pageerror', lambda error: errors.append(str(error)))
                        page.on('request', lambda request: dashboard_requests.append(request.url)
                                if '/api/dashboard?' in request.url else None)
                        page.on('response', lambda response: http_failures.append({'url': response.url, 'status': response.status})
                                if response.status >= 400 and not response.url.endswith('/favicon.ico') else None)
                        run = {'theme': theme, 'width': width, 'pageErrors': errors, 'httpFailures': http_failures}
                        report['runs'].append(run)
                        try:
                            page.goto(base + '/#collectors')
                            ready(page)
                            page.evaluate('document.fonts.ready')
                            check(prefix + ' Manrope loaded', page.evaluate("[...document.fonts].filter(f=>f.family==='Manrope').every(f=>f.status==='loaded')"))
                            check(prefix + ' no document overflow', page.evaluate('document.documentElement.scrollWidth<=innerWidth'))
                            check(prefix + ' breadcrumb bar removed', page.locator('.topbar,.breadcrumb').count(), 0)
                            check(prefix + ' theme control in header', page.locator('.site-header #themeToggle').count(), 1)
                            check(prefix + ' notice before shipments', page.evaluate("document.querySelector('#error').parentElement.id==='dashboardTools' && Boolean(document.querySelector('#error').compareDocumentPosition(document.querySelector('.carrier-section')) & Node.DOCUMENT_POSITION_FOLLOWING)"))
                            check(prefix + ' theme control touch size', page.locator('#themeToggle').evaluate('(el)=>el.getBoundingClientRect().width>=44 && el.getBoundingClientRect().height>=38'))
                            if width >= 1440:
                                check(prefix + ' centered content', page.locator('#collectorsView').evaluate('(el)=>{const r=el.getBoundingClientRect();return Math.abs(r.left-(innerWidth-r.right))<2 && r.width<=1360}'))
                            check(prefix + ' configured refresh', page.evaluate('refreshIntervalMs()'), 60000)
                            check(prefix + ' report counts absent from page',
                                  page.locator('.people-overall-head').first.inner_text().find('заказов'), -1)
                            # A day name differs in casing and whitespace from its month aggregate.
                            anna = page.locator('#peopleOverallToday .people-overall-row').filter(has_text='Анна Иванова')
                            anna.focus()
                            page.keyboard.press('Enter')
                            page.locator('#peopleDetailModal.open').wait_for()
                            check(prefix + ' detail focus inside', page.evaluate("document.querySelector('#peopleDetailModal').contains(document.activeElement)"))
                            expected = page.evaluate("state.dashboard.summary.month.find(x=>personKey(x.name)===personKey('Анна Иванова')).total")
                            actual = page.locator('#peopleDetailPeriods .people-detail-period').nth(2).locator('.people-detail-total b').inner_text()
                            check(prefix + ' normalized month detail', int(''.join(actual.split())), expected)
                            page.locator('#peopleDetailClose').focus()
                            page.keyboard.press('Tab')
                            check(prefix + ' detail Tab stays inside', page.evaluate("document.querySelector('#peopleDetailModal').contains(document.activeElement)"))
                            page.keyboard.press('Escape')
                            page.wait_for_function("!document.querySelector('#peopleDetailModal').classList.contains('open')")
                            check(prefix + ' detail focus restored', page.evaluate("document.activeElement.classList.contains('people-overall-row')"))
                            page.locator('#overallMonth').focus()
                            page.keyboard.press('Enter')
                            check(prefix + ' month keyboard selection', page.locator('#overallMonth').get_attribute('aria-pressed'), 'true')
                            kpi = page.locator('#overallMonth')
                            total = kpi.locator('.overall-number').inner_text()
                            snapshot = accessible_text(page, '#overallMonth')
                            check(prefix + ' KPI accessible value', ' '.join(total.split()) in ' '.join(snapshot.split()))
                            row_snapshot = page.locator('#peopleOverallMonth .people-overall-row').first.aria_snapshot()
                            check(prefix + ' employee accessible points label', 'балл' in row_snapshot.lower())
                            for category in ('main', 'wholesale', 'fbs', 'summary'):
                                tab = page.locator(f'.category-tabs [data-category="{category}"]')
                                tab.click()
                                check(prefix + ' category ' + category, tab.get_attribute('aria-pressed'), 'true')
                                if category == 'main' and width == 320:
                                    scrollport = page.locator('[data-panel="main"] [data-result-period="month"] .leaderboard')
                                    scrollport.focus()
                                    page.keyboard.press('ArrowRight')
                                    page.wait_for_timeout(180)
                                    check(prefix + ' IM keyboard horizontal scrolling', scrollport.evaluate('e=>e.scrollLeft>0'))
                                    scrollport.hover()
                                    page.mouse.wheel(260, 0)
                                    page.wait_for_timeout(250)
                                    check(prefix + ' IM points reachable', scrollport.evaluate("e=>{const r=e.getBoundingClientRect(),p=e.querySelector('.score').getBoundingClientRect();return p.x>=r.x&&p.right<=r.right}"))
                                if category == 'main':
                                    table = page.locator('[data-panel="main"] [data-result-period="month"] .leaderboard').aria_snapshot()
                                    check(prefix + ' IM accessible table headers/cells', 'columnheader "Баллы"' in table and 'cell "' in table)
                            page.locator('#searchToggle').click()
                            check(prefix + ' search focuses input', focus(page)['id'], 'employeeSearch')
                            page.locator('#employeeSearch').fill('анна')
                            check(prefix + ' search finds one', page.locator('#peopleOverallMonth .people-overall-row:visible').count(), 1)
                            page.locator('#employeeSearch').fill('несуществующийсотрудник')
                            check(prefix + ' search finds zero', page.locator('#peopleOverallMonth .people-overall-row:visible').count(), 0)
                            check(prefix + ' search preserves totals', kpi.locator('.overall-number').inner_text(), total)
                            page.locator('#searchToggle').click()
                            check(prefix + ' clearing search restores rows', page.locator('#peopleOverallMonth .people-overall-row:visible').count(), 6)
                            if width == 375:
                                held = []
                                page.route('**/api/dashboard?**', lambda route: held.append(route))
                                page.locator('#refreshNow').click()
                                page.wait_for_function('state.busy')
                                check(prefix + ' refresh loading disables button', page.locator('#refreshNow').is_disabled())
                                check(prefix + ' refresh loading status', page.locator('#syncStatus').inner_text(), 'Обновление данных…')
                                check(prefix + ' loading request held', len(held), 1)
                                for route in held:
                                    route.continue_()
                                page.unroute('**/api/dashboard?**')
                                ready(page)
                            page.locator('#overallToday').click()
                            page.locator('#reportToggle').click()
                            page.locator('#calendarOpen').click()
                            page.wait_for_function("!document.querySelector('#calendarBody button[aria-label=\"05.10.2026\"]').disabled")
                            button = page.locator('#calendarBody button[aria-label="05.10.2026"]')
                            check(prefix + ' calendar pointer hits day', button.evaluate("e=>{const r=e.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return e===hit||e.contains(hit)}"))
                            rect = page.locator('#calendarPopover').bounding_box()
                            check(prefix + ' calendar fits viewport', rect['x'] >= 0 and rect['x'] + rect['width'] <= width)
                            page.keyboard.press('Escape')
                            check(prefix + ' calendar Escape focus', focus(page)['id'], 'calendarOpen')
                            page.locator('#calendarOpen').click()
                            page.wait_for_function("!document.querySelector('#calendarBody button[aria-label=\"05.10.2026\"]').disabled")
                            try:
                                button.click(timeout=1500)
                                check(prefix + ' calendar actual pointer click', True)
                            except Exception:
                                check(prefix + ' calendar actual pointer click', False)
                                button.focus()
                                page.keyboard.press('Enter')
                            ready(page)
                            check(prefix + ' calendar selection focus', focus(page)['id'], 'reportToggle')
                            page.locator('#overallWeek').click()
                            page.wait_for_function("!state.busy && state.loadedPeriod==='week'")
                            page.locator('#overallMonth').click()
                            page.wait_for_function("!state.busy && state.loadedPeriod==='month'")
                            page.locator('#reportToggle').click()
                            page.locator('#exportScope').select_option('all' if width == 1440 else 'selected')
                            with page.expect_download() as download_info:
                                page.locator('#downloadStats').click()
                            target = args.output / f'{prefix}-report.xlsx'
                            download_info.value.save_as(target)
                            with zipfile.ZipFile(target) as workbook:
                                check(prefix + ' real XLSX download', 'xl/workbook.xml' in workbook.namelist())
                                summary = workbook.read('xl/worksheets/sheet1.xml').decode()
                                check(prefix + ' export has IM order count', 'Собрано ИМ (уникальных заказов)' in summary)
                                check(prefix + ' export has wholesale count', 'Собрано ОПТ (строк «Собран»)' in summary)
                                check(prefix + ' export has order footer', 'Всего собрано заказов' in summary)
                            page.locator('#reportToggle').click()
                            page.locator('#settingsMenu > summary').focus()
                            page.keyboard.press('Enter')
                            page.locator('#adminOpen').focus()
                            page.keyboard.press('Enter')
                            page.locator('#adminModal.open').wait_for()
                            page.wait_for_function("document.querySelector('#adminModal').contains(document.activeElement)")
                            check(prefix + ' admin focus inside', True)
                            page.locator('#loginBtn').focus()
                            page.keyboard.press('Tab')
                            check(prefix + ' admin Tab wraps', focus(page)['id'], 'adminClose')
                            page.locator('#adminClose').focus()
                            page.keyboard.press('Shift+Tab')
                            check(prefix + ' admin Shift+Tab wraps', focus(page)['id'], 'loginBtn')
                            page.keyboard.press('Escape')
                            page.wait_for_function("!document.querySelector('#adminModal').classList.contains('open')")
                            check(prefix + ' admin close restores visible focus', focus(page)['visible'] and focus(page)['tag'] != 'BODY')
                            check(prefix + ' server login copy correct',
                                  'При первом входе этот пароль сохранится' not in page.locator('#loginView').inner_text())
                            check(prefix + ' standalone title', page.title(), 'Бутылочница — соревнование сборщиков')
                            check(prefix + ' old modules removed', page.locator('#homeView,#dripsView,[data-route="home"],[data-route="drips"]').count(), 0)
                            check(prefix + ' logo loaded', page.locator('.brand-mark').evaluate('(img)=>img.complete && img.naturalWidth>0'))
                            for old_route in ['home', 'drips']:
                                page.evaluate("route=>location.hash=route", old_route)
                                page.wait_for_function("location.hash==='#collectors'")
                                check(prefix + ' legacy ' + old_route + ' shows statistics', page.locator('#collectorsView').is_visible())
                            page.locator('.brand').click()
                            ready(page)
                            page.locator('#themeToggle').click()
                            check(prefix + ' theme switches', page.locator('html').get_attribute('data-theme'),
                                  'dark' if theme == 'light' else 'light')
                            check(prefix + ' uncaught JS errors', errors, [])
                            check(prefix + ' unexpected HTTP errors', http_failures, [])
                            page.screenshot(path=str(args.output / f'{prefix}.png'), full_page=True)
                        except Exception as error:
                            report['failures'].append({'run': prefix, 'exception': str(error), 'trace': traceback.format_exc()})
                            page.screenshot(path=str(args.output / f'{prefix}-failure.png'), full_page=True)
                        finally:
                            context.close()
                            save_report()
                            print(prefix + ' completed', flush=True)

                # Failure recovery uses actual user controls, not direct loadAll() calls.
                context = browser.new_context(viewport={'width': 375, 'height': 900}, timezone_id='Europe/Moscow')
                page = context.new_page()
                page.clock.install(time=FIXED_NOW)
                page.set_default_timeout(5000)
                try:
                    page.route('**/api/bootstrap', lambda route: route.fulfill(status=503, content_type='application/json',
                               body=json.dumps({'error': 'BROWSER: bootstrap temporarily unavailable'})))
                    page.goto(base + '/#collectors')
                    page.wait_for_load_state('networkidle')
                    check('bootstrap failure visible', page.locator('#error').is_visible())
                    check('bootstrap failure message', 'bootstrap temporarily unavailable' in page.locator('#error').inner_text())
                    check('bootstrap does not claim missing sources', 'Таблицы не подключены' not in page.locator('#syncStatus').inner_text())
                    page.screenshot(path=str(args.output / 'bootstrap-failure.png'), full_page=True)
                    page.unroute('**/api/bootstrap')
                    page.locator('#refreshNow').click()
                    ready(page)
                    check('bootstrap retry clears error', page.evaluate('state.lastError'), '')
                    check('bootstrap retry stays out of admin dialog', page.locator('#adminModal.open').count(), 0)
                    before = page.locator('#overallToday .overall-number').inner_text()
                    page.route('**/api/dashboard?**', lambda route: route.fulfill(status=502, content_type='application/json',
                               body=json.dumps({'error': 'BROWSER: dashboard temporarily unavailable'})))
                    page.locator('#refreshNow').click()
                    page.wait_for_function("!state.busy && state.lastError.includes('BROWSER')")
                    check('dashboard failure retains totals', page.locator('#overallToday .overall-number').inner_text(), before)
                    check('dashboard failure visible', page.locator('#error').is_visible())
                    check('dashboard notice sits above shipments', page.evaluate("document.querySelector('#error').getBoundingClientRect().bottom <= document.querySelector('.carrier-section').getBoundingClientRect().top"))
                    page.locator('#error summary').click()
                    check('dashboard notice details accessible', 'BROWSER: dashboard temporarily unavailable' in page.locator('#error').inner_text())
                    page.locator('#error summary').click()
                    page.unroute('**/api/dashboard?**')
                    page.locator('#refreshNow').click()
                    ready(page)
                    check('dashboard retry clears error', page.evaluate('state.lastError'), '')
                    page.locator('#reportToggle').click()
                    page.route('**/api/export?**', lambda route: route.fulfill(status=502, content_type='application/json',
                               body=json.dumps({'error': 'BROWSER: export temporarily unavailable'})))
                    page.locator('#downloadStats').click()
                    page.wait_for_function("document.querySelector('#exportNotice').textContent.includes('BROWSER')")
                    check('export failure visible', page.locator('#exportNotice').is_visible())
                    check('export failure restores button', page.locator('#downloadStats').is_enabled())
                    page.unroute('**/api/export?**')
                    csv_requests = []
                    page.on('request', lambda request: csv_requests.append(request.url) if '/api/csv?' in request.url else None)
                    page.route('**/api/calendar?**', lambda route: route.fulfill(status=503, content_type='application/json',
                               body=json.dumps({'error': 'BROWSER: calendar temporarily unavailable'})))
                    page.locator('#calendarOpen').click()
                    page.wait_for_function("document.querySelector('#calendarStatus').textContent.includes('недоступна')")
                    check('calendar failure visible', page.locator('#calendarStatus').is_visible())
                    check('calendar failure retains confirmed day', page.locator('#calendarBody button[aria-label="05.10.2026"]').is_enabled())
                    check('calendar API failure causes no CSV fanout', csv_requests, [])
                    page.unroute('**/api/calendar?**')
                    page.clock.fast_forward(61000)
                    page.locator('#calendarOpen').click()
                    page.locator('#calendarOpen').click()
                    page.wait_for_function("document.querySelector('#calendarStatus').textContent.includes('Доступны только')")
                    check('calendar recovery clears uncertainty', page.locator('#calendarStatus').inner_text(), 'Доступны только периоды с данными.')
                except Exception as error:
                    report['failures'].append({'run': 'transport-failures', 'exception': str(error), 'trace': traceback.format_exc()})
                    page.screenshot(path=str(args.output / 'transport-failure.png'), full_page=True)
                finally:
                    context.close()
            finally:
                browser.close()
    finally:
        process.terminate()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()
        fixture_log.close()
        save_report()
    print(json.dumps({'runs': len(report['runs']), 'checks': len(report['checks']),
                      'failures': report['failures'], 'report': str(args.output / 'report.json')},
                     ensure_ascii=False, indent=2))
    return 1 if report['failures'] else 0


if __name__ == '__main__':
    raise SystemExit(main())
