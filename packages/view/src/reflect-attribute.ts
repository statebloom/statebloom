// The setter half of a property that mirrors an attribute HTML reflects, such as `disabled`
// (ADR-0041 §2). Any other property keeps what is written to it in a field of its own.
//
// A host framework that finds a name on the element writes it as a property: React and Vue render
// `<sb-radio disabled>` as `radio.disabled = true`. With a getter alone that assignment throws (React)
// or is dropped with a warning (Vue), so every property can also be set.

/** Write `value` to `host`'s attribute `name`: `null`, `undefined` and `false` remove it, `true` is the
 * empty string. */
export function reflectAttribute(
  host: Element,
  name: string,
  value: boolean | number | string | null | undefined
): void {
  if (value === null || value === undefined || value === false) host.removeAttribute(name);
  else host.setAttribute(name, value === true ? '' : String(value));
}
