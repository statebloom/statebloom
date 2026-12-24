// Waiting for the light-DOM parts of an element that was connected without them.
//
// An element is not always inserted with its children: the HTML parser runs `connectedCallback` at the
// start tag, and Angular creates a component's nodes from the outside in, inside a live document. The
// parts then arrive in the same task, so one `MutationObserver` callback finds them all.

const waiting = new WeakMap<HTMLElement, MutationObserver>();

/** Call `retry` once, after the next change to the nodes in `host`. A second call replaces the first. */
export function whenPartsArrive(host: HTMLElement, retry: () => void): void {
  stopWaitingForParts(host);
  const observer = new MutationObserver(() => {
    stopWaitingForParts(host);
    retry();
  });
  observer.observe(host, { childList: true, subtree: true });
  waiting.set(host, observer);
}

/** Drop the wait of {@link whenPartsArrive}; for `disconnectedCallback`. */
export function stopWaitingForParts(host: HTMLElement): void {
  waiting.get(host)?.disconnect();
  waiting.delete(host);
}
