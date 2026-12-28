// Keyboard checks for a page in a real browser: walk the Tab order and check each stop, and check
// that Tab keeps focus inside a container. happy-dom and jsdom have no tab order (a Tab key event
// moves no focus there), no `:focus-visible` and no layout, so these helpers drive a browser page
// instead. They need only `keyboard.press(key)` and `evaluate(expression)`, which a Playwright
// `Page` has; the inspection runs inside the page as a self-contained expression, so the package
// still depends on nothing.

/** The part of a browser page the keyboard helpers use. A Playwright `Page` satisfies it. */
export interface KeyboardPage {
  /**
   * Evaluates a JavaScript expression in the page and resolves with its JSON-serialisable value. The
   * expression can return a promise (the inspection waits on animation frames); the adapter must await
   * it before resolving.
   */
  evaluate(expression: string): Promise<unknown>;
  readonly keyboard: { press(key: string): Promise<unknown> };
}

/** One element that received focus. */
export interface FocusStop {
  /**
   * The composite widget (`grid`, `listbox`, `menu`, `menubar`, `radiogroup`, `tablist`,
   * `toolbar`, `tree`, `treegrid`) the element is in, as `<n>:<label>`, or null. A composite is one
   * Tab stop; its items are reached with the arrow keys.
   */
  readonly composite: string | null;
  /** The `id` of the closest ancestor matching the `group` option, or null. */
  readonly group: string | null;
  /**
   * Something visibly changed when the element took focus: its outline, box-shadow, border,
   * background, text colour or text decoration, or that of one of its two nearest ancestors,
   * compared with the same element once focus moved on. When the element left the document before
   * it could be compared, this is whether it drew an outline or a box-shadow while focused.
   */
  readonly indicator: boolean;
  /** Some of the element's box is inside the viewport while it has focus. */
  readonly inViewport: boolean;
  /** `tag#id[role=…] "accessible name"`, for messages. */
  readonly label: string;
  /** The element draws an outline while focused: `outline-style` is not `none`, width above 0. */
  readonly outline: boolean;
  /** A CSS path to the element from its nearest ancestor with an id. */
  readonly selector: string;
}

/** The kind of a {@link TabWalkProblem}; each member's own comment says what it reports. */
export type TabWalkProblemKind =
  /** The stop shows no visible change when focused (or, with `indicator: 'outline'`, no outline). */
  | 'indicator'
  /** The stop is outside the viewport, or has no size. */
  | 'viewport'
  /** A second Tab stop inside one composite widget. */
  | 'composite'
  /** Tab came back to an earlier stop before the end of the page. */
  | 'trap'
  /** Focus fell to `<body>` before the end of the page; the next Tab continued after `stop`. */
  | 'body'
  /** `maxStops` presses did not reach the end of the page. */
  | 'limit';

/** One problem {@link tabWalk} found: its kind, a message and the stop it is about. */
export interface TabWalkProblem {
  readonly kind: TabWalkProblemKind;
  readonly message: string;
  /** The stop the problem is about; for `body`, the stop focus fell from. Null for `limit`. */
  readonly stop: FocusStop | null;
}

/** What {@link tabWalk} returns: every stop in Tab order and the problems found along the way. */
export interface TabWalkResult {
  readonly problems: readonly TabWalkProblem[];
  /** Every stop in Tab order, each element once. */
  readonly stops: readonly FocusStop[];
}

/** Options of {@link tabWalk} and {@link expectTabWalk}. */
export interface TabWalkOptions {
  /** A CSS selector; each stop's `group` is the `id` of its closest ancestor matching it. */
  readonly group?: string;
  /**
   * What counts as a visible focus indicator: `'change'` (default), any visible change listed on
   * `FocusStop.indicator`; `'outline'`, a focus outline, which is what survives forced colors.
   */
  readonly indicator?: 'change' | 'outline';
  /** The key to press: `'Tab'` (default) or `'Shift+Tab'`. */
  readonly key?: string;
  /** Presses before the walk gives up with a `limit` problem. Default 500. */
  readonly maxStops?: number;
}

