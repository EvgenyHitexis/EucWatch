"""Watch navigation, sleep and wake on the built Canvas against the aiohttp application (#19)."""
import asyncio
import json
import subprocess

from support import ROOT, edit, main, served_laptop, start_simulator, write_evidence

# Keeps what the watch canvas's last repaint drew: each text with its place, and each outlined rect.
RECORD = """(()=>{const c=CanvasRenderingContext2D.prototype;
const wrap=(name,note)=>{const own=c[name];c[name]=function(...a){if(this.canvas.id==='watch')note(this,...a);return own.apply(this,a);};};
wrap('fillRect',(ctx,x,y,w,h)=>{if(w===240&&h===240)window.drawn={texts:[],rects:[]};}); wrap('fillText',(ctx,value,x,y)=>window.drawn?.texts.push([value,x,y,ctx.textAlign])); wrap('strokeRect',(ctx,x,y,w,h)=>window.drawn?.rects.push([x,y,x+w,y+h]));})()"""
# What watch/render.js draws for the same view. The laptop lacks the watch's Connect wheel row (rect and name).
WATCH_DRAWS = """const h=require('./watch/tests/harness.cjs'),view=JSON.parse(require('fs').readFileSync(0));
const env=h.environment(),g=env.context.Graphics.createArrayBuffer(240,240,1);
env.require('sw-render').draw(g,{...view,presets:view.config.presets});
console.log(JSON.stringify({texts:g.ops.filter(o=>o.kind==='text'&&o.value!=='Connect wheel').map(o=>[o.value,o.x,o.y,['left','center','right'][o.align+1]]),
  rects:g.ops.filter(o=>o.kind==='rect'&&!(view.screen==='settings'&&o.y1===32)).map(o=>[o.x1,o.y1,o.x2,o.y2])}));"""


def same_places(laptop, watch):
    """The same rects, and the same texts within the 2 px that the two fonts may move a button's name."""
    a, b = sorted(laptop['texts']), sorted(watch['texts'])
    return sorted(laptop['rects']) == sorted(watch['rects']) and len(a) == len(b) and all(
        x[0] == y[0] and x[3] == y[3] and abs(x[1] - y[1]) <= 2 and abs(x[2] - y[2]) <= 2 for x, y in zip(a, b))


async def places():
    """Criterion 13 of #84: each watch screen has the watch's buttons and texts in the watch's places."""
    async with served_laptop() as laptop:
        page, app = laptop.page, laptop.app
        await page.evaluate(RECORD)
        for action, payload in [(None, {}), ('swipe', {'direction': 'left'}), ('swipe', {'direction': 'right'}),
                ('swipe', {'direction': 'down', 'from_top': True}), ('preset_slots', {}), ('preset_begin', {'slot': 1}),
                ('preset_input_begin', {}), ('preset_input_cancel', {}), ('preset_cancel', {}), ('swipe', {'direction': 'up'}),
                ('alerts_begin', {}), ('threshold_begin', {'alert': 'pwm'})]:
            if action:
                edit(app, action, **payload) if action.startswith('preset_') else app.action(action, **payload)
            view = app.view()
            watch = json.loads(subprocess.check_output(['node', '-e', WATCH_DRAWS], cwd=ROOT, text=True, input=json.dumps(view)))
            for _ in range(100):  # until the next repaint shows it
                if (drawn := await page.evaluate('window.drawn')) and same_places(drawn, watch):
                    break
                await asyncio.sleep(.05)
            else:
                raise AssertionError(f"{view['screen']} after {action}: laptop drew {drawn}, watch {watch}")
    print('navigation places: passed')


