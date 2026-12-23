"""Acceptance tests of feature #84 on the laptop, through its HTTP server; Bluetooth is a stand-in."""
import asyncio, contextlib, json, pathlib, tempfile, types, unittest, uuid

from aiohttp.test_utils import TestClient, TestServer
from bleak.exc import BleakError
from eucwatch import Application, ManualClock, live, persistence, recording, server
from support import ADDRESS, SOURCE_FRAME, Client, Clients, Scanner


@contextlib.asynccontextmanager
async def served(app, **options):
    client = TestClient(TestServer(server.create_app(app, **options)))
    await client.start_server()
    session = await (await client.get('/api/session')).json()
    owner, headers = session['controller'], {'Origin': str(client.make_url('/')).rstrip('/'), 'X-EucWatch-Key': session['credential']}
    async def get(path):
        response = await client.get(path, headers=headers, params={'controller': owner})
        return response.status, await response.text()
    async def state(): return json.loads((await get('/api/state'))[1])
    async def act(action, **payload):
        body = {'controller': owner, 'id': uuid.uuid4().hex, 'action': action, 'epoch': app.session, **payload}
        response = await client.post('/api/action', headers=headers, json=body)
        return response.status, await response.json()
    try:
        yield types.SimpleNamespace(get=get, state=state, act=act, close=client.close)
    finally:
        with contextlib.suppress(RuntimeError):
            await client.close()


def stored(path):
    return served(Application(clock=ManualClock(), store=persistence.FileStore(path)))


async def save_alerts(web):
    await web.act('alerts_begin'), await web.act('alerts_save')