/** Options of {@link expectFocusContained}. */
export interface FocusContainmentOptions {
  /** The key to press: `'Tab'` (default) or `'Shift+Tab'`. */
  readonly key?: string;
  /** Presses before giving up when focus never comes back round. Default 100. */
  readonly maxPresses?: number;
}

interface InspectOptions {
  readonly container: string | null;
  readonly group: string | null;
  /**
   * False to leave the focused element out of the elements seen, so that reaching it again is a
   * first visit: the element a walk starts on is not yet a stop of it.
   */
  readonly remember: boolean;
  readonly reset: boolean;
}

interface RawStop extends Omit<FocusStop, 'indicator'> {
  /** The fallback for `indicator`: an outline or a box-shadow while focused. */
  readonly drawn: boolean;
}

interface Inspection {
  /** Whether the focused element comes before the one focused last, in sequential Tab order. */
  readonly earlier: boolean;
  /** Whether the focused element is inside `container`; null without one. */
  readonly inContainer: boolean | null;
  /** `container` matched no element. */
  readonly missingContainer: boolean;
  /** For the element focused at the previous call, now unfocused: did it look different focused? */
  readonly previousIndicator: boolean | null;
  /** The index of the earlier stop this element was, or -1. */
  readonly repeatOf: number;
  /** The focused element, or null when focus is on `<body>` or nowhere. */
  readonly stop: RawStop | null;
}

/**
 * Runs inside the page (serialised with `toString()`), so it references nothing outside itself.
 * Keeps the elements seen so far on `globalThis.__statebloomKeyboard`.
 */