async def run():
    async with served_laptop() as laptop:
        page, behavior, host_clock = laptop.page, laptop.app, laptop.clock
        await page.label('Not connected')
        await page.pointer((215, 120), (20, 120))
        await page.screen('presets')
        presets = await page.description()
        assert all(name in presets for name in ['Jump','Forest','Road','Drag'])
        await page.pointer((20, 120), (215, 120))
        await page.screen('dashboard')
        await page.pointer((120, 10), (120, 110))
        await page.screen('settings')
        await page.tap_target(behavior.view(), 'Sleep screen')
        await page.wait("document.querySelector('#watch').dataset.awake === 'false'")
        await page.press_button()
        await page.wait("document.querySelector('#watch').dataset.awake === 'true'")
        self_button = behavior.view()['button']
        assert self_button['down'] is False and self_button['wake_cycle'] is False
        await page.pointer((120, 215), (120, 20))
        await page.screen('dashboard')
        host_clock.advance(31)
        await page.wait("document.querySelector('#watch').dataset.awake === 'false'")
        await page.press_button()
        await page.wait("document.querySelector('#watch').dataset.awake === 'true'")
        navigation = {'issue':19, 'provenance':'actual Canvas gestures / button / aiohttp with controlled clock',
            'expected':'fixed four slots, swipe back, Settings sleep, wake-only button, initial idle sleep',
            'observed':'passed', 'preset_menu':presets}
        await page.pointer((120,10), (120,110))
        await page.screen('settings')
        await page.tap_target(behavior.view(), 'Vibration alerts')
        await page.label('Alert editor 1')
        await page.tap_target(behavior.view(), 'Disabled')
        await page.wait("document.querySelector('#alert-pwm-enabled').checked")
        await page.pointer((120,215),(120,20))
        await page.wait("document.querySelector('#alerts-status').textContent.includes('Saved')")
        await page.pointer((120,215),(120,20))
        await page.screen('dashboard')
        assert behavior.view()['config']['alerts']['pwm']=={'enabled':False,'threshold':None}
        navigation['back_discards_unsaved_alert_draft']='passed'
        # The watch stays awake after the wheel connection is lost.
        await start_simulator(page)
        await page.evaluate("document.querySelector('[data-action=disconnect]').click()")
        await page.label('Disconnected')
        behavior.action('advance', seconds=31)
        after_loss = behavior.view()['elapsed_s']
        await page.wait(f"Number(document.querySelector('#watch').dataset.elapsed) >= {after_loss} && document.querySelector('#watch').dataset.awake === 'true'")
        navigation['keep_awake_after_loss'] = 'passed'
    write_evidence(laptop.output / 'navigation.json', navigation)
    print('navigation: passed')


async def key(page, name, code=0):
    """Press and release a key in the focused element; Enter activates a button only with its text."""
    for kind in ('keyDown', 'keyUp'):
        text = '\r' if name == 'Enter' and kind == 'keyDown' else ''
        await page.call('Input.dispatchKeyEvent', {'type': kind, 'key': name, 'windowsVirtualKeyCode': code, 'text': text})


async def tab_to(page, selector):
    for _ in range(150):
        await key(page, 'Tab', 9)
        if await page.evaluate(f"document.activeElement.matches({json.dumps(selector)})"):
            return
    raise AssertionError(f'Tab never reaches {selector}')


async def keyboard():
    """Criterion 15 of #84: the watch works by keyboard, and its buttons and screens are named aloud."""
    async with served_laptop() as laptop:
        page = laptop.page

        async def shows(screen, said, names):
            await page.wait(f"document.querySelector('#watch-said[aria-live=polite]').textContent.includes({said!r})")
            await page.wait("JSON.stringify([...document.querySelectorAll('.watch-targets button')]"
                            f".map(button=>button.ariaLabel))==={json.dumps(json.dumps(names, separators=(',', ':')))}")
            await page.screen(screen)

        settings = ['Sleep screen', 'Vibration alerts', 'Presets']
        await tab_to(page, '.watch')
        await key(page, 'ArrowLeft', 37)
        await shows('presets', 'Preset menu', ['Jump', 'Forest', 'Road', 'Drag'])
        await key(page, 'ArrowRight', 39)
        await shows('dashboard', 'Riding dashboard', [])
        await key(page, 'ArrowDown', 40)
        await shows('settings', 'Settings', settings)
        await tab_to(page, '.watch-targets button[aria-label="Sleep screen"]')
        await key(page, 'Enter', 13)
        await page.wait("document.querySelector('#watch-said').textContent.includes('Screen asleep')")
        await tab_to(page, '#watch-button[aria-label="Watch physical button"]')
        # Space holds the side button for as long as the key is down.
        await page.call('Input.dispatchKeyEvent', {'type': 'keyDown', 'key': ' ', 'windowsVirtualKeyCode': 32})
        await page.wait("document.querySelector('#watch-button').classList.contains('pressed')")
        await key(page, ' ', 32)
        await shows('settings', 'Settings', settings)
        await key(page, 'ArrowUp', 38)
        await shows('dashboard', 'Riding dashboard', [])
    print('navigation keyboard: passed')


if __name__ == '__main__':
    main(run, places, keyboard)
