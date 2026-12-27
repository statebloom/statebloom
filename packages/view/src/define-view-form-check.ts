// Development check of `defineView`'s `formAssociated` option (SB312): it is made with `formValue()`, and
// no input or event of the definition repeats what it adds. In production a repeated input still throws
// the plain reserved-name error of `defineView`.
//
// Dev-only and absent from production: `define-view.ts` calls it only inside a bare
// `process.env.NODE_ENV !== 'production'` branch.
import { FORM_ASSOCIATED_OPTION } from './diagnostic-registry.js';

/** The inputs an author may want to declare, and where they are instead. */
const FIELD_MEMBERS: Readonly<Record<string, string>> = {
  defaultValue: 'read host.field.defaultValue()',
  disabled: 'read host.field.disabled(), which also follows a <fieldset>',
  name: 'read host.name',
  required: 'read host.field.required()',
  value: 'read host.field.value()',
};
const FIELD_ATTRIBUTES: Readonly<Record<string, true>> = {
  disabled: true,
  name: true,
  required: true,
  value: true,
};

/** The parts of a definition the check reads. */
interface CheckedDefinition {
  readonly activeOptions: { readonly formAssociated?: unknown };
  readonly attrToKey: ReadonlyMap<string, string>;
  readonly eventDeclarationOf: ReadonlyMap<string, unknown>;
  readonly propEntries: readonly (readonly [string, unknown])[];
  readonly propertyEntries: readonly (readonly [string, unknown])[];
  readonly viewName: string;
}

export function assertFormAssociation(definition: CheckedDefinition): void {
  const { formAssociated } = definition.activeOptions;
  if (formAssociated === undefined) return;
  const problem = problemOf(formAssociated, definition);
  if (problem === undefined) return;
  throw new Error(
    `[${FORM_ASSOCIATED_OPTION.code}] defineView("${definition.viewName}"): ${problem}. ` +
      `See: ${FORM_ASSOCIATED_OPTION.url}.`
  );
}

function problemOf(formAssociated: unknown, definition: CheckedDefinition): string | undefined {
  const { extend, options } = (formAssociated ?? {}) as {
    readonly extend?: unknown;
    readonly options?: {
      readonly default?: unknown;
      readonly parse?: unknown;
      readonly stringify?: unknown;
    };
  };
  if (typeof extend !== 'function' || options === undefined) {
    return (
      'formAssociated is not made with formValue(). Fix: write formAssociated: ' +
      "formValue({ default: '' }), with formValue from @statebloom/view/forms"
    );
  }
  const type = typeof options.default;
  if (
    type !== 'string' &&
    type !== 'number' &&
    (options.parse === undefined || options.stringify === undefined)
  ) {
    return (
      'the default of formValue() is neither text nor a number, so the form cannot submit or restore ' +
      'it. Fix: give formValue() a parse and a stringify'
    );
  }
  for (const [name] of [...definition.propEntries, ...definition.propertyEntries]) {
    const instead = Object.hasOwn(FIELD_MEMBERS, name) ? FIELD_MEMBERS[name] : undefined;
    if (instead !== undefined) {
      return `formAssociated already gives the element "${name}". Fix: remove the input and ${instead}`;
    }
  }
  for (const [attribute, name] of definition.attrToKey) {
    if (Object.hasOwn(FIELD_ATTRIBUTES, attribute)) {
      return (
        `the prop "${name}" uses the attribute "${attribute}", which formAssociated reads. ` +
        'Fix: give the prop another attribute name'
      );
    }
  }
  for (const event of ['input', 'change']) {
    if (definition.eventDeclarationOf.has(event)) {
      return (
        `formAssociated already fires "${event}". Fix: remove it from events and call ` +
        `host.field.${event}()`
      );
    }
  }
  return undefined;
}
