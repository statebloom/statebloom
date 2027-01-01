// What `statebloom-verify --browser` does with a page that a user would do: it walks the Tab order in both
// directions, opens from the keyboard each overlay it can, looks where focus is, scans the open overlay, closes
// it with Escape and looks where focus is again. cli.ts owns the browser; this file only needs a page.
//
// How it finds an overlay: `openDialog()` and `openDrawer()` open from any code, so nothing on their trigger says so.
// Every Tab stop that is no link, no text field and no submit button is therefore pressed, each on a page of its own
// and with no request that writes let through (cli.ts). What opened is what is visible afterwards and was not before.
//
// It never says more than it did: what it could not press, reach or open is returned by name in `skipped`.
import { focusedStop, tabWalk, type FocusStop, type KeyboardPage } from '../keyboard.js';
import { axeFindings } from './report.js';
import type { AxeViolation, Finding } from './report.js';

/** The part of a Playwright page this file uses. */
export interface InteractionPage extends KeyboardPage {
  close(): Promise<void>;
  waitForTimeout(ms: number): Promise<void>;
}

export interface InteractionOptions {
  /** The source of axe-core; without it an open overlay is not scanned. */
  readonly axe: string | undefined;
  /** When to stop opening overlays, as a `Date.now()`. */
  readonly deadline: number;
  /** Loads the page anew. */
  open(): Promise<InteractionPage>;
  /** The address the page is reported under, such as `/summary`. */
  readonly path: string;
}

export interface InteractionResult {
  readonly findings: Finding[];
  /** What was done and went well. */
  readonly notes: string[];
  /** What was not opened, and why. Empty when everything was. */
  readonly skipped: string[];
  /** Tab and Shift+Tab both went through the whole page. */
  readonly walked: boolean;
}

/** The most Tab stops of one page that are pressed: each needs a page load. */
const MAX_PRESSED = 40;
const OPEN_TIMEOUT_MS = 800;
const FOCUS_TIMEOUT_MS = 500;
const CLOSE_TIMEOUT_MS = 1500;
const POLL_MS = 50;

const WALK_FIXES: Readonly<Record<string, string>> = {
  body: 'Keep the focused element in the page, or move focus to a neighbor before you remove it.',
  composite:
    'Give the widget one Tab stop and move inside it with the arrow keys (RovingTabindexController).',
  indicator: 'Show where focus is: style :focus-visible with an outline, or keep the default one.',
  trap: 'Let Tab and Shift+Tab leave this control: only a modal dialog keeps them inside.',
  viewport: 'Bring the control into view when it takes focus, or take it out of the Tab order.',
};

/** What the page says about the element that has focus. */
interface Trigger {
  readonly disabled: boolean;
  /** `aria-haspopup`, or `listbox` for a combobox; null when nothing says that it opens something. */
  readonly popup: string | null;
  /** It would submit a form. */
  readonly submits: boolean;
  readonly tag: string;
  /** It takes text. */
  readonly takesText: boolean;
}

type FocusPlace = 'body' | 'elsewhere' | 'inside' | 'trigger';

interface Overlay {
  readonly focus: FocusPlace;
  /** Controls in it that say they open something themselves. */
  readonly inner: readonly string[];
  readonly label: string;
  readonly modal: boolean;
  /** It has something that Tab can reach. */
  readonly tabbable: boolean;
}

interface Closed {
  readonly focus: FocusPlace;
  readonly open: boolean;
  readonly triggerGone: boolean;
}

/**
 * Runs inside the page (serialised with `toString()`), so it references nothing outside itself. `arm` notes the
 * focused element and the overlays that are visible, `opened` finds the one that was not, and `closed` says what
 * became of it. In between it keeps the elements on `globalThis.__statebloomOverlay`.
 */
