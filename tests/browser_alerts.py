"""Watch-sized alert acceptance through pointer input and the actual backend."""
import json
import asyncio

from eucwatch import Application
from support import evidence_directory, main, served_laptop, write_evidence

# Records the text of the latest Canvas frame. Each frame starts by filling the whole 240x240 watch and is drawn
# synchronously, so a page evaluation never sees half a frame.
FRAME_TEXT = """(() => {
  if (window.frameText) return;
  const proto = CanvasRenderingContext2D.prototype, fillRect = proto.fillRect, fillText = proto.fillText;
  window.frameText = [];
  proto.fillRect = function (x, y, width, height) {
    if (x === 0 && y === 0 && width === 240 && height === 240) window.frameText = [];
    return fillRect.apply(this, arguments);
  };
  proto.fillText = function (text, x, y) {
    window.frameText.push({text, x, y, width: this.measureText(text).width});
    return fillText.apply(this, arguments);
  };
})()"""


async def heading(page, lines):
    """Wait until the alert editor's centred heading, above the Enabled control (y 52), shows lines."""
    found = f"window.frameText.filter(t => t.x === 120 && t.y < 52).map(t => t.text).join('|')==={json.dumps('|'.join(lines))}"
    await page.wait(found)
    drawn = await page.evaluate("window.frameText.filter(t => t.x === 120 && t.y < 52)")
    # Baselines in order, the last one clear of the Enabled control, every line between the arrows (x 56-184).
    assert [row['y'] for row in drawn] == sorted(row['y'] for row in drawn) and drawn[-1]['y'] <= 50, drawn
    assert all(row['width'] <= 126 for row in drawn), drawn


