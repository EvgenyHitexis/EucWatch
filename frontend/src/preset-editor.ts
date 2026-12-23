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
  persistence_error: string | null;
}
type Field = 'name' | 'pedal_sensitivity' | 'dynamic_assist' | 'pedal_dip_compensation';

// The Application words some reasons differently from the watch (a long save failure, an en dash in a range):
// these are drawn as the watch draws them.
const drawn = (reason: string) => reason.replace('Configuration save failed: ', 'Save failed: ').replace(/\u2013/g, '-');

export function renderPresets(painter: Painter, canvas: HTMLCanvasElement, view: View, error: string, available: boolean): void {
  if (view.screen === 'preset_editor' && (!view.preset_draft || !view.preset_editor)) return;
  watchTargets(view).forEach(target => painter.button(target));
  const slots = watchSlots(view);
  if (view.screen === 'preset_slots') {
    const notice = view.persistence_error || error;
    if (notice) painter.put(notice.slice(0, slots.error.chars), slots.error);
    else painter.put('PRESETS', slots.title);
    canvas.setAttribute('aria-label', `Settings Presets. ${view.config.presets.map(slot => `Slot ${slot.id}: ${slot.name}, configured`).join('; ')}. Swipe up to Settings. ${notice}`);
    return;
  }
  const draft = view.preset_draft!, page = view.preset_page, field = view.preset_fields[page], input = view.preset_input, labels = view.preset_labels;
  const notice = !available ? 'Application unavailable' : view.preset_notice || error;
  if (input) {
    if (notice) {
      const reason = drawn(!available ? notice : view.preset_entry_notice || error), [first, second] = slots.notice as Slot[];
      painter.put(reason.slice(0, first.chars), first);
      painter.put(reason.slice(first.chars, first.chars! + second.chars!), second);
    } else painter.put(field === 'pedal_dip_compensation' ? 'Pedal dip %' : labels[page], slots.label);
    const value = notice ? slots.value_with_notice : slots.value, typed = input.text || '-';
    painter.put(typed, value, white, painter.fitted(typed, value.size, value.rect[2] - value.rect[0]));
  } else {
    const heading = drawn(notice || labels[page]), lines = (notice ? slots.notice : slots.heading) as Slot[], split = lines[0].chars ?? heading.length;
    painter.put(heading.slice(0, split), lines[0]);
    painter.put(heading.slice(split, notice ? split + lines[1].chars! : undefined), lines[1]);
    painter.put(`SLOT ${draft.id} - ${page + 1}/4`, slots.position);
  }
  canvas.setAttribute('aria-label', `Preset editor slot ${draft.id}. ${labels[page]}: ${draft[field]}. ${input ? `${field} keypad. Input ${input.text || 'empty'}. OK or Cancel this value; swipe up cancels this entry.` : 'Swipe left/right through fields; up cancels. Whole-preset Save or Cancel.'} ${field === 'pedal_dip_compensation' ? `Dip ${draft.dip_included ? 'included' : 'omitted'}.` : ''} ${notice}`);
}