function look(step: 'arm' | 'closed' | 'opened'): Closed | Overlay | Trigger | null {
  interface State {
    before: Element[];
    overlay: Element | null;
    trigger: Element | null;
    triggerLabel: string;
  }
  const store = globalThis as unknown as { __statebloomOverlay?: State };
  const all = (selector: string, root: Document | Element | ShadowRoot = document): Element[] =>
    [...root.querySelectorAll('*')].flatMap((el) => [
      ...(el.matches(selector) ? [el] : []),
      ...(el.shadowRoot ? all(selector, el.shadowRoot) : []),
    ]);
  const isVisible = (el: Element): boolean => {
    const { height, width } = el.getBoundingClientRect();
    return height > 0 && width > 0 && el.checkVisibility({ visibilityProperty: true });
  };
  const contains = (outer: Element, inner: Element | null): boolean => {
    for (let node: Node | null = inner; node;) {
      if (node === outer) return true;
      const parent: Node | null = node.parentNode;
      // Duck-typed (the repo's no-instanceof rule): only a shadow root has a `host`.
      node = parent && 'host' in parent ? (parent as ShadowRoot).host : parent;
    }
    return false;
  };
  const named = (el: Element): string => {
    const labelledBy = el.getAttribute('aria-labelledby')?.split(/\s+/) ?? [];
    const root = el.getRootNode() as Document | ShadowRoot;
    const name =
      el.getAttribute('aria-label') ??
      (labelledBy.length > 0
        ? labelledBy.map((id) => root.getElementById(id)?.textContent ?? '').join(' ')
        : (el as HTMLInputElement).labels?.[0]?.textContent) ??
      el.textContent ??
      '';
    const role = el.getAttribute('role') ?? el.localName;
    return `${role} "${name.trim().replaceAll(/\s+/g, ' ').slice(0, 40)}"`;
  };
  let active: Element | null = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  if (active === document.body || active === document.documentElement) active = null;
  const overlays = () =>
    all(
      'dialog[open], [popover], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]'
    )
      // A tooltip and a toast take no focus, on purpose.
      .filter(
        (el) =>
          isVisible(el) &&
          !el.matches(
            '[role="tooltip"], [role="status"], [role="alert"], [role="region"], [aria-live]'
          ) &&
          el.closest('sb-toaster, [aria-live]') === null
      );

  if (step === 'arm') {
    if (active === null) return null;
    store.__statebloomOverlay = {
      before: overlays(),
      overlay: null,
      trigger: active,
      triggerLabel: named(active),
    };
    const { form, type } = active as HTMLButtonElement;
    const tag = active.localName;
    const isCombobox = active.getAttribute('role') === 'combobox';
    const popup = active.getAttribute('aria-haspopup');
    return {
      disabled: active.matches(':disabled, [aria-disabled="true"]'),
      popup: isCombobox ? 'listbox' : popup === 'false' ? null : popup,
      submits: Boolean(form) && ['image', 'submit'].includes(type),
      tag,
      takesText:
        !isCombobox &&
        (tag === 'textarea' ||
          (active as HTMLElement).isContentEditable ||
          (tag === 'input' && !['button', 'image', 'reset', 'submit'].includes(type))),
    };
  }

  const state = store.__statebloomOverlay;
  if (state === undefined) return null;
  const place = (): FocusPlace => {
    if (active === null) return 'body';
    if (active === state.trigger) return 'trigger';
    if (state.overlay !== null && contains(state.overlay, active)) return 'inside';
    return step === 'closed' && named(active) === state.triggerLabel ? 'trigger' : 'elsewhere';
  };
  if (step === 'opened') {
    const opened = overlays().filter((el) => !state.before.includes(el));
    state.overlay = opened.find((el) => contains(el, active)) ?? opened[0] ?? null;
    const { overlay } = state;
    if (overlay === null) return null;
    const within = (selector: string) => all(selector, overlay).filter(isVisible);
    return {
      focus: place(),
      inner: within('[aria-haspopup]:not([aria-haspopup="false"]), [role="combobox"]').map(named),
      label: named(overlay),
      modal: overlay.matches(':modal, [aria-modal="true"]'),
      tabbable:
        within(
          'a[href], button:enabled, input:enabled, select:enabled, textarea:enabled, [tabindex]:not([tabindex="-1"])'
        ).length > 0,
    };
  }
  return {
    focus: place(),
    open: state.overlay !== null && state.overlay.isConnected && isVisible(state.overlay),
    triggerGone: state.trigger?.isConnected !== true,
  };
}

const at = (step: Parameters<typeof look>[0]): string =>
  `(${look.toString()})(${JSON.stringify(step)})`;

/** The longest wait for an overlay that is still on its way in. */
const ENTER_TIMEOUT_MS = 1000;

