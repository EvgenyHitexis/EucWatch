/** The panel beside the watch: what it shows of the view and what its controls ask for. */
import { mountScenarios } from './scenarios';
import { mountBackup } from './backup';
import { errorLine } from './error-line';
import { alertNames, type AlertName, type View } from './watch-screen';

export interface Session { credential: string; controller: string | null }

const errorLines = (...controls: string[]): string => controls.map(errorLine).join('');
const errorSlot = (control: string): HTMLElement => document.querySelector<HTMLElement>(`[data-error-for="${control}"]`)!;

export function showError(control: string, text: string): void { errorSlot(control).textContent = text; }

// What a failed request says: this page's own errors are sentences; the browser's (a time limit, a lost
// line, an answer that is no JSON) carry a developer's words.
export function requestFailure(error: unknown): string {
  return error instanceof Error && error.constructor === Error ? error.message : 'The application did not answer';
}

export const panelMarkup = `<div class="panel">
        <p class="status" id="backend-status" role="status">Connecting to application…</p>
        <p class="messages" id="background-error" role="alert"></p>
        <p class="messages" id="settings-problem" role="alert"></p>
        <section class="part" aria-labelledby="part-live">
          <h2 id="part-live">Live wheel</h2>
          <p class="intro">Discover Bluetooth devices explicitly, then select your wheel. The backend uses ordinary-user BlueZ/Bleak; this panel does not use browser Bluetooth.</p>
          <button id="live-discover" data-action="live_discover" data-control>Discover devices</button>
          ${errorLines('live-discover')}
          <label class="spaced">Discovered device<select id="live-device"><option value="">Discover devices first</option></select></label>
          <div class="actions"><button id="live-select" data-action="live_select" data-control>Connect selected wheel</button><button id="live-disconnect" data-action="live_disconnect" data-control>Disconnect live wheel</button></div>
          ${errorLines('live-select', 'live-disconnect')}
          <p class="metadata" id="live-status">Live transport is not active.</p>
          <p class="messages" id="live-error" role="alert"></p>
          <p class="metadata" id="live-diagnostics"></p>
          <p class="metadata" id="live-provenance">Physical live evidence remains pending until observed.</p>
        </section>
        <section class="part" aria-labelledby="part-simulator">
          <h2 id="part-simulator">Simulator</h2>
          <p class="intro">Protocol-shaped notifications pass through the application's real parser. Start a simulator session explicitly, then choose readings and failure scenarios.</p>
          <div class="actions"><button id="start" class="primary" data-action="simulator_start" data-control>Start simulator</button><button id="stop" data-action="stop" data-control>End session</button></div>
          ${errorLines('start', 'stop')}
          <label class="check"><input type="checkbox" id="controlled" checked>Controlled time (advance explicitly)</label>
          <div class="divider"></div>
          <form id="scenario">
            <div class="fields">
              <label>Speed (km/h)<input id="speed" type="number" min="0" max="150" step="0.1" value="25" required></label>
              <label>Pack voltage (V)<input id="voltage" type="number" min="0" max="200" step="0.01" value="138" required></label>
              <label>PWM (%)<input id="pwm" type="number" min="0" max="100" step="0.1" value="45" required></label>
            </div>
            <div class="fields spaced">
              <label>Frame length<select id="length"><option>75</option><option>77</option><option selected>87</option><option>99</option></select></label>
              <label>Fragment size (bytes)<input id="fragment" type="number" min="1" max="99" value="20" required></label>
              <label>Watch battery (%)<input id="watch-battery" type="number" min="0" max="100" value="80" required></label>
            </div>
            <label class="spaced">Notification traffic<select id="traffic"><option value="normal">Normal</option><option value="paused">Paused (no valid readings)</option><option value="corrupt">Corrupt CRC</option></select></label>
            <div class="fields spaced">
              <label>Setting submission<select id="control-submission"><option value="normal">Normal</option><option value="fail">Fail between writes</option><option value="hang">No completion</option></select></label>
              <label>Fail after write<input id="control-fail-after" type="number" min="0" max="3" value="1"></label>
              <label>Submission delay (s)<input id="control-submission-delay" type="number" min="0" max="30" value="0" step="0.1"></label>
            </div>
            <div class="fields spaced">
              <label>Settings readback<select id="control-readback"><option value="normal">Matching</option><option value="missing">Missing</option><option value="mismatch">Mismatching</option><option value="partial">Only some match</option></select></label>
              <label>Readback delay (s)<input id="control-readback-delay" type="number" min="0" max="30" value="0" step="0.1"></label>
            </div>
            <div class="actions"><button type="submit" id="send" class="primary" data-action="simulator_configure" data-simulator>Send simulator readings</button><button type="button" id="emit" data-action="simulator_emit" data-simulator>Emit another frame</button></div>
            ${errorLines('send', 'emit')}
          </form>
          <label>Advance elapsed time (s)<input id="advance-seconds" type="number" min="0" max="3600" step="0.1" value="1.1"></label>
          <div class="actions"><button id="advance" data-action="advance" data-simulator>Advance time</button><button id="disconnect" data-action="disconnect" data-simulator>Disconnect</button><button id="connect" data-action="connect" data-simulator>Reconnect</button></div>
          ${errorLines('advance', 'disconnect', 'connect')}
          <p class="metadata">Simulator results establish software behavior. Physical wheel and watch acceptance remains separate.</p>
          <div id="scenarios"></div>
        </section>
        <section class="part" aria-labelledby="part-presets">
          <h2 id="part-presets">Presets and alerts</h2>
          <h3>Riding presets</h3>
          <p class="intro">Edit all four saved presets locally through watch Settings → Presets, without a wheel connection. Keypad OK accepts one value into the unsaved draft; keypad Cancel discards only that entry. Close the keypad before changing fields. Save stores the whole preset; Cancel on a field display discards the whole draft.</p>
          <p class="metadata">Only choosing a preset in the riding menu applies its saved included values to the wheel. Saving locally is separate from wheel confirmation. Replay cannot send wheel commands.</p>
          <p id="preset-outcome" role="status">No preset requested.</p>
          <pre class="metadata" id="preset-field-results"></pre>
          <div class="divider"></div>
          <h3>Vibration alerts</h3>
          <p class="intro">Edit the saved alert settings here or in watch Settings. Changes require Save; Cancel and watch back-navigation discard the draft.</p>
          <button id="alerts-edit" data-action="alerts_begin" data-control>Edit alerts</button>
          ${errorLines('alerts-edit')}
          <form id="alerts-editor">
            ${alertNames.map(name => `<div class="alert-row"><label class="check"><input id="alert-${name}-enabled" type="checkbox"><span id="alert-${name}-label"></span></label>${name === 'lost' ? '<span class="metadata">One weak pulse per interruption</span>' : `<label>Threshold (<span id="alert-${name}-unit"></span>)<input id="alert-${name}-threshold" type="number" min="0" step="any" placeholder="Not configured"></label>`}<button type="button" id="alert-${name}-test" data-alert-test="${name}">Test pattern</button></div>${errorLines(`alert-${name}-enabled`, ...(name === 'lost' ? [] : [`alert-${name}-threshold`]), `alert-${name}-test`)}`).join('')}
            <div class="actions"><button type="submit" id="alerts-save" data-action="alerts_save" class="primary">Save alerts</button><button type="button" id="alerts-cancel" data-action="alerts_cancel">Cancel</button></div>
            ${errorLines('alerts-save', 'alerts-cancel')}
          </form>
          <p class="messages" id="persistence-error" role="alert"></p>
          <p class="metadata" id="alerts-status">Loading saved settings…</p>
          <div class="vibration-output"><p id="vibration-status" role="status">Simulated vibration output · idle</p><pre id="vibration-trace" aria-label="Timestamped simulated vibration pulse trace"></pre></div>
          <p class="metadata">Pulse traces establish software timing. Physical vibration effectiveness requires watch acceptance.</p>
        </section>
        <section class="part" aria-labelledby="part-tools">
          <h2 id="part-tools">Tools</h2>
          <h3>Session recording</h3>
          <p class="metadata" id="recording-status">Recording status unavailable.</p>
          <p class="messages" id="recording-error" role="alert"></p>
          <button id="recording-download" data-action="recording_download" disabled>Download recording</button>
          ${errorLines('recording-download')}
          <div class="divider"></div>
          <h3>Read-only replay</h3>
          <p class="intro">Load a versioned JSONL recording to reproduce its notification boundaries and time gaps. Replay cannot submit wheel commands.</p>
          <label>Recording file<input id="replay-file" type="file" accept=".jsonl,application/json,application/x-ndjson"></label>
          <div class="actions"><button id="replay-load" data-action="replay_start" data-control>Load replay</button><button id="replay-step" data-action="replay_step" disabled>Step one event</button></div>
          ${errorLines('replay-load', 'replay-step')}
          <p class="metadata" id="replay-progress">No replay loaded.</p>
          <p class="metadata replay-provenance" id="replay-provenance"></p>
          <div id="backup"></div>
          <div class="divider"></div>
          <h3>Diagnosis</h3>
          <div class="metadata" id="diagnostics">Session not started.</div>
        </section>
      </div>`;

