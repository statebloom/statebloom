// Development-only checks of a declared element: a value it cannot use, a required option nobody set,
// children it cannot use, and options written on the tag that belong to the authored control.
//
// Absent from production: `declared-element.ts` reaches this module only through a binding that a bare
// `process.env.NODE_ENV` branch assigns, so a production bundle folds it away
// (`declared-element.prod-bundle.node.test.ts`). Nothing here is exported from an entry point.
import {
  CONTROL_ROLE_CONFLICT,
  INVALID_ATTRIBUTE_VALUE,
  MISSING_REQUIRED_OPTION,
  OPTION_OF_AUTHORED_CONTROL,
  UNUSABLE_CHILDREN,
  type DiagnosticEntry,
} from './diagnostic-registry.js';
import { emitDiagnostic } from './diagnostics.js';
import type { AnyElementDeclaration, ResolvedOption } from './element-declaration.js';

/** What the check looks at, gathered after the render. */
export interface DeclaredElementState {
  readonly control: HTMLElement | null;
  readonly declaration: AnyElementDeclaration;
  /** Required options that are not set. */
  readonly missing: readonly string[];
  /** The author's children. */
  readonly nodes: readonly ChildNode[];
  /** Options of the authored control that are set on the tag. */
  readonly onTag: readonly string[];
  /** The role the control needs, when the author's own role is another one. */
  readonly role: string | undefined;
}

const reported = new WeakMap<Element, Set<string>>();

/** Warn once per element and diagnostic. */
function warnOnce(host: Element, entry: DiagnosticEntry, message: string): void {
  let codes = reported.get(host);
  if (codes === undefined) {
    codes = new Set();
    reported.set(host, codes);
  }
  if (codes.has(entry.code)) return;
  codes.add(entry.code);
  emitDiagnostic({
    code: entry.code,
    message: `<${host.localName}> ${message} See: ${entry.url}.`,
    nodeName: host.localName,
    severity: 'warn',
  });
}

/** An option got a value it cannot hold, from its attribute or its property. */
export function reportInvalidOption(
  host: Element,
  option: ResolvedOption,
  value: string,
  reason: string
): void {
  const expected =
    option.choices === undefined
      ? reason
      : `expected ${option.choices.map((choice) => JSON.stringify(choice)).join(', ')}`;
  emitDiagnostic({
    code: INVALID_ATTRIBUTE_VALUE.code,
    message:
      `<${host.localName}> cannot use ${JSON.stringify(value)} as ` +
      `"${option.attribute ?? option.name}": ${expected}. It uses the default. ` +
      `See: ${INVALID_ATTRIBUTE_VALUE.url}.`,
    nodeName: host.localName,
    severity: 'warn',
  });
}

/** The two ways to write the element, with the text that was found in it. */
function bothForms(
  tag: string,
  { control, props = {}, required = [] }: AnyElementDeclaration,
  text: string
): string {
  const label = required.find((name) => name in props) ?? ('label' in props ? 'label' : undefined);
  const forms = [
    ...(control?.markup === undefined
      ? []
      : [`<${tag}>${control.markup.replace('…', text)}</${tag}>`]),
    ...(label === undefined ? [] : [`<${tag} ${label}="${text}"></${tag}>`]),
  ];
  return forms.length === 0 ? 'Remove them.' : `Write ${forms.join(' or ')}.`;
}

/** Report what is wrong with `host`, each kind of mistake once. */
export function checkDeclaredElement(host: Element, state: DeclaredElementState): void {
  const { control, declaration, missing, nodes, onTag, role } = state;
  if (control !== null) {
    if (onTag.length > 0) {
      warnOnce(
        host,
        OPTION_OF_AUTHORED_CONTROL,
        `has ${onTag.map((name) => `"${name}"`).join(', ')} set on the tag, which has no effect ` +
          `while it holds a <${control.localName}>. Set it on the <${control.localName}>.`
      );
    }
    if (role !== undefined) {
      warnOnce(
        host,
        CONTROL_ROLE_CONFLICT,
        `needs role="${role}" on its <${control.localName}>, which has ` +
          `role="${control.getAttribute('role')}". Remove that role.`
      );
    }
    return;
  }
  const unusable =
    declaration.children === 'content'
      ? undefined
      : nodes.find(
          (node) =>
            node.nodeType === Node.ELEMENT_NODE ||
            (node.nodeType === Node.TEXT_NODE && node.nodeValue?.trim() !== '')
        );
  if (unusable !== undefined) {
    const text = unusable.textContent?.trim().replaceAll(/\s+/g, ' ').slice(0, 40) || '…';
    warnOnce(
      host,
      UNUSABLE_CHILDREN,
      'has children it cannot use; they stay in the page as plain content. ' +
        bothForms(host.localName, declaration, text)
    );
    return;
  }
  if (missing.length > 0) {
    warnOnce(
      host,
      MISSING_REQUIRED_OPTION,
      `renders nothing: ${missing.map((name) => `"${name}"`).join(', ')} ` +
        `${missing.length === 1 ? 'is' : 'are'} required.`
    );
  }
}
