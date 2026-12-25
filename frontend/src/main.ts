/** Polls the application, posts actions, and joins the watch screen and the panel. */
import './style.css';
import { mountPanel, panelMarkup, type Session } from './panel';
import { mountWatchScreen, watchMarkup, type View, type WatchInput } from './watch-screen';

document.querySelector<HTMLDivElement>('#app')!.innerHTML = `
  <main class="shell">
    <header class="masthead">
      <div><p class="eyebrow">Dedicated riding application</p><h1>Sherman L</h1></div>
      <span class="mode" id="mode">Starting application</span>
    </header>
    <div class="workspace">
      ${watchMarkup}
      ${panelMarkup}
    </div>
  </main>`;

let session: Session | null = null;
let current: View | null = null;
let available = false;
let submitting = false;
// The refusal of an alert editor request that never reached the Application (transport, lease, session): the
// editor's own refusals arrive as its reason in the view.
let undeliveredAlertError = '';
let presetError = '';
const documentId = crypto.randomUUID();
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
  panel.setControls();
}

// The watch's own controls share one place for a refusal, under the watch.
const WATCH = 'watch';

function render(view: View | null): void {
  const key = JSON.stringify([view, available, !!session?.controller, undeliveredAlertError, presetError]);
  if (key === rendered) return;
  rendered = key;
  document.querySelector<HTMLElement>('#mode')!.textContent = view?.mode === 'simulator' ? 'SIMULATOR' : view?.mode === 'replay' ? 'READ-ONLY REPLAY' : view?.mode === 'live' ? 'LIVE WHEEL' : 'IDLE · NO WHEEL';
  panel.render(view, available);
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
    panel.showStatus(session.controller ? 'Application ready' : 'Viewing only · another window controls this session', false);
  } catch {
    if(generation!==readGeneration) return;
    available = false;
    session = null;
    panel.showStatus('Application unavailable · controls disabled', true);
  }
  setControls();
}

async function action(actionName: string, payload: Record<string, unknown>, control: string): Promise<boolean> {
  return await submitAction(actionName, payload, control) !== null;
}

function alertEditorAction(actionName: string): boolean { return actionName.startsWith('alerts_') || actionName.startsWith('threshold_'); }

// The actions that change the alert draft.
const draftChanges = ['alerts_update', 'alerts_adjust', 'threshold_done'];

// Whether a swipe the Application accepted left the field the preset message is drawn over.
function swipeLeftField(actionName: string, before: View | null, after: View): boolean {
  return actionName === 'swipe' && (before?.screen !== after.screen || before.preset_page !== after.preset_page
    || before.preset_input?.id !== after.preset_input?.id);
}

// Posts one action under a new id, as this session's controller.
function postAction(owner: Session, action: Record<string, unknown>, init: RequestInit): Promise<Response> {
  return fetch('/api/action', {
    method: 'POST', ...init,
    headers: { 'Content-Type': 'application/json', 'X-EucWatch-Key': owner.credential },
    body: JSON.stringify({ id: crypto.randomUUID(), controller: owner.controller, ...action }),
  });
}

