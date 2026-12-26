// Test-only helper (see `reaction-errors.test.support.ts` for why the name has `.test.`).

/**
 * Close `dialog` as a `<form method="dialog">` or outside script would, and resolve once the
 * `close` event, which a browser fires in a later task, has been delivered. No earlier `close` event
 * of `dialog` may still be on its way: it would be taken for this one.
 */
export async function nativeClose(dialog: HTMLDialogElement): Promise<void> {
  const closed = new Promise<void>((resolve) => {
    dialog.addEventListener('close', () => resolve(), { once: true });
  });
  dialog.close();
  await closed;
}
