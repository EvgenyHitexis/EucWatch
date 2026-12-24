/** The watch's Preset screens: what the Canvas writes in the slots and says about them. */
import { watchSlots, watchTargets, white, type Painter, type Slot } from './watch-layout';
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
// The watch names the kind of error first. A JSON parser words a cut-off file its own way, so those words stay.
function watchReason(reason: string): string {
  if (/ \(char \d+\)$/.test(reason)) return `SyntaxError: ${reason}`;
  return `Error: ${/ must be a whole percentage /.test(reason) ? 'Invalid preset percentage' : watchReasons[reason] ?? reason}`;
}
// The Application words some reasons differently from the watch (a load or long save failure, an en dash in a
// range): these are drawn as the watch draws them.
export const drawn = (reason: string) => reason
  .replace(/^Recovered last-known-good configuration: \[Errno 2\].*/, 'Recovered previous good configuration: active copy missing')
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
  const slots = watchSlots(view);
  if (view.screen === 'preset_slots') {
    const notice = view.watch_persistence_error || error;
    if (notice) putWrapped(painter, drawn(notice), slots.notice as Slot[]);
    else painter.put('PRESETS', slots.title);
    canvas.setAttribute('aria-label', `Settings Presets. ${view.config.presets.map(slot => `Slot ${slot.id}: ${slot.name}, configured`).join('; ')}. Swipe up to Settings. ${notice}`);
    return [notice];
  }
  const draft = view.preset_draft!, page = view.preset_page, field = view.preset_fields[page], input = view.preset_input, labels = view.preset_labels;
  const notice = !available ? 'Application unavailable' : view.preset_notice || error;
  if (input) {
    const used = notice ? putWrapped(painter, drawn(!available ? notice : view.preset_entry_notice || error), slots.notice as Slot[]) : 0;
    if (!notice) painter.put(field === 'pedal_dip_compensation' ? 'Pedal dip %' : labels[page], slots.label);
    const { value_below_notice: below } = slots as unknown as { value_below_notice: Slot };
    const value = used > 3 ? below : notice ? slots.value_with_notice : slots.value, typed = input.text || '-';
    painter.put(typed, value, white, painter.fitted(typed, value.size, value.rect[2] - value.rect[0]));
  } else {
    if (notice) putWrapped(painter, drawn(notice), slots.notice as Slot[]);
    else {
      const lines = slots.heading, split = lines[0].chars ?? labels[page].length;
      painter.put(labels[page].slice(0, split), lines[0]);
      painter.put(labels[page].slice(split), lines[1]);
    }
    painter.put(`SLOT ${draft.id} - ${page + 1}/4`, slots.position);
  }
  canvas.setAttribute('aria-label', `Preset editor slot ${draft.id}. ${labels[page]}: ${draft[field]}. ${input ? `${field} keypad. Input ${input.text || 'empty'}. OK or Cancel this value; swipe up cancels this entry.` : 'Swipe left/right through fields; up cancels. Whole-preset Save or Cancel.'} ${field === 'pedal_dip_compensation' ? `Dip ${draft.dip_included ? 'included' : 'omitted'}.` : ''} ${notice}`);
  return [labels[page], notice];
}
