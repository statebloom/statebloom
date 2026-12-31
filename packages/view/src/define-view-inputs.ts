// The input channels of a `defineView` element: the settable properties `props`/`properties` define
// once on the generated class's prototype, the per-instance backing signals the constructor
// creates, and the attribute → prop direction `attributeChangedCallback` drives.
import { coerceDeclaredAttr, rejectViewAttr, stringifyAttr } from './define-view-attributes.js';
import type { ViewInputDefinition } from './define-view-definition.js';
import type {
  InputAccessors,
  ViewProperties,
  ViewProps,
  ViewPropValue,
} from './define-view-types.js';
import { readonly, signal, type ReadonlySignal, type Signal } from './signals.js';
import { takeOwnProperty } from './upgrade-properties.js';

/**
 * `(element, attribute)` pairs that a property write is reflecting to. The property already holds the
 * value, so `applyAttributeChange` ignores exactly that synchronous echo. Reading it back would undo
 * the write where the text does not give the value: a removed boolean restores the declared default
 * (`default: true` snaps back to `true`), and the number parser refuses `Infinity` and `NaN`. An
 * author's own attribute write never lands here.
 */
const reflecting = new WeakMap<HTMLElement, Set<string>>();

/**
 * `(element, attribute)` pairs whose upgrade-time `attributeChangedCallback` must not reach the
 * prop. The upgrade algorithm runs the constructor (which replays a pre-upgrade property write) and
 * then delivers a callback for every observed attribute already on the element; for a key that has
 * both, the property write is the newer one (the markup attribute predates any script), so that one
 * replayed callback must not overwrite it. Only an upgrade can see the attribute at construction
 * time (`createElement` and a parser-created element under an existing definition get their
 * attributes after the constructor), so exactly the first callback per name is skipped.
 */
const upgradeAttributeReplaySkip = new WeakMap<HTMLElement, Set<string>>();

/** Write `text` to the attribute, or remove it for `null`, without the callback reaching the prop. */
function reflectQuietly(el: HTMLElement, attrName: string, text: string | null): void {
  let pending = reflecting.get(el);
  if (pending === undefined) {
    pending = new Set();
    reflecting.set(el, pending);
  }
  pending.add(attrName);
  try {
    if (text === null) el.removeAttribute(attrName);
    else el.setAttribute(attrName, text);
  } finally {
    pending.delete(attrName);
  }
}

/** The element members the input channels write through. */
export interface InputHost extends HTMLElement {
  /** Every declared input's backing signal, `props` and `properties` alike, by input name. */
  readonly propSignals: Map<string, Signal<unknown>>;
}

/**
 * Define every declared input's settable property once, on the generated class's prototype, at
 * definition time. The input set is fixed per definition, so an instance only creates its backing
 * signals (`installInputAccessors`); the accessor reaches them through `this.propSignals`. `'label' in
 * el` holds; `Object.keys(el)` does not list the inputs (they are not own properties).
 *
 * Runs after the reserved-name check: that check walks the same prototype, and would otherwise find
 * every input reserved against itself.
 */
export function installInputPrototypeAccessors<P extends ViewProps>(
  proto: object,
  def: ViewInputDefinition<P>
): void {
  // `props` and rich `properties` alike: `el.foo` reads the current value without subscribing;
  // `el.foo = x` writes the signal, re-rendering. A `properties` input is never in `reflectSet`, so
  // it stops there: no attribute, no coercion, the value passes through as-is.
  for (const [key] of [...def.propEntries, ...def.propertyEntries]) {
    Object.defineProperty(proto, key, {
      get(this: InputHost): unknown {
        return this.propSignals.get(key)!.peek();
      },
      set(this: InputHost, value: unknown) {
        const sig = this.propSignals.get(key)!;
        sig.set(value);
        const prop = key as keyof P & string;
        if (!def.reflectSet.has(prop)) return;
        // An effect that this write ran replaced the value, and that write has set the attribute.
        if (!Object.is(sig.peek(), value)) return;
        // Opt-in property→attribute reflection: the same write is also mirrored onto the DOM
        // attribute. Boolean props use HTML's own presence convention (`setAttribute(name, '')` /
        // `removeAttribute`), matching `builtinParseAttr`'s attribute→signal direction for
        // booleans; every other type stringifies via `stringifyAttr` (the declaration's own
        // `stringify`, or `String(value)`). This is a real DOM mutation, so it synchronously fires
        // `attributeChangedCallback` for this same attribute; see `reflecting` above, and
        // `ViewPropDeclaration.reflect`'s doc, for what that does and why it can never loop.
        const attrName = def.keyToAttr.get(prop)!;
        const declaration = def.declarationOf.get(prop)!;
        // A reflected key is a `props` input, typed `ViewPropValue` by the public contract.
        const propValue = value as ViewPropValue;
        if (propValue === false) reflectQuietly(this, attrName, null);
        else {
          const text = propValue === true ? '' : stringifyAttr(propValue, declaration);
          // A conversion of the author's own is read back: what it gives for the text is the value.
          if (declaration.parse ?? declaration.stringify) this.setAttribute(attrName, text);
          else reflectQuietly(this, attrName, text);
        }
      },
      enumerable: true,
      configurable: true,
    });
  }
}

