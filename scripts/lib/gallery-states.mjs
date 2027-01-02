// gallery-states.mjs: whether each state the gallery shows is still visible under forced colors, for
// check:gallery (scripts/check-gallery.mjs, the `forced-colors-state` check).
//
// Forced colors replace every author background, border and text colour, so a state drawn only with
// one of those (a filled slider range, an accent-coloured selected row) disappears (WCAG 1.4.1,
// 1.4.11). For each element a STATES entry selects, the check screenshots the element, takes the
// state's styling away (or puts it on an element that does not have it), screenshots the same area
// again and fails when the two are the same picture. It compares pixels and not computed styles, so
// it does not matter which property draws the state; a screenshot is only ever compared with another
// of the same area of the same page.
//
// Font weight does not count: the page is drawn with one weight (`oneWeight`), because whether a
// medium weight differs from a regular one depends on the fonts of the machine.

/**
 * A day in the middle of a month. A line through the 1 of the first is too short to tell two pictures
 * apart.
 */
const MIDDLE_DAY =
  '[data-date-picker-day]:is([data-date$="-15"], [data-date$="-16"], [data-date$="-17"]):not([data-selected], [data-in-range], [data-today])';

/**
 * One state: `on` selects the elements that show it, `state` names it in a failure, `change` says how
 * to take its styling away, and `first` measures only the first match of each root (for a `change`
 * that puts the state on an element without it). A `change` is one of
 *   - `hide`: a selector inside the element (`':scope'` for itself) whose own painting is hidden,
 *     its children's kept, or `'::before'` for that box of the element. An element with no box (a
 *     progress bar at 0) is passed over;
 *   - `attribute` and `to`: set the attribute to `to`, or remove it for `null`, or, when the element
 *     lacks it, `to: ''` adds it. `of` names the element inside that has it. `inherited` does the
 *     same to every ancestor that has it, for a state that a host or a fieldset gives its controls;
 *   - `host` and `options`: set options of the closest `host`, for a state only its script draws;
 *   - `host` and `values`: set the `value`/`values` property of the closest `host`, for a state the
 *     element keeps in its internals (`:state()`), where no attribute can take it away;
 *   - `like` and `within`: give the element the classes of the first `like` in the closest `within`.
 */
