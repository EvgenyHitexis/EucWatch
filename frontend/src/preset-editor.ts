/** The watch's Preset screens: what the Canvas writes in the slots and says about them. */
import { presetScreenSlots, watchTargets, type Painter, type Slot } from './watch-layout';
import type { View } from './watch-screen';

export interface Preset {
  id: number;
  name: string;
  configured: boolean;
  dip_included: boolean;
  pedal_sensitivity?: number;
  dynamic_assist?: number;
  pedal_dip_compensation?: number;
}
export interface PresetOperation {
  kind: 'preset';
  slot: number;
  name: string;
  status: string;
  pending: boolean;
  requested_s: number;
  submitted_s: number | null;
  reason: string;
  fields: Record<string, { requested: number; actual: number | null; state: string; submitted_s: number | null }>;
}
export interface WatchPresetView {
  screen: string;
  session: number;
  preset_editor: null | { id: number; slot: number; status: string; reason: string };
  preset_draft: (Omit<Preset, 'pedal_sensitivity' | 'dynamic_assist' | 'pedal_dip_compensation'> & Record<string, unknown>) | null;
  preset_page: number;
  preset_input: null | { id: number; field: Field; text: string; letters: number; lowercase: boolean };
  /** The open entry's keypad key set; empty without an entry. */
  preset_keys: string[];
  preset_fields: Field[];
  preset_labels: string[];
  preset_previous_page: number;
  preset_next_page: number;
  /** The reason the editor shows ('' when clear), and its short form for the value-entry header. */
  preset_notice: string;
  preset_entry_notice: string;
  preset_attempt: PresetOperation | null;
  config: { presets: Preset[] };
  watch_persistence_error: string | null;
}
type Field = 'name' | 'pedal_sensitivity' | 'dynamic_assist' | 'pedal_dip_compensation';

// Why saved settings could not be read, where watch/configuration.js and watch/store.js word it differently.
const watchReasons: Record<string, string> = {
  'A complete configuration is required': 'Invalid or unsupported configuration',
  'Unsupported configuration version; review required': 'Invalid or unsupported configuration',
  'Invalid configuration revision': 'Invalid or unsupported configuration',
  'Preset slot identity must be 1 through 4 in order': 'Invalid fixed preset slot',
  'Preset configured state must be explicit': 'Invalid fixed preset slot',
  'Configured preset with explicit dip inclusion is required': 'Explicit dip inclusion required',
  'Configuration exceeds the supported size': 'Saved configuration exceeds supported size',
};
// The watch names the kind of error first.
function watchReason(reason: string): string {
  if (reason === 'Configuration is not valid JSON') return `SyntaxError: ${reason}`;
  return `Error: ${/ must be a whole percentage /.test(reason) ? 'Invalid preset percentage' : watchReasons[reason] ?? reason}`;
}
// The Application words some reasons differently from the watch (a load or long save failure, an en dash in a
// range): these are drawn as the watch draws them.
export const drawn = (reason: string) => reason
  .replace(/^Recovered last-known-good configuration: (.*)/, (_, why) => `Recovered previous good configuration: ${watchReason(why)}`)
  .replace(/^Saved configuration requires review: (.*)/, (_, why) => `Saved configuration requires review: ${watchReason(why)}`)
  .replace('Configuration save failed: ', 'Save failed: ').replace(/\u2013/g, '-');

// Wrapped at spaces into at most count lines of at most width characters, as watch/render.js does.
export function wrapLines(value: string, width: number, count: number): string[] {
  const lines: string[] = [];
  while (value && lines.length < count) {
    let cut = value.length <= width ? value.length : value.lastIndexOf(' ', width);
    if (cut <= 0) cut = width;
    lines.push(value.slice(0, cut));
    value = value.slice(cut).replace(/^ +/, '');
  }
  return lines;
}
// Returns how many lines the value took.
function putWrapped(painter: Painter, value: string, lines: Slot[]): number {
  const shown = wrapLines(value, lines[0].chars!, lines.length);
  shown.forEach((line, index) => painter.put(line, lines[index]));
  return shown.length;
}

export function renderPresets(painter: Painter, canvas: HTMLCanvasElement, view: View, error: string, available: boolean): string[] {
  if (view.screen === 'preset_editor' && (!view.preset_draft || !view.preset_editor)) return [];
  watchTargets(view).forEach(target => painter.button(target));
  if (view.screen === 'preset_slots') return renderPresetList(painter, canvas, view, error);
  if (view.preset_input) return renderValueKeypad(painter, canvas, view, view.preset_input, error, available);
  return renderFieldPage(painter, canvas, view, error, available);
}

function renderPresetList(painter: Painter, canvas: HTMLCanvasElement, view: View, error: string): string[] {
  const slots = presetScreenSlots(view), notice = drawn(view.watch_persistence_error || error);
  if (notice) putWrapped(painter, notice, slots.notice);
  else painter.put('PRESETS', slots.title);
  canvas.setAttribute('aria-label', `Settings Presets. ${watchTargets(view).map(target => target.label).join('; ')}. Swipe up to Settings. ${notice}`);
  return [notice];
}

// What the editor says is wrong, as the watch draws it; '' when clear.
function editorNotice(view: View, error: string, available: boolean): string {
  const problem = !available ? 'Application unavailable' : view.preset_notice || error;
  // The value entry's header is narrow and shows the short form.
  return problem && drawn(view.preset_input && available ? view.preset_entry_notice || error : problem);
}

function renderValueKeypad(painter: Painter, canvas: HTMLCanvasElement, view: View, input: NonNullable<View['preset_input']>, error: string, available: boolean): string[] {
  const slots = presetScreenSlots(view), notice = editorNotice(view, error, available);
  const page = view.preset_page;
  const heading = view.preset_fields[page] === 'pedal_dip_compensation' ? 'Pedal dip %' : view.preset_labels[page];
  const used = notice ? putWrapped(painter, notice, slots.notice) : 0;
  if (!notice) painter.put(heading, slots.label);
  const value = used > 3 ? slots.value_below_notice : notice ? slots.value_with_notice : slots.value;
  painter.putFitted(input.text || '-', value);
  return describeEditor(canvas, view, `${heading.toLowerCase()} keypad. Input ${input.text || 'empty'}. OK or Cancel this value; swipe up cancels this entry.`, notice);
}

function renderFieldPage(painter: Painter, canvas: HTMLCanvasElement, view: View, error: string, available: boolean): string[] {
  const slots = presetScreenSlots(view), notice = editorNotice(view, error, available);
  const page = view.preset_page, label = view.preset_labels[page];
  if (notice) putWrapped(painter, notice, slots.notice);
  else {
    const lines = slots.heading, split = lines[0].chars ?? label.length;
    painter.put(label.slice(0, split), lines[0]);
    painter.put(label.slice(split), lines[1]);
  }
  painter.put(`SLOT ${view.preset_draft!.id} - ${page + 1}/4`, slots.position);
  return describeEditor(canvas, view, 'Swipe left/right through fields; up cancels. Whole-preset Save or Cancel.', notice);
}

// Says the draft's field on show and how to change it; returns what is announced.
function describeEditor(canvas: HTMLCanvasElement, view: View, how: string, notice: string): string[] {
  const draft = view.preset_draft!, field = view.preset_fields[view.preset_page], label = view.preset_labels[view.preset_page];
  canvas.setAttribute('aria-label', `Preset editor slot ${draft.id}. ${label}: ${draft[field]}. ${how} ${field === 'pedal_dip_compensation' ? `Dip ${draft.dip_included ? 'included' : 'omitted'}.` : ''} ${notice}`);
  return [label, notice];
}
