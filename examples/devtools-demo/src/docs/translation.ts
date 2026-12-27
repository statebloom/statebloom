// The code samples of the docs site's "Translating built-in text" page
// (site/src/pages/translation.astro), each a `docgen-example` region
// (site/scripts/lib/doc-examples.mjs) the page prints as is. The first is also in
// packages/view/README.md. translation.test.ts checks what they do, and `tsc` that nothing is missing.
import { signal } from '@statebloom/view';
import type { OverlayElement } from '@statebloom/view/overlays';

// docgen-example:start translation
import { messageLocale, provideMessages, type MessageCatalog } from '@statebloom/view/messages';

// The groups of the elements this application uses. With `MessageCatalog` alone, all of them.
const de: Pick<MessageCatalog, 'combobox' | 'form' | 'overlay'> = {
  combobox: {
    empty: 'Keine Treffer',
    more: (count) => `${count} weitere`,
    results: (count) => (count === 1 ? '1 Ergebnis' : `${count} Ergebnisse`),
  },
  form: {
    invalid: (field, issue) => issue.message || (field === '' ? '' : `${field} ist ungültig.`),
    saveFailed: 'Die Änderungen wurden nicht gespeichert.',
    validationSummary: 'Prüfen Sie die markierten Felder.',
  },
  overlay: { close: 'Dialog schließen' },
};

// Once, when the application starts. `undefined` is English.
provideMessages((locale) => (locale.startsWith('de') ? de : undefined));

/** When the user chooses a language. */
export function changeLanguage(locale: string): void {
  document.documentElement.lang = locale;
  messageLocale.set(locale);
}
// docgen-example:end translation

// docgen-example:start loaded
/** The translations that have arrived, by language. */
const loaded = signal<Readonly<Record<string, Partial<MessageCatalog>>>>({});

export function provideLoadedMessages(): void {
  provideMessages((locale) => loaded()[locale]);
}

export function addTranslation(locale: string, messages: Partial<MessageCatalog>): void {
  loaded.set({ ...loaded.peek(), [locale]: messages });
}
// docgen-example:end loaded

// docgen-example:start instance
export function nameCloseButton(overlay: OverlayElement): void {
  overlay.messages = { close: 'Leave the settings' };
}
// docgen-example:end instance