export const STATES = [
  {
    state: 'its check mark or mixed dash',
    on: ':is(sb-checkbox, sb-checkbox-group) [role="checkbox"]:is([aria-checked="true"], [aria-checked="mixed"])',
    change: { hide: ':scope > span' },
  },
  {
    state: 'its "on" state',
    on: 'sb-switch [role="switch"][aria-checked="true"]',
    change: { attribute: 'data-state', to: 'unchecked' },
  },
  { state: 'its thumb', on: 'sb-switch button[role="switch"]', change: { hide: ':scope > *' } },
  // A checkbox the author wrote: `checked` is a property, and the thumb is its `::before` box.
  {
    state: 'its "on" state',
    on: 'sb-switch input[role="switch"]:checked',
    change: { host: 'sb-switch', options: { checked: false } },
  },
  { state: 'its thumb', on: 'sb-switch input[role="switch"]', change: { hide: '::before' } },
  {
    state: 'the pressed state',
    on: 'sb-toggle[aria-pressed="true"]',
    change: { host: 'sb-toggle-group', values: true },
  },
  {
    state: 'the checked state',
    on: 'sb-radio[aria-checked="true"]',
    change: { host: 'sb-radio-group' },
  },
  // The radio or checkbox the author wrote, out of sight in an item that shows its state.
  {
    state: 'the checked state',
    on: 'sb-radio:has(input:checked)',
    change: { host: 'sb-radio-group' },
  },
  {
    state: 'the pressed state',
    on: 'sb-toggle:has(input:checked)',
    change: { host: 'sb-toggle-group', values: true },
  },
  {
    state: 'the disabled state',
    on: ':is(sb-radio, sb-toggle):has(input:disabled)',
    change: { attribute: 'disabled', of: 'input', to: null },
  },
  {
    state: 'the selected state',
    on: 'sb-select-item[aria-selected="true"]',
    change: { host: 'sb-select', values: true },
  },
  {
    state: 'the selected state',
    on: '[role="tab"][data-selected], sb-combobox [role="option"][data-selected]',
    change: { attribute: 'data-selected', to: null },
  },
  {
    state: 'the highlight',
    on: '[data-highlighted]:not([data-menubar-item])',
    change: { attribute: 'data-highlighted', to: null },
  },
  {
    state: 'the checked state',
    on: '[role="menuitemradio"][aria-checked="true"], [role="menuitemcheckbox"][aria-checked="true"]',
    change: { attribute: 'aria-checked', to: 'false' },
  },
  {
    state: 'the current page',
    on: 'button[data-current]',
    change: { like: '[data-pagination-range] button:not([data-current])', within: 'ul' },
  },
  {
    state: 'the current page',
    on: 'sb-pagination a[data-current]',
    change: { attribute: 'data-current', to: null },
  },
  {
    state: 'the current page',
    on: 'sb-side-nav a[data-current]',
    change: { attribute: 'data-current', to: null },
  },
  {
    state: 'its track',
    on: '[data-slider-track], [role="progressbar"]',
    change: { hide: ':scope' },
  },
  {
    state: 'its filled range',
    on: '[data-slider-track], [role="progressbar"]',
    change: { hide: ':scope > :first-child' },
  },
  { state: 'its thumb', on: '[role="slider"]', change: { hide: ':scope' } },
  {
    state: 'the invalid state',
    on: 'sb-input [aria-invalid="true"]',
    change: { like: 'sb-input [aria-invalid="false"]', within: 'section' },
  },
  {
    state: 'the invalid state',
    on: 'sb-textarea [aria-invalid="true"]',
    change: { like: 'sb-textarea [aria-invalid="false"]', within: 'section' },
  },
  {
    state: 'the invalid state',
    on: 'sb-file-input [aria-invalid="true"]',
    change: { like: 'sb-file-input [aria-invalid="false"]', within: 'section' },
  },
  {
    state: 'the invalid state',
    on: 'sb-number-input [aria-invalid="true"]',
    change: { like: 'sb-number-input [aria-invalid="false"]', within: 'section' },
  },
  {
    state: 'the disabled state',
    on: 'sb-number-input button[data-disabled]',
    change: { attribute: 'data-disabled', to: null },
  },
  {
    state: "today's mark",
    on: '[data-date-picker-day][data-today]',
    change: { attribute: 'data-today', to: null },
  },
  {
    state: 'the selected state',
    on: '[data-date-picker-day]:not([data-selected], [data-today], [data-disabled])',
    first: true,
    change: { attribute: 'data-selected', to: '' },
  },
  {
    state: 'the in-range state',
    on: '[data-date-picker-day]:not([data-in-range], [data-today], [data-disabled])',
    first: true,
    change: { attribute: 'data-in-range', to: '' },
  },
  {
    state: 'the cursor',
    on: '[data-virtual-list] [role="row"]:not([data-cursor]):has([role="gridcell"])',
    first: true,
    change: { attribute: 'data-cursor', to: '' },
  },
  {
    state: 'the selected state',
    on: '[data-virtual-list] [role="row"]:not([data-selected]):has([role="gridcell"])',
    first: true,
    change: { attribute: 'data-selected', to: '' },
  },
  {
    state: 'the active cell',
    on: '[data-virtual-list] [role="gridcell"]:not([data-active-cell])',
    first: true,
    change: { attribute: 'data-active-cell', to: '' },
  },
  // An invalid switch looks like a valid one in every colour: only its error message shows it.
  {
    state: 'the invalid state',
    on: 'sb-checkbox [role="checkbox"][aria-checked="false"]:enabled:not([aria-invalid="true"])',
    first: true,
    change: { host: 'sb-checkbox', options: { invalid: true } },
  },
  {
    state: 'the invalid state',
    on: 'sb-otp-input input:enabled:not([aria-invalid="true"])',
    first: true,
    change: { host: 'sb-otp-input', options: { invalid: true } },
  },
  {
    state: 'the invalid state',
    on: 'sb-date-picker',
    first: true,
    change: { host: 'sb-date-picker', options: { invalid: true } },
  },
  {
    state: 'the disabled state',
    on: ':is(button, input, textarea):disabled:not(:is(sb-otp-input, sb-radio, sb-toggle) *), :is(sb-radio, sb-toggle, sb-select-trigger, sb-select-item)[aria-disabled="true"], sb-accordion-item[disabled] sb-accordion-trigger',
    change: { attribute: 'disabled', to: null, inherited: true },
  },
  {
    state: 'the disabled state',
    on: 'sb-otp-input input:disabled',
    change: { host: 'sb-otp-input', options: { disabled: false } },
  },
  {
    state: 'the disabled state',
    on: '[data-slider-track][data-disabled]',
    change: { attribute: 'data-disabled', to: null },
  },
  {
    state: 'the disabled state',
    on: `${MIDDLE_DAY}[data-disabled]`,
    first: true,
    change: { attribute: 'data-disabled', to: null },
  },
  {
    state: 'the disabled state',
    on: `${MIDDLE_DAY}:not([data-disabled])`,
    first: true,
    change: { attribute: 'data-disabled', to: '' },
  },
  {
    state: 'the disabled state',
    on: '[role="menuitem"][aria-disabled="true"]:not([data-disabled])',
    change: { attribute: 'aria-disabled', to: null },
  },
  {
    state: 'the disabled state',
    on: '[role="menuitem"][data-disabled]',
    change: { attribute: 'data-disabled', to: null },
  },
  {
    state: 'the disabled state',
    on: 'nav button[data-disabled]',
    change: { attribute: 'data-disabled', to: null },
  },
  {
    state: 'the disabled state',
    on: 'sb-command [role="gridcell"][aria-disabled="true"]',
    change: {
      like: '[role="gridcell"][aria-selected="false"][aria-disabled="false"]',
      within: 'sb-command',
    },
  },
  {
    state: 'the gap that shows its ring turning',
    on: '.animate-spin',
    first: true,
    change: { attribute: 'style', to: 'border-color: CanvasText' },
  },
];