function inspectFocus(options: InspectOptions): Inspection {
  interface State {
    composites: Element[];
    elements: Element[];
    focused: string[];
    last: Element | null;
    /** `last`, kept while focus is on `<body>`. */
    lastElement: Element | null;
  }
  const store = globalThis as unknown as { __statebloomKeyboard?: State };
  if (options.reset || !store.__statebloomKeyboard) {
    store.__statebloomKeyboard = {
      elements: [],
      focused: [],
      last: null,
      lastElement: null,
      composites: [],
    };
  }
  const state = store.__statebloomKeyboard;

  const parentOf = (node: Element): Element | null => {
    if (node.parentElement) return node.parentElement;
    const root = node.parentNode;
    // Duck-typed (the repo's no-instanceof rule): only a shadow root has a `host`.
    return root && 'host' in root ? (root as ShadowRoot).host : null;
  };
  const contains = (outer: Element, inner: Element): boolean => {
    for (let node: Element | null = inner; node; node = parentOf(node)) {
      if (node === outer) return true;
    }
    return false;
  };
  const signature = (el: Element): string => {
    const parts: string[] = [];
    let node: Element | null = el;
    for (let depth = 0; node && depth < 3; depth += 1, node = parentOf(node)) {
      for (const animation of node.getAnimations()) {
        // Duck-typed (the repo's no-instanceof rule): only a CSSTransition has `transitionProperty`.
        if ('transitionProperty' in animation) {
          animation.finish();
        }
      }
      const s = getComputedStyle(node);
      parts.push(
        [
          s.outlineStyle,
          s.outlineWidth,
          s.outlineColor,
          s.outlineOffset,
          s.boxShadow,
          s.borderTopColor,
          s.borderRightColor,
          s.borderBottomColor,
          s.borderLeftColor,
          s.borderTopWidth,
          s.borderRightWidth,
          s.borderBottomWidth,
          s.borderLeftWidth,
          s.backgroundColor,
          s.color,
          s.textDecorationLine,
        ].join(' ')
      );
    }
    return parts.join('|');
  };
  const path = (el: Element): string => {
    const parts: string[] = [];
    for (let node: Element | null = el; node; node = node.parentElement) {
      if (node.id) {
        parts.unshift(`#${CSS.escape(node.id)}`);
        break;
      }
      const siblings = node.parentElement ? [...node.parentElement.children] : [node];
      parts.unshift(`${node.localName}:nth-child(${siblings.indexOf(node) + 1})`);
    }
    return parts.join(' > ');
  };
  // The text that shows, which `textContent` is not once there is a shadow root: an open one takes
  // the place of its host's children, and a slot in it shows what is assigned to it.
  const shownText = (node: Node): string => {
    if (node.nodeType === 3) return (node as Text).data;
    if (node.nodeType !== 1) return '';
    const el = node as Element;
    if (el.localName === 'style' || el.localName === 'script') return '';
    if (el.localName === 'slot') {
      const assigned = (el as HTMLSlotElement).assignedNodes();
      if (assigned.length > 0) return assigned.map(shownText).join('');
    }
    return Array.from((el.shadowRoot ?? el).childNodes, shownText).join('');
  };
  const label = (el: Element): string => {
    const role = el.getAttribute('role');
    const name = (el.getAttribute('aria-label') ?? shownText(el)).trim().replaceAll(/\s+/g, ' ');
    return `${el.localName}${el.id ? `#${el.id}` : ''}${role ? `[role=${role}]` : ''} "${name.slice(0, 40)}"`;
  };

  let active: Element | null = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  const el = active === document.body || active === document.documentElement ? null : active;

  let previousIndicator: boolean | null = null;
  const previous = state.last;
  if (previous && previous !== el && previous.isConnected) {
    const index = state.elements.indexOf(previous);
    if (index >= 0) previousIndicator = state.focused[index] !== signature(previous);
  }
  state.last = el;

  // Positive `tabindex` values come first, ascending; then the rest in tree order, through shadow
  // roots.
  const precedes = (first: Element, second: Element): boolean => {
    const rank = (node: Element): number => {
      const { tabIndex } = node as HTMLElement;
      return tabIndex > 0 ? tabIndex : Number.MAX_SAFE_INTEGER;
    };
    if (rank(first) !== rank(second)) return rank(first) < rank(second);
    const chain = (node: Element): Element[] => {
      const nodes: Element[] = [];
      for (let at: Element | null = node; at; at = parentOf(at)) nodes.unshift(at);
      return nodes;
    };
    const a = chain(first);
    const b = chain(second);
    let depth = 0;
    while (depth < a.length && a[depth] === b[depth]) depth += 1;
    const left = a[depth];
    const right = b[depth];
    // One holds the other, or they are the same element: the outer one comes first.
    if (!left || !right) return a.length < b.length;
    const position = left.compareDocumentPosition(right);
    // A shadow child and a light child of one host: the shadow tree comes first.
    if (position & Node.DOCUMENT_POSITION_DISCONNECTED) return left.getRootNode() !== document;
    return (position & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  };
  const earlier = el !== null && state.lastElement !== null && precedes(el, state.lastElement);
  if (el !== null) state.lastElement = el;

  let inContainer: boolean | null = null;
  let missingContainer = false;
  if (options.container !== null) {
    const container = document.querySelector(options.container);
    missingContainer = container === null;
    inContainer = container !== null && el !== null && contains(container, el);
  }
  if (el === null) {
    return { stop: null, repeatOf: -1, earlier, previousIndicator, inContainer, missingContainer };
  }

  const repeatOf = state.elements.indexOf(el);
  if (repeatOf < 0 && options.remember) {
    state.elements.push(el);
    state.focused.push(signature(el));
  }
  const style = getComputedStyle(el);
  const outline = style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) > 0;
  const box = el.getBoundingClientRect();
  const inViewport =
    box.width > 0 &&
    box.height > 0 &&
    box.right > 0 &&
    box.bottom > 0 &&
    box.left < innerWidth &&
    box.top < innerHeight &&
    el.checkVisibility({ visibilityProperty: true });
  const compositeRoles = [
    'grid',
    'listbox',
    'menu',
    'menubar',
    'radiogroup',
    'tablist',
    'toolbar',
    'tree',
    'treegrid',
  ];
  let composite: string | null = null;
  for (let node = parentOf(el); node; node = parentOf(node)) {
    if (compositeRoles.includes(node.getAttribute('role') ?? '')) {
      if (!state.composites.includes(node)) state.composites.push(node);
      composite = `${state.composites.indexOf(node) + 1}:${label(node)}`;
      break;
    }
  }
  let group: string | null = null;
  if (options.group !== null) {
    for (let node: Element | null = el; node; node = parentOf(node)) {
      if (node.matches(options.group)) {
        group = node.id;
        break;
      }
    }
  }
  return {
    stop: {
      label: label(el),
      selector: path(el),
      group,
      outline,
      drawn: outline || style.boxShadow !== 'none',
      inViewport,
      composite,
    },
    repeatOf,
    earlier,
    previousIndicator,
    inContainer,
    missingContainer,
  };
}

