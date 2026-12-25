/** The watch's own layout, watch/controls.js, read when the page is built, and how the Canvas draws into it. */
/// <reference types="vite/client" />
import type { View } from './watch-screen';

const sources = import.meta.glob<string>('../../watch/{controls,preset-editor,alert-editor,configuration}.js',
  { query: '?raw', import: 'default', eager: true });
const modules = new Map<string, object>();

// The shim: a watch module gets `exports` and `require`, where 'sw-<name>' is watch/<name>.js.
function watchRequire(name: string): object {
  let exports = modules.get(name);
  if (!exports) {
    const source = sources[`../../watch/${name.replace(/^sw-/, '')}.js`];
    if (source === undefined) throw new Error(`The page does not hold the watch module ${name}`);
    exports = {};
    new Function('exports', 'require', source)(exports, watchRequire);
    modules.set(name, exports);
  }
  return exports;
}

/** [left, top, right, bottom] */
export type Rect = [number, number, number, number];
export interface Target {
  rect: Rect; size: number; label: string; action: string; payload: Record<string, unknown>; disabled?: boolean;
}
export interface Slot { rect: Rect; size: number; align: -1 | 0 | 1; chars?: number }
/** The slots of one screen; each screen has only some of these names. */
export interface Slots {
  title: Slot; title_over_message: Slot; title_over_notice: Slot; label: Slot; position: Slot;
  note: Slot; lost_note: Slot; value: Slot; value_with_notice: Slot; value_below_notice: Slot; value_under_notice: Slot;
  search: Slot; heading: Slot[]; results: Slot[]; unavailable: Slot[]; notice: Slot; message: Slot;
  banner: { rect: Rect }; banner_text: Slot;
  wheel_name: Slot; watch_battery: Slot; battery: { rect: Rect }; battery_tip: { rect: Rect };
  speed: Slot; speed_unit: Slot; pwm_label: Slot; pwm: Slot; divider: { rect: Rect };
  wheel_battery: Slot; cell_voltage: Slot; stale_frame: { rect: Rect }; connection: Slot; failure: Slot[];
  // The Preset message and the confirmed mark.
  preset_line: Slot; preset_lines: Slot[]; confirmed: { rect: Rect; text: Slot }[];
  // The riding screen's blocks under the numbers of active alerts.
  speed_sign: { rect: Rect }; pwm_sign: { rect: Rect }; wheel_battery_sign: { rect: Rect };
  connection_sign: { rect: Rect }; failure_sign: { rect: Rect };
}
/** The Preset screens write their notice, and the alert editor its message, on several lines. */
export type PresetScreenSlots = Omit<Slots, 'notice'> & { notice: Slot[] };
export type AlertEditorSlots = Omit<Slots, 'message'> & { message: Slot[] };
type LayoutState = Record<string, unknown>;

const controls = watchRequire('sw-controls') as {
  targets(state: LayoutState, options: { laptop: true }): Target[];
  hit(state: LayoutState, x: number, y: number, options: { laptop: true }): Target | null;
  slots(state: LayoutState): unknown;
};

// The view as the watch's layout reads it: the laptop keeps its presets under config.
export function layoutState(view: View | null) {
  return view ? { ...view, presets: view.config.presets } : { awake: true, screen: 'dashboard' };
}
export const watchTargets = (view: View) => controls.targets(layoutState(view), { laptop: true });
export const watchHit = (view: View, x: number, y: number) => controls.hit(layoutState(view), x, y, { laptop: true });
export const watchSlots = (view: View | null) => controls.slots(layoutState(view)) as Slots;
export const presetScreenSlots = (view: View) => controls.slots(layoutState(view)) as PresetScreenSlots;
export const alertEditorSlots = (view: View) => controls.slots(layoutState(view)) as AlertEditorSlots;

export const white = '#ffffff';
export const muted = '#777777';

export class Painter {
  constructor(private ctx: CanvasRenderingContext2D) {}
  private font(size: number): void { this.ctx.font = `${size >= 22 ? 'bold ' : ''}${size}px sans-serif`; }
  /** The largest size up to the given one at which value fits width. */
  fitted(value: string, size: number, width: number): number {
    this.font(size);
    while (size > 1 && this.ctx.measureText(value).width > width) this.font(--size);
    return size;
  }
  // As on the watch, y is the top of the text.
  private text(value: string, x: number, y: number, size: number, color: string, align: Slot['align'], width: number): void {
    this.ctx.fillStyle = color;
    this.font(size);
    this.ctx.textAlign = align < 0 ? 'left' : align > 0 ? 'right' : 'center';
    this.ctx.textBaseline = 'top';
    this.ctx.fillText(value, x, y, width);
  }
  put(value: string, slot: Slot, color = white, size?: number): void {
    const { rect: [left, top, right], align, size: own } = slot;
    this.text(value, align < 0 ? left : align > 0 ? right : (left + right) / 2, top, size ?? own, color, align, right - left);
  }
  /** Puts value at the slot's size, or smaller so that it fits the slot's width. */
  putFitted(value: string, slot: Slot): void {
    this.put(value, slot, white, this.fitted(value, slot.size, slot.rect[2] - slot.rect[0]));
  }
  box([left, top, right, bottom]: Rect, color = white): void {
    this.ctx.strokeStyle = color;
    this.ctx.strokeRect(left, top, right - left, bottom - top);
  }
  /** Fills the rect, its right and bottom edges included, as the watch does. */
  fill([left, top, right, bottom]: Rect, color = white): void {
    this.ctx.fillStyle = color;
    this.ctx.fillRect(left, top, right - left + 1, bottom - top + 1);
  }
  button({ rect, label, size }: Target, color = white): void {
    const [left, top, right, bottom] = rect, fitted = this.fitted(label, size, right - left - 8);
    this.box(rect, color);
    this.text(label, (left + right) / 2, (top + bottom) / 2 - fitted / 2, fitted, color, 0, right - left - 8);
  }
}
