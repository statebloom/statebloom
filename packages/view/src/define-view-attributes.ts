// Attribute ⇄ prop conversion for `defineView`'s attribute-backed `props` and for the options of a
// declared element (`element-declaration.ts`). Pure functions of their arguments: the element modules
// call them from `attributeChangedCallback` and their property setters.
import { DefineViewInvalidAttributeError } from './define-view-errors.js';
import { INVALID_ATTRIBUTE_VALUE } from './diagnostic-registry.js';
import { emitDiagnostic } from './diagnostics.js';
import { isProductionEnvironment } from './environment.js';
import type { ViewPropDeclaration, ViewPropEntry, ViewPropValue } from './define-view-types.js';

/** Runtime discriminant for a `props` entry: a `ViewPropDeclaration` is always an object (`default` at
 * minimum); a bare default is always a primitive (`ViewPropValue` never includes `object`), so
 * `typeof` alone disambiguates with no ambiguity between the two union members. */
export function isViewPropDeclaration(entry: ViewPropEntry): entry is ViewPropDeclaration {
  return typeof entry === 'object' && entry !== null;
}

/** `maxCount` → `max-count`. Prop names are camelCase; their observed attributes are kebab-case. */
export function camelToKebab(name: string): string {
  return name.replaceAll(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`);
}

/** Built-in raw→value conversion for a {@link ViewPropDeclaration} that omits `parse`, dispatching
 * on `typeof default`: boolean is presence, number runs through `Number` and throws on a non-finite
 * result, string passes through. An empty number is `undefined`: it counts as absent, as `min=""` does
 * on an `<input>`, where `Number('')` would make it 0. Only ever called with `raw !== null` (the caller,
 * `coerceDeclaredAttr`, handles attribute removal itself). */
export function builtinParseAttr(
  raw: string,
  defaultValue: ViewPropValue
): ViewPropValue | undefined {
  if (typeof defaultValue === 'boolean') return true; // presence-only: reached only when raw !== null
  if (typeof defaultValue === 'number') {
    if (raw.trim() === '') return undefined;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) {
      throw new Error(`"${raw}" does not parse to a finite number`);
    }
    return parsed;
  }
  return raw;
}

/** How an attribute becomes a value: the part of {@link ViewPropDeclaration} that reading one uses. */
export interface AttributeConversion<T extends ViewPropValue | undefined> {
  readonly default: T;
  parse?(raw: string): T;
  validate?(value: T): boolean;
}

/** The attribute being read, for the message about a value it rejects. */
export interface AttributeContext {
  readonly attribute: string;
  readonly key: string;
  /** Takes over from the policy of `handleInvalidAttr`; the default is still what the prop gets. */
  readonly reject?: (raw: string, reason: string) => void;
  readonly viewName: string;
}

/** Apply the malformed-input policy: dev/test throws {@link DefineViewInvalidAttributeError} naming
 * the tag, attribute, prop key, and raw value; production logs through the diagnostics channel and
 * returns `fallback` (the declared default) instead. Shared by the parse-throw and
 * validate-rejection call sites in `coerceDeclaredAttr` below. */
function handleInvalidAttr<T extends ViewPropValue | undefined>(
  ctx: AttributeContext,
  raw: string,
  fallback: T,
  reason: string
): T {
  if (ctx.reject !== undefined) {
    ctx.reject(raw, reason);
    return fallback;
  }
  // not-ui-text: a diagnostic
  const message =
    `defineView("${ctx.viewName}"): attribute "${ctx.attribute}" (prop "${ctx.key}") received an ` +
    `invalid value ${JSON.stringify(raw)} — ${reason}.`;
  // not-ui-text: a diagnostic
  const fix =
    'Fix: pass a value the prop declaration accepts, or remove the attribute to use the declared ' +
    `default. See: ${INVALID_ATTRIBUTE_VALUE.url}.`;
  if (!isProductionEnvironment()) {
    throw new DefineViewInvalidAttributeError(
      `[${INVALID_ATTRIBUTE_VALUE.code}] ${message} ${fix}`
    );
  }
  emitDiagnostic({
    code: INVALID_ATTRIBUTE_VALUE.code,
    message: `${message} Falling back to the declared default. ${fix}`,
    nodeName: ctx.viewName,
    severity: 'warn',
  });
  return fallback;
}

/** Resolve a raw attribute string (or `null` when absent) against a {@link ViewPropDeclaration}:
 * the
 * single attribute→prop coercion path; a bare-default `props` entry is normalized to `{ default }`
 * first.
 * Attribute removal (`raw === null`) restores `declaration.default` verbatim, unvalidated (see that
 * field's own doc for why). Otherwise: convert via `declaration.parse` (or the built-in dispatch), then
 * `declaration.validate` if present; either a thrown `parse` or a `false` `validate` result routes
 * through `handleInvalidAttr`'s fail-loud-dev/fail-soft-prod policy. */
export function coerceDeclaredAttr<T extends ViewPropValue | undefined>(
  raw: string | null,
  declaration: AttributeConversion<T>,
  ctx: AttributeContext
): T {
  if (raw === null) return declaration.default;

  let parsed: T | undefined;
  try {
    parsed =
      declaration.parse !== undefined
        ? declaration.parse(raw)
        : (builtinParseAttr(raw, declaration.default as ViewPropValue) as T);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return handleInvalidAttr(
      ctx,
      raw,
      declaration.default,
      `its parse() converter threw: ${detail}`
    );
  }

  if (parsed === undefined) return declaration.default; // as if the attribute were not there
  if (declaration.validate !== undefined && !declaration.validate(parsed)) {
    return handleInvalidAttr(
      ctx,
      raw,
      declaration.default,
      `validate() rejected the parsed value ${JSON.stringify(parsed)}`
    );
  }

  return parsed;
}

/** Stringify a value for property→attribute reflection (`reflect: true`). Boolean props never reach
 * this: reflection for a boolean uses HTML's own presence convention directly (see the property
 * setter and pre-upgrade replay in the constructor). Uses `declaration.stringify` when given, else
 * `String(value)`. */
export function stringifyAttr<T extends ViewPropValue>(
  value: T,
  declaration: ViewPropDeclaration<T> | undefined
): string {
  return declaration?.stringify !== undefined ? declaration.stringify(value) : String(value);
}
