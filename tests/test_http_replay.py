import json
from pathlib import Path
import tempfile
import unittest
import asyncio
import threading

from aiohttp.test_utils import TestClient, TestServer
from eucwatch import Application, ManualClock
from eucwatch.server import create_app
from eucwatch.recording import Recorder


class RecordingUIBoundary(unittest.IsolatedAsyncioTestCase):
    async def test_slow_storage_does_not_stop_behavior_without_browser_polling(self):
        with tempfile.TemporaryDirectory() as directory:
            entered, release = threading.Event(), threading.Event()
            def writer(path,lines):
                entered.set()
                release.wait(3)
                with path.open('a') as output:
                    output.writelines(lines)
            recorder = Recorder(Path(directory)/'slow.jsonl',writer=writer)
            client = TestClient(TestServer(create_app(recorder=recorder)))
            await client.start_server()
            try:
                origin = str(client.make_url('/')).rstrip('/')
                session = await (await client.get('/api/session')).json()
                await client.post('/api/action',headers={'Origin':origin,'X-EucWatch-Key':session['credential']},
                    json={'action':'simulator_start','id':'start','controller':session['controller'],'epoch':0})
                async with asyncio.timeout(2):
                    while not entered.is_set():
                        await asyncio.sleep(.01)
                await asyncio.sleep(.75)
                state = await (await client.get('/api/state')).json()
                self.assertGreaterEqual(state['diagnostics']['valid_frames'],4)
            finally:
                release.set()
                await client.close()

    async def test_raw_recording_download_and_read_only_replay_actions(self):
        with tempfile.TemporaryDirectory() as directory:
            recorder = Recorder(Path(directory) / 'session.jsonl')
            client = TestClient(TestServer(create_app(recorder=recorder)))
            await client.start_server()
            try:
                origin = str(client.make_url('/')).rstrip('/')
                session = await (await client.get('/api/session')).json()
                headers = {'Origin':origin, 'X-EucWatch-Key':session['credential']}
                async def action(name, **payload):
                    state=await (await client.get('/api/state')).json()
                    return await client.post('/api/action',headers=headers,json={
                        'controller':session['controller'], 'id':name,
                        'action':name, 'epoch':state['session'], **payload})
                await action('simulator_start', controlled=True)
                response = await client.get('/api/recording',headers=headers)
                self.assertEqual(response.status,200)
                captured = [json.loads(line) for line in (await response.text()).splitlines()]
                self.assertTrue(any(row['event']=='notification' for row in captured))
                fixture = Path('experiments/laptop-feasibility/evidence/fixture-recording.jsonl').read_text()
                response = await action('replay_start',recording=fixture)
                self.assertEqual(response.status,200)
                self.assertEqual((await response.json())['mode'],'replay')
                response = await action('simulator_emit')
                self.assertEqual(response.status,400)
            finally:
                await client.close()

    async def test_a_large_recording_loads_and_replays_each_new_ride_with_fresh_alert_signs(self):
        rows, clock = [], ManualClock()
        app = Application(clock=clock, event_sink=rows.append)
        def connect(wheel):
            session = app.transport_callback('live_start', wheel=wheel)['session']
            app.transport_callback('live_connected', session=session)
        fixture = Path('experiments/laptop-feasibility/evidence/fixture-recording.jsonl').read_text()
        def lose_the_wheel():  # valid readings, then none: the lost alert sign shows
            for line in fixture.splitlines():
                app.receive(app.session, bytes.fromhex(json.loads(line)['raw_hex']))
            clock.advance(2)
            app.tick()
        connect('A'); lose_the_wheel(); app.action('stop')
        stopped = len(rows) - 1
        connect('A')
        again = len(rows) - 1
        lose_the_wheel(); app.transport_callback('live_disconnected', session=app.session)
        gone = len(rows) - 1
        connect('B')
        padding = {**rows[-1], 'event': 'intent', 'pad': '"' * 32000}
        content = '\n'.join(json.dumps({**row, 'schema': 1, 'sequence': n}) for n, row in enumerate(rows + [padding] * 250))
        client = TestClient(TestServer(create_app()))
        await client.start_server()
        try:
            session = await (await client.get('/api/session')).json()
            headers = {'Origin': str(client.make_url('/')).rstrip('/'), 'X-EucWatch-Key': session['credential']}
            async def action(number, name, **payload):
                epoch = (await (await client.get('/api/state')).json())['session']
                return await (await client.post('/api/action', headers=headers, json={'action': name,
                    'id': str(number), 'controller': session['controller'], 'epoch': epoch, **payload})).json()
            self.assertEqual((await action(0, 'replay_start', recording=content)).get('mode'), 'replay')
            signs = [(await action(n + 1, 'replay_step'))['alert_signs'] for n in range(len(rows))]
            self.assertEqual([signs[at] for at in (stopped, again, gone, -1)], [['lost'], [], ['lost'], []])
        finally:
            await client.close()