// The browser's own refusal of a form's field is a bubble that goes away: it also stays beside the form's button.
function keepInvalid(form: string, button: string): void {
  document.querySelector(`#${button}`)!.addEventListener('click', () => showError(button, ''));
  document.querySelector(`#${form}`)!.addEventListener('invalid', event => {
    const input = event.target as HTMLInputElement;
    const alert = input.closest('.alert-row')?.querySelector('.check span')?.textContent;
    const line = `${alert ? `${alert} · ` : ''}${input.labels?.[0]?.textContent?.trim()}: ${input.validationMessage}`;
    showError(button, [errorSlot(button).textContent, line].filter(Boolean).join(' · '));
  }, true);
}

// The alert form's requests: what of it has not reached the draft, and what is still on its way.
function alertForm(enqueue: PanelHost['enqueue']) {
  // Alert fields whose change has not reached the draft, each with its latest send, or null once that send was
  // refused or lost: what was typed in them is not replaced.
  const unsent = new Map<string, Promise<unknown> | null>();
  // Alert changes, and a Save or Cancel, waiting their turn or running. What the alert editor sends meanwhile queues
  // behind them, so its controls stay enabled: a disabled control loses the focus, and a disabled Save ignores Enter.
  let pending = 0;
  // Save or Cancel is sent once, though its button stays enabled while a change is still on its way.
  let closing = false;
  const close = (send: () => Promise<unknown>): void => {
    if (closing) return;
    closing = true;
    pending++;
    void send().finally(() => { closing = false; pending--; });
  };
  return {
    busy: (): boolean => pending > 0,
    unsent: (id: string): boolean => unsent.has(id),
    forget: (): void => unsent.clear(),
    change(control: string, payload: Record<string, unknown>): void {
      pending++;
      const sent = enqueue('alerts_update', payload, control);
      unsent.set(control, sent);
      void sent.then(taken => {
        pending--;
        if (unsent.get(control) !== sent) return;
        // Dropped unsent, with no refusal to show, the field returns to the draft.
        if (taken || !errorSlot(control).textContent) unsent.delete(control);
        else unsent.set(control, null);
      });
    },
    // Save first sends a refused or lost change again. It stays unsent if a change queued before it fails.
    save: (): void => close(() => {
      for (const [id, sent] of unsent) if (!sent) document.querySelector(`#${id}`)!.dispatchEvent(new Event('change'));
      return enqueue('alerts_save', {}, 'alerts-save');
    }),
    cancel: (): void => close(() => enqueue('alerts_cancel', {}, 'alerts-cancel')),
  };
}