async def exercise(page, app, clock):
    inputs = []

    label = page.label

    async def pointer(start, end):
        inputs.append({'start': start, 'end': end})
        await page.pointer(start, end)

    async def tap(x, y):
        await pointer((x, y), (x, y))

    async def snapshot(name, shows):
        output = evidence_directory('touch-layout')
        output.mkdir(parents=True, exist_ok=True)
        await page.snapshot(output / (name + '.png'), shows=shows)

    initial = app.view()['config']
    await pointer((120, 10), (120, 110))
    await snapshot('settings', 'Settings.')
    await tap(120, 140)
    await snapshot('alerts', 'Alert editor 1 of 4')
    await tap(120, 88)
    await label('; Enabled;')
    await page.evaluate(FRAME_TEXT)
    await tap(176, 217)
    await label('Error:')
    # The watch draws the same lines (watch/tests/alerts-runtime.cjs).
    await heading(page, ['High PWM', 'A threshold is required', 'to enable High PWM'])
    await snapshot('alerts-validation', 'Error: A threshold is required to enable High PWM')
    assert app.view()['config'] == initial
    assert app.view()['alerts_draft']['pwm'] == {'enabled': True, 'threshold': None}

    # All value entry is on the watch; the desktop editor is not used.
    await tap(120, 135)
    await snapshot('alert-keypad', 'Watch threshold keypad.')
    await tap(49, 140)  # 7
    await label('threshold 7 %')
    await tap(119, 173)  # 0
    await label('threshold 70 %')
    await tap(176, 217)  # Set value updates the alert draft only.
    await label('Alert editor 1 of 4')
    await label('threshold 70 %')
    assert app.view()['alerts_draft']['pwm'] == {'enabled': True, 'threshold': 70}
    assert app.view()['config'] == initial
    await tap(120, 217)  # The visible gap must not save or discard the draft.
    await asyncio.sleep(.15)
    await label('Alert editor 1 of 4')
    assert app.view()['config'] == initial
    assert app.view()['alerts_draft']['pwm'] == {'enabled': True, 'threshold': 70}
    await tap(220, 200)  # Upper edge of the enlarged Save button.
    await label('Settings.')
    expected = json.loads(json.dumps(initial))
    expected['revision'] += 1
    expected['alerts']['pwm'] = {'enabled': True, 'threshold': 70}
    assert app.view()['config'] == expected
    assert Application(store=app.store).view()['config'] == expected

    await tap(120, 140)
    await label('Alert editor 1 of 4')
    await tap(120, 135)
    await label('Watch threshold keypad.')
    await tap(49, 140)  # The first digit replaces the 70 shown; keypad Cancel discards it.
    await label('threshold 7 %')
    await tap(64, 217)
    await label('Alert editor 1 of 4')
    assert app.view()['alerts_draft']['pwm']['threshold'] == 70

    patterns = []
    for index, (name, durations, times) in enumerate([
        ('pwm', [.15, .15, .15], [0, .15, .3, .45, .6, .75]),
        ('speed', [.15, .15], [0, .15, .3, .45]),
        ('battery', [.5], [0, .5]),
        ('lost', [.15], [0, .15]),
    ]):
        await label(f'Alert editor {index + 1} of 4')
        before = len(app.view()['vibration']['events'])
        await tap(120, 178)
        await page.wait("document.querySelector('#vibration-status').textContent.includes(' test')")
        clock.advance(1)
        inputs.append({'advance_seconds': 1})
        await page.wait("document.querySelector('#vibration-status').textContent.includes('idle')")
        events = app.view()['vibration']['events'][before:]
        assert all(row['alert'] == name and row['test'] for row in events)
        assert [row['duration_s'] for row in events if row['phase'] == 'start'] == durations
        assert [row['phase'] for row in events] == ['start', 'stop'] * len(durations)
        offsets = [row['at_s'] - events[0]['at_s'] for row in events]
        assert all(abs(actual - wanted) < 1e-9 for actual, wanted in zip(offsets, times, strict=True))
        assert app.view()['config'] == expected
        patterns.append({'alert': name, 'expected_durations_s': durations,
                         'expected_offsets_s': times, 'observed': events})
        await tap(220, 20)
    await label('Alert editor 1 of 4')
    await tap(120, 88)
    await label('; Disabled;')
    await tap(64, 217)  # Whole alert editor Cancel preserves the saved PWM setting.
    await label('Settings.')
    assert app.view()['config'] == expected
    assert app.view()['alerts_draft'] is None
    assert app.view()['command_events'] == []
    await pointer((120, 215), (120, 20))
    await page.screen('dashboard')

    # The longest alert name wraps to a third line under its title. Not part of the recorded #31 inputs.
    await page.pointer((120, 10), (120, 110))
    await label('Settings.')
    await page.tap_target(app.view(), 'Vibration alerts')
    await label('Alert editor 1 of 4')
    for number in (2, 3):
        await page.tap_target(app.view(), '>')
        await label(f'Alert editor {number} of 4')
    await page.tap_target(app.view(), 'Disabled')
    await label('; Enabled;')
    await page.tap_target(app.view(), 'Save')
    await label('Error:')
    await heading(page, ['Low wheel battery', 'A threshold is required', 'to enable Low wheel', 'battery'])
    await snapshot('alerts-validation-battery', 'Error: A threshold is required to enable Low wheel battery')
    # A refused Set value keeps the alert's name above "Invalid threshold" and the entry, as the watch draws them
    # (watch/tests/alerts-runtime.cjs). Not part of the recorded #31 inputs either.
    await page.tap_target(app.view(), 'Not set')
    await label('Watch threshold keypad.')
    for key in ('1', '0', '1'):
        await page.tap_target(app.view(), key)
    await label('threshold 101 %')
    await page.tap_target(app.view(), 'Set value')
    await label('Error: Invalid threshold')
    await heading(page, ['Low wheel battery', 'Invalid threshold', '101 %'])
    await snapshot('alert-keypad-invalid', 'Error: Invalid threshold')
    assert app.view()['alerts_draft']['battery'] == {'enabled': True, 'threshold': None}
    await page.tap_target(app.view(), 'Cancel')  # Keypad Cancel, then the alert editor's Cancel.
    await label('Alert editor 3 of 4')
    await page.tap_target(app.view(), 'Cancel')
    await label('Settings.')
    assert app.view()['config'] == expected
    await page.pointer((120, 215), (120, 20))
    await page.screen('dashboard')
    return {'issue': 31, 'provenance': 'actual Canvas pointers / aiohttp / FileStore / controlled time; simulated vibration',
            'expected': 'watch-only validation, keypad entry/Cancel, whole Save/Cancel, restart persistence, four Test patterns, zero wheel commands',
            'observed': 'passed', 'inputs': inputs, 'patterns': patterns, 'saved': expected,
            'wheel_commands': [], 'physical_vibration': 'pending #38'}


