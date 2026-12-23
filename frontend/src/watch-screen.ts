/** The watch on the page: what the 240 × 240 Canvas draws, its touches and its physical button. */
import { WatchPresets, type Preset, type PresetOperation, type WatchPresetView } from './preset-editor';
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
interface PresetMenuSlot { id: number; name: string; configured: boolean; available: boolean; revision: number }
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
// What the Canvas draws and hits for the open alert editor, derived from the view's draft, page and entry.
interface AlertEditorView {
  page: number;
  previous_page: number;
  next_page: number;
  alert: AlertName;
  label: string;
  unit: string;
  enabled: boolean;
  toggle_label: string;
  threshold: string | null;
  threshold_label: string | null;
  note: string | null;
  reason: string;
  entry: null | { alert: AlertName; label: string; unit: string; text: string; display: string; notice: string };
  keys: { key: string; label: string }[];
}
// Each alert's display name, threshold unit and highest saved threshold (null without a threshold), from Python.
export type AlertDefinitions = Record<AlertName, { label: string; unit: string; limit: number | null }>;
export const alertNames: AlertName[] = ['pwm', 'speed', 'battery', 'lost'];
const thresholdKeys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'backspace']
  .map(key => ({ key, label: key === 'backspace' ? '<' : key }));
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
  recording: { path: string; queued: number; written: number; rejected: number; error: string | null; closed: boolean } | null;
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
  live: LiveStatus | null;
  persistence_error: string | null;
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
let watchPresets: WatchPresets;
let sideButton: HTMLButtonElement;

function text(value: string, x: number, y: number, size: number, color = '#ffffff', align: CanvasTextAlign = 'left'): void {
  ctx.fillStyle = color;
  ctx.font = `${size >= 22 ? 'bold ' : ''}${size}px sans-serif`;
  ctx.textAlign = align;
  ctx.fillText(value, x, y);
}

