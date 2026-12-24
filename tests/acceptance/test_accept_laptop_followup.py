"""Acceptance tests of feature #110 on the laptop, through its HTTP server; Bluetooth is a stand-in."""
import asyncio, contextlib, json, pathlib, re, tempfile, types, unittest, uuid

from aiohttp.test_utils import TestClient, TestServer
from eucwatch import Application, ManualClock, live, persistence, server
from eucwatch.configuration import default_configuration
from support import ADDRESS, SOURCE_FRAME, Client, Clients, Scanner


@contextlib.asynccontextmanager
async def served(app, **options):
    client = TestClient(TestServer(server.create_app(app, **options)))
    await client.start_server()
    session = await (await client.get('/api/session')).json()
    owner, headers = session['controller'], {'Origin': str(client.make_url('/')).rstrip('/'), 'X-EucWatch-Key': session['credential']}
    async def state():
        response = await client.get('/api/state', headers=headers, params={'controller': owner})
        return await response.json()
    async def act(action, **payload):
        body = {'controller': owner, 'id': uuid.uuid4().hex, 'action': action, 'epoch': app.session, **payload}
        response = await client.post('/api/action', headers=headers, json=body)
        return response.status, await response.text()
    try:
        yield types.SimpleNamespace(state=state, act=act)
    finally:
        await client.close()


class Reconnect(unittest.IsolatedAsyncioTestCase):
    async def test_a_battery_still_low_does_not_vibrate_again_after_the_wheel_reconnects(self):
        pulses, clock, clients = [], ManualClock(), Clients()
        app = Application(clock=clock, vibration_output=pulses.append)
        wheel = live.LiveSession(app, scanner=Scanner(), client_factory=clients, reconnect_delay=0)
        vibrations = lambda: sum(row['alert'] == 'battery' and row['phase'] == 'start' for row in pulses)
        async with served(app, live=wheel) as web:
            async def ride():
                async with asyncio.timeout(2):
                    while (await web.state())['link_state'] != 'connected':
                        await asyncio.sleep(.01)
                for _ in range(2):
                    clients.created[-1].emit(SOURCE_FRAME)
                    clock.advance(2)
                    await asyncio.sleep(.05)

            await web.act('alerts_begin')
            await web.act('alerts_update', alert='battery', enabled=True, threshold=100)
            await web.act('alerts_save')
            await web.act('live_discover'), await web.act('live_select', address=ADDRESS)
            await ride()
            self.assertEqual(vibrations(), 1)
            clients.created[-1].lose_link()
            await ride()
            self.assertEqual((len(clients.created), vibrations()), (2, 1), 'the link was lost and taken up again')
            await web.act('live_disconnect'), await web.act('live_select', address=ADDRESS)
            await ride()
            self.assertEqual((len(clients.created), vibrations()), (3, 1), 'disconnected and connected again')


class LibraryError(Exception):
    """An error type nobody can have listed."""


class Broken(Client):
    """A client that raises error from the call named fails."""
    fails = error = None

    async def connect(self):
        if self.fails == 'connect':
            raise self.error
        await super().connect()

    async def start_notify(self, *args, **options):
        if self.fails == 'start_notify':
            raise self.error
        await super().start_notify(*args, **options)

    async def disconnect(self):
        await super().disconnect()  # The link does end; the library raises all the same.
        if self.fails == 'disconnect':
            raise self.error


