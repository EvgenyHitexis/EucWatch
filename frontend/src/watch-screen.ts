/** The watch on the page: what the 240 × 240 Canvas draws, its touches and its physical button. */
import { drawn, renderPresets, wrapLines, type Preset, type PresetOperation, type WatchPresetView } from './preset-editor';
import { mountAnnouncer, mountTargets } from './watch-access';
import { alertEditorSlots, muted, Painter, watchHit, watchSlots, watchTargets, white, type Rect, type Slot, type Slots } from './watch-layout';
import type { ScenarioView } from './scenarios';

interface Dashboard {
  speed: string;
  pwm: string;
  wheel_battery_percent: string;
  average_cell_voltage: string;
  wheel_battery_dimmed: boolean;
  watch_battery_percent: string;
  watch_battery_simulated: boolean;
  connection: string;
}
export type AlertName = 'pwm' | 'speed' | 'battery' | 'lost';
interface MeasurementAlert { enabled: boolean; threshold: number | null }
export interface AlertSettings {
  pwm: MeasurementAlert;
  speed: MeasurementAlert;
  battery: MeasurementAlert;
  lost: { enabled: boolean };
}
interface PresetMenuSlot { id: number; name: string; configured: boolean; available: boolean; reason: string | null; revision: number }
interface PresetMessage { text: string; reason: string | null }
interface LiveStatus {
  devices: { address: string; name: string; rssi: number; service_uuids: string[] }[];
  selected: string | null;
  link: string;
  error: string | null;
  firmware: string | null;
  notifications: number;
  valid_frames: number;
  rejected_frames: number;
  disconnects: number;
  reconnections: number;
  notification_rate_hz: number | null;
  maximum_notification_gap_s: number;
  maximum_frame_gap_s: number;
  provenance: string;
}
// Each alert's display name, threshold unit and highest saved threshold (null without a threshold), from Python.
export type AlertDefinitions = Record<AlertName, { label: string; unit: string; limit: number | null }>;
export const alertNames: AlertName[] = ['pwm', 'speed', 'battery', 'lost'];
export interface View extends WatchPresetView {
  mode: string;
  controlled: boolean;
  session: number;
  elapsed_s: number;
  connected: boolean;
  fresh: boolean;
  screen: 'dashboard' | 'presets' | 'settings' | 'alerts' | 'threshold' | 'preset_slots' | 'preset_editor';
  scenario: ScenarioView;
  awake: boolean;
  button: { down: boolean; wake_cycle: boolean };
  recovery: boolean;
  recovery_in: number | null;
  recovery_held: number | null;
  horn_feedback: null | {message:string};
  established_connection: boolean;
  link_state: string;
  link_reason: string | null;
  recording: { path: string; queued: number; written: number; rejected: number; left_out: number; error: string | null; closed: boolean } | null;
  replay: { name: string; sha256: string; source: string; total: number; position: number; finished: boolean } | null;
  config: { version: number; revision: number; alerts: AlertSettings; presets: Preset[] };
  alerts_draft: AlertSettings | null;
  alert_page: number;
  threshold_entry: null | { alert: AlertName; text: string };
  validation_error: string | null;
  alert_definitions: AlertDefinitions;
  preset_draft: WatchPresetView['preset_draft'];
  presets_menu: PresetMenuSlot[];
  configuration_preview: null | { content: unknown; base_revision:number; migration:{from:number;to:number;changes:string[]} };
  configuration_export: unknown;
  preset_attempt: PresetOperation | null;
  confirmed_preset: number | null;
  alert_signs: AlertName[];
  preset_message: PresetMessage | null;
  live: LiveStatus | null;
  persistence_error: string | null;
  background_error?: string | null;
  watch_persistence_error: string | null;
  settings_damaged: boolean;
  settings_fallback: 'last_good' | 'standard' | null;
  actual_settings: Record<string, number | null> | null;
  vibration: {
    simulated: boolean;
    current: { alert: AlertName; test: boolean; started_s: number; duration_s: number } | null;
    events: { alert: AlertName; test: boolean; phase: 'start' | 'stop'; at_s: number; duration_s: number }[];
    queued: AlertName[];
  };
  dashboard: Dashboard;
  simulator: {
    speed_kmh: number;
    voltage_V: number;
    pwm_percent: number;
    watch_battery_percent: number;
    traffic: string;
    frame_length: number;
    fragment_size: number;
  };
  diagnostics: { valid_frames: number; rejected_frames: number; resume_events: number };
}

