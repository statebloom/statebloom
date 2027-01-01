// Development check: an interactive element or composite widget with no accessible name (SB405). A
// linter cannot see a name that depends on data.
//
// The check runs in a later task than the one the element arrived in, so a name the host or its
// framework adds meanwhile counts, and an element nobody can reach yet (hidden, `inert`,
// `defer-hydration`) is looked at again when it is shown. The name is worked out as the browser does
// it (accname 1.2), for the sources these elements can have; `name-check.browser.test.ts` compares
// the result with the engine's accessibility tree.
//
// Dev-only and absent from production: elements reach this module only through `name-check-gate.ts`,
// whose binding a bare `process.env.NODE_ENV` branch assigns. Nothing here is exported from a package
// entry point.
import { UNNAMED_CONTROL } from './diagnostic-registry.js';
import { emitDiagnostic } from './diagnostics.js';

/** How to check one element. */
export interface NameCheckSpec {
  /** The control an author wrote inside the element. */
  readonly control?: HTMLElement | null;
  /** The element's `ElementInternals`, if it has any. */
  readonly internals?: () => ElementInternals | null | undefined;
  /** Look for the name on the controls inside, also in a field: the template of a `defineView` element
   * is its author's, and may not put the label there. */
  readonly nameArrives?: boolean;
  /** Where the controls inside are, if not among the children: the shadow root of a view. */
  readonly root?: HTMLElement | ShadowRoot;
  /** The controls of the element that need a name: the element itself, and what matches inside it.
   * Without it, the element alone, if its role takes a name. */
  readonly targets?: string | undefined;
}

/** Roles of an element or compound part that are interactive or a composite widget. */
const HOST_ROLES: Readonly<Record<string, true>> = {
  button: true,
  checkbox: true,
  combobox: true,
  group: true,
  listbox: true,
  menubar: true,
  option: true,
  radio: true,
  radiogroup: true,
  switch: true,
  toolbar: true,
};
const NAMED_BY_CONTENT: Readonly<Record<string, true>> = {
  button: true,
  checkbox: true,
  link: true,
  menuitem: true,
  menuitemcheckbox: true,
  menuitemradio: true,
  option: true,
  radio: true,
  switch: true,
  tab: true,
};

/** Elements that were reported, or whose controls all have a name: each is looked at until then. */
const done = new WeakSet<Element>();
let queued = new Map<HTMLElement, NameCheckSpec>();
/** Elements with an unnamed control that is not shown yet. */
const waiting = new Map<HTMLElement, NameCheckSpec>();
let scheduled = false;
let mutations: MutationObserver | undefined;
let sizes: ResizeObserver | undefined;
let sized: WeakSet<Element> | undefined;

/** Report `host` once if a control of it has no accessible name after the current task. */
export function checkName(host: HTMLElement, spec: NameCheckSpec = {}): void {
  if (done.has(host)) return;
  queued.set(host, spec);
  schedule();
}

function schedule(): void {
  if (scheduled) return;
  scheduled = true;
  // Twice: a framework runs its effects in a task it queues while it inserts the element.
  setTimeout(() => setTimeout(flush));
}

function flush(): void {
  scheduled = false;
  const batch = queued;
  queued = new Map();
  for (const [host, spec] of batch) {
    waiting.delete(host);
    if (host.isConnected && !done.has(host)) inspect(host, spec);
  }
  for (const host of waiting.keys()) if (!host.isConnected) waiting.delete(host);
  if (waiting.size > 0) return;
  mutations?.disconnect();
  sizes?.disconnect();
  mutations = sizes = sized = undefined;
}

function inspect(host: HTMLElement, spec: NameCheckSpec): void {
  let hidden: HTMLElement | undefined;
  const targets = targetsOf(host, spec);
  for (const target of targets) {
    const shown = isShown(target);
    if (isNamed(host, spec, target, shown)) continue;
    if (shown) {
      report(host, spec, target);
      return;
    }
    hidden = target;
  }
  if (hidden !== undefined) wait(host, spec, hidden);
  // A dialog that is not open yet renders no control to look at.
  else if (targets.length > 0) done.add(host);
}