const settingsButtons = [
  { label: 'Sleep screen', top: 44, action: 'sleep' },
  { label: 'Vibration alerts', top: 108, action: 'alerts_begin' },
  { label: 'Presets', top: 172, action: 'preset_slots' },
];
const settingsButtonHeight = 56;
const ridingRects: Rect[] = Array.from({length: 4}, (_, index) => {
  const x = 9 + index % 2 * 115, y = 36 + Math.floor(index / 2) * 98;
  return [x, y, x + 106, y + 90];
});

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
    text('RECOVERY', 120, 108, 24, '#ffffff', 'center');
    text('Wheel controls unavailable', 120, 137, 12, '#ffffff', 'center');
    canvas.setAttribute('aria-label', 'Recovery mode. Wheel controls unavailable.');
    return;
  }
  if (view && watchPresets.render(view, presetError, available)) return;
  if (screen !== 'dashboard') {
    const editor = view && alertEditorView(view);
    if (screen === 'settings' && editor) {
      renderWatchAlerts(editor, alertError || editor.reason || view?.persistence_error || '');
      return;
    }
    text(screen === 'presets' ? 'RIDING PRESETS' : 'SETTINGS', 120, 26, 15, '#ffffff', 'center');
    if (screen === 'presets') {
      for (let i = 0; i < 4; i++) {
        const [x, y, right, bottom] = ridingRects[i];
        const preset = view?.config?.presets[i];
        const color = preset?.configured ? '#ffffff' : '#777777';
        ctx.strokeStyle = color;
        ctx.strokeRect(x, y, right - x, bottom - y);
        drawPresetName(preset?.name ?? `Preset ${i + 1}`, x + 53, y + 42, color);
        const eligible = view?.presets_menu?.[i]?.available && available;
        if (!eligible) text(preset?.configured ? 'Unavailable' : 'Unconfigured', x + 53, y + 76, 10, color, 'center');
      }
      const names = (view?.config?.presets ?? [1, 2, 3, 4].map(id => ({ id, name: `Preset ${id}`, configured: false }))).map(preset => `slot ${preset.id}: ${preset.name}, ${preset.configured ? 'configured' : 'unconfigured'}`).join('; ');
      canvas.setAttribute('aria-label', `Preset menu. Four fixed slots: ${names}. ${view?.presets_menu?.some(slot=>slot.available) && available ? 'Tap one eligible slot to apply immediately.' : 'Application unavailable.'} Swipe right to return without applying.${view?.horn_feedback ? ` ${view.horn_feedback.message}` : ''}`);
    } else {
      ctx.strokeStyle = '#ffffff';
      for (const button of settingsButtons) {
        ctx.strokeRect(12, button.top, 216, settingsButtonHeight);
        text(button.label, 120, button.top + settingsButtonHeight / 2 + 6, 16, '#ffffff', 'center');
      }
      canvas.setAttribute('aria-label', 'Settings. Sleep screen. Vibration alerts. Presets. Swipe up to return without saving.'+(view?.horn_feedback ? ` ${view.horn_feedback.message}` : ''));
    }
    if (view?.horn_feedback) {
      ctx.fillStyle = '#000000'; ctx.fillRect(0, 0, 240, 32);
      text(view.horn_feedback.message, 120, 22, 11, '#ffffff', 'center');
    }
    return;
  }
  const d = view?.dashboard;
  const connected = !!view?.fresh && available;
  const muted = '#777777';
  text('SHERMAN L', 12, 21, 11);
  text(`W ${d?.watch_battery_percent ?? '—'}%`, 228, 21, 11, '#ffffff', 'right');
  ctx.strokeStyle = '#777777';
  ctx.strokeRect(190, 9, 10, 12);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(193, 6, 4, 2);
  const speed = connected ? d!.speed : '—';
  const pwm = connected ? d!.pwm : '—';
  text(speed, 120, 99, 69, '#ffffff', 'center');
  text('km/h', 120, 121, 12, '#ffffff', 'center');
  const attempt=view?.preset_attempt;
  const presetFeedback=attempt ? `${attempt.name} · ${attempt.pending ? 'Applying' : attempt.status==='Confirmed' && !view?.confirmed_preset ? 'Unconfirmed' : attempt.status}` : '';
  if(view?.horn_feedback)text(view.horn_feedback.message,120,139,11,'#ffffff','center');
  else if(presetFeedback) text(presetFeedback,120,139,11,'#ffffff','center');
  text('PWM', 13, 161, 13);
  text(`${pwm}%`, 228, 164, 33, '#ffffff', 'right');
  ctx.fillStyle = '#777777';
  ctx.fillRect(12, 176, 216, 1);
  const batteryColor = d?.wheel_battery_dimmed || !available ? muted : '#ffffff';
  text(`${d?.wheel_battery_percent ?? '—'}% est.`, 12, 197, 18, batteryColor);
  text(`${d?.average_cell_voltage ?? '—'} V/cell`, 228, 197, 13, batteryColor, 'right');
  const connection = available ? (d?.connection ?? 'Not connected') : 'Application unavailable';
  if (!connected) { ctx.strokeStyle = '#ffffff'; ctx.strokeRect(8, 210, 224, 23); }
  text(connection, 120, 226, 12, '#ffffff', 'center');
  const summary = `Speed ${speed} km/h; PWM ${pwm} percent; estimated wheel battery ${d?.wheel_battery_percent ?? '—'} percent; average cell voltage ${d?.average_cell_voltage ?? '—'} volts; simulated watch battery ${d?.watch_battery_percent ?? '—'} percent; ${connection}${d?.wheel_battery_dimmed ? '; wheel battery dimmed' : ''}`;
  canvas.setAttribute('aria-label', summary+(presetFeedback ? `; ${presetFeedback}` : '')+(view?.horn_feedback ? `; ${view.horn_feedback.message}` : ''));
  canvas.dataset.fresh = String(connected);
  canvas.dataset.batteryDimmed = String(!!d?.wheel_battery_dimmed || !available);
}

function drawPresetName(name: string, x: number, y: number, color: string): void {
  ctx.font = '14px sans-serif';
  const characters = Array.from(name);
  let split = characters.length;
  while (split > 1 && ctx.measureText(characters.slice(0, split).join('')).width > 96) split--;
  text(characters.slice(0, split).join(''), x, y, 14, color, 'center');
  if (split < characters.length) {
    const second = characters.slice(split);
    let end = second.length;
    while (end > 0 && ctx.measureText(second.slice(0, end).join('') + (end < second.length ? '…' : '')).width > 96) end--;
    text(second.slice(0, end).join('') + (end < second.length ? '…' : ''), x, y + 17, 14, color, 'center');
  }
}