export interface PanelHost {
  view(): View | null;
  available(): boolean;
  session(): Session | null;
  submitting(): boolean;
  inputGeneration(): number;
  // Each request names the control it came from, beside which a refusal is shown.
  action(name: string, payload: Record<string, unknown>, control: string): Promise<boolean>;
  submitAction(name: string, payload: Record<string, unknown>, control: string): Promise<View | null>;
  // The request waits its turn. The promise settles before the next turn.
  enqueue(name: string, payload: Record<string, unknown>, control: string): Promise<unknown>;
  /** Re-enables every control, the watch's button included. */
  setControls(): void;
}

// What mountPanel makes, once the page holds panelMarkup.
interface Mounted {
  host: PanelHost;
  form: ReturnType<typeof alertForm>;
  updateScenarios: (enabled: boolean) => void;
  updateBackup: (enabled: boolean) => void;
}
let loadingReplay = false;
let replayLoadGeneration = 0;
let discoveredDevices = '';

function setControls({ host, form, updateScenarios, updateBackup }: Mounted): void {
  const available = host.available(), current = host.view(), session = host.session(), submitting = host.submitting();
  const alertsBusy = submitting && !form.busy();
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
  document.querySelectorAll<HTMLButtonElement>('[data-alert-test]').forEach(button => { button.disabled = !available || !session?.controller || alertsBusy; });
  const editable = available && !!session?.controller && !alertsBusy && !!current?.alerts_draft;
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

function syncs(form: Mounted['form'], field: HTMLInputElement): boolean { return document.activeElement !== field && !form.unsent(field.id); }

// How the last preset attempt stands, in one line.
function presetOutcomeLine(view: View | null): string {
  const outcome = view?.preset_attempt;
  if (!outcome) return 'No preset requested.';
  const line = (status: string): string => `${outcome.name} · ${status}${outcome.reason ? ` · ${outcome.reason}` : ''}`;
  const doubt = ' · Some settings may have changed; the previous preset is not assured.';
  if (outcome.pending) return line('Applying');
  if (outcome.status !== 'Confirmed') return line(outcome.status) + doubt;
  if (outcome.kind === 'preset' && !view.confirmed_preset) return line('Previous result Confirmed; current confirmation lost') + doubt;
  return line(outcome.status);
}

function render(mounted: Mounted, view: View | null, available: boolean): void {
  renderDiagnosis(view);
  renderProblems(view);
  renderRidingPresets(view);
  renderRecording(view, available);
  renderReplay(view);
  renderLiveWheel(mounted.host, view);
  renderVibrationAlerts(mounted.form, view);
}

function renderDiagnosis(view: View | null): void {
  if (view) document.querySelector<HTMLElement>('#diagnostics')!.textContent = `Session ${view.session} · Valid frames: ${view.diagnostics.valid_frames} · CRC/format rejects: ${view.diagnostics.rejected_frames} · Resume events: ${view.diagnostics.resume_events}`;
}

// The app's own faults, and a failed Save.
function renderProblems(view: View | null): void {
  const failure = view?.background_error;
  const failureLine = document.querySelector<HTMLElement>('#background-error')!;
  failureLine.textContent = failure ? `Background work failed: ${failure}` : '';
  // Damaged or unloadable settings are the app's own fault and stand at the top; a failed Save also stands by Save.
  const settings = view?.persistence_error ?? '', unsaved = settings.indexOf('Configuration save failed:');
  document.querySelector<HTMLElement>('#settings-problem')!.textContent = view?.settings_damaged || unsaved < 0 ? settings : '';
  document.querySelector<HTMLElement>('#persistence-error')!.textContent = unsaved < 0 ? '' : settings.slice(unsaved);
}

function renderRidingPresets(view: View | null): void {
  const outcome=view?.preset_attempt;
  document.querySelector<HTMLElement>('#preset-outcome')!.textContent=presetOutcomeLine(view);
  document.querySelector<HTMLElement>('#preset-field-results')!.textContent=outcome ? Object.entries(outcome.fields).map(([field,result])=>`${field.replaceAll('_',' ')}: requested ${result.requested}, ${result.submitted_s === null ? 'not submitted' : 'submitted'}, actual ${result.actual ?? 'unknown'} · ${result.state}`).join('\n')+`\nRequested ${outcome.requested_s.toFixed(3)} s · submission ${outcome.submitted_s===null ? 'incomplete' : outcome.submitted_s.toFixed(3)+' s'}` : '';
}

function renderRecording(view: View | null, available: boolean): void {
  const recording = view?.recording;
  const leftOut = recording?.left_out ? ` · ${recording.left_out} ${recording.left_out === 1 ? 'entry' : 'entries'} left out` : '';
  document.querySelector<HTMLElement>('#recording-status')!.textContent = recording ? `${recording.closed ? 'Closed recording' : 'Recording'} · ${recording.written} events written · ${recording.queued} queued · ${recording.rejected} rejected${leftOut}${!available ? ' · last known status' : ''}` : 'Recording is not enabled for this application session.';
  document.querySelector<HTMLElement>('#recording-error')!.textContent = recording?.error ? `Recording failure: ${recording.error}` : '';
}

function renderReplay(view: View | null): void {
  const replay = view?.replay;
  document.querySelector<HTMLElement>('#replay-progress')!.textContent = replay ? `${replay.finished ? 'Replay finished' : 'Read-only replay'} · ${replay.position} / ${replay.total} events · elapsed ${(view?.elapsed_s ?? 0).toFixed(2)} s` : 'No replay loaded.';
  document.querySelector<HTMLElement>('#replay-provenance')!.textContent = replay ? `${replay.name} · Source: ${replay.source} · SHA-256: ${replay.sha256}` : '';
}

function renderLiveWheel(host: PanelHost, view: View | null): void {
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
    host.setControls();
  }
  document.querySelector<HTMLElement>('#live-status')!.textContent = live ? `Live transport: ${live.link}${live.selected ? ` · ${live.selected}` : ''} · ${live.firmware ? `CRC-valid Sherman L telemetry · firmware ${live.firmware}` : 'Wheel identity pending valid telemetry'}` : 'Live transport is unavailable in this application session.';
  document.querySelector<HTMLElement>('#live-error')!.textContent = live?.error ?? '';
  document.querySelector<HTMLElement>('#live-diagnostics')!.textContent = live ? `${live.notifications} notifications · ${live.valid_frames} valid frames · ${live.rejected_frames} rejects · ${live.notification_rate_hz === null ? 'Cadence pending' : `${live.notification_rate_hz.toFixed(2)} notifications/s`} · max notification gap ${live.maximum_notification_gap_s.toFixed(3)} s · max frame gap ${live.maximum_frame_gap_s.toFixed(3)} s · ${live.disconnects} disconnects · ${live.reconnections} reconnections` : '';
  document.querySelector<HTMLElement>('#live-provenance')!.textContent = live?.provenance ?? 'Physical live evidence remains pending until observed.';
}