/**
 * Elements in a state a user has to see. Each must be covered by a STATES entry (selected by one, or
 * inside or around an element one selects), so a new component cannot be left out unnoticed. A
 * breadcrumb's current page is not a control: it is the end of the trail, and is not listed. Nor is
 * the highlight of a menubar item: it names the bar's Tab stop, which only the focus ring shows.
 */
const STATEFUL = [
  '[aria-checked="true"]',
  '[aria-checked="mixed"]',
  '[aria-selected="true"]',
  '[aria-pressed="true"]',
  ':is(a, button)[aria-current]:not([aria-current="false"])',
  '[aria-invalid="true"]',
  '[data-highlighted]:not([data-menubar-item])',
  '[data-today]',
  '[role="slider"]',
  '[role="progressbar"]',
  ':disabled',
  // A busy button shows its ring instead, an open panel that cannot be closed is not disabled, and one
  // day stands for the other days.
  '[aria-disabled="true"]:not([aria-busy="true"], [aria-expanded="true"], [data-date-picker-day])',
].join(', ');

/**
 * Two pictures differ when at least DIFFERENT_PIXELS pixels do, each by more than CHANNEL_STEP (of
 * 255) in a colour channel. Redrawing the same thing can shade the edge pixels of a rounded or
 * transformed box slightly differently; the smallest mark here, the mixed dash, is 10 by 2.
 */
const CHANNEL_STEP = 48;
const DIFFERENT_PIXELS = 8;

/** Pixels around the element that count as its picture: an outline may lie outside its box. */
const MARGIN = 6;