export const watchMarkup = `<section class="watch-area" aria-label="Watch interface">
        <div class="watch" role="application" aria-label="Watch" aria-describedby="watch" tabindex="0"><canvas id="watch" width="240" height="240" role="img" aria-label="Connecting to application"></canvas><div class="watch-targets"></div><button class="side-button" id="watch-button" aria-label="Watch physical button" disabled></button></div>
        <p class="watch-caption">${caption(null)}</p>
        <p class="screen-reader" id="watch-said" aria-live="polite"></p>
        <p class="watch-note">Swipe left for presets, down from the top for Settings.<br>Swipe up to go back one step; left/right change preset fields.<br>Swipe right from riding presets to return. Side button wakes the screen.<br>Watch battery is simulated.</p>
        <p id="watch-feedback" role="status"></p>
      </section>`;

// What the watch shows now, in the glossary's words.
function screenName(view: View | null): string {
  if (!view) return 'Riding dashboard';
  if (!view.awake) return 'Screen asleep';
  if (view.recovery) return 'Recovery screen';
  if (view.preset_input && (view.screen === 'preset_slots' || view.screen === 'preset_editor')) return 'Preset value editor';
  return { dashboard: 'Riding dashboard', presets: 'Preset menu', settings: 'Settings', alerts: 'Alert editor', threshold: 'Threshold entry', preset_slots: 'Presets', preset_editor: 'Preset editor' }[view.screen];
}
function caption(view: View | null): string { return `${screenName(view)} · 240 × 240`; }

export interface WatchHost {
  view(): View | null;
  /** The application answers and this window controls the session. */
  controls(): boolean;
  submitting(): boolean;
  enqueue(action: string, payload?: Record<string, unknown>): Promise<unknown>;
  enqueueInput(resolve: () => WatchInput | null): Promise<unknown>;
  /** Releases the held button, whatever has changed since it was pressed. */
  release(): Promise<unknown>;
}

// What mountWatchScreen finds and makes, once the page holds watchMarkup.
interface Mounted {
  host: WatchHost;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  painter: Painter;
  sideButton: HTMLButtonElement;
  showTargets: ReturnType<typeof mountTargets>;
  announce: ReturnType<typeof mountAnnouncer>;
}

function render(mounted: Mounted, view: View | null, available: boolean, alertError: string, presetError: string): void {
  const { host, painter, showTargets, announce } = mounted;
  const name = screenName(view), horn = view?.horn_feedback?.message;
  document.querySelector<HTMLElement>('.watch-caption')!.textContent = caption(view);
  const told = draw(mounted, view, available, alertError, presetError);
  // Drawn over any screen and left out of what is told: it changes every second.
  if (view?.awake && view.recovery_in && available) renderCountdown(painter, view, view.recovery_in);
  showTargets(name, view ? watchTargets(view) : [], host.controls());
  // Nothing is said before the first view. A horn message has its own status line, which already says it.
  if (view) announce([name, ...told.filter(part => part !== horn)]);
}

// The time left of a hold into recovery, in the preset menu's banner, where watch/render.js draws it.
function renderCountdown(painter: Painter, view: View, seconds: number): void {
  const { banner, banner_text } = watchSlots({ ...view, screen: 'presets' });
  painter.fill(banner.rect, '#000000');
  painter.put(`Recovery in ${seconds}`, banner_text, white, 18);
}