function renderVibrationAlerts(form: Mounted['form'], view: View | null): void {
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
  // Without a draft there is nothing typed left to keep.
  if (!view?.alerts_draft) form.forget();
  if (alerts) {
    for (const name of alertNames) {
      const enabled = document.querySelector<HTMLInputElement>(`#alert-${name}-enabled`)!;
      if (syncs(form, enabled)) enabled.checked = alerts[name].enabled;
      if (name !== 'lost') {
        const input = document.querySelector<HTMLInputElement>(`#alert-${name}-threshold`)!;
        const saved = alerts[name].threshold === null ? '' : String(alerts[name].threshold);
        // An assignment, even of the same empty value, would wipe typed text that is not yet a number.
        if (syncs(form, input) && input.value !== saved) input.value = saved;
      }
    }
    document.querySelector<HTMLElement>('#alerts-status')!.textContent = view?.alerts_draft ? 'Unsaved draft · Save or Cancel explicitly' : `Saved alert settings · revision ${view?.config?.revision}`;
  }
  const vibration = view?.vibration;
  const vibrationStatus = document.querySelector<HTMLElement>('#vibration-status')!;
  vibrationStatus.textContent = vibration?.current ? `Simulated vibration · ${alertLabel(vibration.current.alert)}${vibration.current.test ? ' test' : ''} · pulse ${vibration.current.duration_s * 1000} ms` : 'Simulated vibration output · idle';
  vibrationStatus.classList.toggle('active', !!vibration?.current);
  document.querySelector<HTMLElement>('#vibration-trace')!.textContent = vibration?.events.map(event => `${event.at_s.toFixed(3)} s · ${alertLabel(event.alert)}${event.test ? ' test' : ''} · ${event.phase} · ${event.duration_s * 1000} ms`).join('\n') ?? '';
}

