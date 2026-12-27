// The development check for built-in English text on a page in another language. A screen reader reads
// such text with the pronunciation of the page's language, and the user may not know English.
//
// It reports the first message that is read, not the first that exists: an application that sets every
// text it uses, by any route, hears nothing. Once per page, since one missing `provideMessages()` call
// is behind all of them.
//
// `messages.ts` calls it only in its development branch, so a production bundle drops it.
import { UNTRANSLATED_TEXT } from './diagnostic-registry.js';
import { emitDiagnostic } from './diagnostics.js';

let reported = false;

/** Test-only: report again. */
export function resetUntranslatedTextCheck(): void {
  reported = false;
}

/**
 * `text`, or a view of it that reports the first read of a message that is not in `supplied`: one that
 * neither the translation nor the application gave. `english` names the group in the report.
 */
export function checkTranslated<M extends object>(text: M, supplied: object, english: object): M {
  if (reported || typeof document === 'undefined') return text;
  const { lang } = document.documentElement;
  if (lang === '' || /^en(?:-|$)/i.test(lang)) return text;
  return new Proxy(text, {
    get(target, key, receiver) {
      if (!reported && typeof key === 'string' && key in target && !(key in supplied)) {
        reported = true;
        const group = Object.entries(english).find(([, messages]) => key in (messages as object));
        emitDiagnostic({
          code: UNTRANSLATED_TEXT.code,
          message:
            `The page is in "${lang}" (<html lang>), but the built-in text "${group?.[0]}.${key}" is ` +
            'English. There may be more: this is reported once. Fix: register a translation with ' +
            `provideMessages(), or set the messages property. See: ${UNTRANSLATED_TEXT.url}.`,
          severity: 'warn',
        });
      }
      return Reflect.get(target, key, receiver) as unknown;
    },
  });
}
