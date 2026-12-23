import './style.css';
import { mountScenarios } from './scenarios';
import { mountBackup } from './backup';
import { alertNames, mountWatchScreen, watchMarkup, type AlertName, type View, type WatchInput } from './watch-screen';

interface Session { credential: string; controller: string | null }

document.querySelector<HTMLDivElement>('#app')!.innerHTML = `
  <main class="shell">
    <header class="masthead">
      <div><p class="eyebrow">Dedicated riding application</p><h1>Sherman L</h1></div>
      <span class="mode" id="mode">Starting application</span>
    </header>
    <div class="workspace">
      ${watchMarkup}
      <section class="panel" aria-labelledby="scenario-title">
        <h2 id="scenario-title">Wheel simulator</h2>
        <p class="intro">Protocol-shaped notifications pass through the application's real parser. Start a simulator session explicitly, then choose readings and failure scenarios.</p>
        <p class="status" id="backend-status" role="status">Connecting to application…</p>
        <div class="actions"><button id="start" class="primary" data-action="simulator_start" data-control>Start simulator</button><button id="stop" data-action="stop" data-control>End session</button></div>
        <label class="check"><input type="checkbox" id="controlled" checked>Controlled time (advance explicitly)</label>
        <div class="divider"></div>
        <form id="scenario">
          <div class="fields">
            <label>Speed (km/h)<input id="speed" type="number" min="0" max="150" step="0.1" value="25" required></label>
            <label>Pack voltage (V)<input id="voltage" type="number" min="0" max="200" step="0.01" value="138" required></label>
            <label>PWM (%)<input id="pwm" type="number" min="0" max="100" step="0.1" value="45" required></label>
          </div>
          <div class="fields" style="margin-top:16px">
            <label>Frame length<select id="length"><option>75</option><option>77</option><option selected>87</option><option>99</option></select></label>
            <label>Fragment size (bytes)<input id="fragment" type="number" min="1" max="99" value="20" required></label>
            <label>Watch battery (%)<input id="watch-battery" type="number" min="0" max="100" value="80" required></label>
          </div>
          <label style="margin-top:16px">Notification traffic<select id="traffic"><option value="normal">Normal</option><option value="paused">Paused (no valid readings)</option><option value="corrupt">Corrupt CRC</option></select></label>
          <div class="fields" style="margin-top:16px">
            <label>Setting submission<select id="control-submission"><option value="normal">Normal</option><option value="fail">Fail between writes</option><option value="hang">No completion</option></select></label>
            <label>Fail after write<input id="control-fail-after" type="number" min="0" max="3" value="1"></label>
            <label>Submission delay (s)<input id="control-submission-delay" type="number" min="0" max="30" value="0" step="0.1"></label>
          </div>
          <div class="fields" style="margin-top:16px">
            <label>Settings readback<select id="control-readback"><option value="normal">Matching</option><option value="missing">Missing</option><option value="mismatch">Mismatching</option><option value="partial">Only some match</option></select></label>
            <label>Readback delay (s)<input id="control-readback-delay" type="number" min="0" max="30" value="0" step="0.1"></label>
          </div>
          <div class="actions"><button type="submit" class="primary" data-action="simulator_configure" data-simulator>Send simulator readings</button><button type="button" id="emit" data-action="simulator_emit" data-simulator>Emit another frame</button></div>
        </form>
        <label>Advance elapsed time (s)<input id="advance-seconds" type="number" min="0" max="3600" step="0.1" value="1.1"></label>
        <div class="actions"><button id="advance" data-action="advance" data-simulator>Advance time</button><button id="disconnect" data-action="disconnect" data-simulator>Disconnect</button><button id="connect" data-action="connect" data-simulator>Reconnect</button></div>
        <p class="messages" id="message" role="alert"></p>
        <div class="divider"></div>
        <div class="metadata" id="diagnostics">Session not started.</div>
        <p class="metadata">Simulator results establish software behavior. Physical wheel and watch acceptance remains separate.</p>
        <p id="preset-outcome" role="status">No preset requested.</p>
        <pre class="metadata" id="preset-field-results"></pre>
        <div class="divider"></div>
        <h2>Session recording</h2>
        <p class="metadata" id="recording-status">Recording status unavailable.</p>
        <p class="messages" id="recording-error" role="alert"></p>
        <button id="recording-download" data-action="recording_download" disabled>Download recording</button>
        <div class="divider"></div>
        <h2>Read-only replay</h2>
        <p class="intro">Load a versioned JSONL recording to reproduce its notification boundaries and time gaps. Replay cannot submit wheel commands.</p>
        <label>Recording file<input id="replay-file" type="file" accept=".jsonl,application/json,application/x-ndjson"></label>
        <div class="actions"><button id="replay-load" data-action="replay_start" data-control>Load replay</button><button id="replay-step" data-action="replay_step" disabled>Step one event</button></div>
        <p class="metadata" id="replay-progress">No replay loaded.</p>
        <p class="metadata replay-provenance" id="replay-provenance"></p>
        <div class="divider"></div>
        <h2>Live Sherman L connection</h2>
        <p class="intro">Discover Bluetooth devices explicitly, then select your wheel. The backend uses ordinary-user BlueZ/Bleak; this panel does not use browser Bluetooth.</p>
        <button id="live-discover" data-action="live_discover" data-control>Discover devices</button>
        <label style="margin-top:16px">Discovered device<select id="live-device"><option value="">Discover devices first</option></select></label>
        <div class="actions"><button id="live-select" data-action="live_select" data-control>Connect selected wheel</button><button id="live-disconnect" data-action="live_disconnect" data-control>Disconnect live wheel</button></div>
        <p class="metadata" id="live-status">Live transport is not active.</p>
        <p class="messages" id="live-error" role="alert"></p>
        <p class="metadata" id="live-diagnostics"></p>
        <p class="metadata" id="live-provenance">Physical live evidence remains pending until observed.</p>
        <div class="divider"></div>
        <h2>Vibration alerts</h2>
        <p class="intro">Edit the saved alert settings here or in watch Settings. Changes require Save; Cancel and watch back-navigation discard the draft.</p>
        <button id="alerts-edit" data-action="alerts_begin" data-control>Edit alerts</button>
        <form id="alerts-editor">
          ${alertNames.map(name => `<div class="alert-row"><label class="check"><input id="alert-${name}-enabled" type="checkbox"><span id="alert-${name}-label"></span></label>${name === 'lost' ? '<span class="metadata">One weak pulse per interruption</span>' : `<label>Threshold (<span id="alert-${name}-unit"></span>)<input id="alert-${name}-threshold" type="number" min="0" step="any" placeholder="Not configured"></label>`}<button type="button" data-alert-test="${name}" data-control>Test pattern</button></div>`).join('')}
          <div class="actions"><button type="submit" id="alerts-save" data-action="alerts_save" class="primary">Save alerts</button><button type="button" id="alerts-cancel" data-action="alerts_cancel">Cancel</button></div>
        </form>
        <p class="metadata" id="alerts-status">Loading saved settings…</p>
        <p class="messages" id="persistence-error" role="alert"></p>
        <div class="vibration-output"><p id="vibration-status" role="status">Simulated vibration output · idle</p><pre id="vibration-trace" aria-label="Timestamped simulated vibration pulse trace"></pre></div>
        <p class="metadata">Pulse traces establish software timing. Physical vibration effectiveness requires watch acceptance.</p>
        <div class="divider"></div>
        <h2>Riding presets</h2>
        <p class="intro">Edit all four saved presets locally through watch Settings → Presets, without a wheel connection. Keypad OK accepts one value into the unsaved draft; keypad Cancel discards only that entry. Close the keypad before changing fields. Save stores the whole preset; Cancel on a field display discards the whole draft.</p>
        <p class="metadata">Only choosing a preset in the riding menu applies its saved included values to the wheel. Saving locally is separate from wheel confirmation. Replay cannot send wheel commands.</p>
      </section>
    </div>
  </main>`;