// Draws the screen and returns its title and messages, never its running numbers.
function draw(mounted: Mounted, view: View | null, available: boolean, alertError: string, presetError: string): string[] {
  const { canvas, ctx, painter } = mounted;
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, 240, 240);
  const screen = view?.screen ?? 'dashboard';
  const feedback = document.querySelector<HTMLElement>('#watch-feedback')!, said = view?.horn_feedback?.message ?? '';
  if (feedback.textContent !== said) feedback.textContent = said;
  const awake = view?.awake ?? true;
  canvas.dataset.screen = screen;
  canvas.dataset.awake = String(awake);
  canvas.dataset.fresh = String(!!view?.fresh && available);
  canvas.dataset.elapsed = String(view?.elapsed_s ?? 0);
  if (!awake) {
    canvas.setAttribute('aria-label', 'Screen asleep. Press the watch physical button to wake only.');
    return [];
  }
  if (view?.recovery) {
    // As watch/recovery.js draws it, outside the shared layout: each line centred, its top and size given.
    const line = (value: string, top: number, size: number) => painter.put(value, { rect: [0, top, 240, top + size], size, align: 0 });
    line('RECOVERY', 30, 28);
    line('Button was held', 80, 18);
    line('Hold the button', 130, 18);
    line('5 seconds to restart', 155, 18);
    if (view.recovery_held !== null) line(`Held ${view.recovery_held} s`, 195, 22);
    canvas.setAttribute('aria-label', 'Recovery mode. Button was held. Hold the button 5 seconds to restart.');
    return ['Button was held', 'Hold the button 5 seconds to restart'];
  }
  if (view && (screen === 'preset_slots' || screen === 'preset_editor')) return renderPresets(painter, canvas, view, presetError, available);
  if (view && screen === 'presets') return renderPresetMenu(mounted, view, available);
  if (view?.threshold_entry && screen === 'threshold') return renderThreshold(mounted, view, view.threshold_entry);
  if (view?.alerts_draft && screen === 'alerts') {
    return renderAlerts(mounted, view, view.alerts_draft, alertError || view.validation_error || view.watch_persistence_error || view.horn_feedback?.message || '');
  }
  if (view && screen === 'settings') return renderSettings(mounted, view);
  return renderRiding(mounted, view, available);
}

function renderPresetMenu({ canvas, painter }: Mounted, view: View, available: boolean): string[] {
  const slots = watchSlots(view), result = view.preset_attempt;
  if (view.horn_feedback) painter.put(view.horn_feedback.message, slots.banner_text);
  else if (view.preset_message) renderPresetMessage(painter, view.preset_message, slots);
  else painter.put('RIDING PRESETS', slots.title);
  if (result && !result.pending) painter.put('At attempt: actual/requested, now = fresh value', slots.note);
  const spokenSlots = watchTargets(view).map((target, index) => {
    const disabled = target.disabled || !available, color = disabled ? muted : white;
    painter.button(target, color);
    // Only the laptop can lose its application; the watch's layout has no word for that. The last view's reason
    // is stale then, except that a preset not set up stays so.
    const slot = view.presets_menu[index];
    const reason = !available && slot.configured ? 'No app' : slot.reason;
    if (reason) painter.put(reason, slots.unavailable[index], color);
    // The preset the wheel confirmed: black on a filled band.
    const confirmed = available && target.payload.slot === view.confirmed_preset;
    if (confirmed) {
      const mark = slots.confirmed[index];
      painter.fill(mark.rect);
      painter.put('Confirmed', mark.text, '#000000');
    }
    return [target.label, reason, confirmed ? 'Confirmed' : ''].filter(Boolean).join(', ');
  });
  if (result && !result.pending && !view.horn_feedback) {
    const labels: Record<string, string> = { pedal_sensitivity: 'Sensitivity', dynamic_assist: 'Assist', pedal_dip_compensation: 'Dip' };
    Object.entries(result.fields).forEach(([name, field], index) => {
      let line = `${labels[name]} ${field.actual ?? '-'}/${field.requested} ${field.state}`;
      const current = view.fresh ? view.actual_settings?.[name] ?? null : null;
      if (current !== null && current !== field.actual) line += ` now ${current}`;
      painter.put(line, slots.results[index]);
    });
  }
  const tap = view.presets_menu.some(slot => slot.available) && available ? ' Tap one eligible slot to apply immediately.' : '';
  canvas.setAttribute('aria-label', `Preset menu. Four fixed slots: ${spokenSlots.join('; ')}.${tap} Swipe up or right to return without applying.${view.preset_message ? ` ${spoken(view.preset_message)}.` : ''}${view.horn_feedback ? ` ${view.horn_feedback.message}` : ''}`);
  return view.preset_message ? [spoken(view.preset_message)] : [];
}