/** What an author can write as a control. */
const NAMEABLE = 'input, select, textarea, button, a, [role], [tabindex]';

function targetsOf(host: HTMLElement, spec: NameCheckSpec): readonly HTMLElement[] {
  // A written heading or text is content, and needs no name of its own.
  if (spec.control) return spec.control.matches(NAMEABLE) ? [spec.control] : [];
  if (isField(host, spec)) {
    // Nothing rendered, nothing to name.
    const field = host.querySelector<HTMLElement>(spec.targets ?? '*');
    return field === null ? [] : [field];
  }
  if (spec.targets === undefined) {
    return HOST_ROLES[host.getAttribute('role') ?? ''] === true ? [host] : [];
  }
  // An element inside this one checks its own controls.
  const root = spec.root ?? host;
  const found = [...root.querySelectorAll<HTMLElement>(spec.targets)].filter((element) => {
    for (let at = element.parentElement; at !== null && at !== host; at = at.parentElement) {
      if (at.localName.includes('-')) return false;
    }
    return true;
  });
  return host.matches(spec.targets) ? [host, ...found] : found;
}

/** A declared form control that renders its own control: its name is the field's, from `label`,
 * `labelledby` or a `<label>` outside it (ADR-0041 §2). What a part of it says, such as the value on
 * a date picker's trigger, does not name the field. */
function isField(host: HTMLElement, spec: NameCheckSpec): boolean {
  return spec.nameArrives !== true && 'label' in host && 'formStateRestoreCallback' in host;
}

function isNamed(
  host: HTMLElement,
  spec: NameCheckSpec,
  target: HTMLElement,
  shown: boolean
): boolean {
  if (!spec.control && isField(host, spec)) {
    const { label, labelledby, labels } = host as HTMLElement & {
      readonly label?: unknown;
      readonly labelledby?: string;
      readonly labels?: NodeList;
    };
    return (
      (typeof label === 'string' ? label.trim() !== '' : label !== undefined) ||
      referencedText(host, labelledby) !== '' ||
      textOfLabels(labels, host) !== ''
    );
  }
  // The listbox of a select takes its name as the trigger does, which is reported on its own.
  if (target.getAttribute('role') === 'listbox' && target.id !== '') {
    const root = target.getRootNode() as Document | ShadowRoot;
    const trigger = [
      ...root.querySelectorAll<HTMLElement>('[role="combobox"][aria-controls]'),
    ].find((combobox) => combobox.getAttribute('aria-controls') === target.id);
    if (trigger !== undefined && accessibleName(trigger, undefined, shown) === '') return true;
  }
  return accessibleName(target, target === host ? spec.internals?.() : undefined, shown) !== '';
}

/** The accessible name of `element`, or `''`. `shown` leaves hidden content out, as the browser does
 * for an element it shows. */
export function accessibleName(
  element: HTMLElement,
  internals?: ElementInternals | null,
  shown = true
): string {
  const elements = internals?.ariaLabelledByElements;
  const name =
    referencedText(element, element.getAttribute('aria-labelledby')) ||
    (
      elements?.map((referenced) => textOf(referenced, !isShown(referenced))).join(' ') ?? ''
    ).trim() ||
    element.getAttribute('aria-label')?.trim() ||
    internals?.ariaLabel?.trim() ||
    textOfLabels(labelsOf(element, internals), element) ||
    nativeName(element);
  if (name) return name;
  const role = element.getAttribute('role');
  const byContent =
    role === null ? element.matches('button, a[href], summary') : NAMED_BY_CONTENT[role] === true;
  return (
    (byContent && textOfContent(element, !shown).trim()) ||
    element.getAttribute('title')?.trim() ||
    // The browser's last resort for a text field.
    (element.matches('input, textarea') ? element.getAttribute('placeholder')?.trim() : '') ||
    ''
  );
}

function labelsOf(
  element: HTMLElement,
  internals: ElementInternals | null | undefined
): NodeList | null | undefined {
  const { labels } = element as HTMLInputElement;
  if (labels !== undefined) return labels;
  // `ElementInternals` refuses the question for an element that takes no part in a form.
  return 'formAssociated' in element.constructor ? internals?.labels : undefined;
}