const status = document.querySelector<HTMLElement>('#backend-status')!;
const message = document.querySelector<HTMLElement>('#message')!;
let session: Session | null = null;
let current: View | null = null;
let available = false;
let submitting = false;
let loadingReplay = false;
let replayLoadGeneration = 0;
// The refusal of an alert editor request that never reached the Application (transport, lease, session): the
// editor's own refusals arrive as its reason in the view.
let undeliveredAlertError = '';
let presetError = '';
const documentId = crypto.randomUUID();
let liveError = '';
let discoveredDevices = '';
let rendered = '';
const controllerStorageKey = 'sherman-l-controller';
let readGeneration = 0;
let acquiringSession: Promise<Session> | null = null;


function storedController(): string | null {
  try { return sessionStorage.getItem(controllerStorageKey); } catch { return null; }
}

async function acquireSession(): Promise<Session> {
  if (!acquiringSession) {
    const token = storedController();
    const query = token ? `?controller=${encodeURIComponent(token)}` : '';
    acquiringSession = read<Session>(`/api/session${query}${query ? '&' : '?'}document=${encodeURIComponent(documentId)}`).then(result => {
      if (result.controller) {
        try { sessionStorage.setItem(controllerStorageKey, result.controller); } catch { /* Storage is optional. */ }
      }
      return result;
    }).finally(() => { acquiringSession = null; });
  }
  return acquiringSession;
}