type Rect = readonly [number, number, number, number];
export interface WatchInput { action: string; payload?: Record<string, unknown> }
const alertRects = {
  previous: [8, 0, 56, 44], next: [184, 0, 232, 44],
  toggle: [12, 52, 228, 92], decrease: [12, 100, 60, 140], threshold: [68, 100, 172, 140], increase: [180, 100, 228, 140],
  test: [12, 148, 228, 188], cancel: [12, 196, 116, 236], save: [124, 196, 228, 236],
} as const;
function thresholdKeyRect(index: number): Rect {
  const x = 12 + index % 3 * 74, y = 52 + Math.floor(index / 3) * 35;
  return [x, y, x + 68, y + 32];
}
function hit(rect: Rect, x: number, y: number): boolean { return x >= rect[0] && x <= rect[2] && y >= rect[1] && y <= rect[3]; }
function watchButton(rect: Rect, label: string, size = 16): void {
  ctx.strokeStyle = '#ffffff'; ctx.strokeRect(rect[0], rect[1], rect[2] - rect[0], rect[3] - rect[1]);
  text(label, (rect[0] + rect[2]) / 2, (rect[1] + rect[3]) / 2 + size / 3, size, '#ffffff', 'center');
}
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
function alertEditorView(view: View): AlertEditorView | null {
  const draft = view.alerts_draft;
  if (!draft) return null;
  const page = view.alert_page, alert = alertNames[page], setting = draft[alert];
  const { label, unit, limit } = view.alert_definitions[alert];
  const threshold = 'threshold' in setting && setting.threshold !== null ? String(setting.threshold) : null;
  const reason = view.validation_error ?? '';
  const entry = view.threshold_entry;
  return {
    page, previous_page: (page + 3) % 4, next_page: (page + 1) % 4, alert, label, unit,
    enabled: setting.enabled, toggle_label: setting.enabled ? 'Enabled' : 'Disabled',
    threshold, threshold_label: limit === null ? null : threshold === null ? 'Not set' : `${threshold} ${unit}`,
    note: limit === null ? '1 short pulse' : null, reason, keys: thresholdKeys,
    // The keypad header is narrow: under the alert's name it shows a short form of any reason, as watch/render.js does.
    entry: entry && { ...entry, label: view.alert_definitions[entry.alert].label, unit: view.alert_definitions[entry.alert].unit,
      display: `${entry.text || '—'} ${view.alert_definitions[entry.alert].unit}`, notice: reason ? 'Invalid threshold' : '' },
  };
}
function renderWatchAlerts(editor: AlertEditorView, error: string): void {
  const entry = editor.entry;
  if (entry) {
    // A refused Set value keeps the alert's name above the short notice, as watch/render.js does.
    const notice = entry.notice;
    text(entry.label, 120, notice ? 13 : 14, 12, '#ffffff', 'center');
    if (notice) text(notice, 120, 24, 10, '#ffffff', 'center');
    text(entry.display, 120, notice ? 46 : 39, 20, '#ffffff', 'center');
    editor.keys.forEach(({label}, index) => watchButton(thresholdKeyRect(index), label, 18));
    watchButton(alertRects.cancel, 'Cancel'); watchButton(alertRects.save, 'Set value');
    canvas.setAttribute('aria-label', `Watch threshold keypad. ${entry.label} threshold ${entry.text || 'empty'} ${entry.unit}. Digits 1 through 9, decimal point, 0, backspace. Cancel or Set value updates the unsaved draft.${notice ? ` Error: ${notice}` : ''}`);
    canvas.dataset.alert = entry.alert;
    return;
  }
  watchButton(alertRects.previous, '‹', 24); watchButton(alertRects.next, '›', 24);
  if (error) {
    text(editor.label, 120, 14, 12, '#ffffff', 'center');
    wrapLines(error, 23, 3).forEach((line, index) => text(line, 120, 26 + index * 11, 10, '#ffffff', 'center'));
  } else {
    text(editor.label, 120, 18, 12, '#ffffff', 'center');
    text(`${editor.page + 1}/4`, 120, 36, 12, '#ffffff', 'center');
  }
  watchButton(alertRects.toggle, editor.toggle_label);
  if (editor.threshold_label !== null) {
    watchButton(alertRects.decrease, '−', 22); watchButton(alertRects.increase, '+', 22);
    watchButton(alertRects.threshold, editor.threshold_label);
  } else text(editor.note ?? '', 120, 125, 14, '#ffffff', 'center');
  watchButton(alertRects.test, 'Test vibration');
  watchButton(alertRects.cancel, 'Cancel'); watchButton(alertRects.save, 'Save');
  const thresholdText = editor.threshold_label === null ? '' : `; threshold ${editor.threshold ?? 'not configured'} ${editor.unit}`;
  canvas.setAttribute('aria-label', `Alert editor ${editor.page + 1} of 4. ${editor.label}; ${editor.enabled ? 'enabled' : 'disabled'}${thresholdText}. Previous and next alert; toggle enabled; decrease or increase threshold or tap value for keypad; Test vibration pattern; Cancel; Save. Unsaved draft.${error ? ` Error: ${error}` : ''}`);
  canvas.dataset.alert = editor.alert;
}