// A message as a screen reader hears it: a dot between the preset's name and its result.
const spoken = ({ text, reason }: PresetMessage): string => text.replace(/, (?=[^,]*$)/, ' \u00b7 ') + (reason ? `: ${reason}` : '');

function renderPresetMessage(painter: Painter, { text, reason }: PresetMessage, slots: Slots): void {
  if (!reason) return painter.putFitted(text, slots.preset_line);
  painter.putFitted(text, slots.preset_lines[0]);
  painter.putFitted(reason, slots.preset_lines[1]);
}

function renderSettings({ canvas, painter }: Mounted, view: View): string[] {
  const slots = watchSlots(view);
  const message = view.horn_feedback?.message || view.validation_error
    || (view.link_state === 'stuck' ? view.dashboard.connection : '')
    || (view.settings_damaged ? 'Settings damaged' : view.persistence_error ? 'Configuration needs review' : '');
  painter.put(message || 'SETTINGS', message ? slots.message : slots.title);
  watchTargets(view).forEach(target => painter.button(target));
  // The wheel search, where the watch draws it on its Connect wheel row.
  const search = view.link_state === 'searching' || view.link_state === 'none_found' ? view.dashboard.connection : '';
  if (search) painter.put(search, slots.search);
  canvas.setAttribute('aria-label', 'Settings. Sleep screen. Vibration alerts. Presets. Swipe up to return without saving.'+(search ? ` ${search}.` : '')+(message ? ` ${message}` : ''));
  return [message, search];
}

function renderRiding({ canvas, painter }: Mounted, view: View | null, available: boolean): string[] {
  const d = view?.dashboard, slots = watchSlots(view);
  const connected = !!view?.fresh && available;
  // An active alert's sign: its number swapped, black on a filled block.
  const signed = (alert: AlertName, value: string, slot: Slot, block: { rect: Rect }, color = white): void => {
    const active = available && !!view?.alert_signs.includes(alert);
    if (active) painter.fill(block.rect, color);
    painter.put(value, slot, active ? '#000000' : color);
  };
  painter.put(view?.settings_damaged ? 'Settings damaged' : 'SHERMAN L', slots.wheel_name);
  painter.put(`W ${d?.watch_battery_percent ?? '-'}%`, slots.watch_battery);
  painter.box(slots.battery.rect);
  painter.fill(slots.battery_tip.rect);
  const speed = connected ? d!.speed : '-';
  const pwm = connected ? d!.pwm : '-';
  signed('speed', speed, slots.speed, slots.speed_sign);
  // A message takes the place of the speed's unit.
  if(view?.horn_feedback)painter.put(view.horn_feedback.message,slots.message);
  else if(view?.preset_message) renderPresetMessage(painter, view.preset_message, slots);
  else if(view?.settings_damaged) painter.put(`${view.settings_fallback==='standard' ? 'Standard' : 'Last good'} settings in use`,slots.message);
  else painter.put('km/h', slots.speed_unit);
  painter.put('PWM', slots.pwm_label);
  signed('pwm', `${pwm}%`, slots.pwm, slots.pwm_sign);
  const [left, y, right] = slots.divider.rect;
  painter.fill([left, y, right - 1, y], muted);
  const batteryColor = d?.wheel_battery_dimmed || !available ? muted : white;
  signed('battery', `${d?.wheel_battery_percent ?? '-'}% est.`, slots.wheel_battery, slots.wheel_battery_sign, batteryColor);
  painter.put(`${d?.average_cell_voltage ?? '-'} V/cell`, slots.cell_voltage, batteryColor);
  const connection = available ? (d?.connection ?? 'Not connected') : 'Application unavailable';
  if (!connected) painter.box(slots.stale_frame.rect);
  const reason = available ? view?.link_reason : null;
  if (reason) {
    const [words, why] = slots.failure;
    signed('lost', connection, words, slots.failure_sign);
    painter.put(wrapLines(reason, why.chars!, 1)[0], why);
  } else signed('lost', connection, slots.connection, slots.connection_sign);
  // A number shown swapped is named by its alert.
  const signs = available ? (view?.alert_signs ?? []).map(alert => `${view!.alert_definitions[alert].label} alert`) : [];
  const summary = `Speed ${speed} km/h; PWM ${pwm} percent; estimated wheel battery ${d?.wheel_battery_percent ?? '-'} percent; average cell voltage ${d?.average_cell_voltage ?? '-'} volts; simulated watch battery ${d?.watch_battery_percent ?? '-'} percent; ${connection}${reason ? `: ${reason}` : ''}${d?.wheel_battery_dimmed ? '; wheel battery dimmed' : ''}`;
  canvas.setAttribute('aria-label', summary+signs.map(sign => `; ${sign}`).join('')+(view?.preset_message ? `; ${spoken(view.preset_message)}` : '')+(view?.horn_feedback ? `; ${view.horn_feedback.message}` : '')+(view?.settings_damaged ? '; Settings damaged' : ''));
  canvas.dataset.fresh = String(connected);
  canvas.dataset.batteryDimmed = String(!!d?.wheel_battery_dimmed || !available);
  return [reason ? `${connection}: ${reason}` : connection, ...signs,
    view?.preset_message ? spoken(view.preset_message) : '', view?.settings_damaged ? 'Settings damaged' : ''];
}