// Two animation frames pass before the inspection: an engine may reveal or restyle the newly focused
// element at its next rendering update rather than during the key press (WebKit scrolls a focused
// text field into view a frame later), and what counts is what the user sees once it settles.
async function inspect(page: KeyboardPage, options: InspectOptions): Promise<Inspection> {
  return (await page.evaluate(
    `new Promise((settled) => requestAnimationFrame(() => requestAnimationFrame(settled)))` +
      `.then(() => (${inspectFocus.toString()})(${JSON.stringify(options)}))`
  )) as Inspection;
}

function finish(stop: RawStop, indicator: boolean | null): FocusStop {
  const { drawn, ...rest } = stop;
  return { ...rest, indicator: indicator ?? drawn };
}

/** The element that has focus (through shadow roots), or null when focus is on `<body>`. */
export async function focusedStop(
  page: KeyboardPage,
  options: Pick<TabWalkOptions, 'group'> = {}
): Promise<FocusStop | null> {
  const { stop } = await inspect(page, {
    reset: true,
    remember: true,
    group: options.group ?? null,
    container: null,
  });
  return stop === null ? null : finish(stop, null);
}

/**
 * Presses Tab from where focus is now until focus has passed the last stop of the page, and reports
 * each stop and every problem found: a stop with no visible focus indicator, a stop outside the
 * viewport, a second stop inside one composite widget, focus falling to `<body>` before the end,
 * and a trap (Tab returning to an earlier stop). The walk goes once round the page. From a freshly
 * loaded page, where focus is on `<body>`, the first stop is the first of the page; from a focused
 * element it is the one after that element, which is then visited last.
 *
 * The walk ends when Tab comes back to its first stop. In Chromium focus passes through `<body>`
 * after the last stop of the page; the walk tells that from focus falling to `<body>` midway by
 * pressing Tab once more. At the end of the page that press reaches the walk's first stop again or,
 * on a walk from a focused element, a stop earlier in the Tab order than the one before `<body>`.
 */