// A color has less contrast while it fades in, so the scan waits for the animations that end.
const SCAN = `Promise.race([
  Promise.allSettled(globalThis.__statebloomOverlay.overlay.getAnimations({ subtree: true })
    .filter(({ effect }) => Number.isFinite(effect.getComputedTiming().endTime))
    .map(({ finished }) => finished)),
  new Promise((resolve) => setTimeout(resolve, ${ENTER_TIMEOUT_MS})),
]).then(() => axe.run(globalThis.__statebloomOverlay.overlay, { resultTypes: ['violations'] })).then((r) => r.violations.map((v) => ({
  id: v.id, help: v.help, helpUrl: v.helpUrl,
  nodes: v.nodes.map((n) => ({ target: n.target.join(' '), failureSummary: n.failureSummary })),
})))`;

/** Asks the page until `isDone` or until `timeoutMs` is over, and returns the last answer. */
async function poll<T>(
  page: InteractionPage,
  step: 'closed' | 'opened',
  timeoutMs: number,
  isDone: (answer: T) => boolean
): Promise<T> {
  for (let waited = 0; ; waited += POLL_MS) {
    const answer = (await page.evaluate(at(step))) as T;
    if (isDone(answer) || waited >= timeoutMs) return answer;
    await page.waitForTimeout(POLL_MS);
  }
}

/** Presses Tab on a new page until the focus is on `stops[index]` of the walk. */
async function reach(page: InteractionPage, stop: FocusStop, index: number): Promise<boolean> {
  for (let press = 0; press <= index; press++) await page.keyboard.press('Tab');
  // A walk that began on an element passes `<body>` or the browser's own controls on its way round.
  for (let extra = 0; extra < 3; extra++) {
    const focused = await focusedStop(page);
    if (focused?.label === stop.label && focused.selector === stop.selector) return true;
    await page.keyboard.press('Tab');
  }
  return false;
}

/** Does all of it on the page at `options.path`. */
export async function exercisePage(options: InteractionOptions): Promise<InteractionResult> {
  const { axe, deadline, open, path } = options;
  const findings: Finding[] = [];
  const notes: string[] = [];
  const skipped: string[] = [];
  const add = (finding: Finding): void => {
    findings.push({ ...finding, message: `${path}: ${finding.message}` });
  };

  const walk = async (key: string) => {
    const page = await open();
    try {
      return await tabWalk(page, { key });
    } finally {
      await page.close();
    }
  };
  const forward = await walk('Tab');
  const backward = await walk('Shift+Tab');
  const seen = new Set<string>();
  let walked = true;
  for (const [key, { problems }] of [
    ['Tab', forward],
    ['Shift+Tab', backward],
  ] as const) {
    for (const { kind, message, stop } of problems) {
      if (kind === 'limit' || stop === null) {
        walked = false;
        skipped.push(`${path}: ${message}, so the rest was not walked`);
        continue;
      }
      const problem = `${kind} ${stop.selector} ${stop.label}`;
      if (seen.has(problem)) continue;
      seen.add(problem);
      add({
        fix: WALK_FIXES[kind] ?? 'Correct what the message names.',
        location: stop.selector,
        message: `${key} on ${stop.label}: ${message}`,
        selector: stop.selector,
      });
    }
  }
  // A first stop that keeps the focus looks like a page with one stop in one direction, and only there.
  const trapped = [forward, backward].find(({ stops }) => stops.length === 1);
  const longer = Math.max(forward.stops.length, backward.stops.length);
  const [held] = trapped?.stops ?? [];
  if (held !== undefined && longer > 1 && findings.length === 0) {
    const key = trapped === forward ? 'Tab' : 'Shift+Tab';
    add({
      fix: WALK_FIXES.trap ?? '',
      location: held.selector,
      message: `${key} on ${held.label}: focus never leaves this stop, and the page has ${longer} of them`,
      selector: held.selector,
    });
  }
  if (walked && findings.length === 0) {
    notes.push(
      longer === 0
        ? `${path}: Tab reaches nothing on this page`
        : `${path}: Tab and Shift+Tab went through ${longer} stops, and focus showed on each`
    );
  }

  let pressed = 0;
  for (const [index, stop] of forward.stops.entries()) {
    if (pressed >= MAX_PRESSED || Date.now() > deadline) {
      const rest = forward.stops.length - index;
      const why = pressed >= MAX_PRESSED ? `${MAX_PRESSED} were pressed` : 'the time was up';
      skipped.push(`${path}: the last ${rest} Tab stops were not pressed, since ${why}`);
      break;
    }
    if (/^(?:a|select)\b/.test(stop.label)) continue;
    const page = await open();
    try {
      if (!(await reach(page, stop, index))) {
        skipped.push(`${path}: ${stop.label} could not be reached with Tab a second time`);
        continue;
      }
      const trigger = (await page.evaluate(at('arm'))) as Trigger | null;
      if (trigger === null || trigger.disabled || trigger.takesText) continue;
      if (trigger.submits && trigger.popup === null) {
        skipped.push(`${path}: ${stop.label} was not pressed, since it submits a form`);
        continue;
      }
      pressed++;
      const key = trigger.popup === 'listbox' ? 'ArrowDown' : 'Enter';
      await page.keyboard.press(key);
      const overlay = await poll<Overlay | null>(
        page,
        'opened',
        OPEN_TIMEOUT_MS,
        (answer) => answer !== null
      ).catch(() => null); // The press loaded another page.
      if (overlay === null) {
        if (trigger.popup !== null) {
          skipped.push(
            `${path}: ${stop.label} says that it opens something, and ${key} opened nothing`
          );
        }
        continue;
      }
      await checkOverlay(page, { add, axe, notes, path, skipped, stop, trigger });
    } finally {
      await page.close();
    }
  }
  return { findings, notes, skipped, walked };
}

