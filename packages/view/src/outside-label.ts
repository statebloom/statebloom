// A `<label>` outside a form-associated element names a control inside it, or one of its parts, and a
// click on it reaches that control (ADR-0041 §2). The platform knows the label only as the host's, so
// both are passed on by hand.

/** The `<label>` that names an element from outside it. A control refers to `ids` with
 * `aria-labelledby` when they are there, and takes `text` as its `aria-label` otherwise. */
export interface OutsideLabel {
  /** The ids of the labels, if every one has an id and none holds the element. */
  readonly ids: string | undefined;
  readonly text: string;
}

/** Reads the labels of `host`, and calls `changed` when one of them arrives late or changes its text. */
export class OutsideLabelWatch {
  readonly #host: HTMLElement;
  readonly #changed: () => void;
  #observer: MutationObserver | undefined;

  constructor(host: HTMLElement, changed: () => void) {
    this.#host = host;
    this.#changed = changed;
  }

  /** What `labels`, the labels of the host, say now. A label that arrives in the same task or while
   * the page loads calls `changed`. A simulated DOM may not know the labels. */
  read(labels: NodeList | undefined): OutsideLabel | undefined {
    const host = this.#host;
    const first = this.#observer === undefined;
    this.#observer?.disconnect();
    this.#observer ??= new MutationObserver(this.#changed);
    if (!labels?.length) {
      if (!first) return undefined;
      queueMicrotask(this.#changed);
      if (host.ownerDocument.readyState === 'loading') {
        host.ownerDocument.addEventListener('DOMContentLoaded', this.#changed, { once: true });
      }
      return undefined;
    }
    const text: string[] = [];
    let usableIds = true;
    for (const label of labels as NodeListOf<HTMLElement>) {
      this.#observer.observe(label, { characterData: true, childList: true, subtree: true });
      // Through `aria-labelledby`, a label around the element would read the element's own text too.
      if (label.id === '' || label.contains(host)) usableIds = false;
      const walker = host.ownerDocument.createTreeWalker(label, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        if (!host.contains(walker.currentNode)) text.push(walker.currentNode.nodeValue ?? '');
      }
    }
    return {
      ids: usableIds
        ? Array.from(labels as NodeListOf<HTMLElement>, ({ id }) => id).join(' ')
        : undefined,
      text: text.join(' ').replaceAll(/\s+/g, ' ').trim(),
    };
  }

  disconnect(): void {
    this.#observer?.disconnect();
  }
}

/** The naming attribute an outside label gives one element, a part or a host that carries the role. */
export class LabelName {
  /** The attribute and value written last, to take back when the label changes. */
  #given: readonly [attribute: string, value: string] | undefined;

  /** Name `element` by `label`, unless its author named it. */
  write(element: Element, label: OutsideLabel | undefined): void {
    const given = this.#given;
    const own =
      given !== undefined && element.getAttribute(given[0]) === given[1] ? given : undefined;
    const named = ['aria-label', 'aria-labelledby'].some(
      (attribute) => attribute !== own?.[0] && element.hasAttribute(attribute)
    );
    let next: typeof given;
    if (!named && label !== undefined) {
      if (label.ids !== undefined) next = ['aria-labelledby', label.ids];
      else if (label.text !== '') next = ['aria-label', label.text];
    }
    if (own?.[0] === next?.[0] && own?.[1] === next?.[1]) return;
    if (own !== undefined) element.removeAttribute(own[0]);
    if (next !== undefined) element.setAttribute(next[0], next[1]);
    this.#given = next;
  }
}

/**
 * Whether `event`, a click that reached `host`, came from one of its labels. Such a click arrives at
 * the tag as a click of its own, which the platform sends to the labelled element; it stops here, and
 * the caller focuses the control it belongs to. A click on the tag's own box, beside the control, is
 * not one: the label's click keeps the pointer's place, which is outside.
 */
export function takeLabelClick(host: HTMLElement, event: MouseEvent): boolean {
  // The first of the path: an event from the shadow root of `host` has `host` as its target too.
  if (event.composedPath()[0] !== host) return false;
  const { clientX: x, clientY: y } = event;
  for (const box of host.getClientRects()) {
    if (x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) return false;
  }
  event.stopImmediatePropagation();
  return true;
}