function setControls(): void {
  watch.enable(available && !!session?.controller);
  document.querySelectorAll<HTMLButtonElement>('[data-control]').forEach(button => {
    button.disabled = !available || !session?.controller || submitting;
  });
  document.querySelectorAll<HTMLButtonElement>('[data-simulator]').forEach(button => {
    button.disabled = !available || !session?.controller || submitting || current?.mode !== 'simulator';
  });
  document.querySelector<HTMLButtonElement>('#advance')!.disabled = !available || !session?.controller || submitting || !current?.controlled || current.mode !== 'simulator';
  document.querySelector<HTMLButtonElement>('#replay-load')!.disabled ||= loadingReplay;
  document.querySelector<HTMLButtonElement>('#replay-step')!.disabled = !available || !session?.controller || submitting || current?.mode !== 'replay' || !current.replay || current.replay.finished;
  document.querySelector<HTMLButtonElement>('#recording-download')!.disabled = !available || !session?.credential || !current?.recording;
  const editable = available && !!session?.controller && !submitting && !!current?.alerts_draft;
  document.querySelectorAll<HTMLInputElement>('#alerts-editor input').forEach(input => { input.disabled = !editable; });
  document.querySelector<HTMLButtonElement>('#alerts-save')!.disabled = !editable;
  document.querySelector<HTMLButtonElement>('#alerts-cancel')!.disabled = !editable;
  document.querySelector<HTMLButtonElement>('#live-discover')!.disabled ||= !current?.live || (current?.mode === 'live' && current.connected);
  document.querySelector<HTMLButtonElement>('#live-select')!.disabled ||= !current?.live || !document.querySelector<HTMLSelectElement>('#live-device')!.value;
  document.querySelector<HTMLButtonElement>('#live-disconnect')!.disabled ||= !current?.live || current.mode !== 'live';
  document.querySelector<HTMLSelectElement>('#live-device')!.disabled = !available || submitting || !current?.live?.devices.length;
  updateBackup(!submitting && available && !!session?.controller);
  updateScenarios(!submitting && available && !!session?.controller);
}