/* oxlint-disable no-undef -- these callbacks run inside the page */
const inPage = {
  oneWeight: () => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('*, *::before, *::after { font-weight: 400 !important; }');
    document.adoptedStyleSheets.push(sheet);
  },
  /** Whether this engine replaces author colours while forced colors are emulated. */
  replacesColours: () => {
    const probe = document.createElement('div');
    probe.style.backgroundColor = 'rgb(1, 2, 3)';
    document.body.append(probe);
    const replaced = getComputedStyle(probe).backgroundColor !== 'rgb(1, 2, 3)';
    probe.remove();
    return matchMedia('(forced-colors: active)').matches && replaced;
  },
  /**
   * Finds what to measure in `roots` (selectors) and keeps it in `window.__galleryStates`. Returns
   * the label and section of each, and of each STATEFUL element no entry covers.
   */
  collect: ({ states, stateful, roots }) => {
    const elements = roots.flatMap((css) => [...document.querySelectorAll(css)]);
    const visible = (el) => el.checkVisibility({ visibilityProperty: true });
    const find = (css) => [
      ...new Set(
        elements.flatMap((root) => [
          ...(root.matches(css) ? [root] : []),
          ...root.querySelectorAll(css),
        ])
      ),
    ];
    const hasBox = (el) => {
      const { width, height } = el.getBoundingClientRect();
      return width > 0 && height > 0;
    };
    window.__galleryStates = [];
    const covered = [];
    for (const { on, first, change, state } of states) {
      const matches = find(on).filter(visible);
      covered.push(...matches);
      const firsts = elements.map((root) => matches.find((el) => root.contains(el)));
      for (const el of first ? new Set(firsts.filter(Boolean)) : matches) {
        const self = change.hide === ':scope' || change.hide === '::before';
        const target = change.hide === undefined || self ? el : el.querySelector(change.hide);
        if (target && !hasBox(target)) continue;
        window.__galleryStates.push({ el, target, change, state });
      }
    }
    return {
      found: window.__galleryStates.map(({ el, state }) => ({
        ...window.__galleryDescribe(el),
        state,
      })),
      uncovered: find(stateful)
        .filter(visible)
        .filter((el) => !covered.some((other) => other.contains(el) || el.contains(other)))
        .map((el) => window.__galleryDescribe(el)),
    };
  },
  /** Scrolls item `index` into view; returns the part of the viewport its picture takes. */
  area: async ({ index, margin }) => {
    const { el } = window.__galleryStates[index];
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    // A popup follows its trigger in the frames after the scroll.
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const box = el.getBoundingClientRect();
    const { clientWidth, clientHeight } = document.documentElement;
    const x = Math.max(0, Math.floor(box.left - margin));
    const y = Math.max(0, Math.floor(box.top - margin));
    return {
      x,
      y,
      width: Math.min(clientWidth, Math.ceil(box.right + margin)) - x,
      height: Math.min(clientHeight, Math.ceil(box.bottom + margin)) - y,
    };
  },
  /**
   * Takes the state of item `index` away, keeping what restores it. Returns null, or why it could
   * not: a missing part or model would otherwise pass as "no difference" or as nothing to check.
   */
  change: async (index) => {
    const item = window.__galleryStates[index];
    const { el, target, change } = item;
    if (change.hide === '::before') {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync('[data-gallery-hidden]::before { visibility: hidden !important; }');
      document.adoptedStyleSheets.push(sheet);
      el.setAttribute('data-gallery-hidden', '');
      item.undo = () => {
        el.removeAttribute('data-gallery-hidden');
        document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== sheet);
      };
    } else if (change.hide !== undefined) {
      if (!target) return `has no "${change.hide}"`;
      const children = [...target.children];
      target.style.visibility = 'hidden';
      for (const child of children) child.style.visibility = 'visible';
      item.undo = () => {
        for (const node of [target, ...children]) node.style.removeProperty('visibility');
      };
    } else if (change.attribute !== undefined) {
      const { attribute, inherited, of, to } = change;
      const holders = inherited ? [] : [of === undefined ? el : el.querySelector(of)];
      for (let at = el; inherited && at; at = at.parentElement) {
        if (at.hasAttribute(attribute)) holders.push(at);
      }
      const before = holders.map((holder) => holder.getAttribute(attribute));
      const set = (holder, value) =>
        value === null ? holder.removeAttribute(attribute) : holder.setAttribute(attribute, value);
      for (const holder of holders) set(holder, to);
      item.undo = () => holders.forEach((holder, index) => set(holder, before[index]));
    } else if (change.options !== undefined) {
      const host = el.closest(change.host);
      const before = Object.keys(change.options).map((name) => [name, host[name]]);
      Object.assign(host, change.options);
      item.undo = () => Object.assign(host, Object.fromEntries(before));
    } else if (change.host !== undefined) {
      const host = el.closest(change.host);
      const property = change.values ? 'values' : 'value';
      const before = host[property];
      host[property] = change.values ? [] : '';
      item.undo = () => {
        host[property] = before;
      };
    } else {
      const scope = el.closest(change.within);
      const model = scope?.querySelector(change.like);
      if (!model) return `has no "${change.like}" beside it to compare with`;
      const before = el.className;
      el.className = model.className;
      item.undo = () => {
        el.className = before;
      };
    }
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return null;
  },
  /** How many pixels of two PNGs (base64) differ by more than `step` in a channel. */
  differentPixels: async ({ a, b, step }) => {
    const pixels = async (png) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const canvas = new OffscreenCanvas(image.width, image.height);
      const context = /** @type {OffscreenCanvasRenderingContext2D} */ (canvas.getContext('2d'));
      context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, image.width, image.height).data;
    };
    const [first, second] = [await pixels(a), await pixels(b)];
    let different = 0;
    for (let at = 0; at < first.length; at += 4) {
      const changed = [0, 1, 2].some((c) => Math.abs(first[at + c] - second[at + c]) > step);
      if (changed) different += 1;
    }
    return different;
  },
  undo: async (index) => {
    window.__galleryStates[index].undo?.();
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  },
};
/* oxlint-enable no-undef */

