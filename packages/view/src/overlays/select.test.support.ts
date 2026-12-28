// Test-only helper for the tests that read what a select trigger shows. The `.test.` in the name keeps the
// compiled file out of the published package.

/** The text `trigger` shows: the selected label, or the author's own text. */
export const shownText = (trigger: Element): string => trigger.shadowRoot!.textContent;
