// The setter half of a property that mirrors an attribute.
//
// A host framework that finds a name on the element writes it as a property: React and Vue render
// `<sb-radio value="a">` as `radio.value = 'a'`. With a getter alone that assignment throws (React) or
// is dropped with a warning (Vue), so every property that mirrors an attribute can also be set.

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