class Case(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory(); self.addCleanup(folder.cleanup); self.folder = pathlib.Path(folder.name)


class Settings(Case):
    async def test_settings_that_cannot_be_read_are_kept_through_the_next_save(self):
        path = self.folder / 'configuration.json'; backup = persistence.FileStore(path).backup
        damaged = [b'{"version":2,"cut":%d' % n for n in (1, 2, 3)]
        path.write_bytes(damaged[0]), backup.write_bytes(damaged[1])
        kept = lambda: {file.read_bytes() for file in self.folder.rglob('*') if file.is_file() and file not in (path, backup)}
        async with stored(path) as web:
            state = await web.state()
            self.assertEqual((state['settings_damaged'], state['config']['presets'][2]['name']), (True, 'Road'))
            await web.act('preset_begin', slot=3), await web.act('preset_update', editor_id=1, name='Commute')
            await web.act('preset_save', editor_id=1), await save_alerts(web)
        self.assertLessEqual(set(damaged[:2]), kept())
        async with stored(path) as web:
            self.assertFalse((await web.state())['settings_damaged'])
        path.write_bytes(damaged[2])
        async with stored(path) as web:
            state = await web.state()
            self.assertEqual((state['settings_damaged'], state['config']['presets'][2]['name']), (True, 'Commute'))
            await save_alerts(web)
        self.assertEqual(json.loads(path.read_bytes())['presets'][2]['name'], 'Commute')
        self.assertLessEqual(set(damaged), kept())


class Recording(Case):
    async def test_an_entry_that_cannot_be_stored_leaves_a_note_and_recording_goes_on(self):
        recorder = recording.Recorder(self.folder / 'ride.jsonl')
        async with served(Application(clock=ManualClock(), event_sink=recorder.record), recorder=recorder) as web:
            await web.act('interact'); self.assertEqual((await web.state())['recording']['left_out'], 0)
            await web.act('interact', junk='x' * 70000), await web.act('interact', junk=float('nan'))
            await web.act('alert_test', alert='pwm'); status, text = await web.get('/api/recording')
            self.assertEqual(status, 200, text); told = (await web.state())['recording']
            self.assertEqual((told['left_out'], told['error']), (2, None))
            rows = [json.loads(line) for line in text.splitlines()]
            self.assertEqual((len(rows), rows[0]['action'], rows[-1]['action']), (4, 'interact', 'alert_test'))
            for note in map(json.dumps, rows[1:3]):
                self.assertLess(len(note), 1000); self.assertIn('intent', note)
            status, body = await web.act('replay_start', recording=text); self.assertEqual(status, 200, body)


class Replay(Case):
    async def test_an_unreadable_replay_file_keeps_the_live_wheel_and_says_why(self):
        app, clients, errors = Application(clock=ManualClock()), Clients(), []
        async with served(app, live=live.LiveSession(app, scanner=Scanner(), client_factory=clients)) as web:
            await web.act('live_discover'), await web.act('live_select', address=ADDRESS)
            clients.created[0].emit(SOURCE_FRAME)
            good = json.dumps({'schema': 1, 'sequence': 0, 'receipt_elapsed_s': 0, 'session': 1, 'source': 'test', 'event': 'intent'})
            for content in ('not a recording', good + '\n{"schema":9}'):
                status, body = await web.act('replay_start', recording=content); self.assertEqual(status, 400, body)
                errors.append(body['error']); state = await web.state()
                self.assertTrue(clients.created[0].is_connected, 'the wheel stays connected')
                self.assertEqual((state['mode'], state['fresh'], state['live']['link']), ('live', True, 'subscribed'))
            self.assertTrue(all(errors)); self.assertNotEqual(*errors)


class FailingClock(ManualClock):
    fail = False

    def read(self):
        if self.fail:
            self.fail = False
            raise RuntimeError('Controlled background fault')
        return super().read()


class Background(Case):
    async def test_a_background_failure_is_told_and_closing_still_cleans_up(self):
        recorder, clients, clock = recording.Recorder(self.folder / 'ride.jsonl'), Clients(), FailingClock()
        app = Application(clock=ManualClock(), event_sink=recorder.record)
        wheel = live.LiveSession(app, scanner=Scanner(), client_factory=clients)
        async with served(app, live=wheel, recorder=recorder, clock=clock) as web:
            await web.act('live_discover'), await web.act('live_select', address=ADDRESS)
            self.assertIsNone((await web.state())['background_error']); clock.fail = True; await asyncio.sleep(.1)
            self.assertIn('Controlled background fault', (await web.state())['background_error'] or '')
            clients.created[0].emit(SOURCE_FRAME); await web.close()
        self.assertFalse(clients.created[0].is_connected, 'the wheel connection is ended')
        self.assertTrue(recorder.status()['closed']); self.assertIn(SOURCE_FRAME.hex(), recorder.path.read_text())


class Wheel(Client):
    """A client whose connect answers, is refused, or never answers."""
    answer = 'ok'

    async def connect(self):
        if self.answer == 'refused':
            raise BleakError('Controlled refusal')
        if self.answer == 'silent':
            await asyncio.Event().wait()
        await super().connect()


class Radio(Scanner):
    """A scan that takes delay seconds and finds the wheel only when there is one."""
    found, delay = True, 0

    async def discover(self, **options):
        await asyncio.sleep(self.delay)
        return await super().discover(**options) if self.found else {}


class Connection(Case):
    async def test_each_connection_state_and_failure_reason_is_told_apart(self):
        app, radio, clients = Application(clock=ManualClock()), Radio(), Clients(Wheel)
        wheel = live.LiveSession(app, scanner=radio, client_factory=clients, transport_timeout=.3, reconnect_delay=30)
        async with served(app, live=wheel) as web:
            async def during(action, **payload):
                task = asyncio.create_task(web.act(action, **payload)); await asyncio.sleep(.1)
                seen = (await web.state())['link_state']; await task; state = await web.state()
                return seen, state['link_state'], state['link_reason']

            radio.found, radio.delay = False, .2
            self.assertEqual((await during('live_discover'))[:2], ('searching', 'none_found'))
            radio.found, radio.delay = True, 0
            self.assertNotIn((await during('live_discover'))[1], ('none_found', 'searching', 'failed'))
            Wheel.answer = 'silent'; seen, after, silent = await during('live_select', address=ADDRESS)
            self.assertEqual((seen, after), ('connecting', 'failed')); Wheel.answer = 'refused'
            _, after, refused = await during('live_select', address=ADDRESS); self.assertEqual(after, 'failed')
            self.assertTrue(silent and refused); self.assertNotEqual(silent, refused); Wheel.answer = 'ok'
            await web.act('live_select', address=ADDRESS); clients.created[-1].lose_link(); await asyncio.sleep(.1)
            self.assertEqual((await web.state())['link_state'], 'reconnecting')
