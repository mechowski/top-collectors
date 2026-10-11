"""Browser motion/accessibility checks on the isolated synthetic portal fixture.

Run with the same local Python Playwright environment as regression.py. No real
Google Sheet or database is used; progress changes affect only this page's state.
"""
import argparse
import datetime
import importlib.util
import json
import os
import pathlib
import shutil
import tempfile
import traceback

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('browser_regression', ROOT / 'tests/browser/regression.py')
regression = importlib.util.module_from_spec(spec)
spec.loader.exec_module(regression)

# Observe real Web Animations without replacing their timing or lifecycle.
OBSERVE_MOTION = """(() => {
  window.observedMotion = [];
  const original = Element.prototype.animate;
  Element.prototype.animate = function(frames, options) {
    const animation = original.call(this, frames, options);
    const record = {element:this, animation, frames, duration:animation.effect.getTiming().duration,
      cancelled:false, finished:false};
    animation.addEventListener('cancel', () => record.cancelled = true);
    animation.addEventListener('finish', () => record.finished = true);
    observedMotion.push(record);
    return animation;
  };
})()"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=pathlib.Path,
                        default=pathlib.Path(tempfile.gettempdir()) / 'smena-design-motion')
    parser.add_argument('--chromium', default=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'))
    parser.add_argument('--quick', action='store_true', help='Use dark desktop only for diagnostics.')
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    process, fixture_log, base = regression.start_fixture(args.output)
    report = {'isolation':'Synthetic read-only API fixture; page-local progress changes only.',
              'runs':[], 'checks':[], 'failures':[]}

    def check(name, actual, expected=True):
        entry = {'name':name, 'actual':actual, 'expected':expected, 'pass':actual == expected}
        report['checks'].append(entry)
        if not entry['pass']:
            report['failures'].append(entry)

    def records(page, selector):
        return page.evaluate("selector => observedMotion.filter(r=>r.element.matches(selector)).map(r=>"
                             "({frames:r.frames,duration:r.duration,state:r.animation.playState,"
                             "cancelled:r.cancelled,finished:r.finished,connected:r.element.isConnected}))", selector)

    def clear_records(page):
        page.evaluate('observedMotion.length = 0')

    def ready(page):
        page.wait_for_load_state('networkidle')
        page.wait_for_function("!state.busy && state.dashboard && carrierState.stats")

    try:
        with sync_playwright() as playwright:
            launch = {'headless':True}
            if args.chromium:
                launch['executable_path'] = args.chromium
            browser = playwright.chromium.launch(**launch)
            try:
                themes = ('dark',) if args.quick else ('light','dark')
                widths = (1440,) if args.quick else (375,1440)
                for theme in themes:
                    for width in widths:
                        for motion in ('no-preference','reduce'):
                            prefix = f'{theme}-{width}-{motion}'
                            context = browser.new_context(viewport={'width':width,'height':900},
                                                          timezone_id='Europe/Moscow', reduced_motion=motion)
                            context.add_init_script("localStorage.setItem('smenaThemeV1'," + json.dumps(theme) + ')')
                            context.add_init_script(OBSERVE_MOTION)
                            page = context.new_page()
                            page.clock.set_fixed_time(regression.FIXED_NOW)
                            page.set_default_timeout(5000)
                            errors = []
                            page.on('pageerror', lambda e, errors=errors: errors.append(str(e)))
                            report['runs'].append({'theme':theme,'width':width,'motion':motion,'pageErrors':errors})
                            try:
                                page.goto(base + '/#collectors')
                                ready(page)
                                page.evaluate('document.fonts.ready')
                                check(prefix + ' first progress load is immediate', records(page,'.carrier-track > span'), [])
                                check(prefix + ' no page overflow', page.evaluate('document.documentElement.scrollWidth<=innerWidth'))
                                page.locator('#overallToday').click()
                                if width < 1100:
                                    page.locator('.shipments-disclosure > summary').click()

                                # Real renderer updates, including an update during the prior animation.
                                progress = page.evaluate("""async () => {
                                  const selector='[data-progress-key$=":yandex"] > span';
                                  const before=getComputedStyle(document.querySelector(selector)).transform;
                                  const carrier=carrierState.stats.find(c=>c.id==='yandex');
                                  carrier.percent=80; renderCarriers();
                                  const first=document.querySelector(selector);
                                  const firstRecord=observedMotion.find(r=>r.element===first);
                                  await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
                                  const during=getComputedStyle(first).transform;
                                  carrier.percent=45; renderCarriers();
                                  const second=document.querySelector(selector);
                                  const secondRecord=observedMotion.find(r=>r.element===second);
                                  const newFrom=secondRecord?.frames[0].transform;
                                  await new Promise(r=>requestAnimationFrame(r));
                                  const same=second; renderCarriers();
                                  return {before,during,newFrom,
                                    firstFrom:firstRecord?.frames[0].transform,
                                    firstDuration:firstRecord?.duration,
                                    firstState:firstRecord?.animation.playState,
                                    firstDetached:!first.isConnected,
                                    secondTarget:second.style.transform,
                                    sameNode:same===document.querySelector(selector),
                                    animations:observedMotion.filter(r=>r.element.matches('.carrier-track > span')).length,
                                    fullWidth:Math.abs(parseFloat(getComputedStyle(second).width)-parseFloat(getComputedStyle(second.parentElement).width))<1};
                                }""")
                                check(prefix + ' progress final target', progress['secondTarget'], 'scaleX(0.45)')
                                check(prefix + ' unchanged update keeps nodes', progress['sameNode'])
                                check(prefix + ' replaced fill detached', progress['firstDetached'])
                                check(prefix + ' progress fill does not change layout width', progress['fullWidth'])
                                if motion == 'reduce':
                                    check(prefix + ' reduced progress has no animation', progress['animations'], 0)
                                else:
                                    check(prefix + ' progress animates changed values', progress['animations'], 2)
                                    check(prefix + ' progress starts from visible value', progress['firstFrom'], progress['before'])
                                    check(prefix + ' second update starts from interrupted value', progress['newFrom'], progress['during'])
                                    check(prefix + ' detached animation cancelled', progress['firstState'], 'idle')
                                    check(prefix + ' progress duration within 240ms', 0 < progress['firstDuration'] <= 240)
                                page.wait_for_timeout(300)
                                check(prefix + ' final progress matches accessible value', page.evaluate("""() => {
                                  const t=document.querySelector('[data-progress-key$=":yandex"]');
                                  return Math.abs(new DOMMatrixReadOnly(getComputedStyle(t.firstElementChild).transform).a-Number(t.getAttribute('aria-valuenow'))/100)<0.001;
                                }"""))

                                clear_records(page)
                                wholesale = page.evaluate("""() => {
                                  const s=wholesaleProgressState.stats;
                                  s.percent=65; renderWholesaleProgress();
                                  const fill=document.querySelector('#wholesaleProgress .carrier-track > span');
                                  const changed=observedMotion.filter(r=>r.element===fill).length;
                                  observedMotion.length=0;
                                  s.target='07.10.2026'; renderWholesaleProgress();
                                  return {changed, newPeriod:observedMotion.length};
                                }""")
                                check(prefix + ' wholesale changes animate only with motion', wholesale['changed'], 0 if motion=='reduce' else 1)
                                check(prefix + ' new wholesale target is immediate', wholesale['newPeriod'], 0)
                                page.clock.set_fixed_time(regression.FIXED_NOW + datetime.timedelta(days=1))
                                clear_records(page)
                                page.evaluate('carrierState.date=carrierToday(); renderCarriers()')
                                check(prefix + ' new shipping day is immediate', records(page,'.carrier-track > span'), [])
                                page.clock.set_fixed_time(regression.FIXED_NOW)
                                page.evaluate('carrierState.date=carrierToday(); renderCarriers()')

                                # Native pointer and keyboard actions open the same employee dialog.
                                clear_records(page)
                                anna = page.locator('#peopleOverallToday .people-overall-row').filter(has_text='Анна Иванова')
                                anna.click()
                                page.locator('#peopleDetailModal.open').wait_for()
                                opened = records(page,'.people-detail-card')
                                check(prefix + ' pointer dialog starts one animation', len(opened), 1)
                                if opened:
                                    check(prefix + ' dialog duration <=240ms', 0 < opened[0]['duration'] <= 240)
                                    check(prefix + ' reduced dialog never moves', all('transform' not in frame for frame in opened[0]['frames']) if motion=='reduce' else True)
                                page.keyboard.press('Tab')
                                check(prefix + ' keyboard cancels active dialog motion', all(r['state']!='running' for r in records(page,'.people-detail-card')))
                                check(prefix + ' focus inside dialog', page.evaluate("document.querySelector('#peopleDetailModal').contains(document.activeElement)"))
                                page.keyboard.press('Escape')
                                page.wait_for_function("!document.querySelector('#peopleDetailModal').classList.contains('open')")
                                check(prefix + ' close restores row focus', anna.evaluate('e=>document.activeElement===e'))
                                clear_records(page)
                                page.keyboard.press('Enter')
                                page.locator('#peopleDetailModal.open').wait_for()
                                check(prefix + ' keyboard dialog is immediate', records(page,'.people-detail-card'), [])
                                page.keyboard.press('Escape')
                                check(prefix + ' visible row focus outline', anna.evaluate("e=>{const s=getComputedStyle(e);return e.matches(':focus-visible')&&s.outlineStyle!=='none'&&parseFloat(s.outlineWidth)>=2}"))
                                page.screenshot(path=str(args.output / f'{prefix}-focus.png'), full_page=True)
                                clear_records(page)
                                page.locator('#overallMonth').click()
                                page.locator('.category-tabs [data-category="main"]').click()
                                page.locator('.category-tabs [data-category="summary"]').click()
                                page.locator('#overallToday').click()
                                check(prefix + ' reading and period changes do not animate rows', records(page,'.people-overall-row,.row,.wholesale-row,.overall-card'), [])

                                # A same-origin theme change from another tab interrupts running motion.
                                sibling = context.new_page()
                                sibling.goto(base + '/#home')
                                sibling.wait_for_load_state('networkidle')
                                clear_records(page)
                                anna.click()
                                check(prefix + ' theme interruption starts from active dialog', len(records(page,'.people-detail-card')), 1)
                                sibling.evaluate("localStorage.setItem('smenaThemeV1',"+json.dumps('dark' if theme=='light' else 'light')+')')
                                page.wait_for_function("document.documentElement.dataset.theme !== "+json.dumps(theme))
                                page.wait_for_function("observedMotion.filter(r=>r.element.matches('.people-detail-card')).every(r=>r.animation.playState==='idle')")
                                check(prefix + ' theme change cancels dialog motion', all(r['state']=='idle' for r in records(page,'.people-detail-card')))
                                sibling.close()
                                page.keyboard.press('Escape')

                                if motion == 'no-preference':
                                    page.wait_for_function("!document.documentElement.classList.contains('theme-changing')")
                                    clear_records(page)
                                    anna.click()
                                    check(prefix + ' reduced-motion interruption starts from active dialog', len(records(page,'.people-detail-card')), 1)
                                    page.emulate_media(reduced_motion='reduce')
                                    page.wait_for_function("matchMedia('(prefers-reduced-motion: reduce)').matches")
                                    page.wait_for_function("observedMotion.filter(r=>r.element.matches('.people-detail-card')).every(r=>r.animation.playState==='idle')")
                                    check(prefix + ' live reduced-motion change cancels dialog', all(r['state']=='idle' for r in records(page,'.people-detail-card')))
                                    page.keyboard.press('Escape')
                                    page.emulate_media(reduced_motion='no-preference')

                                # Real refresh produces a toast; hidden must settle to display:none.
                                page.locator('#refreshNow').click()
                                page.locator('#portalToast').wait_for(state='visible')
                                check(prefix + ' toast is announced', page.locator('#portalToast').get_attribute('role'), 'status')
                                entry = page.locator('#portalToast').evaluate("e=>e.getAnimations().map(a=>({state:a.playState,duration:a.effect.getTiming().duration,properties:a.effect.getKeyframes().flatMap(f=>Object.keys(f))}))")
                                check(prefix + ' toast enters with opacity transition', any('opacity' in a['properties'] for a in entry))
                                if motion == 'reduce':
                                    check(prefix + ' reduced toast never translates', page.locator('#portalToast').evaluate("e=>getComputedStyle(e).translate"), 'none')
                                page.wait_for_timeout(250)
                                exit_motion = page.locator('#portalToast').evaluate("""e => {
                                  e.hidden=true;
                                  const display=getComputedStyle(e).display;
                                  return {display,animations:e.getAnimations().map(a=>({duration:a.effect.getTiming().duration,properties:a.effect.getKeyframes().flatMap(f=>Object.keys(f))}))};
                                }""")
                                check(prefix + ' toast exits with opacity transition', any('opacity' in a['properties'] for a in exit_motion['animations']))
                                check(prefix + ' toast exit stays within 240ms', all(a['duration']<=240 for a in exit_motion['animations']))
                                page.wait_for_timeout(300)
                                check(prefix + ' hidden toast does not capture input', page.locator('#portalToast').evaluate("e=>getComputedStyle(e).display==='none'&&!e.getClientRects().length"))
                                check(prefix + ' animations settle', page.evaluate("observedMotion.every(r=>r.animation.playState!=='running')"))
                                check(prefix + ' no uncaught errors', errors, [])
                            except Exception as error:
                                report['failures'].append({'run':prefix,'exception':str(error),'trace':traceback.format_exc()})
                                page.screenshot(path=str(args.output / f'{prefix}-failure.png'), full_page=True)
                            finally:
                                context.close()
                                (args.output / 'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2))
                                print(prefix + ' completed', flush=True)
            finally:
                browser.close()
    finally:
        process.terminate()
        try:
            process.wait(timeout=5)
        except Exception:
            process.kill(); process.wait()
        fixture_log.close()
        (args.output / 'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2))
    print(json.dumps({'runs':len(report['runs']),'checks':len(report['checks']),
                      'failures':report['failures'],'report':str(args.output/'report.json')},ensure_ascii=False,indent=2))
    return 1 if report['failures'] else 0


if __name__ == '__main__':
    raise SystemExit(main())