/** Whether the engine of `page` replaces author colours, and still does. */
export const replacesColours = (page) => page.evaluate(inPage.replacesColours);

/** Prepares `page` for {@link stateProblems}; false when its engine leaves author colours alone. */
export async function prepareStates(page) {
  await page.evaluate(inPage.oneWeight);
  return replacesColours(page);
}

async function samePicture(page, a, b) {
  if (a.equals(b)) return true;
  const different = await page.evaluate(inPage.differentPixels, {
    a: a.toString('base64'),
    b: b.toString('base64'),
    step: CHANNEL_STEP,
  });
  return different < DIFFERENT_PIXELS;
}

/**
 * Checks every state shown inside `roots` (CSS selectors) on a page with forced colors active and
 * `window.__galleryDescribe` installed. Returns `{ count, problems }`: how many states were measured,
 * and `{ section, target, message }` for each that is not visible or that no STATES entry covers.
 */
export async function stateProblems(page, roots) {
  const { found, uncovered } = await page.evaluate(inPage.collect, {
    states: STATES,
    stateful: STATEFUL,
    roots,
  });
  const problems = uncovered.map(({ section, label }) => ({
    section,
    target: label,
    message: `${label} shows a state no STATES entry in scripts/lib/gallery-states.mjs covers`,
  }));
  for (const [index, { section, label, state }] of found.entries()) {
    const clip = await page.evaluate(inPage.area, { index, margin: MARGIN });
    const shoot = () => page.screenshot({ animations: 'disabled', clip });
    const shown = await shoot();
    const blocked = await page.evaluate(inPage.change, index);
    const without = blocked === null ? await shoot() : null;
    await page.evaluate(inPage.undo, index);
    if (blocked !== null) {
      problems.push({ section, target: label, message: `${label} ${blocked}` });
    } else if (!(await samePicture(page, shown, await shoot()))) {
      // Something else is moving, so a difference would prove nothing.
      problems.push({
        section,
        target: label,
        message: `${label} does not look the same again once ${state} is put back`,
      });
    } else if (await samePicture(page, shown, without)) {
      problems.push({
        section,
        target: label,
        message: `${label} does not show ${state} in forced colors`,
      });
    }
  }
  return { count: found.length, problems };
}