class Connection(unittest.IsolatedAsyncioTestCase):
    async def test_the_app_keeps_working_after_an_unexpected_error_from_the_bluetooth_library(self):
        fault = LibraryError('Controlled library fault')
        for fails, error in (('connect', EOFError()), ('start_notify', fault), ('disconnect', fault)):
            with self.subTest(fails):
                app, clients = Application(clock=ManualClock()), Clients(Broken)
                wheel = live.LiveSession(app, scanner=Scanner(), client_factory=clients)
                async with served(app, live=wheel) as web:
                    async def answers(action, **payload):
                        async with asyncio.timeout(2):
                            status, text = await web.act(action, **payload)
                        self.assertEqual(status, 200, f'{action}: {text}')
                        return await web.state()

                    Broken.fails, Broken.error = fails, error
                    await web.act('live_discover')
                    async with asyncio.timeout(2):
                        await web.act('live_select', address=ADDRESS)
                        if fails == 'disconnect':
                            await web.act('live_disconnect')
                    if fails != 'disconnect':
                        state = await web.state()
                        self.assertEqual(state['link_state'], 'failed')
                        self.assertTrue(state['link_reason'])
                    Broken.fails = None
                    await answers('live_disconnect')
                    self.assertEqual((await answers('live_select', address=ADDRESS))['link_state'], 'connected')
                    clients.created[-1].emit(SOURCE_FRAME)
                    self.assertTrue((await web.state())['fresh'])
                    await answers('live_disconnect')
                    self.assertFalse(clients.created[-1].is_connected)
                    self.assertEqual((await answers('simulator_start', controlled=True))['mode'], 'simulator')


def settings(name='Road', speed=None):
    """A saved settings file; name is Preset 3's, speed the High speed threshold."""
    value = default_configuration()
    value['presets'][2]['name'], value['alerts']['speed']['threshold'] = name, speed
    return json.dumps(value).encode()


class Settings(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = pathlib.Path(folder.name)

    async def test_a_settings_file_damaged_in_an_unusual_way_does_not_stop_the_app(self):
        brackets, number, good = b'[' * 20000, settings(speed=int('9' * 400)), settings('Commute')
        cases = ((brackets, None, 'Road'), (brackets, good, 'Commute'), (number, good, 'Commute'), (number, brackets, 'Road'))
        for index, (active, backup, name) in enumerate(cases):
            with self.subTest(index):
                folder = self.folder / str(index)
                folder.mkdir()
                store = persistence.FileStore(folder / 'configuration.json')
                store.path.write_bytes(active)
                if backup:
                    store.backup.write_bytes(backup)
                async with served(Application(clock=ManualClock(), store=store)) as web:
                    state = await web.state()
                    self.assertEqual((state['settings_damaged'], state['config']['presets'][2]['name']), (True, name))
                    self.assertIn('Settings damaged', state['persistence_error'])
                    self.assertNotIn(self.folder.name, json.dumps(state))
                    self.assertEqual(store.path.read_bytes(), active, 'the file is left as it is')
                    await web.act('alerts_begin')
                    status, text = await web.act('alerts_save')
                    self.assertEqual((status, (await web.state())['persistence_error']), (200, None), text)
                    self.assertIn(active, [file.read_bytes() for file in folder.iterdir()], 'a Save keeps the damaged file')

    async def test_a_save_that_cannot_be_written_says_why_without_a_file_path(self):
        taken, locked = self.folder / 'taken' / 'configuration.json', self.folder / 'locked' / 'configuration.json'
        told = []
        for path, block in ((taken, lambda: taken.mkdir(parents=True)), (locked, lambda: locked.parent.chmod(0o500))):
            path.parent.mkdir()
            async with served(Application(clock=ManualClock(), store=persistence.FileStore(path))) as web:
                block()
                await web.act('alerts_begin')
                status, text = await web.act('alerts_save')
                state = await web.state()
                path.parent.chmod(0o700)
                self.assertNotIn(self.folder.name, text + json.dumps(state))
                message = state['persistence_error']
                self.assertTrue(message, f'{status}: {text}')
                self.assertNotRegex(message, r'Errno|[A-Za-z]Error|/')
                told.append(re.sub(r'\d+', '', message))
        self.assertNotEqual(*told, 'the message says why: two different causes read differently')
        # The next start cannot read what stands there either, with or without a last good copy.
        for backup in (None, settings()):
            store = persistence.FileStore(taken)
            if backup:
                store.backup.write_bytes(backup)
            async with served(Application(clock=ManualClock(), store=store)) as web:
                self.assertNotIn(self.folder.name, json.dumps(await web.state()))
