// Waiting for the HTML parser. The parser runs `connectedCallback` at the start tag when the
// definition already exists, before any child has been parsed, so an element that has to read its
// children (`defineView`'s projected content, an authored control) waits for its end tag here.

/**
 * Elements connected while the HTML parser was still building them, per document, waiting for
 * parsing to pass them. One observer per document watches for that (any node inserted after
 * the element in document order) and stops as soon as nothing is waiting; `DOMContentLoaded` is the
 * backstop for an element nothing follows.
 */
interface ParserWait {
  readonly observer: MutationObserver;
  readonly onParsed: () => void;
  readonly pending: Map<Element, () => void>;
}

const parserWaits = new WeakMap<Document, ParserWait>();

/** True while the parser may still append children to `el`: the document is loading and nothing
 * follows `el` in document order (the parser inserts in order, so a following node means it has
 * moved past `el`'s end tag). A shadow root is followed by what follows its host. */
export function isBeingParsed(el: Element): boolean {
  if (el.ownerDocument.readyState !== 'loading') return false;
  // The document has neither a parent nor a host.
  let node: Node | undefined = el;
  for (; node; node = node.parentNode ?? (node as Partial<ShadowRoot>).host) {
    if (node.nextSibling) return false;
  }
  return true;
}

/** Call `resume` once parsing has passed `el`'s end tag. */
export function waitForParser(el: Element, resume: () => void): void {
  const doc = el.ownerDocument;
  let wait = parserWaits.get(doc);
  if (wait === undefined) {
    const onParsed = (): void => releaseParsedElements(doc);
    const observer = new MutationObserver(onParsed);
    observer.observe(doc, { childList: true, subtree: true });
    doc.addEventListener('DOMContentLoaded', onParsed);
    wait = { observer, onParsed, pending: new Map() };
    parserWaits.set(doc, wait);
  }
  wait.pending.set(el, resume);
}

function stopWaitingForParser(doc: Document, wait: ParserWait): void {
  wait.observer.disconnect();
  doc.removeEventListener('DOMContentLoaded', wait.onParsed);
  parserWaits.delete(doc);
}

/** Connect every waiting element parsing has passed. One element's throw does not strand the rest. */
function releaseParsedElements(doc: Document): void {
  const wait = parserWaits.get(doc);
  if (wait === undefined) return;
  const ready: Array<() => void> = [];
  for (const [el, resume] of wait.pending) {
    if (isBeingParsed(el)) continue;
    wait.pending.delete(el);
    ready.push(resume);
  }
  if (wait.pending.size === 0) stopWaitingForParser(doc, wait);
  const errors: unknown[] = [];
  for (const resume of ready) {
    try {
      resume();
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) {
    throw new AggregateError(errors, `${errors.length} element(s) failed to connect`);
  }
}

/** Drop `el`'s wait (it disconnected first); returns whether it was waiting. */
export function cancelParserWait(el: Element): boolean {
  const doc = el.ownerDocument;
  const wait = parserWaits.get(doc);
  if (wait === undefined || !wait.pending.delete(el)) return false;
  if (wait.pending.size === 0) stopWaitingForParser(doc, wait);
  return true;
}