function render(view: View | null): void {
  const key = JSON.stringify([view, available, undeliveredAlertError, presetError, liveError]);
  if (key === rendered) return;
  rendered = key;
  document.querySelector<HTMLElement>('#mode')!.textContent = view?.mode === 'simulator' ? 'SIMULATOR' : view?.mode === 'replay' ? 'READ-ONLY REPLAY' : view?.mode === 'live' ? 'LIVE WHEEL' : 'IDLE · NO WHEEL';
  if (view) document.querySelector<HTMLElement>('#diagnostics')!.textContent = `Session ${view.session} · Valid frames: ${view.diagnostics.valid_frames} · CRC/format rejects: ${view.diagnostics.rejected_frames} · Resume events: ${view.diagnostics.resume_events}`;
  const outcome=view?.preset_attempt;
  document.querySelector<HTMLElement>('#preset-outcome')!.textContent=outcome ? `${outcome.name} · ${outcome.pending ? 'Applying' : outcome.kind==='preset' && outcome.status==='Confirmed' && !view?.confirmed_preset ? 'Previous result Confirmed; current confirmation lost' : outcome.status}${outcome.reason ? ` · ${outcome.reason}` : ''}${!outcome.pending && (outcome.status!=='Confirmed' || (outcome.kind==='preset' && !view?.confirmed_preset)) ? ' · Some settings may have changed; the previous preset is not assured.' : ''}` : 'No preset requested.';
  document.querySelector<HTMLElement>('#preset-field-results')!.textContent=outcome ? Object.entries(outcome.fields).map(([field,result])=>`${field.replaceAll('_',' ')}: requested ${result.requested}, ${result.submitted_s === null ? 'not submitted' : 'submitted'}, actual ${result.actual ?? 'unknown'} · ${result.state}`).join('\n')+`\nRequested ${outcome.requested_s.toFixed(3)} s · submission ${outcome.submitted_s===null ? 'incomplete' : outcome.submitted_s.toFixed(3)+' s'}` : '';
  const recording = view?.recording;
  document.querySelector<HTMLElement>('#recording-status')!.textContent = recording ? `${recording.closed ? 'Closed recording' : 'Recording'} · ${recording.written} events written · ${recording.queued} queued · ${recording.rejected} rejected${!available ? ' · last known status' : ''}` : 'Recording is not enabled for this application session.';
  document.querySelector<HTMLElement>('#recording-error')!.textContent = recording?.error ? `Recording failure: ${recording.error}` : '';
  const replay = view?.replay;
  document.querySelector<HTMLElement>('#replay-progress')!.textContent = replay ? `${replay.finished ? 'Replay finished' : 'Read-only replay'} · ${replay.position} / ${replay.total} events · elapsed ${(view?.elapsed_s ?? 0).toFixed(2)} s` : 'No replay loaded.';
  document.querySelector<HTMLElement>('#replay-provenance')!.textContent = replay ? `${replay.name} · Source: ${replay.source} · SHA-256: ${replay.sha256}` : '';
  const live = view?.live;
  const devices = JSON.stringify(live?.devices ?? []);
  if (devices !== discoveredDevices) {
    discoveredDevices = devices;
    const select = document.querySelector<HTMLSelectElement>('#live-device')!;
    const selected = select.value;
    select.replaceChildren(new Option(live?.devices.length ? 'Select your wheel' : 'No discovered devices', ''));
    for (const device of live?.devices ?? []) select.add(new Option(`${device.name} · ${device.address} · ${device.rssi} dBm`, device.address));
    if (Array.from(select.options).some(option => option.value === selected)) select.value = selected;
    else if (live?.selected && Array.from(select.options).some(option => option.value === live.selected)) select.value = live.selected;
    setControls();
  }
  document.querySelector<HTMLElement>('#live-status')!.textContent = live ? `Live transport: ${live.link}${live.selected ? ` · ${live.selected}` : ''} · ${live.firmware ? `CRC-valid Sherman L telemetry · firmware ${live.firmware}` : 'Wheel identity pending valid telemetry'}` : 'Live transport is unavailable in this application session.';
  document.querySelector<HTMLElement>('#live-error')!.textContent = liveError || live?.error || '';
  document.querySelector<HTMLElement>('#live-diagnostics')!.textContent = live ? `${live.notifications} notifications · ${live.valid_frames} valid frames · ${live.rejected_frames} rejects · ${live.notification_rate_hz === null ? 'Cadence pending' : `${live.notification_rate_hz.toFixed(2)} notifications/s`} · max notification gap ${live.maximum_notification_gap_s.toFixed(3)} s · max frame gap ${live.maximum_frame_gap_s.toFixed(3)} s · ${live.disconnects} disconnects · ${live.reconnections} reconnections` : '';
  document.querySelector<HTMLElement>('#live-provenance')!.textContent = live?.provenance ?? 'Physical live evidence remains pending until observed.';
  const definitions = view?.alert_definitions;
  if (definitions) {
    for (const name of alertNames) {
      document.querySelector<HTMLElement>(`#alert-${name}-label`)!.textContent = definitions[name].label;
      const limit = definitions[name].limit;
      if (limit !== null) {
        document.querySelector<HTMLElement>(`#alert-${name}-unit`)!.textContent = definitions[name].unit;
        document.querySelector<HTMLInputElement>(`#alert-${name}-threshold`)!.max = String(limit);
      }
    }
  }
  const alertLabel = (name: AlertName): string => definitions?.[name].label ?? name;
  const alerts = view?.alerts_draft ?? view?.config?.alerts;
  if (alerts) {
    for (const name of alertNames) {
      const enabled = document.querySelector<HTMLInputElement>(`#alert-${name}-enabled`)!;
      if (document.activeElement !== enabled) enabled.checked = alerts[name].enabled;
      if (name !== 'lost') {
        const input = document.querySelector<HTMLInputElement>(`#alert-${name}-threshold`)!;
        if (document.activeElement !== input) input.value = alerts[name].threshold === null ? '' : String(alerts[name].threshold);
      }
    }
    document.querySelector<HTMLElement>('#alerts-status')!.textContent = view?.alerts_draft ? 'Unsaved draft · Save or Cancel explicitly' : `Saved alert settings · revision ${view?.config?.revision}`;
  }
  document.querySelector<HTMLElement>('#persistence-error')!.textContent = view?.persistence_error ? `Configuration could not be saved: ${view.persistence_error}` : '';
  const vibration = view?.vibration;
  const vibrationStatus = document.querySelector<HTMLElement>('#vibration-status')!;
  vibrationStatus.textContent = vibration?.current ? `Simulated vibration · ${alertLabel(vibration.current.alert)}${vibration.current.test ? ' test' : ''} · pulse ${vibration.current.duration_s * 1000} ms` : 'Simulated vibration output · idle';
  vibrationStatus.classList.toggle('active', !!vibration?.current);
  document.querySelector<HTMLElement>('#vibration-trace')!.textContent = vibration?.events.map(event => `${event.at_s.toFixed(3)} s · ${alertLabel(event.alert)}${event.test ? ' test' : ''} · ${event.phase} · ${event.duration_s * 1000} ms`).join('\n') ?? '';
  watch.render(view, available, undeliveredAlertError, presetError);
}