function number(id: string): number { return Number(document.querySelector<HTMLInputElement>(`#${id}`)!.value); }

function listen(host: PanelHost, form: Mounted['form']): void {
  document.querySelector('#alerts-edit')!.addEventListener('click', () => void host.action('alerts_begin', {}, 'alerts-edit'));
  document.querySelector('#alerts-editor')!.addEventListener('submit', event => { event.preventDefault(); form.save(); });
  document.querySelector('#alerts-cancel')!.addEventListener('click', () => form.cancel());
  document.querySelectorAll<HTMLButtonElement>('[data-alert-test]').forEach(button => { button.addEventListener('click', () => void host.enqueue('alert_test', { alert: button.dataset.alertTest }, button.id)); });
  for (const name of alertNames) {
    const update = (event: Event): void => {
      const control = (event.target as HTMLInputElement).id;
      const enabled = document.querySelector<HTMLInputElement>(`#alert-${name}-enabled`)!.checked;
      const threshold = name === 'lost' ? undefined : document.querySelector<HTMLInputElement>(`#alert-${name}-threshold`)!.value;
      form.change(control, { alert: name, enabled, ...(threshold === undefined ? {} : { threshold: threshold === '' ? null : Number(threshold) }) });
    };
    document.querySelector(`#alert-${name}-enabled`)!.addEventListener('change', update);
    if (name !== 'lost') document.querySelector(`#alert-${name}-threshold`)!.addEventListener('change', update);
  }
  keepInvalid('alerts-editor', 'alerts-save');
  keepInvalid('scenario', 'send');

  document.querySelector('#start')!.addEventListener('click', () => void host.action('simulator_start', { controlled: document.querySelector<HTMLInputElement>('#controlled')!.checked }, 'start'));
  document.querySelector('#stop')!.addEventListener('click', () => void host.action('stop', {}, 'stop'));
  document.querySelector('#scenario')!.addEventListener('submit', async event => {
    event.preventDefault();
    const configured = await host.action('simulator_configure', {
      speed_kmh: number('speed'), voltage_V: number('voltage'), pwm_percent: number('pwm'),
      watch_battery_percent: number('watch-battery'), frame_length: number('length'),
      fragment_size: number('fragment'), traffic: document.querySelector<HTMLSelectElement>('#traffic')!.value,
      control_submission:document.querySelector<HTMLSelectElement>('#control-submission')!.value,
      control_fail_after:number('control-fail-after'),control_submission_delay_s:number('control-submission-delay'),
      control_readback:document.querySelector<HTMLSelectElement>('#control-readback')!.value,control_delay_s:number('control-readback-delay'),
    }, 'send');
    if (configured) await host.action('simulator_emit', {}, 'send');
  });
  document.querySelector('#emit')!.addEventListener('click', () => void host.action('simulator_emit', {}, 'emit'));
  document.querySelector('#advance')!.addEventListener('click', () => void host.action('advance', { seconds: number('advance-seconds') }, 'advance'));
  document.querySelector('#disconnect')!.addEventListener('click', () => void host.action('disconnect', {}, 'disconnect'));
  document.querySelector('#connect')!.addEventListener('click', () => void host.action('connect', { mode: 'simulator', controlled: document.querySelector<HTMLInputElement>('#controlled')!.checked }, 'connect'));
  document.querySelector('#controlled')!.addEventListener('change', host.setControls);
  document.querySelector('#live-discover')!.addEventListener('click', () => void host.action('live_discover', {}, 'live-discover'));
  document.querySelector('#live-select')!.addEventListener('click', () => void host.action('live_select', { address: document.querySelector<HTMLSelectElement>('#live-device')!.value }, 'live-select'));
  document.querySelector('#live-disconnect')!.addEventListener('click', () => void host.action('live_disconnect', {}, 'live-disconnect'));
  document.querySelector('#live-device')!.addEventListener('change', host.setControls);
  document.querySelector('#replay-step')!.addEventListener('click', () => void host.action('replay_step', {}, 'replay-step'));
  document.querySelector('#replay-load')!.addEventListener('click', async () => {
    const file = document.querySelector<HTMLInputElement>('#replay-file')!.files?.[0];
    showError('replay-load', '');
    if (!file) { showError('replay-load', 'Choose a JSONL recording before loading replay.'); return; }
    loadingReplay = true;
    host.setControls();
    const generation = replayLoadGeneration;
    const wheelSession = host.view()?.session;
    const controller = host.session()?.controller;
    const credential = host.session()?.credential;
    try {
      const recording = await file.text();
      if (generation !== replayLoadGeneration || wheelSession !== host.view()?.session || controller !== host.session()?.controller || credential !== host.session()?.credential) return;
      await host.action('replay_start', { recording, name: file.name }, 'replay-load');
    } catch {
      // The action reports its own failure; only reading the file can end here, in the browser's words.
      showError('replay-load', 'Could not read the selected recording.');
    } finally {
      loadingReplay = false;
      host.setControls();
    }
  });
  document.querySelector('#recording-download')!.addEventListener('click', async () => {
    const session = host.session();
    if (!host.available() || !session?.credential) return;
    showError('recording-download', '');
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
      showError('recording-download', requestFailure(error));
    }
  });
}

export function mountPanel(host: PanelHost) {
  const status = document.querySelector<HTMLElement>('#backend-status')!;
  const form = alertForm(host.enqueue);
  listen(host, form);
  const updateScenarios = mountScenarios(host.submitAction, () => host.view()?.scenario ?? null, () => JSON.stringify([host.inputGeneration(), host.view()?.session, host.session()?.credential]), showError);
  const updateBackup = mountBackup(host.submitAction, host.view, () => JSON.stringify([host.inputGeneration(), host.view()?.session, host.view()?.config.revision, host.session()?.credential]), showError);
  const mounted: Mounted = { host, form, updateScenarios, updateBackup };
  return {
    render: (view: View | null, available: boolean): void => render(mounted, view, available),
    setControls: (): void => setControls(mounted),
    showStatus(text: string, failed: boolean): void { status.textContent = text; status.classList.toggle('error', failed); },
    showError,
    // A replay file still being read when this is called is not loaded.
    abandonReplayLoad(): void { replayLoadGeneration++; },
  };
}