/**
 * Create every declared input's backing signal on `el`, and return the read-only accessor object
 * handed to `state()`/`template()`. Runs in the constructor, so a property or attribute written
 * before connect (the custom-element upgrade case) already has a signal to land in, read on first
 * render.
 */
export function installInputAccessors<P extends ViewProps, R extends ViewProperties>(
  el: InputHost,
  def: ViewInputDefinition<P>
): InputAccessors<P, R> {
  const accessors: Record<string, unknown> = {};
  for (const [key] of def.propEntries) {
    const assignedBeforeUpgrade = Object.hasOwn(el, key);
    // The initial signal value is always the resolved default (`defaultOf`, built at definition
    // time), whether this key is a bare default or a rich `ViewPropDeclaration`; the declaration
    // object itself never reaches `signal()`.
    accessors[key] = createInputSignal(el, key, def.defaultOf.get(key));
    if (assignedBeforeUpgrade) {
      // The property write is newer than a markup attribute for the same key; keep the upgrade's
      // replayed callback for that attribute from overwriting it.
      const attrName = def.keyToAttr.get(key)!;
      if (el.hasAttribute(attrName)) skipUpgradeAttributeReplay(el, attrName);
    }
  }
  // Rich, property-only inputs. Same lazy-upgrade shape as props above, but without attribute
  // observation or coercion.
  for (const [key, defaultValue] of def.propertyEntries) {
    accessors[key] = createInputSignal(el, key, defaultValue);
  }
  // Default `content` to an empty node array before any capture has happened (not observed by
  // consumer code: `state()` only runs from `connectedCallback`, after its capture block has
  // replaced it; see that block's comment in `define-view-element.ts`). Also the permanent value
  // for an element that had no original children: lit-html commits an empty array as nothing. An
  // array, not a `DocumentFragment`, so a re-commit re-inserts the same nodes.
  accessors['content'] = [];
  return accessors as InputAccessors<P, R>;
}

/**
 * One declared input's backing signal, registered in `el.propSignals`, as the read-only view
 * `state()`/`template()` receive.
 *
 * Lazy upgrade: a property can be assigned on `el` before its constructor runs. The standard
 * custom-element case: the parser (or `document.createElement`) creates the element while its class
 * is still undefined, a consumer assigns `el.foo = x` (which, with no class yet, becomes an
 * ordinary own data property on the instance), and only later does
 * `customElements.define`/`defineView` register the class, upgrading this exact element (the
 * browser reuses the same object). That own property would shadow the prototype accessor and leave
 * the signal at its default, so it is captured and deleted (`takeOwnProperty`, shared with the
 * compound elements' `upgradeProperties`), and its value becomes the signal's initial value. It goes
 * directly onto the signal rather than through the accessor: no coercion, and no reflection to an
 * attribute for a reflected prop, since reflecting before the element has finished constructing
 * would be unrequested behaviour; a caller wanting it reflected writes the property again after the
 * upgrade. With no such own property (the common case) nothing is touched.
 */
function createInputSignal(
  el: InputHost,
  key: string,
  defaultValue: unknown
): ReadonlySignal<unknown> {
  const sig = signal<unknown>(Object.hasOwn(el, key) ? takeOwnProperty(el, key) : defaultValue);
  el.propSignals.set(key, sig);
  return readonly(sig);
}

/** Keep the upgrade's replayed callback for `attrName` from overwriting a newer property write. */
export function skipUpgradeAttributeReplay(el: HTMLElement, attrName: string): void {
  let names = upgradeAttributeReplaySkip.get(el);
  if (names === undefined) {
    names = new Set();
    upgradeAttributeReplaySkip.set(el, names);
    // The upgrade delivers its callbacks synchronously after the constructor; expire an unconsumed
    // skip at the next microtask so it can never swallow a later, real attribute write.
    queueMicrotask(() => upgradeAttributeReplaySkip.delete(el));
  }
  names.add(attrName);
}

/** Whether this callback is the replay {@link skipUpgradeAttributeReplay} asked to skip; asking
 * uses the skip up. */
export function isSkippedAttributeReplay(el: HTMLElement, attrName: string): boolean {
  return upgradeAttributeReplaySkip.get(el)?.delete(attrName) === true;
}

/** `attributeChangedCallback`'s body: write an observed attribute's coerced value to its prop signal. */
export function applyAttributeChange<P extends ViewProps>(
  el: InputHost,
  def: ViewInputDefinition<P>,
  name: string,
  value: string | null
): void {
  const key = def.attrToKey.get(name);
  if (key === undefined) return;
  if (reflecting.get(el)?.has(name) === true) return;
  // The upgrade's replay of a markup attribute older than a pre-upgrade property write.
  if (isSkippedAttributeReplay(el, name)) return;
  const defaultValue = def.defaultOf.get(key);
  if (defaultValue === undefined) return;
  // Writes the backing signal directly (never through the property setter/`reflect` path above),
  // whichever branch below runs. This is what makes property→attribute reflection loop-safe by
  // construction (see `ViewPropDeclaration.reflect`'s doc): even when this call was itself
  // triggered by a reflecting property write's own `setAttribute`, nothing here can trigger another
  // `setAttribute` in turn.
  const declaration = def.declarationOf.get(key)!;
  el.propSignals
    .get(key)
    ?.set(
      coerceDeclaredAttr(value, declaration, (raw, reason) =>
        rejectViewAttr({ attribute: name, key, viewName: def.viewName }, raw, reason)
      )
    );
}