export interface WatchInput { action: string; payload?: Record<string, unknown> }
function renderThreshold({ canvas, painter }: Mounted, view: View, entry: NonNullable<View['threshold_entry']>): string[] {
  const slots = watchSlots(view), { label, unit } = view.alert_definitions[entry.alert];
  // A refused Set value keeps the alert's name above the short notice, as watch/render.js does.
  const notice = view.validation_error === 'Enter a number' ? view.validation_error : view.validation_error ? 'Invalid threshold' : '';
  painter.put(label, notice ? slots.title_over_notice : slots.title);
  if (notice) painter.put(notice, slots.notice);
  painter.put(`${entry.text || '-'} ${unit}`, notice ? slots.value_under_notice : slots.value);
  const targets = watchTargets(view);
  targets.forEach(target => painter.button(target));
  canvas.setAttribute('aria-label', `Watch threshold keypad. ${label} threshold ${entry.text || 'empty'} ${unit}. Keys: ${targets.map(target => target.label).join(', ')}.${notice ? ` Error: ${notice}` : ''}`);
  canvas.dataset.alert = entry.alert;
  return [label, notice];
}
function renderAlerts({ canvas, painter }: Mounted, view: View, draft: AlertSettings, error: string): string[] {
  const slots = alertEditorSlots(view), page = view.alert_page, alert = alertNames[page];
  const { label } = view.alert_definitions[alert];
  const targets = watchTargets(view);
  targets.forEach(target => painter.button(target));
  const message = drawn(error).replace(/^Error: /, '');
  if (error) {
    const lines = slots.message;
    // The alert title stays above a message.
    painter.put(label, slots.title_over_message);
    wrapLines(message, lines[0].chars!, lines.length).forEach((line, index) => painter.put(line, lines[index]));
  } else {
    painter.put(label, slots.title);
    painter.put(`${page + 1}/4`, slots.position);
  }
  if (alert === 'lost') painter.put('1 short pulse', slots.lost_note);
  // What the watch's buttons read.
  const reads = (action: string) => targets.find(target => target.action === action)?.label;
  const threshold = reads('threshold_begin');
  canvas.setAttribute('aria-label', `Alert editor ${page + 1} of 4. ${label}; ${reads('alerts_update')}; ${threshold ? `threshold ${threshold}` : '1 short pulse'}. ${reads('alert_test')}, ${reads('alerts_cancel')}, ${reads('alerts_save')}.${message ? ` Error: ${message}` : ''}`);
  canvas.dataset.alert = alert;
  return [label, message];
}

