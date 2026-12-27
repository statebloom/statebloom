// The `input` and `change` events of a value control (ADR-0041 §5), for the elements of both packages.
// Every element that reports a change of its value does it here, after the value, the form value and
// the validity are updated. A `callback` of a `configuration` runs after the event.

/** What an `input` event takes over from the platform event behind it. */
export type InputSource = Partial<Pick<InputEvent, 'data' | 'inputType' | 'isComposing'>>;

/** A new `input` or `change` event, bubbling as the platform's. */
export function valueEvent(type: 'change' | 'input', original?: InputSource): Event {
  if (type === 'change') return new Event(type, { bubbles: true });
  return new InputEvent(type, {
    bubbles: true,
    composed: true,
    data: original?.data ?? null,
    inputType: original?.inputType ?? '',
    isComposing: original?.isComposing ?? false,
  });
}

/** The value of `host` is changing. */
export function reportInput(host: Element, original?: InputSource, callback?: () => void): void {
  host.dispatchEvent(valueEvent('input', original));
  callback?.();
}

/** The value of `host` is committed. */
export function reportChange(host: Element, callback?: () => void): void {
  host.dispatchEvent(valueEvent('change'));
  callback?.();
}

/** A change with one step, as of a checkbox or a select: `input`, then `change`. */
export function reportChoice(host: Element, callback?: () => void): void {
  reportInput(host);
  reportChange(host, callback);
}
