/** The watch by keyboard and by ear: an unseen button over each touch target, and what is said of a new screen. */
import type { Rect, Target } from './watch-layout';

/** `watch` holds the focus when the button that had it goes; `press` is told which screen the button stood on. */
export function mountTargets(layer: HTMLElement, watch: HTMLElement, press: (rect: Rect, screen: string) => void) {
  let shown = '';
  return function show(screen: string, targets: Target[], enabled: boolean): void {
    const focused = layer.contains(document.activeElement);
    if (screen !== shown) layer.replaceChildren();
    shown = screen;
    // A button that stays in place is kept, never moved, so it keeps the focus.
    const places = targets.map(target => target.rect.join());
    const kept = new Map<string, HTMLButtonElement>();
    for (const button of Array.from(layer.querySelectorAll('button'))) {
      if (places.includes(button.dataset.place!)) kept.set(button.dataset.place!, button);
      else button.remove();
    }
    targets.forEach((target, index) => {
      let button = kept.get(places[index]);
      if (!button) {
        const [left, top, right, bottom] = target.rect;
        button = document.createElement('button');
        button.type = 'button';
        button.dataset.place = places[index];
        Object.assign(button.style, { left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${bottom - top}px` });
        button.addEventListener('click', () => press(target.rect, screen));
        layer.insertBefore(button, layer.children[index] ?? null);
      }
      button.setAttribute('aria-label', target.label);
      button.disabled = !enabled || !!target.disabled;
    });
    const active = document.activeElement;
    if (focused && (!layer.contains(active) || (active as HTMLButtonElement).disabled)) watch.focus();
  };
}

/** Says the parts that were not there a moment ago: a new screen's name, a new message. */
export function mountAnnouncer(region: HTMLElement) {
  let said: string[] = [];
  return function announce(parts: string[]): void {
    const news = parts.filter(part => part && !said.includes(part));
    said = parts;
    if (news.length) region.textContent = news.join('. ');
  };
}