// The touched control's action, read from the view the earlier touches produced.
function alertTarget(editor: AlertEditorView, x: number, y: number): WatchInput | null {
  if (editor.entry) {
    if (hit(alertRects.cancel, x, y)) return { action: 'threshold_cancel' };
    if (hit(alertRects.save, x, y)) return { action: 'threshold_done' };
    const index = editor.keys.findIndex((_, position) => hit(thresholdKeyRect(position), x, y));
    return index < 0 ? null : { action: 'threshold_key', payload: { key: editor.keys[index].key } };
  }
  const alert = editor.alert, measurement = editor.threshold_label !== null;
  if (hit(alertRects.previous, x, y)) return { action: 'alerts_page', payload: { page: editor.previous_page } };
  if (hit(alertRects.next, x, y)) return { action: 'alerts_page', payload: { page: editor.next_page } };
  if (hit(alertRects.toggle, x, y)) return { action: 'alerts_update', payload: { alert, enabled: !editor.enabled } };
  if (measurement && hit(alertRects.threshold, x, y)) return { action: 'threshold_begin', payload: { alert } };
  if (measurement && hit(alertRects.decrease, x, y)) return { action: 'alerts_adjust', payload: { alert, delta: -1 } };
  if (measurement && hit(alertRects.increase, x, y)) return { action: 'alerts_adjust', payload: { alert, delta: 1 } };
  if (hit(alertRects.test, x, y)) return { action: 'alert_test', payload: { alert } };
  if (hit(alertRects.cancel, x, y)) return { action: 'alerts_cancel' };
  if (hit(alertRects.save, x, y)) return { action: 'alerts_save' };
  return null;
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
    } else if (Math.abs(dx) < 12 && Math.abs(dy) < 12 && current && ['preset_slots', 'preset_editor'].includes(current.screen)) {
      watchPresets.tap(current, end.x, end.y);
    } else if (Math.abs(dx) < 12 && Math.abs(dy) < 12 && current?.screen === 'settings') {
      if (current.alerts_draft) host.enqueueInput(() => {
        const latest = host.view();
        const editor = latest && alertEditorView(latest);
        return editor ? alertTarget(editor, end.x, end.y) : null;
      });
      else if (end.x >= 12 && end.x <= 228) {
        const button = settingsButtons.find(item => end.y >= item.top && end.y <= item.top + settingsButtonHeight);
        if (button) host.enqueue(button.action);
      }
    } else if (Math.abs(dx)<12 && Math.abs(dy)<12 && current?.screen==='presets') {
      const index = ridingRects.findIndex(rect => hit(rect, end.x, end.y));
      if (index >= 0 && current.presets_menu?.[index]?.available) host.enqueue('preset_apply', {slot: index + 1});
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
  watchPresets = new WatchPresets(ctx, canvas, (name, payload) => host.enqueue(name, payload));
  sideButton = document.querySelector<HTMLButtonElement>('#watch-button')!;
  listen();
  return { render, release, enable(enabled: boolean): void { sideButton.disabled = !enabled; } };
}
