// Shared by the tests of the form controls.

/** The one entry `el` adds to a form, or `null` for none. An element outside a form, or without a
 * name, gets them for the question. */
export function submittedBy(el: HTMLElement & { form: HTMLFormElement | null; name: string }) {
  const { name } = el;
  const probe = document.createElement('form');
  probe.id = 'submitted-by';
  if (name === '') el.setAttribute('name', 'probe');
  if (el.form === null) {
    document.body.append(probe);
    el.setAttribute('form', probe.id);
  }
  const entries = new FormData(el.form!).getAll(name || 'probe');
  if (el.getAttribute('form') === probe.id) el.removeAttribute('form');
  if (name === '') el.removeAttribute('name');
  probe.remove();
  if (entries.length > 1) throw new Error(`<${el.localName}> submitted ${entries.length} entries`);
  return entries[0] ?? null;
}

/** The state an element stored, without the mark that says whose it is (`form-control.ts`). */
export const ownState = <T>(state: T): T =>
  typeof state === 'string' ? (state.slice(state.indexOf('\u001f') + 1) as T) : state;