export async function tabWalk(
  page: KeyboardPage,
  options: TabWalkOptions = {}
): Promise<TabWalkResult> {
  const key = options.key ?? 'Tab';
  const maxStops = options.maxStops ?? 500;
  const settings: InspectOptions = {
    reset: false,
    remember: true,
    group: options.group ?? null,
    container: null,
  };
  const raw: RawStop[] = [];
  const indicators: (boolean | null)[] = [];
  const problems: TabWalkProblem[] = [];
  const pending: { index: number; kind: 'body' | 'trap'; message: string }[] = [];

  const start = await inspect(page, { ...settings, reset: true, remember: false });
  const fromElement = start.stop !== null;
  let ended = false;
  for (let press = 0; press < maxStops && !ended; press += 1) {
    await page.keyboard.press(key);
    let now = await inspect(page, settings);
    // The element focused before this press is unfocused now: settle its indicator.
    if (now.previousIndicator !== null && raw.length > 0) {
      indicators[raw.length - 1] = now.previousIndicator;
    }
    if (now.stop === null) {
      // Nothing to report yet: no stop was reached before this `<body>`.
      if (raw.length === 0 && !fromElement) continue;
      // With focus on `<body>`, Firefox starts the next Tab from the document selection, and a text
      // field that had focus leaves its caret there, so the press would return to that field
      // instead of the top. Clearing the selection makes every engine start from the top.
      await page.evaluate('getSelection()?.removeAllRanges()');
      await page.keyboard.press(key);
      now = await inspect(page, settings);
      if (now.stop === null || now.repeatOf === 0) {
        ended = true;
        break;
      }
      // A walk from an element passes the end of the page midway: focus then went back in the Tab
      // order (forward, with Shift+Tab). The start element need not be followed by a stop.
      const wrapped = fromElement && now.earlier !== key.startsWith('Shift+');
      if (!wrapped && raw.length > 0) {
        pending.push({
          kind: 'body',
          index: raw.length - 1,
          message: `focus fell to <body> after this stop, before the end of the page`,
        });
      }
    }
    const stop = now.stop;
    if (stop === null) continue;
    if (now.repeatOf === 0) {
      ended = true;
    } else if (now.repeatOf > 0) {
      pending.push({
        kind: 'trap',
        index: now.repeatOf,
        message: `${key} came back to stop ${now.repeatOf + 1} after stop ${raw.length}, before the end of the page`,
      });
      ended = true;
    } else {
      raw.push(stop);
      indicators.push(null);
    }
  }

  const stops = raw.map((stop, index) => finish(stop, indicators[index] ?? null));
  const composites = new Set<string>();
  for (const stop of stops) {
    if (!(options.indicator === 'outline' ? stop.outline : stop.indicator)) {
      problems.push({
        kind: 'indicator',
        stop,
        message:
          options.indicator === 'outline'
            ? 'no focus outline while focused'
            : 'no visible change when focused',
      });
    }
    if (!stop.inViewport) {
      problems.push({ kind: 'viewport', stop, message: 'outside the viewport while focused' });
    }
    if (stop.composite !== null) {
      if (composites.has(stop.composite)) {
        problems.push({
          kind: 'composite',
          stop,
          message: `a second Tab stop inside ${stop.composite.slice(stop.composite.indexOf(':') + 1)}`,
        });
      }
      composites.add(stop.composite);
    }
  }
  for (const item of pending) {
    problems.push({ kind: item.kind, stop: stops[item.index] ?? null, message: item.message });
  }
  if (!ended) {
    problems.push({
      kind: 'limit',
      stop: null,
      message: `${maxStops} presses of ${key} did not reach the end of the page`,
    });
  }
  return { stops, problems };
}

/** `tabWalk`, throwing an `Error` that lists every problem when there is one. */
export async function expectTabWalk(
  page: KeyboardPage,
  options: TabWalkOptions = {}
): Promise<readonly FocusStop[]> {
  const { stops, problems } = await tabWalk(page, options);
  if (problems.length > 0) {
    const lines = problems.map(
      (problem) =>
        `  ${problem.kind}: ${problem.stop ? `${problem.stop.label}: ` : ''}${problem.message}`
    );
    throw new Error(`Tab walk found ${problems.length} problem(s):\n${lines.join('\n')}`);
  }
  return stops;
}

/**
 * Presses Tab from the focused element, which must be inside the element `selector` matches, until
 * focus comes back to a stop it already visited (one full cycle), and throws when focus leaves the
 * container or lands on `<body>` on the way. This is the check for a modal dialog. Resolves with
 * the stops visited, the starting element first.
 */
export async function expectFocusContained(
  page: KeyboardPage,
  selector: string,
  options: FocusContainmentOptions = {}
): Promise<readonly FocusStop[]> {
  const key = options.key ?? 'Tab';
  const maxPresses = options.maxPresses ?? 100;
  const settings: InspectOptions = {
    reset: false,
    remember: true,
    group: null,
    container: selector,
  };
  const first = await inspect(page, { ...settings, reset: true });
  if (first.missingContainer) throw new Error(`no element matches ${selector}`);
  if (!first.inContainer) {
    throw new Error(
      `focus is not inside ${selector} to begin with: it is on ${first.stop?.label ?? '<body>'}`
    );
  }
  const stops: FocusStop[] = first.stop ? [finish(first.stop, null)] : [];
  for (let press = 1; press <= maxPresses; press += 1) {
    await page.keyboard.press(key);
    const now = await inspect(page, settings);
    if (!now.inContainer) {
      throw new Error(
        `after ${press} press(es) of ${key} focus left ${selector}: it is on ${now.stop?.label ?? '<body>'}`
      );
    }
    if (now.repeatOf >= 0) return stops;
    if (now.stop) stops.push(finish(now.stop, null));
  }
  throw new Error(
    `${maxPresses} presses of ${key} did not bring focus back round inside ${selector}`
  );
}