async function read<T>(path: string): Promise<T> {
  const response = await fetch(path, { cache: 'no-store', signal: AbortSignal.timeout(1500) });
  if (!response.ok) throw new Error(`Application returned ${response.status}`);
  return response.json() as Promise<T>;
}

// A read started after this one supersedes it, and its answer is dropped. refresh() then resolves only when the
// superseding read has, so its caller (an action that just completed, say) never goes on with a view read before
// it called.
let latestRefresh: Promise<void> = Promise.resolve();

function refresh(): Promise<void> {
  const generation=++readGeneration;
  const settled=readState(generation).then(() => generation===readGeneration ? undefined : latestRefresh);
  latestRefresh=settled;
  return settled;
}

async function readState(generation: number): Promise<void> {
  try {
    if (!session?.controller) {
      const acquired=await acquireSession();
      if(generation!==readGeneration) return;
      session=acquired;
    }
    const owner=session;
    const query = session.controller && document.visibilityState === 'visible' ? `?controller=${encodeURIComponent(session.controller)}` : '';
    const view = await read<View>(`/api/state${query}`);
    if(generation!==readGeneration || owner!==session) return;
    current=view;
    available = true;
    status.textContent = session.controller ? 'Application ready' : 'Viewing only · another window controls this session';
    status.classList.remove('error');
  } catch {
    if(generation!==readGeneration) return;
    available = false;
    session = null;
    status.textContent = 'Application unavailable · controls disabled';
    status.classList.add('error');
  }
  setControls();
}

async function action(actionName: string, payload: Record<string, unknown> = {}): Promise<boolean> {
  return await submitAction(actionName, payload) !== null;
}

function alertEditorAction(actionName: string): boolean { return actionName.startsWith('alerts_') || actionName.startsWith('threshold_'); }