function nativeName(element: HTMLElement): string {
  if (element.localName === 'input') {
    const { alt, type, value } = element as HTMLInputElement;
    if (type === 'submit' || type === 'reset') return value || type;
    if (type === 'button') return value.trim();
    return type === 'image' ? alt.trim() : '';
  }
  const caption = element.matches('fieldset')
    ? element.querySelector(':scope > legend')
    : element.matches('table')
      ? element.querySelector(':scope > caption')
      : null;
  return caption === null ? '' : textOf(caption, false).trim();
}

function referencedText(from: Element, ids: string | null | undefined): string {
  if (!ids) return '';
  const root = from.getRootNode() as Document | ShadowRoot;
  return ids
    .split(/\s+/)
    .map((id) => {
      const referenced = root.getElementById(id);
      return referenced === null ? '' : textOf(referenced, !isShown(referenced));
    })
    .join(' ')
    .trim();
}

function textOfLabels(labels: NodeList | undefined | null, named: Element): string {
  if (!labels) return '';
  return [...(labels as NodeListOf<HTMLElement>)]
    .map(
      (label) => label.getAttribute('aria-label') || textOfContent(label, !isShown(label), named)
    )
    .join(' ')
    .trim();
}

/** What `node` adds to a name. */
function textOf(node: Node, hiddenToo: boolean, except?: Element): string {
  if (node.nodeType === Node.TEXT_NODE) return node.nodeValue ?? '';
  if (node.nodeType !== Node.ELEMENT_NODE || node === except) return '';
  const element = node as Element;
  if (!hiddenToo && isLeftOut(element)) return '';
  const label = element.getAttribute('aria-label')?.trim();
  if (label) return ` ${label} `;
  if (element.matches('img, area, input[type="image"]'))
    return ` ${element.getAttribute('alt') ?? ''} `;
  if (element.namespaceURI === 'http://www.w3.org/2000/svg') {
    return ` ${element.querySelector(':scope > title')?.textContent ?? ''} `;
  }
  return textOfContent(element, hiddenToo, except);
}

/** The text of what `element` shows: its shadow tree, what is slotted, and generated content. */
function textOfContent(element: Element, hiddenToo: boolean, except?: Element): string {
  let nodes: ArrayLike<Node> = (element.shadowRoot ?? element).childNodes;
  if (element.localName === 'slot') {
    const assigned = (element as HTMLSlotElement).assignedNodes();
    if (assigned.length > 0) nodes = assigned;
  }
  let text = generated(element, '::before');
  for (let index = 0; index < nodes.length; index++) {
    text += textOf(nodes[index]!, hiddenToo, except);
  }
  return text + generated(element, '::after');
}

/** The text a stylesheet adds, which the browser reads too. */
function generated(element: Element, pseudo: '::after' | '::before'): string {
  // A simulated DOM computes no pseudo-elements, and says so on the console.
  if (typeof element.checkVisibility !== 'function') return '';
  const content = element.ownerDocument.defaultView?.getComputedStyle(element, pseudo).content;
  return content?.startsWith('"') ? content.slice(1, content.indexOf('"', 1)) : '';
}

function isLeftOut(element: Element): boolean {
  if (element.getAttribute('aria-hidden') === 'true') return true;
  const style = element.ownerDocument.defaultView?.getComputedStyle(element);
  return style?.display === 'none' || style?.visibility === 'hidden';
}

/** Whether the user can reach `element` now. */
function isShown(element: Element): boolean {
  for (
    let at: Element | undefined = element;
    at !== undefined;
    at = (at.getRootNode() as Partial<ShadowRoot>).host
  ) {
    if (at.closest('[inert], [defer-hydration], [aria-hidden="true"]') !== null) return false;
  }
  if (typeof element.checkVisibility !== 'function') return true;
  // An element without a box of its own is as visible as what holds it.
  let box = element;
  while (getComputedStyle(box).display === 'contents') {
    const outer = box.parentElement ?? (box.getRootNode() as Partial<ShadowRoot>).host;
    if (outer === undefined) break;
    box = outer;
  }
  return box.checkVisibility({ visibilityProperty: true });
}

