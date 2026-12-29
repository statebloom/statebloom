// For a field that shows a message when it is left (`number-input.ts`, `date-picker.ts`). The message moves what
// is below it. A mouse press on a submit button there takes the focus on `mousedown`, so a message shown at once
// moves the button away before `mouseup`, and the browser fires no `click`. `FormAssociatedElement` waits in the
// same way for the errors of a form.

import { listenPress } from './press-start.js';

/** Knows whether a pointer press is under way that began while the field had the focus. */
export class PressGuard {
  readonly #host: HTMLElement;
  /** Settles after the press and its click. */
  #press: Promise<void> | null = null;
  #stop: (() => void) | undefined;

  public constructor(host: HTMLElement) {
    this.#host = host;
  }

  /** The field got the focus. */
  public watch(): void {
    this.#stop ??= listenPress(this.#host.ownerDocument, this.#onPress, true);
  }

  /** The field lost the focus, or is removed. A press that is under way still counts. */
  public unwatch(): void {
    this.#stop?.();
    this.#stop = undefined;
  }

  /** Whether a press is under way. */
  public get pressed(): boolean {
    return this.#press !== null;
  }

  /** Run `show` now, or once the press that is under way has ended. */
  public afterPress(show: () => void): void {
    if (this.#press === null) show();
    else void this.#press.then(show);
  }

  readonly #onPress = (event: PointerEvent): void => {
    const document = event.currentTarget as Document;
    const { promise, resolve } = Promise.withResolvers<void>();
    this.#press = promise;
    const listening = new AbortController();
    const end = (): void => {
      listening.abort();
      // The browser fires `click` in the task of `pointerup`.
      setTimeout(() => {
        if (this.#press === promise) this.#press = null;
        resolve();
      }, 0);
    };
    // A press that starts a drag of selected text ends in WebKit with `dragend` alone.
    for (const type of ['pointerup', 'pointercancel', 'dragend']) {
      document.addEventListener(type, end, { capture: true, signal: listening.signal });
    }
  };
}