// The view the Application answered this action's own request with, or null when the action was not
// sent or was refused. A later state read may fail or be superseded; this view is this action's result.
async function submitAction(actionName: string, payload: Record<string, unknown> = {}): Promise<View | null> {
  if (!available || !session?.controller || submitting) return null;
  if (['simulator_start', 'stop', 'connect', 'replay_start', 'live_select', 'live_disconnect'].includes(actionName)) replayLoadGeneration++;
  submitting = true;
  setControls();
  message.textContent = '';
  if (alertEditorAction(actionName)) undeliveredAlertError = '';
  let delivered = false;
  if (actionName.startsWith('preset_')) presetError = '';
  if (actionName.startsWith('live_')) liveError = '';
  try {
    const response = await fetch('/api/action', {
      method: 'POST',
      signal: AbortSignal.timeout(actionName === 'live_discover' ? 10000 : actionName.startsWith('live_') ? 35000 : 1500),
      headers: { 'Content-Type': 'application/json', 'X-EucWatch-Key': session.credential },
      body: JSON.stringify({ id: crypto.randomUUID(), controller: session.controller, action: actionName, epoch:current?.session, ...payload }),
    });
    if (!response.ok) {
      if (response.status === 403) {
        session = null;
        available = false;
      }
      const result = await response.json() as { error?: string; refused_by?: string };
      delivered = result.refused_by === 'application';
      // The Application's refusal may have set the editor's reason: show it now, not at the next poll.
      if (delivered) await refresh();
      throw new Error(result.error ?? `Action refused (${response.status})`);
    }
    const answered = await response.json() as View;
    await refresh();
    return answered;
  } catch (error) {
    message.textContent = error instanceof Error ? error.message : 'Action could not be sent';
    if (alertEditorAction(actionName) && !delivered) undeliveredAlertError = message.textContent;
    if (actionName.startsWith('preset_')) presetError = message.textContent;
    if (actionName.startsWith('live_')) liveError = message.textContent;
    return null;
  } finally {
    submitting = false;
    setControls();
  }
}

function number(id: string): number { return Number(document.querySelector<HTMLInputElement>(`#${id}`)!.value); }


document.querySelector('#alerts-edit')!.addEventListener('click', () => void action('alerts_begin'));
document.querySelector('#alerts-editor')!.addEventListener('submit', event => { event.preventDefault(); enqueueWatch('alerts_save'); });
document.querySelector('#alerts-cancel')!.addEventListener('click', () => { enqueueWatch('alerts_cancel'); });
document.querySelectorAll<HTMLButtonElement>('[data-alert-test]').forEach(button => { button.addEventListener('click', () => void action('alert_test', { alert: button.dataset.alertTest })); });
for (const name of alertNames) {
  const update = (): void => {
    const enabled = document.querySelector<HTMLInputElement>(`#alert-${name}-enabled`)!.checked;
    const threshold = name === 'lost' ? undefined : document.querySelector<HTMLInputElement>(`#alert-${name}-threshold`)!.value;
    enqueueWatch('alerts_update', { alert: name, enabled, ...(threshold === undefined ? {} : { threshold: threshold === '' ? null : Number(threshold) }) });
  };
  document.querySelector(`#alert-${name}-enabled`)!.addEventListener('change', update);
  if (name !== 'lost') document.querySelector(`#alert-${name}-threshold`)!.addEventListener('change', update);
}