// The view the Application answered this action's own request with, or null when the action was not
// sent or was refused. A later state read may fail or be superseded; this view is this action's result.
async function submitAction(actionName: string, payload: Record<string, unknown>, control: string): Promise<View | null> {
  if (!available || !session?.controller || submitting) return null;
  if (['simulator_start', 'stop', 'connect', 'replay_start', 'live_select', 'live_disconnect'].includes(actionName)) panel.abandonReplayLoad();
  submitting = true;
  setControls();
  // A refusal stays until its control is used again; a touch or a press starts the next use of the watch.
  if (control !== WATCH || actionName === 'interact' || actionName === 'button_down') panel.showError(control, '');
  if (alertEditorAction(actionName)) undeliveredAlertError = '';
  let delivered = false;
  if (actionName.startsWith('preset_')) presetError = '';
  const shown = current;
  try {
    const response = await postAction(session, { action: actionName, epoch: current?.session, ...payload },
      { signal: AbortSignal.timeout(actionName === 'live_discover' || actionName === 'replay_start' ? 10000 :actionName.startsWith('live_') ? 35000 : 1500) });
    if (!response.ok) {
      if (response.status === 403) {
        session = null;
        available = false;
      }
      // The origin, credential and controller checks refuse in plain text, not JSON.
      const body = await response.text();
      let result: { error?: string; refused_by?: string };
      try { result = JSON.parse(body); } catch { result = { error: body || undefined }; }
      delivered = result.refused_by === 'application';
      // The Application's refusal may have set the editor's reason: show it now, not at the next poll.
      if (delivered) await refresh();
      throw new Error(result.error ?? `Action refused (${response.status})`);
    }
    const answered = await response.json() as View;
    if (swipeLeftField(actionName, shown, answered)) presetError = '';
    await refresh();
    return answered;
  } catch (error) {
    const refusal = error instanceof Error ? error.message : 'Action could not be sent';
    panel.showError(control, refusal);
    if (alertEditorAction(actionName) && !delivered) undeliveredAlertError = refusal;
    if (actionName.startsWith('preset_')) presetError = refusal;
    return null;
  } finally {
    submitting = false;
    setControls();
  }
}

let watchChain: Promise<unknown> = Promise.resolve();
let inputGeneration = 0;
// Changes that did not reach the alert draft. A Save queued behind one is not sent: the draft stays open.
let failedDraftChanges = 0;
document.querySelector('.watch-area')!.insertAdjacentHTML('beforeend', `<p class="messages" data-error-for="${WATCH}" role="alert"></p>`);
const watch = mountWatchScreen({
  view: () => current,
  controls: () => available && !!session?.controller,
  submitting: () => submitting,
  enqueue: enqueueWatch,
  enqueueInput: resolve => enqueueInput(resolve, WATCH),
  release: releaseHeldButton,
});
const panel = mountPanel({
  view: () => current,
  available: () => available,
  session: () => session,
  submitting: () => submitting,
  inputGeneration: () => inputGeneration,
  action,
  submitAction,
  enqueue: (actionName, payload, control) => enqueueInput(() => ({ action: actionName, payload }), control),
  setControls,
});
function enqueueWatch(actionName: string, payload: Record<string, unknown> = {}): Promise<unknown> {
  return enqueueInput(() => ({ action: actionName, payload }), WATCH);
}
// Inputs run in order; each is resolved when its turn comes, after earlier inputs' views.
function enqueueInput(resolve: () => WatchInput | null, control: string): Promise<unknown> {
  const wheelSession = current?.session;
  const controller = session?.controller;
  const generation = inputGeneration;
  const failedBefore = failedDraftChanges;
  watchChain = watchChain.then(async () => {
    const input = resolve();
    if (!input || (input.action === 'alerts_save' && failedDraftChanges !== failedBefore)) return false;
    const taken = generation === inputGeneration && current?.session === wheelSession && session?.controller === controller
      && await action(input.action, input.payload ?? {}, control);
    if (!taken && draftChanges.includes(input.action)) failedDraftChanges++;
    return taken;
  });
  return watchChain;
}

// The release of a held button is safe even if its matching down was interrupted, and the Application accepts it
// in any session, so nothing that changed meanwhile drops it.
async function sendRelease(): Promise<void> {
  try {
    const owner = session ?? await acquireSession();
    if (!owner.controller) return;
    await postAction(owner, { action: 'button_up' }, { keepalive: true, signal: AbortSignal.timeout(1500) });
    await refresh();
  } catch { /* The backend input lease also releases abandoned presses. */ }
}
// Waits its turn behind the press.
function releaseHeldButton(): Promise<unknown> {
  watchChain = watchChain.then(sendRelease);
  return watchChain;
}
function releaseForLifecycle(): void {
  panel.abandonReplayLoad();
  inputGeneration++;
  // Do not retry or submit any new press when the document loses its input lifecycle.
  if (watch.release()) void sendRelease();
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