// The touched control's action, from the watch's layout.
function touched(view: View, x: number, y: number): WatchInput | null {
  const target = watchHit(view, x, y);
  if (!target) return null;
  const editor = view.screen === 'preset_slots' || view.screen === 'preset_editor';
  const ids = editor ? { editor_id: view.preset_editor?.id, entry_id: view.preset_input?.id } : {};
  return { action: target.action, payload: { ...ids, ...target.payload } };
}

let gesture: { x: number; y: number; pointer: number; editor_id?: number; entry_id?: number } | null = null;
// The held side button: who holds it (a pointer's id, or the keyboard), its hold timer, and whether the press is
// still open.
const side: { holder: number | 'key' | null; holdTimer: number | null; open: boolean } = { holder: null, holdTimer: null, open: false };

// How long the side button is down before it counts as held, and how far a touch goes on the 240-pixel watch.
const HOLD_MS = 500;
const SWIPE_MIN_PX = 40;
const TAP_SLACK_PX = 12;
const TOP_EDGE_PX = 45;

function watchPoint(canvas: HTMLCanvasElement, event: PointerEvent): { x: number; y: number } {
  const bounds = canvas.getBoundingClientRect();
  return { x: (event.clientX - bounds.left) * 240 / bounds.width, y: (event.clientY - bounds.top) * 240 / bounds.height };
}

// Whether the drawn screen takes a touch.
function touchable(host: WatchHost): View | null {
  const current = host.view();
  return host.controls() && current?.awake && !current.recovery ? current : null;
}

const editingAlerts = (view: View): boolean => view.screen === 'alerts' || view.screen === 'threshold';

function tap(host: WatchHost, current: View, x: number, y: number): void {
  // Alert editor touches follow one another quickly, so each is read from the view the earlier ones produced.
  if (editingAlerts(current)) host.enqueueInput(() => {
    const latest = host.view();
    return latest && editingAlerts(latest) ? touched(latest, x, y) : null;
  });
  else {
    const input = touched(current, x, y);
    if (input) host.enqueue(input.action, input.payload);
  }
}

// A button over the watch, pressed: a touch in its middle, unless the watch has left that screen since.
function pressTarget(host: WatchHost, [left, top, right, bottom]: Rect, screen: string): void {
  const current = touchable(host);
  if (!current || screenName(current) !== screen) return;
  host.enqueue('interact');
  tap(host, current, (left + right) / 2, (top + bottom) / 2);
}

const arrows: Partial<Record<string, string>> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };

function press({ host, sideButton }: Mounted, by: number | 'key'): boolean {
  if (side.open || !host.controls() || host.submitting()) return false;
  side.holder = by;
  side.open = true;
  sideButton.classList.add('pressed');
  host.enqueue('button_down');
  side.holdTimer = window.setTimeout(() => host.enqueue('button_hold'), HOLD_MS);
  return true;
}

function releaseButton(mounted: Mounted, by: number | 'key'): void {
  if (side.holder !== by) return;
  endPress(mounted.sideButton);
  void mounted.host.release().finally(() => { side.open = false; });
}

// Lets go of the side button on the page; what is sent of it, and when the press closes, is the caller's part.
function endPress(sideButton: HTMLButtonElement): void {
  if (side.holdTimer !== null) window.clearTimeout(side.holdTimer);
  side.holdTimer = null;
  side.holder = null;
  sideButton.classList.remove('pressed');
}