document.querySelector('#start')!.addEventListener('click', () => void action('simulator_start', { controlled: document.querySelector<HTMLInputElement>('#controlled')!.checked }));
document.querySelector('#stop')!.addEventListener('click', () => void action('stop'));
document.querySelector('#scenario')!.addEventListener('submit', async event => {
  event.preventDefault();
  const configured = await action('simulator_configure', {
    speed_kmh: number('speed'), voltage_V: number('voltage'), pwm_percent: number('pwm'),
    watch_battery_percent: number('watch-battery'), frame_length: number('length'),
    fragment_size: number('fragment'), traffic: document.querySelector<HTMLSelectElement>('#traffic')!.value,
    control_submission:document.querySelector<HTMLSelectElement>('#control-submission')!.value,
    control_fail_after:number('control-fail-after'),control_submission_delay_s:number('control-submission-delay'),
    control_readback:document.querySelector<HTMLSelectElement>('#control-readback')!.value,control_delay_s:number('control-readback-delay'),
  });
  if (configured) await action('simulator_emit');
});
document.querySelector('#emit')!.addEventListener('click', () => void action('simulator_emit'));
document.querySelector('#advance')!.addEventListener('click', () => void action('advance', { seconds: number('advance-seconds') }));
document.querySelector('#disconnect')!.addEventListener('click', () => void action('disconnect'));
document.querySelector('#connect')!.addEventListener('click', () => void action('connect', { mode: 'simulator', controlled: document.querySelector<HTMLInputElement>('#controlled')!.checked }));
document.querySelector('#controlled')!.addEventListener('change', setControls);
document.querySelector('#live-discover')!.addEventListener('click', () => void action('live_discover'));
document.querySelector('#live-select')!.addEventListener('click', () => void action('live_select', { address: document.querySelector<HTMLSelectElement>('#live-device')!.value }));
document.querySelector('#live-disconnect')!.addEventListener('click', () => void action('live_disconnect'));
document.querySelector('#live-device')!.addEventListener('change', setControls);
document.querySelector('#replay-step')!.addEventListener('click', () => void action('replay_step'));
document.querySelector('#replay-load')!.addEventListener('click', async () => {
  const file = document.querySelector<HTMLInputElement>('#replay-file')!.files?.[0];
  if (!file) { message.textContent = 'Choose a JSONL recording before loading replay.'; return; }
  loadingReplay = true;
  setControls();
  const generation = replayLoadGeneration;
  const wheelSession = current?.session;
  const controller = session?.controller;
  const credential = session?.credential;
  try {
    const recording = await file.text();
    if (generation !== replayLoadGeneration || wheelSession !== current?.session || controller !== session?.controller || credential !== session?.credential) return;
    await action('replay_start', { recording, name: file.name });
  } catch (error) {
    message.textContent = error instanceof Error ? error.message : 'Could not read the selected recording.';
  } finally {
    loadingReplay = false;
    setControls();
  }
});
document.querySelector('#recording-download')!.addEventListener('click', async () => {
  if (!available || !session?.credential) return;
  try {
    const response = await fetch('/api/recording', { headers: { 'X-EucWatch-Key': session.credential }, cache: 'no-store', signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error(`Recording download unavailable (${response.status}).`);
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = 'sherman-l-session.jsonl';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) {
    message.textContent = error instanceof Error ? error.message : 'Recording download failed.';
  }
});

let watchChain: Promise<unknown> = Promise.resolve();
let inputGeneration = 0;
const watch = mountWatchScreen({
  view: () => current,
  controls: () => available && !!session?.controller,
  submitting: () => submitting,
  enqueue: enqueueWatch,
  enqueueInput,
});
const updateScenarios=mountScenarios(action,()=>current?.scenario ?? null,()=>JSON.stringify([inputGeneration,current?.session,session?.credential]));
const updateBackup=mountBackup(submitAction,()=>current,()=>JSON.stringify([inputGeneration,current?.session,current?.config.revision,session?.credential]));
function enqueueWatch(actionName: string, payload: Record<string, unknown> = {}): Promise<unknown> {
  return enqueueInput(() => ({ action: actionName, payload }));
}
// Inputs run in order; each is resolved when its turn comes, after earlier inputs' views.
function enqueueInput(resolve: () => WatchInput | null): Promise<unknown> {
  const wheelSession = current?.session;
  const controller = session?.controller;
  const generation = inputGeneration;
  watchChain = watchChain.then(() => {
    if (generation !== inputGeneration || current?.session !== wheelSession || session?.controller !== controller) return false;
    const input = resolve();
    return input ? action(input.action, input.payload) : false;
  });
  return watchChain;
}

function releaseForLifecycle(): void {
  replayLoadGeneration++;
  inputGeneration++;
  const pressed = watch.release();
  if (!pressed || !session?.controller) return;
  // A release is safe even if its matching down was interrupted. Do not retry
  // or submit any new press when the document loses its input lifecycle.
  void fetch('/api/action', {
    method: 'POST', keepalive: true,
    headers: { 'Content-Type': 'application/json', 'X-EucWatch-Key': session.credential },
    body: JSON.stringify({ id: crypto.randomUUID(), controller: session.controller, action: 'button_up', epoch:current?.session }),
  }).catch(() => { /* The backend input lease also releases abandoned presses. */ });
}
window.addEventListener('pagehide', releaseForLifecycle);
window.addEventListener('blur', releaseForLifecycle);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') releaseForLifecycle();
});

// Polling is sequential. Rendering has its own five-Hz limit so a slow poll
// cannot hide authoritative state returned by a completed action.
async function poll(): Promise<void> {
  await refresh();
  window.setTimeout(() => void poll(), 200);
}
window.setInterval(()=>render(current),200);
void poll();
