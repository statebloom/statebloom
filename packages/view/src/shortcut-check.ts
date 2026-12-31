// Dev-only diagnostic: a shortcut that cannot work. Its `keys` cannot be read, or another shortcut of the same
// scope answers first: the same keys, or the first keys of a longer sequence.
//
// `shortcuts.ts` reaches this module only in a bare `process.env.NODE_ENV !== 'production'` branch, so a
// production bundle drops it (`shortcuts.prod-bundle.node.test.ts`). Not on any package entry point.
import { SHORTCUT_SETUP } from './diagnostic-registry.js';
import { emitDiagnostic } from './diagnostics.js';
import { parseShortcut } from './shortcut-keys.js';

const reported = new Set<string>();

function report(problem: string): void {
  if (reported.has(problem)) return;
  reported.add(problem);
  emitDiagnostic({
    code: SHORTCUT_SETUP.code,
    message: `${problem} See: ${SHORTCUT_SETUP.url}.`,
    severity: 'warn',
  });
}

/** The names of `KeyboardEvent.key` a shortcut may use, so that a misspelled one is found. */
const NAMED_KEYS =
  /^(?:arrow(?:down|left|right|up)|backspace|contextmenu|delete|end|enter|escape|f\d{1,2}|home|insert|page(?:down|up)|space|tab)$/;

/** `keys` in one spelling for a platform, each step ending in a space, so that a prefix is a prefix of steps. */
function canonical(keys: string, apple: boolean): string {
  return parseShortcut(keys, apple)!
    .map((step) => `${step.ctrl}${step.meta}${step.alt}${step.shift}${step.key} `)
    .join('');
}

/** Whether pressing one of the two always answers the other as well, on some platform. */
function collide(a: string, b: string): boolean {
  return [true, false].some((apple) => {
    const [first, second] = [canonical(a, apple), canonical(b, apple)];
    return first.startsWith(second) || second.startsWith(first);
  });
}

/** Report what is wrong with `added`, which joins the shortcuts `existing` of the same scope. */
export function checkShortcuts(added: readonly string[], existing: readonly string[]): void {
  const readable = added.filter((keys) => {
    const unknown = parseShortcut(keys)?.find(
      (step) => step.kind === 'named' && !NAMED_KEYS.test(step.key)
    );
    if (unknown !== undefined) {
      report(`The shortcut "${keys}" has no key named "${unknown.name}", so it never runs.`);
    } else if (parseShortcut(keys) === undefined) {
      report(
        `The shortcut "${keys}" cannot be read, so it is left out. Write the modifiers mod, ctrl, alt and ` +
          'shift, then one key, as in "mod+shift+k", and no shift before a character such as "?".'
      );
    } else return true;
    return false;
  });
  const others = existing.filter((keys) => parseShortcut(keys) !== undefined);
  readable.forEach((keys, index) => {
    for (const other of [...others, ...readable.slice(0, index)]) {
      if (collide(keys, other)) {
        report(
          `The shortcuts "${other}" and "${keys}" cannot be told apart in one scope: pressing one answers ` +
            'the other. Change the keys of one, or give it the scope of an element.'
        );
      }
    }
  });
}
