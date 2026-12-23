/** The watch on the page: what the 240 × 240 Canvas draws, its touches and its physical button. */
import { renderPresets, type Preset, type PresetOperation, type WatchPresetView } from './preset-editor';
import { muted, Painter, watchHit, watchSlots, watchTargets, white, type Rect, type Slot, type Slots } from './watch-layout';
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
// The watch layout's slots for the Preset message and the confirmed mark.
type PresetSlots = Slots & { preset_line: Slot; preset_lines: Slot[]; confirmed: { rect: Rect; text: Slot }[] };
// The riding screen's blocks under the numbers of active alerts.
type RidingSlots = PresetSlots & Record<'speed_sign' | 'pwm_sign' | 'wheel_battery_sign' | 'connection_sign' | 'failure_sign', { rect: Rect }>;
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
  screen: 'dashboard' | 'presets' | 'settings' | 'preset_slots' | 'preset_editor';
  scenario: ScenarioView;
  awake: boolean;
  button: { down: boolean; wake_cycle: boolean };
  recovery: boolean;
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
        <div class="watch"><canvas id="watch" width="240" height="240" role="img" aria-label="Connecting to application"></canvas><button class="side-button" id="watch-button" aria-label="Watch physical button" disabled></button></div>
        <p class="watch-caption">Riding dashboard · 240 × 240</p>
        <p class="watch-note">Swipe left for presets, down from the top for Settings.<br>Swipe up to leave Settings; left/right change preset fields.<br>Swipe right from riding presets to return. Side button wakes the screen.<br>Watch battery is simulated.</p>
        <p id="watch-feedback" role="status"></p>
      </section>`;

export interface WatchHost {
  view(): View | null;
  /** The application answers and this window controls the session. */
  controls(): boolean;
  submitting(): boolean;
  enqueue(action: string, payload?: Record<string, unknown>): Promise<unknown>;
  enqueueInput(resolve: () => WatchInput | null): Promise<unknown>;
}

// Set by mountWatchScreen, once the page holds watchMarkup.
let host: WatchHost;
let canvas: HTMLCanvasElement;
let ctx: CanvasRenderingContext2D;
let painter: Painter;
let sideButton: HTMLButtonElement;

function render(view: View | null, available: boolean, alertError: string, presetError: string): void {
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, 240, 240);
  const screen = view?.screen ?? 'dashboard';
  document.querySelector<HTMLElement>('#watch-feedback')!.textContent=view?.horn_feedback?.message ?? '';
  const awake = view?.awake ?? true;
  canvas.dataset.screen = screen;
  canvas.dataset.awake = String(awake);
  canvas.dataset.fresh = String(!!view?.fresh && available);
  canvas.dataset.elapsed = String(view?.elapsed_s ?? 0);
  if (!awake) {
    canvas.setAttribute('aria-label', 'Screen asleep. Press the watch physical button to wake only.');
    return;
  }
  if (view?.recovery) {
    const slots = watchSlots(view);
    painter.put('RECOVERY', slots.title);
    painter.put('Wheel controls unavailable', slots.notice);
    canvas.setAttribute('aria-label', 'Recovery mode. Wheel controls unavailable.');
    return;
  }
  if (view && (screen === 'preset_slots' || screen === 'preset_editor')) renderPresets(painter, canvas, view, presetError, available);
  else if (view && screen === 'presets') renderPresetMenu(view, available);
  else if (view && screen === 'settings' && view.alerts_draft) {
    if (view.threshold_entry) renderThreshold(view, view.threshold_entry);
    else renderAlerts(view, view.alerts_draft, alertError || view.validation_error || view.persistence_error || view.horn_feedback?.message || '');
  } else if (view && screen === 'settings') renderSettings(view);
  else renderRiding(view, available);
}

function renderPresetMenu(view: View, available: boolean): void {
  const slots = watchSlots(view) as PresetSlots, result = view.preset_attempt;
  if (view.horn_feedback) painter.put(view.horn_feedback.message, slots.banner_text);
  else if (view.preset_message) renderPresetMessage(view.preset_message, slots);
  else painter.put('RIDING PRESETS', slots.title);
  if (result && !result.pending) painter.put('At attempt: actual/requested, now = fresh value', slots.note);
  watchTargets(view).forEach((target, index) => {
    const disabled = target.disabled || !available, color = disabled ? muted : white;
    painter.button(target, color);
    // Only the laptop can lose its application; the watch's layout has no word for that.
    const reason = target.disabled ? view.presets_menu[index].reason : disabled ? 'No app' : null;
    if (reason) painter.put(reason, slots.unavailable[index], color);
    // The preset the wheel confirmed: black on a filled band.
    if (available && target.payload.slot === view.confirmed_preset) {
      const mark = slots.confirmed[index];
      painter.fill(mark.rect);
      painter.put('Confirmed', mark.text, '#000000');
    }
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
  const names = view.config.presets.map(preset => `slot ${preset.id}: ${preset.name}, ${preset.configured ? 'configured' : 'unconfigured'}`).join('; ');
  canvas.setAttribute('aria-label', `Preset menu. Four fixed slots: ${names}. ${view.presets_menu?.some(slot=>slot.available) && available ? 'Tap one eligible slot to apply immediately.' : 'Application unavailable.'} Swipe right to return without applying.${view.confirmed_preset ? ` Slot ${view.confirmed_preset} confirmed by the wheel.` : ''}${view.preset_message ? ` ${spoken(view.preset_message)}.` : ''}${view.horn_feedback ? ` ${view.horn_feedback.message}` : ''}`);
}

// A message as a screen reader hears it: a dot between the preset's name and its result.
const spoken = ({ text, reason }: PresetMessage): string => text.replace(/, (?=[^,]*$)/, ' \u00b7 ') + (reason ? `: ${reason}` : '');

function renderPresetMessage({ text, reason }: PresetMessage, slots: PresetSlots): void {
  const line = (value: string, slot: Slot) => painter.put(value, slot, white, painter.fitted(value, slot.size, slot.rect[2] - slot.rect[0]));
  if (!reason) return line(text, slots.preset_line);
  line(text, slots.preset_lines[0]);
  line(reason, slots.preset_lines[1]);
}

function renderSettings(view: View): void {
  const slots = watchSlots(view);
  const message = view.horn_feedback?.message || view.validation_error
    || (view.link_state === 'stuck' ? view.dashboard.connection : '')
    || (view.settings_damaged ? 'Settings damaged' : view.persistence_error ? 'Configuration needs review' : '');
  painter.put(message || 'SETTINGS', message ? slots.message : slots.title);
  watchTargets(view).forEach(target => painter.button(target));
  canvas.setAttribute('aria-label', 'Settings. Sleep screen. Vibration alerts. Presets. Swipe up to return without saving.'+(message ? ` ${message}` : ''));
}

// A missing number is a plain -, as on the watch.
function figure(value: string | undefined): string { return value === undefined || value === '\u2014' ? '-' : value; }

function renderRiding(view: View | null, available: boolean): void {
  const d = view?.dashboard, slots = watchSlots(view) as RidingSlots;
  const connected = !!view?.fresh && available;
  // An active alert's sign: its number swapped, black on a filled block.
  const signed = (alert: AlertName, value: string, slot: Slot, block: { rect: Rect }, color = white): void => {
    const active = available && !!view?.alert_signs.includes(alert);
    if (active) painter.fill(block.rect, color);
    painter.put(value, slot, active ? '#000000' : color);
  };
  painter.put(view?.settings_damaged ? 'Settings damaged' : 'SHERMAN L', slots.wheel_name);
  painter.put(`W ${figure(d?.watch_battery_percent)}%`, slots.watch_battery);
  painter.box(slots.battery.rect);
  painter.fill(slots.battery_tip.rect);
  const speed = connected ? d!.speed : '—';
  const pwm = connected ? d!.pwm : '—';
  signed('speed', figure(speed), slots.speed, slots.speed_sign);
  const said = view?.horn_feedback ? null : view?.preset_message;
  if (!said) painter.put('km/h', slots.speed_unit);
  if(view?.horn_feedback)painter.put(view.horn_feedback.message,slots.message);
  else if(said) renderPresetMessage(said, slots);
  else if(view?.settings_damaged) painter.put(`${view.settings_fallback==='standard' ? 'Standard' : 'Last good'} settings in use`,slots.message);
  painter.put('PWM', slots.pwm_label);
  signed('pwm', `${figure(pwm)}%`, slots.pwm, slots.pwm_sign);
  const [left, y, right] = slots.divider.rect;
  painter.fill([left, y, right - 1, y], muted);
  const batteryColor = d?.wheel_battery_dimmed || !available ? muted : white;
  signed('battery', `${figure(d?.wheel_battery_percent)}% est.`, slots.wheel_battery, slots.wheel_battery_sign, batteryColor);
  painter.put(`${figure(d?.average_cell_voltage)} V/cell`, slots.cell_voltage, batteryColor);
  const connection = available ? (d?.connection ?? 'Not connected') : 'Application unavailable';
  if (!connected) painter.box(slots.stale_frame.rect);
  const reason = available ? view?.link_reason : null;
  if (reason) {
    const [words, why] = slots.failure;
    signed('lost', connection, words, slots.failure_sign);
    painter.put(wrapLines(reason, why.chars!, 1)[0], why);
  } else signed('lost', connection, slots.connection, slots.connection_sign);
  const summary = `Speed ${speed} km/h; PWM ${pwm} percent; estimated wheel battery ${d?.wheel_battery_percent ?? '—'} percent; average cell voltage ${d?.average_cell_voltage ?? '—'} volts; simulated watch battery ${d?.watch_battery_percent ?? '—'} percent; ${connection}${reason ? `: ${reason}` : ''}${d?.wheel_battery_dimmed ? '; wheel battery dimmed' : ''}`;
  canvas.setAttribute('aria-label', summary+(view?.preset_message ? `; ${spoken(view.preset_message)}` : '')+(view?.horn_feedback ? `; ${view.horn_feedback.message}` : '')+(view?.settings_damaged ? '; Settings damaged' : ''));
  canvas.dataset.fresh = String(connected);
  canvas.dataset.batteryDimmed = String(!!d?.wheel_battery_dimmed || !available);
}

export interface WatchInput { action: string; payload?: Record<string, unknown> }
// The alert title stays above a message, wrapped at spaces into lines of at most width characters, as watch/render.js does.
function wrapLines(value: string, width: number, count: number): string[] {
  const lines: string[] = [];
  while (value && lines.length < count) {
    let cut = value.length <= width ? value.length : value.lastIndexOf(' ', width);
    if (cut <= 0) cut = width;
    lines.push(value.slice(0, cut));
    value = value.slice(cut).replace(/^ +/, '');
  }
  return lines;
}
function renderThreshold(view: View, entry: NonNullable<View['threshold_entry']>): void {
  const slots = watchSlots(view), { label, unit } = view.alert_definitions[entry.alert];
  // A refused Set value keeps the alert's name above the short notice, as watch/render.js does.
  const notice = view.validation_error ? 'Invalid threshold' : '';
  painter.put(label, notice ? slots.title_over_notice : slots.title);
  if (notice) painter.put(notice, slots.notice);
  painter.put(`${entry.text || '-'} ${unit}`, notice ? slots.value_under_notice : slots.value);
  watchTargets(view).forEach(target => painter.button(target));
  canvas.setAttribute('aria-label', `Watch threshold keypad. ${label} threshold ${entry.text || 'empty'} ${unit}. Digits 1 through 9, decimal point, 0, backspace. Cancel or Set value updates the unsaved draft.${notice ? ` Error: ${notice}` : ''}`);
  canvas.dataset.alert = entry.alert;
}
function renderAlerts(view: View, draft: AlertSettings, error: string): void {
  const slots = watchSlots(view), page = view.alert_page, alert = alertNames[page], setting = draft[alert];
  const { label, unit, limit } = view.alert_definitions[alert];
  watchTargets(view).forEach(target => painter.button(target));
  if (error) {
    const lines = slots.message as Slot[];
    painter.put(label, slots.title_over_message);
    wrapLines(error.replace(/^Error: /, ''), lines[0].chars!, lines.length).forEach((line, index) => painter.put(line, lines[index]));
  } else {
    painter.put(label, slots.title);
    painter.put(`${page + 1}/4`, slots.position);
  }
  if (alert === 'lost') painter.put('1 short pulse', slots.lost_note);
  const threshold = 'threshold' in setting && setting.threshold !== null ? setting.threshold : 'not configured';
  const thresholdText = limit === null ? '' : `; threshold ${threshold} ${unit}`;
  canvas.setAttribute('aria-label', `Alert editor ${page + 1} of 4. ${label}; ${setting.enabled ? 'enabled' : 'disabled'}${thresholdText}. Previous and next alert; toggle enabled; decrease or increase threshold or tap value for keypad; Test vibration pattern; Cancel; Save. Unsaved draft.${error ? ` Error: ${error}` : ''}`);
  canvas.dataset.alert = alert;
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
let buttonPointer: number | null = null;
let holdTimer: number | null = null;
let buttonCycleOpen = false;

function watchPoint(event: PointerEvent): { x: number; y: number } {
  const bounds = canvas.getBoundingClientRect();
  return { x: (event.clientX - bounds.left) * 240 / bounds.width, y: (event.clientY - bounds.top) * 240 / bounds.height };
}

function listen(): void {
  canvas.addEventListener('pointerdown', event => {
    const current = host.view();
    if (!host.controls() || !current?.awake || current.recovery) return;
    gesture = { ...watchPoint(event), pointer: event.pointerId, editor_id: current.preset_editor?.id, entry_id: current.preset_input?.id };
    canvas.setPointerCapture(event.pointerId);
    host.enqueue('interact');
  });
  canvas.addEventListener('pointerup', event => {
    if (!gesture || gesture.pointer !== event.pointerId) return;
    const start = gesture;
    gesture = null;
    const current = host.view();
    if (start.editor_id !== current?.preset_editor?.id || start.entry_id !== current?.preset_input?.id) return;
    const end = watchPoint(event);
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    if (Math.abs(dx) >= 40 && Math.abs(dx) > Math.abs(dy)) {
      host.enqueue('swipe', { direction: dx < 0 ? 'left' : 'right', from_top: start.y <= 45, editor_id: start.editor_id, entry_id: start.entry_id });
    } else if (Math.abs(dy) >= 40 && Math.abs(dy) > Math.abs(dx)) {
      host.enqueue('swipe', { direction: dy < 0 ? 'up' : 'down', from_top: start.y <= 45, editor_id: start.editor_id, entry_id: start.entry_id });
    } else if (Math.abs(dx) < 12 && Math.abs(dy) < 12 && current) {
      // Alert editor touches follow one another quickly, so each is read from the view the earlier ones produced.
      if (current.screen === 'settings' && current.alerts_draft) host.enqueueInput(() => {
        const latest = host.view();
        return latest?.screen === 'settings' && latest.alerts_draft ? touched(latest, end.x, end.y) : null;
      });
      else {
        const input = touched(current, end.x, end.y);
        if (input) host.enqueue(input.action, input.payload);
      }
    }
  });
  canvas.addEventListener('pointercancel', () => { gesture = null; });

  sideButton.addEventListener('pointerdown', event => {
    if (buttonCycleOpen || !host.controls() || host.submitting()) return;
    event.preventDefault();
    buttonPointer = event.pointerId;
    buttonCycleOpen = true;
    sideButton.setPointerCapture(event.pointerId);
    sideButton.classList.add('pressed');
    host.enqueue('button_down');
    holdTimer = window.setTimeout(() => host.enqueue('button_hold'), 500);
  });
  function releaseButton(event: PointerEvent): void {
    if (buttonPointer !== event.pointerId) return;
    if (holdTimer !== null) window.clearTimeout(holdTimer);
    holdTimer = null;
    buttonPointer = null;
    sideButton.classList.remove('pressed');
    void host.enqueue('button_up').finally(() => { buttonCycleOpen = false; });
  }
  sideButton.addEventListener('pointerup', releaseButton);
  sideButton.addEventListener('pointercancel', releaseButton);
}

// Drops the gesture and the held button without sending anything; true when a press was still open.
function release(): boolean {
  gesture = null;
  if (holdTimer !== null) window.clearTimeout(holdTimer);
  holdTimer = null;
  const pressed = buttonCycleOpen || !!host.view()?.button.down;
  buttonPointer = null;
  buttonCycleOpen = false;
  sideButton.classList.remove('pressed');
  return pressed;
}

export function mountWatchScreen(watchHost: WatchHost) {
  host = watchHost;
  canvas = document.querySelector<HTMLCanvasElement>('#watch')!;
  ctx = canvas.getContext('2d')!;
  painter = new Painter(ctx);
  sideButton = document.querySelector<HTMLButtonElement>('#watch-button')!;
  listen();
  return { render, release, enable(enabled: boolean): void { sideButton.disabled = !enabled; } };
}
