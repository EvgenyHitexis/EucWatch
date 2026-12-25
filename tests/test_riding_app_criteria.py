"""Criteria 10 and 12 to 15 of feature #84 on the laptop, through the Application and the HTTP server.

What the page draws and does with its controls is outside these calls; the served page is read as text."""

import json
import re
import subprocess
import unittest

from aiohttp.test_utils import TestClient, TestServer

from eucwatch import Application, ManualClock
from eucwatch.server import create_app
from support import ROOT


def buttons(view):
    """The buttons of the view's screen, as watch/controls.js lays them out for the laptop."""
    script = ("const state=JSON.parse(require('fs').readFileSync(0));"
              "console.log(JSON.stringify(require('./watch/tests/harness.cjs').environment()"
              ".require('sw-controls').targets(state,{laptop:true})))")
    state = {'devices': [], 'presets': view['config']['presets'], **view}
    return json.loads(subprocess.check_output(['node', '-e', script], cwd=ROOT, text=True, input=json.dumps(state)))


def editor_ids(view):
    return {'editor_id': (view['preset_editor'] or {}).get('id'), 'entry_id': (view['preset_input'] or {}).get('id')}


def tap(app, name):
    """Press the button called name, sending what the page sends for it."""
    view = app.view()
    found = [button for button in buttons(view) if button['label'] == name]
    assert len(found) == 1, f"{len(found)} buttons named {name} on {view['screen']}"
    ids = editor_ids(view) if view['screen'] in ('preset_slots', 'preset_editor') else {}
    return app.action(found[0]['action'], **ids, **found[0]['payload'])


def swipe(app, direction):
    return app.action('swipe', direction=direction, from_top=True, **editor_ids(app.view()))


def places(view):
    return [(button['label'], button['rect'], button['size']) for button in buttons(view)]


class RidingAppCriteria(unittest.TestCase):
    def test_a_confirmed_message_goes_at_five_seconds_and_a_failed_one_waits_for_a_touch(self):
        clock = ManualClock()
        app = Application(clock=clock)

        def ride(tenths):
            for _ in range(tenths):
                clock.advance(0.1)
                app.view()
            return app.view()

        app.action('simulator_start')
        menu = places(swipe(app, 'left'))
        tap(app, 'Road')
        swipe(app, 'left')
        confirmed = ride(4)
        self.assertEqual(confirmed['preset_message'], {'text': 'Road, Confirmed', 'reason': None})
        self.assertEqual(places(confirmed), menu)
        self.assertEqual(ride(49)['preset_message'], {'text': 'Road, Confirmed', 'reason': None})
        self.assertIsNone(ride(1)['preset_message'])

        app.action('simulator_configure', control_submission='hang')
        for dismiss in ('interact', 'button_down'):
            with self.subTest(dismiss=dismiss):
                tap(app, 'Road')
                swipe(app, 'left')
                failed = ride(100)
                self.assertEqual(failed['screen'], 'presets')
                self.assertEqual(failed['preset_message']['reason'], 'Sending timed out')
                self.assertEqual(places(failed), menu)
                self.assertEqual(ride(100)['preset_message'], failed['preset_message'])
                self.assertIsNone(app.action(dismiss)['preset_message'])

    def test_a_swipe_up_goes_back_one_step_and_del_removes_a_digit_or_letter(self):
        app = Application(clock=ManualClock())
        self.assertEqual(swipe(app, 'up')['screen'], 'dashboard')
        swipe(app, 'left')
        self.assertEqual(swipe(app, 'up')['screen'], 'dashboard')

        swipe(app, 'down')
        tap(app, 'Presets')
        tap(app, '3 Road')
        tap(app, 'Road')
        self.assertEqual(tap(app, 'Del')['preset_input']['text'], 'Roa')
        state = swipe(app, 'up')
        self.assertEqual((state['screen'], state['preset_input']), ('preset_editor', None))
        self.assertEqual(swipe(app, 'up')['screen'], 'preset_slots')
        self.assertEqual(swipe(app, 'up')['screen'], 'settings')

        tap(app, 'Vibration alerts')
        tap(app, '>')
        tap(app, 'Not set')
        tap(app, '4')
        tap(app, '0')
        self.assertEqual(tap(app, 'Del')['threshold_entry']['text'], '4')
        self.assertEqual(swipe(app, 'up')['screen'], 'alerts')
        self.assertEqual(swipe(app, 'up')['screen'], 'settings')
        self.assertEqual(swipe(app, 'up')['screen'], 'dashboard')


class ServedPageCriteria(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.app = Application(clock=ManualClock())
        async with TestClient(TestServer(create_app(self.app))) as client:
            page = await client.get('/')
            self.assertEqual(page.status, 200, await page.text())
            script = re.search(r'src="(/assets/[^"]+\.js)"', await page.text())[1]
            self.script = await (await client.get(script)).text()

    async def test_the_page_lays_out_the_watch_as_the_watch_does_without_connect_wheel(self):
        self.assertIn((ROOT / 'watch/controls.js').read_text(), self.script)
        settings = swipe(self.app, 'down')
        self.assertEqual([button['label'] for button in buttons(settings)],
                         ['Sleep screen', 'Vibration alerts', 'Presets'])

    async def test_the_panel_has_four_headed_parts(self):
        self.assertEqual(re.findall(r'<h2 id="part-\w+">([^<]*)</h2>', self.script),
                         ['Live wheel', 'Simulator', 'Presets and alerts', 'Tools'])

    async def test_the_watch_takes_the_keyboard_and_names_its_buttons_and_screens(self):
        for markup in ('<div class="watch" role="application" aria-label="Watch" aria-describedby="watch" tabindex="0">',
                       '<button class="side-button" id="watch-button" aria-label="Watch physical button"',
                       '<p class="screen-reader" id="watch-said" aria-live="polite">'):
            self.assertIn(markup, self.script)
        # Each button over the watch is named by its label in the layout.
        self.assertRegex(self.script, r'setAttribute\("aria-label",\w+\.label\)')
        for screen in ('Riding dashboard', 'Preset menu', 'Settings', 'Alert editor', 'Threshold entry', 'Presets',
                       'Preset editor', 'Preset value editor'):
            self.assertIn(f'"{screen}"', self.script)
