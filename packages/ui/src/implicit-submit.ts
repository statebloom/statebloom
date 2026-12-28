// Enter in a control that is not a native field. Not part of the package's public exports.

/**
 * Submit `form` through its default button, as Enter in a native control does: the first submit button in
 * the tree. The click does nothing on a disabled button, and a loading one cancels it. Without a form it does
 * nothing.
 */
export function submitImplicitly(form: HTMLFormElement | null): void {
  if (form === null) return;
  const root = form.getRootNode() as Document | ShadowRoot;
  // Not `form.elements`, which leaves out an image button.
  const submitter = [
    ...root.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button, input'),
  ].find(({ form: owner, type }) => owner === form && (type === 'submit' || type === 'image'));
  if (submitter === undefined) form.requestSubmit();
  else submitter.click();
}