async function checkOverlay(
  page: InteractionPage,
  context: {
    add(finding: Finding): void;
    axe: string | undefined;
    notes: string[];
    path: string;
    skipped: string[];
    stop: FocusStop;
    trigger: Trigger;
  }
): Promise<void> {
  const { add, axe, notes, path, skipped, stop, trigger } = context;
  let ok = true;
  const fail = (message: string, fix: string): void => {
    ok = false;
    add({ fix, location: stop.selector, message, selector: stop.selector });
  };
  // A listbox works with focus on its combobox, and a popover without controls has nothing to focus.
  const isPlaced = ({ focus, modal, tabbable }: Overlay): boolean =>
    focus === 'inside' ||
    (focus === 'trigger' && (trigger.popup === 'listbox' || (!modal && !tabbable)));
  const overlay = await poll<Overlay | null>(
    page,
    'opened',
    FOCUS_TIMEOUT_MS,
    (answer) => answer === null || isPlaced(answer)
  );
  if (overlay === null) {
    skipped.push(`${path}: what ${stop.label} opened was gone before it was checked`);
    return;
  }
  const name = `${overlay.label}, opened from ${stop.label}`;
  if (!isPlaced(overlay)) {
    const where = {
      body: '<body>',
      elsewhere: 'another element',
      inside: '',
      trigger: 'the trigger',
    };
    fail(
      `${name}: focus is on ${where[overlay.focus]} while it is open`,
      'Move focus into what opened, after `await host.updateComplete` in a defineView component. openDialog(), openDrawer() and sb-menu do it.'
    );
  }
  for (const inner of overlay.inner) {
    skipped.push(`${path}: ${inner} in ${overlay.label} was not opened`);
  }
  if (axe !== undefined) {
    // Evaluated, not added as a <script>: the page's Content-Security-Policy refuses an inline one.
    await page.evaluate(`${axe}\n;undefined`);
    for (const finding of axeFindings((await page.evaluate(SCAN)) as AxeViolation[])) {
      ok = false;
      add({ ...finding, message: `${name}: ${finding.message}` });
    }
  }
  await page.keyboard.press('Escape');
  const closed = await poll<Closed>(
    page,
    'closed',
    CLOSE_TIMEOUT_MS,
    (answer) => !answer.open && answer.focus === 'trigger'
  );
  if (closed.open) {
    fail(`${name}: Escape does not close it`, 'Close it when the user presses Escape.');
  } else if (closed.focus === 'body' || (closed.focus !== 'trigger' && !closed.triggerGone)) {
    const where = closed.focus === 'body' ? 'falls to <body>' : 'goes to another element';
    fail(
      `${name}: focus ${where} when Escape closes it`,
      'Move focus back to the control that opened it, or to a neighbor when that control is gone.'
    );
  }
  if (ok) notes.push(`${path}: ${name}: focus moved in, Escape closed it and focus came back`);
}
