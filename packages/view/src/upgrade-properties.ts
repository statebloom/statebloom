// Lazy-upgrade property capture, shared by every StateBloom custom element.
//
// The parser or `document.createElement` can create an element while its class is still undefined.
// A property assigned then (`el.value = x`, or a framework binding such as Lit's `.value=`) has no
// accessor to land in, so it becomes an ordinary own data property on the instance. When the class
// is later defined, the platform upgrades that same object in place, and the own property shadows
// the prototype accessor: the setter never sees the value, and every later assignment writes only
// the dead own property. Removing the own property restores the accessor.

/**
 * Delete `host`'s own data property `name` and return the value it held. The caller has checked
 * `Object.hasOwn(host, name)`.
 */
export function takeOwnProperty(host: HTMLElement, name: string): unknown {
  // Validated-boundary read, not a domain `any`: a pre-upgrade assignment happens before any type
  // system governs `host`, so its value is only known to satisfy the accessor's type because the
  // element's public contract promises callers won't assign anything else to it.
  const record = host as unknown as Record<string, unknown>;
  const value = record[name];
  delete record[name];
  return value;
}

/**
 * For each of `names` that `host` holds as an own property, delete it and assign its value again
 * through the prototype accessor, so a property written before the upgrade reaches the element's
 * state and later assignments are no longer shadowed. Idempotent: once the own properties are gone
 * this touches nothing. Call it only once the private state the setters write is initialised.
 *
 * ```ts
 * connectedCallback(): void {
 *   upgradeProperties(this, ['configuration']);
 * }
 * ```
 */
export function upgradeProperties(host: HTMLElement, names: readonly string[]): void {
  for (const name of names) {
    if (Object.hasOwn(host, name)) {
      (host as unknown as Record<string, unknown>)[name] = takeOwnProperty(host, name);
    }
  }
}

/**
 * The initial value of the plain field `name`: what `host` was given before the upgrade, else
 * `fallback`. A class field is defined on the instance by the constructor, which would replace the
 * early value, so a public field with a default takes its initializer from here.
 */
export function initialProperty<Value>(
  host: HTMLElement,
  name: string,
  fallback: NoInfer<Value>
): Value {
  // The same unvalidated boundary as `takeOwnProperty`.
  return Object.hasOwn(host, name)
    ? ((host as unknown as Record<string, unknown>)[name] as Value)
    : fallback;
}