/** Look at `host` again when something may have shown `target`. */
function wait(host: HTMLElement, spec: NameCheckSpec, target: HTMLElement): void {
  waiting.set(host, spec);
  const again = (): void => {
    for (const [element, waitingSpec] of waiting) queued.set(element, waitingSpec);
    schedule();
  };
  mutations ??= new MutationObserver(again);
  for (const root of new Set([host.getRootNode(), target.getRootNode()])) {
    mutations.observe(root, {
      attributeFilter: [
        'aria-hidden',
        'class',
        'defer-hydration',
        'hidden',
        'inert',
        'open',
        'style',
      ],
      attributes: true,
      childList: true,
      subtree: true,
    });
  }
  // A popover, a media query or a stylesheet shows an element without an attribute on it.
  if (typeof ResizeObserver !== 'function') return;
  sizes ??= new ResizeObserver(again);
  sized ??= new WeakSet();
  if (sized.has(target)) return;
  sized.add(target);
  sizes.observe(target);
}

function report(host: HTMLElement, spec: NameCheckSpec, target: HTMLElement): void {
  done.add(host);
  const tag = host.localName;
  const what =
    target === host
      ? `<${tag}>`
      : `The ${target.getAttribute('role') ?? `<${target.localName}>`} of <${tag}>`;
  emitDiagnostic({
    code: UNNAMED_CONTROL.code,
    message:
      `${what} has no accessible name. Fix: ${fixFor(host, spec, target)}. ` +
      `See: ${UNNAMED_CONTROL.url}.`,
    nodeName: tag,
    severity: 'warn',
  });
}

function fixFor(host: HTMLElement, spec: NameCheckSpec, target: HTMLElement): string {
  const tag = `<${host.localName}>`;
  const control = `<${target.localName}>`;
  // A field of a declarative form has its name from the form's data, whichever element draws it.
  for (let at: Element | null = host; at !== null; at = at.parentElement) {
    if (at.localName.endsWith('-declarative-form')) {
      return `give every field of the <${at.localName}> a label`;
    }
  }
  if (spec.control) {
    return target.matches('button, a[href]')
      ? `write text in the ${control}, or set aria-label on it`
      : `wrap the ${control} in a <label>, or set aria-label on it`;
  }
  if (spec.nameArrives === true) {
    const own = 'label' in host ? `set label on ${tag}, or ` : '';
    return (
      `${own}point a <label for> at ${tag}, and put that text on the ` +
      `${target.getAttribute('role') ?? control} in its template: the label prop, or host.field.label()`
    );
  }
  if (isField(host, spec)) {
    const also = 'labelledby' in host ? ' set labelledby to the id of visible text,' : '';
    return `set label on ${tag},${also} or point a <label for> at it`;
  }
  const role = target.getAttribute('role');
  const named = 'set aria-label or aria-labelledby on';
  switch (role) {
    case 'combobox':
    case 'listbox':
      // The parts of a select; a combobox inside another element is that element's field.
      if (target !== host) break;
      return `point a <label for> at the <sb-select> around it, or ${named} ${tag}`;
    case 'radiogroup':
      return `point a <label for> at ${tag}, or ${named} it`;
    case 'group':
    case 'menubar':
    case 'separator':
    case 'toolbar':
      return `${named} ${tag}`;
    case 'menu':
      // The trigger of a context menu is an area: its text never names the menu.
      if (target.matches('[data-context-menu-content]')) {
        return 'set aria-label or aria-labelledby on its [data-context-menu-content] or on the trigger';
      }
      return 'give the menu trigger text or an aria-label, or set aria-label on this menu';
    case 'tablist':
      return `set label or labelledby on ${tag}`;
    case 'tab':
      return `give every entry of the tabs of ${tag} text in its content, or an icon with a title`;
    case 'grid':
      return 'caption' in host ? `set caption on ${tag}` : `set label on ${tag}`;
  }
  if (target.matches('dialog')) return `set heading on ${tag}`;
  if (role === 'dialog') {
    return 'give the popover trigger text or an aria-label, or set aria-label on the popover content';
  }
  if (target !== host && 'label' in host) return `set label on ${tag}`;
  return `write text in the ${role ?? target.localName}, or set aria-label on it`;
}