function listen(mounted: Mounted, watch: HTMLElement): void {
  const { host, canvas, sideButton } = mounted;
  // While the watch has the focus, the arrow keys swipe it.
  watch.addEventListener('keydown', event => {
    const direction = arrows[event.key];
    if (!direction || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const current = touchable(host);
    if (event.repeat || !current) return;
    host.enqueue('interact');
    host.enqueue('swipe', { direction, from_top: true, editor_id: current.preset_editor?.id, entry_id: current.preset_input?.id });
  });

  canvas.addEventListener('pointerdown', event => {
    const current = touchable(host);
    if (!current) return;
    gesture = { ...watchPoint(canvas, event), pointer: event.pointerId, editor_id: current.preset_editor?.id, entry_id: current.preset_input?.id };
    canvas.setPointerCapture(event.pointerId);
    host.enqueue('interact');
  });
  canvas.addEventListener('pointerup', event => {
    if (!gesture || gesture.pointer !== event.pointerId) return;
    const start = gesture;
    gesture = null;
    const current = host.view();
    if (start.editor_id !== current?.preset_editor?.id || start.entry_id !== current?.preset_input?.id) return;
    const end = watchPoint(canvas, event);
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    if (Math.abs(dx) >= SWIPE_MIN_PX && Math.abs(dx) > Math.abs(dy)) {
      host.enqueue('swipe', { direction: dx < 0 ? 'left' : 'right', from_top: start.y <= TOP_EDGE_PX, editor_id: start.editor_id, entry_id: start.entry_id });
    } else if (Math.abs(dy) >= SWIPE_MIN_PX && Math.abs(dy) > Math.abs(dx)) {
      host.enqueue('swipe', { direction: dy < 0 ? 'up' : 'down', from_top: start.y <= TOP_EDGE_PX, editor_id: start.editor_id, entry_id: start.entry_id });
    } else if (Math.abs(dx) < TAP_SLACK_PX && Math.abs(dy) < TAP_SLACK_PX && current) tap(host, current, end.x, end.y);
  });
  canvas.addEventListener('pointercancel', () => { gesture = null; });

  sideButton.addEventListener('pointerdown', event => {
    event.preventDefault();
    if (press(mounted, event.pointerId)) sideButton.setPointerCapture(event.pointerId);
  });
  sideButton.addEventListener('pointerup', event => releaseButton(mounted, event.pointerId));
  sideButton.addEventListener('pointercancel', event => releaseButton(mounted, event.pointerId));
  // Space or Enter holds the button for as long as the key is down.
  sideButton.addEventListener('keydown', event => {
    if (event.key !== ' ' && event.key !== 'Enter') return;
    event.preventDefault();
    if (!event.repeat) press(mounted, 'key');
  });
  sideButton.addEventListener('keyup', event => {
    if (event.key !== ' ' && event.key !== 'Enter') return;
    event.preventDefault();
    releaseButton(mounted, 'key');
  });
  sideButton.addEventListener('blur', () => releaseButton(mounted, 'key'));
  // A screen reader may press with a click alone: a short press.
  sideButton.addEventListener('click', event => {
    if (event.detail === 0 && press(mounted, 'key')) releaseButton(mounted, 'key');
  });
}

// Drops the gesture and the held button without sending anything; true when a press was still open.
function release({ host, sideButton }: Mounted): boolean {
  gesture = null;
  const pressed = side.open || !!host.view()?.button.down;
  endPress(sideButton);
  side.open = false;
  return pressed;
}

export function mountWatchScreen(host: WatchHost) {
  const canvas = document.querySelector<HTMLCanvasElement>('#watch')!;
  const ctx = canvas.getContext('2d')!;
  const watch = document.querySelector<HTMLElement>('.watch')!;
  const mounted: Mounted = {
    host, canvas, ctx,
    painter: new Painter(ctx),
    sideButton: document.querySelector<HTMLButtonElement>('#watch-button')!,
    showTargets: mountTargets(document.querySelector<HTMLElement>('.watch-targets')!, watch, (rect, screen) => pressTarget(host, rect, screen)),
    announce: mountAnnouncer(document.querySelector<HTMLElement>('#watch-said')!),
  };
  listen(mounted, watch);
  return {
    render: (view: View | null, available: boolean, alertError: string, presetError: string): void => render(mounted, view, available, alertError, presetError),
    release: (): boolean => release(mounted),
    enable(enabled: boolean): void { mounted.sideButton.disabled = !enabled; },
  };
}
