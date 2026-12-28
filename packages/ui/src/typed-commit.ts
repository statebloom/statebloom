/**
 * Tells when the text a user typed is committed, for `sb-input`, `sb-textarea`, `sb-input-otp` and
 * `sb-number-input`, whose value is not a text.
 * The inner control's own `change` is not enough: an engine may not fire it once a script has written
 * the field, as when a code field drops a letter or a host upper-cases in an `input` listener.
 */
export class TypedCommit<T extends number | string | null = string> {
  /** The value before the first edit that is not committed. */
  #before: T | undefined;
  #typed: T | undefined;

  /** The user changed the value of `host` from `before`. `report` fires the `input`. */
  edit(host: HTMLElement & { readonly value: T }, before: T, report: () => void): void {
    // `null` is a value too: that of an empty number field.
    if (this.#before === undefined) this.#before = before;
    this.#typed = host.value;
    report();
    // A listener may have rewritten the text.
    this.#typed = host.value;
  }

  /**
   * Take the pending edit and tell whether it is a `change` to report. A value that was written from
   * code since is not the user's.
   */
  take(host: HTMLElement & { readonly value: T }): boolean {
    const before = this.#before;
    this.#before = undefined;
    return before !== undefined && host.value === this.#typed && host.value !== before;
  }
}
