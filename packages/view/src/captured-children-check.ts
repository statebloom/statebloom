// Development check: a host changed the children of a light DOM view after the view had moved them into
// its template (SB313). The host still believes that they are where it put them: its `removeChild` and
// `insertBefore` throw, and what it appends lands after the template. A host that writes next to a child
// (`before()`, `remove()`) reaches the right place, until the template takes the children out and puts back
// the ones it captured.
//
// Two ways to see it:
//   - A call on the element that names a node inside it which is no longer its child. It throws in the next
//     line, so nothing else would record it. React and Vue write this way.
//   - A `MutationObserver` on the element and on the parents of the captured nodes, for a write that
//     works: an append, a removal, and the `before()` and `remove()` of Svelte. It is asked for its
//     records before each commit and emptied after it, so the commits of the view are not in them.
//
// lit-html also writes outside a commit, when an async directive settles. It marks both ends of what it
// writes and takes out one node at a time, with its markers, which is what `isHostWrite` goes by.
//
// Only a view whose template reads `inputs.content` is observed: another one does not say that it takes
// children. One report per definition. Attributes are never looked at.
//
// Dev-only and absent from production: `define-view.ts` calls it only inside a bare
// `process.env.NODE_ENV !== 'production'` branch, and only without the `shadow` option.
import { CAPTURED_CHILDREN_CHANGED } from './diagnostic-registry.js';
import { emitDiagnostic } from './diagnostics.js';

/** The members of the generated class this module reads or wraps (`define-view-element.ts`). */
interface CapturingView extends HTMLElement {
  readonly capturedContent: readonly Node[] | undefined;
  commitRender(...args: unknown[]): void;
  deriveState(): unknown;
  readonly inputAccessors: object;
}

/** The methods that throw for a node that is not a child, and which argument that is. */
const CHILD_ARGUMENT: ReadonlyArray<readonly [method: string, argument: number]> = [
  ['insertBefore', 1],
  ['moveBefore', 1],
  ['removeChild', 0],
  ['replaceChild', 1],
];

export function installCapturedChildrenCheck(View: CustomElementConstructor): void {
  const prototype = View.prototype as CapturingView;
  const { commitRender, deriveState } = prototype;
  /** The elements whose template takes the children. */
  const takers = new WeakSet<HTMLElement>();
  const observers = new WeakMap<HTMLElement, MutationObserver>();
  let reported = false;

  const report = (el: HTMLElement): void => {
    if (reported) return;
    reported = true;
    const tag = `<${el.localName}>`;
    emitDiagnostic({
      code: CAPTURED_CHILDREN_CHANGED.code,
      message:
        `${tag}: its children were changed after it had moved them into its template, so the change can ` +
        `fail, land in the wrong place or be undone. Fix: give its defineView call ` +
        `shadow: shadowRoot(), with shadowRoot from @statebloom/view/shadow, and its children stay live; ` +
        `or take the content that changes as a property of type Renderable. ` +
        `See: ${CAPTURED_CHILDREN_CHANGED.url}.`,
      nodeName: el.localName,
      severity: 'warn',
    });
  };
  const inspect = (el: CapturingView, records: readonly MutationRecord[]): void => {
    if (records.some((record) => isHostWrite(el, record))) report(el);
    if (reported) observers.get(el)?.disconnect();
  };
  const observe = (el: CapturingView): void => {
    let observer = observers.get(el);
    if (observer === undefined) {
      observer = new MutationObserver((records) => inspect(el, records));
      observers.set(el, observer);
    }
    observer.takeRecords();
    observer.observe(el, { childList: true });
    for (const { parentNode } of el.capturedContent!) {
      if (parentNode !== null && el.contains(parentNode)) {
        observer.observe(parentNode, { childList: true });
      }
    }
  };

  prototype.deriveState = function (this: CapturingView): unknown {
    const content = this.capturedContent;
    Object.defineProperty(this.inputAccessors, 'content', {
      configurable: true,
      enumerable: true,
      get: () => {
        takers.add(this);
        return content;
      },
    });
    return deriveState.call(this);
  };

  prototype.commitRender = function (this: CapturingView, ...args: unknown[]): void {
    const observer = observers.get(this);
    if (observer !== undefined) inspect(this, observer.takeRecords());
    try {
      commitRender.apply(this, args);
    } finally {
      if (!reported && takers.has(this)) observe(this);
    }
  };

  for (const [name, argument] of CHILD_ARGUMENT) {
    const method: unknown = Reflect.get(prototype, name);
    if (typeof method !== 'function') continue;
    Object.defineProperty(prototype, name, {
      configurable: true,
      value(this: CapturingView, ...nodes: Array<Node | null>): unknown {
        const node = nodes[argument];
        if (
          node &&
          node.parentNode !== this &&
          (this.capturedContent?.includes(node) || this.contains(node))
        ) {
          report(this);
        }
        return method.apply(this, nodes);
      },
      writable: true,
    });
  }
}

/** Whether something other than lit-html made `record`, a change outside a commit of the view. */
function isHostWrite(el: CapturingView, record: MutationRecord): boolean {
  const { addedNodes, nextSibling, previousSibling, removedNodes } = record;
  const target = record.target as Partial<CapturingView> & Node;
  const isCaptured = (node: Node | null | undefined): boolean =>
    node != null && el.capturedContent!.includes(node);
  // Another view in the template, defined later than this one, took the children over.
  if (target !== el && target.capturedContent?.some(isCaptured)) return false;
  // `textContent`, `innerHTML`, `replaceChildren()`, `replaceChild()`: lit-html changes one node at a time.
  if (removedNodes.length > 0 && removedNodes.length + addedNodes.length > 1) return true;
  if (addedNodes.length > 0) {
    return (
      // Before the first or after the last node of the template.
      (target === el && (previousSibling === null || nextSibling === null)) ||
      isCaptured(previousSibling) ||
      isCaptured(nextSibling)
    );
  }
  // lit-html takes the marker after a captured node out with it.
  return isCaptured(removedNodes[0]) && nextSibling?.parentNode === target;
}
