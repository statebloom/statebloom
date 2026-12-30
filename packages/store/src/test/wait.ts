export const flushAsync = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

/** Drains async work nothing awaits until `predicate` holds or `tries` macrotasks elapse. */
export async function waitFor(predicate: () => boolean, tries = 100): Promise<void> {
  for (let i = 0; i < tries; i++) {
    if (predicate()) return;
    await flushAsync();
  }
}
