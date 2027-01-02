// A page that stops answering during a screen reader run (#472): its step is `not-tested`, never a
// pass, the run goes on in a new browser, and nothing is left to end the process. The page and the
// screen reader are fakes; the page server and the driver are the real ones.
import { randomUUID } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { runSection } from '../screen-reader/drive.mjs';
import { evaluateSection } from '../screen-reader/evaluate.mjs';
import { startPageServer } from '../screen-reader/server.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)));
type PageServer = Awaited<ReturnType<typeof startPageServer>>;

let server: PageServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

/** A browser process: once it hangs, its page takes the next command and never answers. */
interface FakeBrowser {
  hung: boolean;
}

/** What page-agent.js does: says hello, then asks for commands and posts what they returned. */
async function loadPage(url: string, browser: FakeBrowser): Promise<void> {
  const page = randomUUID();
  const post = (path: string, body: object) =>
    fetch(`${url}${path}`, { body: JSON.stringify(body), method: 'POST' });
  await post('/__sr/hello', { page });
  for (;;) {
    const response = await fetch(`${url}/__sr/next?page=${page}`);
    if (response.status === 410) return;
    if (response.status !== 200) continue;
    const { code, id } = await response.json();
    if (browser.hung) return;
    let value: unknown = true;
    if (code.includes('received()')) value = { keys: ['Escape'], pointer: [] };
    if (code.includes('active()')) value = null;
    await post('/__sr/result', { id, value });
    if (code.includes('location.')) void loadPage(url, browser).catch(() => {});
  }
}

describe('a page that stops answering', () => {
  it('fails `open` once, with no rejection left unhandled', async () => {
    server = await startPageServer(ROOT);
    const { evaluate, open } = server;
    // No page is loaded, so the command that would navigate is never answered.
    await expect(open(() => evaluate('return 1', 50), 150)).rejects.toThrow('did not answer');
    // Past the deadline of the load: Vitest fails the run for an unhandled rejection.
    await new Promise((done) => setTimeout(done, 300));
  });

  it('leaves its step not driven, and the next section is driven in a new browser', async () => {
    const page = await startPageServer(ROOT, { evaluateTimeout: 250, loadTimeout: 1000 });
    server = page;
    let browser: FakeBrowser = { hung: false };
    let restarts = 0;
    const launch = () => {
      browser = { hung: false };
      void loadPage(page.url, browser).catch(() => {});
    };
    await page.open(launch);
    const reader = {
      activate: async () => {},
      focusMode: async () => {},
      id: 'nvda',
      log: { phrases: [], settled: async () => [] },
      next: async () => {},
      // The component freezes the page on the first letter typed into the list.
      press: async (key: string) => {
        if (key === 'p' && restarts === 0) browser.hung = true;
      },
      readTimes: async () => {},
      restart: async () => {
        restarts += 1;
        await page.open(launch);
      },
      timing: {},
      type: async () => {},
    };

    const select = await runSection('select', { page, reader });
    const skeleton = await runSection('skeleton', { page, reader });

    expect(restarts).toBe(1);
    const first = select.filter(({ attempt }) => attempt === 1);
    const at = first.findIndex(
      ({ title }) => title === 'typing moves to the option that starts with the letters'
    );
    expect(first[at]).toMatchObject({ hung: true });
    expect(first[at + 1].error).toContain('not driven');
    // The step on another page is driven, and so is all of the next section.
    expect(first.at(-1)?.error).toBeUndefined();
    expect(skeleton.filter(({ error }) => error !== undefined)).toEqual([]);
    const overlay = evaluateSection({ reader: 'nvda', section: 'select', steps: select }).find(
      ({ check }) => check === 'sr-overlay'
    );
    expect(overlay?.result).not.toBe('pass');
  }, 30_000);

  it('is no pass when a later attempt heard everything', () => {
    const heard = (title: string, text: string, attempt: number) => ({
      actions: [{ action: ['focus'], heard: [{ cut: null, text }] }],
      attempt,
      title,
    });
    const good = (attempt: number) => [
      heard('focus reads the label, role and value', 'Country combo box France', attempt),
      heard('the trigger then reads the chosen value', 'Country combo box Portugal', attempt),
      heard('focus reads a written select', 'City combo box Choose a city', attempt),
      heard(
        'a letter chooses an option of a written select, which then reads it',
        'Bergen',
        attempt
      ),
    ];
    const operation = (steps: object[]) =>
      evaluateSection({ reader: 'nvda', section: 'select', steps }).find(
        ({ check }) => check === 'sr-operation'
      )?.result;
    const [focus, trigger] = good(1);
    const hung = { ...focus, actions: [], error: 'the page did not answer', hung: true };

    expect(operation(good(1))).toBe('pass');
    expect(operation([hung, trigger, ...good(2)])).toBe('not-tested');
  });
});