async def side_panel_keys(page, app):
    """The side panel's alert limit by keyboard: Tab keeps the focus where it moved and Enter saves (#116)."""
    async def type_limit(value, key, code, text):
        await page.wait("!document.querySelector('#alert-speed-threshold').disabled")
        await page.evaluate("(f => { f.focus(); f.select(); })(document.querySelector('#alert-speed-threshold'))")
        await page.call('Input.insertText', {'text': value})
        for kind in ('keyDown', 'keyUp'):
            await page.call('Input.dispatchKeyEvent', {'type': kind, 'key': key, 'windowsVirtualKeyCode': code,
                                                       'text': text if kind == 'keyDown' else ''})

    await page.click('#alerts-edit')
    await type_limit('40', 'Tab', 9, '')
    await page.wait("!document.querySelector('#alerts-save').disabled")
    assert app.view()['alerts_draft']['speed']['threshold'] == 40
    assert await page.evaluate("document.activeElement.id") == 'alert-speed-test'
    await page.wait("document.querySelector('#alerts-status').textContent.startsWith('Unsaved')")
    await type_limit('45', 'Enter', 13, '\r')
    await page.wait("document.querySelector('#alerts-status').textContent.startsWith('Saved')")
    assert app.view()['config']['alerts']['speed']['threshold'] == 45

    # A limit whose request is lost holds Save back with the typed value kept; the next Save sends it again (s19-2).
    await page.click('#alerts-edit')
    await page.evaluate("""(() => { const real = window.fetch.bind(window); let lost = false;
        window.fetch = async (url, options) => {
            if (lost || !String(options?.body).includes('alerts_update')) return real(url, options);
            lost = true;
            await new Promise(done => setTimeout(done, 200));
            throw new Error('network down');
        }; })()""")
    await type_limit('47', 'Enter', 13, '\r')
    await page.wait("document.querySelector('[data-error-for=alert-speed-threshold]').textContent === 'network down'")
    await asyncio.sleep(.6)
    assert app.view()['alerts_draft'] and app.view()['config']['alerts']['speed']['threshold'] == 45
    assert await page.evaluate("document.querySelector('#alert-speed-threshold').value") == '47'
    await page.click('#alerts-save')
    await page.wait("document.querySelector('#alerts-status').textContent.startsWith('Saved')")
    assert app.view()['config']['alerts']['speed']['threshold'] == 47
    # A refused Save keeps the focus (#135).
    await page.click('#alerts-edit');await page.click('#alert-battery-enabled')
    await page.evaluate("(f => { const quick = window.fetch; window.fetch = async (url, options) => { if (String(options?.body).includes('alerts_save')) await new Promise(done => setTimeout(done, 200)); return quick(url, options); }; f.focus(); f.click(); })(document.querySelector('#alerts-save'))")
    await page.wait("document.querySelector('[data-error-for=alerts-save]').textContent !== ''")
    assert await page.evaluate("document.activeElement.id") == 'alerts-save';await page.click('#alerts-cancel')


async def save_behind_a_lost_limit(page, app):
    """A watch Save queued behind a side-panel limit that is lost on the way saves nothing (#135)."""
    saved = app.view()['config']
    await page.pointer((120, 10), (120, 110));await page.screen('settings')
    await page.tap_target(app.view(), 'Vibration alerts');await page.screen('alerts')
    await page.wait("!document.querySelector('#alert-pwm-threshold').disabled")
    await page.evaluate("""(() => { const real = window.fetch.bind(window);
        window.fetch = async (url, options) => {
            if (!String(options?.body).includes('alerts_update')) return real(url, options);
            await new Promise(done => setTimeout(done, 500));
            throw new Error('network down');
        };
        window.scrollTo(0, 0);
        document.querySelector('#alert-pwm-threshold').focus({preventScroll: true}); })()""")
    await page.call('Input.insertText', {'text': '55'})
    await page.tap_target(app.view(), 'Save')
    await page.wait("document.querySelector('[data-error-for=alert-pwm-threshold]').textContent === 'network down'")
    await asyncio.sleep(.6)
    assert app.view()['alerts_draft'] and app.view()['config'] == saved
    await page.tap_target(app.view(), 'Save')  # A further Save acts at once.
    await page.screen('settings')


async def run():
    async with served_laptop() as laptop:
        result = await exercise(laptop.page, laptop.app, laptop.clock)
        await side_panel_keys(laptop.page, laptop.app)
        await save_behind_a_lost_limit(laptop.page, laptop.app)
    write_evidence(laptop.output / 'alerts.json', result)
    print('alerts: passed')


if __name__ == '__main__':
    main(run)
