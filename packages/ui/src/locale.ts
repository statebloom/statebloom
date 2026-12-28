// The locale a control writes and reads in, shared by the controls with dates and numbers
// (`date-picker.ts`, `number-input.ts`), so two of them on one page cannot disagree.
import { messageLocale } from '@statebloom/view/messages';

let runtimeLocale: string | undefined;

/** The runtime's default locale, resolved once. */
function defaultLocale(): string {
  runtimeLocale ??= new Intl.DateTimeFormat().resolvedOptions().locale;
  return runtimeLocale;
}

/** Whether `value` is a well-formed language tag. `Intl` throws for any other, such as `en_US`. */
export const isLocale = (value: string): boolean => {
  try {
    return Intl.getCanonicalLocales(value).length > 0;
  } catch {
    return false;
  }
};

/** The control's own `locale`, else `messageLocale` of the message catalog, else the browser's. */
export const controlLocale = (own: string | undefined): string =>
  own ?? messageLocale.peek() ?? defaultLocale();
