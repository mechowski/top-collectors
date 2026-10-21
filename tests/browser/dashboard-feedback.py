"""Firefox checks for release disclosure, live metric cues and sticky table labels.

Run with Python Playwright and its Firefox browser installed. All data comes from
fixture-server.mjs; no working database, portal or Google Sheet is accessed.
"""
import argparse
import importlib.util
import json
import pathlib
import tempfile
import traceback
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('regression', ROOT / 'tests/browser/regression.py')
regression = importlib.util.module_from_spec(spec)
spec.loader.exec_module(regression)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=pathlib.Path, default=pathlib.Path(tempfile.gettempdir()) / 'buty-dashboard-feedback')
    parser.add_argument('--quick', action='store_true', help='Dark mobile visual check only.')
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    process, log, base = regression.start_fixture(args.output)
    report = {'isolation': 'Firefox; synthetic in-memory API; no production services.', 'runs': [], 'checks': [], 'failures': []}

    def check(name, actual, expected=True):
        entry = {'name': name, 'actual': actual, 'expected': expected, 'pass': actual == expected}
        report['checks'].append(entry)
        if not entry['pass']:
            report['failures'].append(entry)
            raise AssertionError(str(entry))

    try:
        with sync_playwright() as p:
            browser = p.firefox.launch(headless=True)
            try:
                for theme in (('dark',) if args.quick else ('light', 'dark')):
                    for width in ((375,) if args.quick else (375, 1440)):
                        for motion in (('no-preference',) if args.quick else ('no-preference', 'reduce')):
                            label = f'{theme}-{width}-{motion}'
                            context = browser.new_context(viewport={'width': width, 'height': 900}, timezone_id='Europe/Moscow', reduced_motion=motion)
                            context.add_init_script("localStorage.setItem('smenaThemeV1'," + json.dumps(theme) + ')')
                            errors = []
                            page = context.new_page()
                            page.on('pageerror', lambda error: errors.append(str(error)))
                            page.clock.install(time=regression.FIXED_NOW)
                            try:
                                page.goto(base)
                                page.wait_for_load_state('networkidle')
                                page.wait_for_function("!state.busy && !!state.dashboard && !!document.querySelector('#peopleOverallToday .people-overall-score.metric-feedback-target')")
                                check(label + ': theme', page.locator('html').get_attribute('data-theme'), theme)
                                check(label + ': no page overflow', page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'))
                                check(label + ': first load is quiet', page.locator('.metric-updated').count(), 0)
                                page.locator('#releaseNotes summary').click()
                                panel = page.locator('.release-notes-panel')
                                expected_duration = 0.12 if motion == 'reduce' else 0.22
                                check(label + ': disclosure duration', panel.evaluate("el=>parseFloat(getComputedStyle(el).transitionDuration)"), expected_duration)
                                check(label + ': opening actually animates', panel.evaluate('el=>el.getAnimations().length>0'))
                                check(label + ': no text scaling', panel.evaluate("el=>{const m=new DOMMatrix(getComputedStyle(el).transform);return m.a===1&&m.d===1}"))
                                check(label + ': reduced disclosure has no movement', panel.evaluate("el=>getComputedStyle(el).transform==='none'") if motion == 'reduce' else True)
                                page.wait_for_function("document.querySelector('.release-notes-panel').getAnimations().length===0")
                                page.screenshot(path=str(args.output / (label + '-release.png')), full_page=True)
                                page.locator('.release-notes-close').click()
                                check(label + ': exit keeps surface visible', page.locator('#releaseNotes').evaluate("el=>el.open&&el.dataset.expanded==='false'"))
                                check(label + ': fading content is inert', panel.evaluate("el=>el.inert&&el.getAttribute('aria-hidden')==='true'"))
                                check(label + ': close restores focus', page.evaluate("document.activeElement === document.querySelector('#releaseNotes summary')"))
                                # Reverse the exit without restarting from the initial transparent frame.
                                reversal = page.evaluate("""() => {
                                  const panel=document.querySelector('.release-notes-panel');
                                  const root=document.querySelector('#releaseNotes');
                                  for(const animation of panel.getAnimations()){const time=animation.currentTime;animation.pause();animation.currentTime=time;}
                                  const before=Number(getComputedStyle(panel).opacity), wasOpen=root.open;
                                  root.querySelector('summary').dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,detail:1}));
                                  const after=Number(getComputedStyle(panel).opacity);
                                  return {before,after,wasOpen,expanded:root.dataset.expanded,instant:root.hasAttribute('data-release-instant'),duration:getComputedStyle(panel).transitionDuration,animations:panel.getAnimations().length};
                                }""")
                                report.setdefault('motionSamples', []).append({'label': label, **reversal})
                                check(label + ': reversal preserves opacity', abs(reversal['after'] - reversal['before']) < 0.02)
                                check(label + ': reversal restores access', panel.evaluate('el=>!el.inert&&!el.hasAttribute("aria-hidden")'))
                                page.wait_for_function("document.querySelector('.release-notes-panel').getAnimations().length===0")
                                page.clock.run_for(250)
                                check(label + ': no stale close after reversal', page.locator('#releaseNotes').evaluate("el=>el.open&&el.dataset.expanded==='true'"))
                                page.locator('.release-notes-close').click()
                                page.wait_for_function("!document.querySelector('#releaseNotes').open")
                                page.locator('#releaseNotes summary').press('Enter')
                                check(label + ': keyboard opens instantly', panel.evaluate("el=>el.getAnimations().length===0&&getComputedStyle(el).opacity==='1'"))
                                page.keyboard.press('Escape')
                                check(label + ': Escape closes', page.locator('#releaseNotes').evaluate('(el)=>!el.open'))
                                page.locator('.rating-heading h2').click()
                                # Change actual client data and invoke the real render/update path.
                                changed_name = page.evaluate("""() => {
                                  const person = state.dashboard.main.today.data[0];
                                  person.score += 5;
                                  const summary = state.dashboard.summary?.today?.find(p=>personKey(p.name)===personKey(person.name));
                                  if (summary) summary.total += 5;
                                  renderMainData(state.dashboard.main);
                                  notifyDashboardUpdated(true);
                                  return person.name;
                                }""")
                                page.wait_for_function("!!document.querySelector('#peopleOverallToday .people-overall-score.metric-updated')")
                                highlighted = page.locator('#peopleOverallToday .people-overall-row').filter(has=page.locator('.people-overall-score.metric-updated'))
                                check(label + ': changed employee', highlighted.first.get_attribute('data-person-name'), changed_name)
                                check(label + ': unchanged scores stay quiet', page.locator('#peopleOverallToday .people-overall-score.metric-updated').count(), 1)
                                cue = page.locator('#peopleOverallToday .people-overall-score.metric-updated')
                                check(label + ': reduced cue is static', cue.evaluate("el=>getComputedStyle(el,'::after').animationName"), 'none' if motion == 'reduce' else 'metric-feedback')
                                check(label + ': cue has no outline', cue.evaluate("el=>getComputedStyle(el,'::after').boxShadow"), 'none')
                                # A DOM replacement carries the pulse time rather than blinking again.
                                page.clock.run_for(350)
                                page.evaluate("const rows=document.querySelector('#peopleOverallToday');rows.replaceChildren(...[...rows.children].map(row=>row.cloneNode(true)));notifyDashboardUpdated(true)")
                                page.wait_for_function("!!document.querySelector('#peopleOverallToday .people-overall-score.metric-updated')")
                                check(label + ': cue survives redraw', cue.count(), 1)
                                check(label + ': redraw continues pulse', cue.evaluate("el=>parseFloat(el.style.getPropertyValue('--metric-feedback-elapsed'))<=-350"))
                                page.screenshot(path=str(args.output / (label + '-metrics.png')), full_page=True)
                                page.clock.run_for(1500)
                                check(label + ': cue expires', page.locator('.metric-updated').count(), 0)
                                page.evaluate('for(let i=0;i<100;i++)notifyDashboardUpdated(false)')
                                check(label + ': unchanged response is quiet', page.locator('.metric-updated').count(), 0)
                                page.locator('#overallWeek').click()
                                check(label + ': period switch is quiet', page.locator('.metric-updated').count(), 0)
                                page.locator('#overallToday').click()
                                # Long, page-local synthetic rows exercise the real scroll containers.
                                for category, selector, rows, head in (
                                    ('summary', '.people-overall-stats [data-result-period="today"]', '#peopleOverallToday', '.people-overall-head'),
                                    ('main', '[data-panel="main"] [data-result-period="today"] .leaderboard', '#rowsToday', '.table-head'),
                                    ('wholesale', '[data-panel="wholesale"] [data-result-period="today"] .leaderboard', '#wholesaleRowsToday', '.wholesale-table-head'),
                                    ('fbs', '[data-panel="fbs"] [data-result-period="today"] .leaderboard', '#fbsRowsToday', '.wholesale-table-head')):
                                    page.locator(f'.category-tabs button[data-category="{category}"]').click()
                                    page.locator(rows).evaluate("""el => {
                                      const template=el.firstElementChild;
                                      for(let i=0;i<35;i++){const clone=template.cloneNode(true);clone.querySelector('.name').textContent='Тестовый сотрудник '+i;el.append(clone);}
                                    }""")
                                    scroller = page.locator(selector)
                                    scroller.scroll_into_view_if_needed()
                                    scroller.focus()
                                    page.keyboard.press('PageDown')
                                    page.wait_for_function('(s)=>document.querySelector(s).scrollTop>0', arg=selector)
                                    scroller.evaluate('(el)=>{el.scrollTop=220;el.scrollLeft=120}')
                                    page.clock.run_for(100)
                                    data = scroller.evaluate("""(el, head) => {
                                      const box=el.getBoundingClientRect(), h=el.querySelector(head).getBoundingClientRect();
                                      return {sticky:getComputedStyle(el.querySelector(head)).position==='sticky', top:Math.abs(h.top-box.top)<=2, overflow:el.scrollHeight>el.clientHeight, horizontal:el.scrollWidth<=el.clientWidth||el.scrollLeft>0, focus:document.activeElement===el};
                                    }""", head)
                                    for name, ok in data.items():
                                        check(label + ': ' + category + ' ' + name, ok)
                                check(label + ': errors', errors, [])
                                report['runs'].append(label)
                                print('PASS:', label, flush=True)
                            finally:
                                context.close()
            finally:
                browser.close()
    except Exception:
        report['error'] = traceback.format_exc()
        print(report['error'], flush=True)
        raise
    finally:
        process.terminate()
        try:
            process.wait(timeout=10)
        except Exception:
            process.kill()
            process.wait()
        log.close()
        (args.output / 'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2))
    print('PASS:', len(report['runs']), 'Firefox scenarios;', len(report['checks']), 'checks', flush=True)


if __name__ == '__main__':
    main()
