// `<sb-callout>` and `callout()` in each engine: what it says, when it says it, and where the focus is
// after it is closed. The looks are in `callout.browser.test.ts`.
import './test-setup.js';
import { render } from '@statebloom/view';
import { ANNOUNCE_DEDUPE_WINDOW_MS, teardownAnnouncer } from '@statebloom/view/announcer';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { callout, type CalloutElement, defineCallout } from './callout.js';
import { markupOf, renderInto } from './declared.test.support.js';
import { loadStyles, update } from './elements.test.support.js';

beforeAll(async () => {
  await loadStyles();
  defineCallout();
});
beforeEach(() => teardownAnnouncer());
afterEach(() => {
  document.body.replaceChildren();
  teardownAnnouncer();
  vi.useRealTimers();
});

/** `markup` as the body of the page. */
function page(markup: string): void {
  document.body.innerHTML = markup;
}
const find = <T extends Element = HTMLElement>(selector: string): T =>
  document.querySelector<T>(selector)!;
const close = (id = 'c'): HTMLButtonElement => find(`#${id} button[aria-label="Dismiss"]`);
const callouts = (id = 'c'): CalloutElement => find<CalloutElement>(`#${id}`);
const focused = (): string => document.activeElement?.id || document.activeElement!.localName;

/** Closes `#c` with Enter on its close button. */
async function pressClose(): Promise<void> {
  close().focus();
  await userEvent.keyboard('{Enter}');
}

/** What was said since the last call, once pending announcements are written. */
async function spoken(): Promise<string> {
  await vi.advanceTimersByTimeAsync(ANNOUNCE_DEDUPE_WINDOW_MS);
  const text = document.querySelector('[data-sb-live-region="polite"]')?.textContent ?? '';
  teardownAnnouncer();
  return text;
}

describe('what a callout says', () => {
  it('gives each tone a glyph of its own and a hidden word before the title', () => {
    const tones = ['neutral', 'info', 'success', 'warning', 'destructive'] as const;
    page(tones.map((tone) => `<sb-callout tone="${tone}" heading="Title"></sb-callout>`).join(''));
    const shown = [...document.querySelectorAll('sb-callout')].map((el) => ({
      glyph: markupOf(el.querySelector('svg')!).replaceAll(/\s+/g, ''),
      text: el.textContent!.replaceAll(/\s+/g, ' ').trim(),
    }));
    expect(shown.map(({ text }) => text)).toEqual([
      'Note Title',
      'Information Title',
      'Success Title',
      'Warning Title',
      'Error Title',
    ]);
    expect(new Set(shown.map(({ glyph }) => glyph)).size).toBe(tones.length);
    // Seen by nobody, read by a screen reader.
    const word = find('[data-callout-text]').getBoundingClientRect();
    expect(word.width).toBeLessThanOrEqual(1);
  });

  it('is no alert and no live region, and its title is a heading only with heading-level', () => {
    page(
      '<sb-callout id="a" heading="Plain"></sb-callout><sb-callout id="b" heading="Ranked" heading-level="2" tone="destructive"></sb-callout>'
    );
    expect(document.querySelector('[role="alert"], [role="status"], [aria-live]')).toBeNull();
    expect(find('#a').querySelector('h1, h2, h3, h4, h5, h6')).toBeNull();
    expect(find('#b h2').textContent).toBe('Ranked');
  });

  it('is silent without announce, and speaks once when it appears with it', async () => {
    vi.useFakeTimers();
    page('<sb-callout heading="In the page" description="At load."></sb-callout>');
    expect(await spoken()).toBe('');

    const container = renderInto(callout({ heading: 'Not asked' }));
    expect(await spoken()).toBe('');

    render(callout({ announce: true, heading: 'Saved', tone: 'success' }), container);
    await container.querySelector('sb-callout')!.updateComplete;
    expect(await spoken()).toBe('Success Saved');

    render(callout({ announce: true, heading: 'Saved', tone: 'success' }), container);
    expect(await spoken()).toBe('');
    const element = container.querySelector('sb-callout')!;
    await update(element, { dismissible: true });
    expect(await spoken()).toBe('');

    await update(element, { description: 'Invite the next one.' });
    expect(await spoken()).toBe('Success Saved Invite the next one.');
  });

  it('speaks a callout added later, without its action', async () => {
    vi.useFakeTimers();
    const element = document.createElement('sb-callout');
    Object.assign(element, {
      action: Object.assign(document.createElement('button'), { textContent: 'Undo' }),
      announce: true,
      heading: 'Upload failed',
      tone: 'warning',
    });
    document.body.append(element);
    expect(await spoken()).toBe('Warning Upload failed');
  });

  it('speaks a callout that was hidden when it is shown', async () => {
    vi.useFakeTimers();
    page('<sb-callout announce hidden heading="Offline"></sb-callout>');
    expect(await spoken()).toBe('');
    find('sb-callout').hidden = false;
    expect(await spoken()).toBe('Note Offline');
    find('sb-callout').hidden = true;
    expect(await spoken()).toBe('');
    find('sb-callout').hidden = false;
    expect(await spoken()).toBe('Note Offline');
  });
});

describe('closing', () => {
  it('has a close button only when dismissible', () => {
    page('<sb-callout id="c" heading="Kept"></sb-callout>');
    expect(find('#c').querySelector('button')).toBeNull();
  });

  it('fires dismiss, hides the tag and stays closed across renders', async () => {
    const onDismiss = vi.fn<() => void>();
    const container = renderInto(callout({ dismissible: true, heading: 'Saved', onDismiss }));
    await userEvent.click(container.querySelector('button')!);
    const element = container.querySelector('sb-callout')!;
    expect(onDismiss).toHaveBeenCalledOnce();
    expect(element.hidden).toBe(true);
    expect(getComputedStyle(element).display).toBe('none');
    render(callout({ dismissible: true, heading: 'Saved again', onDismiss }), container);
    await element.updateComplete;
    expect(getComputedStyle(element).display).toBe('none');
  });

  it('stays open, with its focus, when dismiss is cancelled', async () => {
    page('<sb-callout id="c" heading="Keep me" dismissible></sb-callout><button>After</button>');
    callouts().addEventListener('dismiss', (event) => event.preventDefault());
    await pressClose();
    expect(callouts().hidden).toBe(false);
    expect(document.activeElement).toBe(close());
  });

  it.each(['mouse', 'keyboard'])(
    'moves the focus to the next Tab stop, closed by %s',
    async (how) => {
      page(
        '<button id="before">Before</button><sb-callout id="c" heading="Saved" dismissible></sb-callout><input id="next" aria-label="Next">'
      );
      if (how === 'mouse') await userEvent.click(close());
      else await pressClose();
      expect(focused()).toBe('next');
    }
  );

  it('scrolls a next stop that is out of view into view', async () => {
    page(
      '<sb-callout id="c" heading="Saved" dismissible></sb-callout><div style="height: 3000px"></div><button id="far">Far</button>'
    );
    await pressClose();
    expect(focused()).toBe('far');
    const box = find('#far').getBoundingClientRect();
    expect(box.top).toBeGreaterThanOrEqual(0);
    expect(box.bottom).toBeLessThanOrEqual(innerHeight + 1); // WebKit lays out in fractions
  });

  it('goes to the Tab stop before when none follows, past those in the callout', async () => {
    const container = renderInto(
      callout({
        action: Object.assign(document.createElement('button'), { textContent: 'Undo' }),
        dismissible: true,
        heading: 'Last thing on the page',
      })
    );
    container.prepend(Object.assign(document.createElement('button'), { id: 'before' }));
    container.querySelector('sb-callout')!.id = 'c';
    await pressClose();
    expect(focused()).toBe('before');
  });

  it('goes to main when the page has no other stop, and takes the tabindex off again', async () => {
    page('<main id="main"><sb-callout id="c" heading="Alone" dismissible></sb-callout></main>');
    await pressClose();
    expect(focused()).toBe('main');
    find('#main').blur();
    expect(find('#main').hasAttribute('tabindex')).toBe(false);
  });

  it('never leaves the focus on the body of a page without main', async () => {
    page('<sb-callout id="c" heading="Alone" dismissible></sb-callout><p id="text">Text</p>');
    await pressClose();
    expect(focused()).toBe('text');
  });

  it('goes to returnFocus(), and on when that cannot take focus', async () => {
    page(
      '<button id="source">Save</button><sb-callout id="c" heading="Saved" dismissible></sb-callout><button id="next">Next</button>'
    );
    callouts().returnFocus = () => find('#source');
    await pressClose();
    expect(focused()).toBe('source');

    callouts().hidden = false;
    find<HTMLButtonElement>('#source').disabled = true;
    await pressClose();
    expect(focused()).toBe('next');
  });

  it('finds its place when a listener removes it', async () => {
    page(
      '<sb-callout id="c" heading="Saved" dismissible></sb-callout><button id="next">Next</button>'
    );
    callouts().addEventListener('dismiss', (event) => (event.target as Element).remove());
    await pressClose();
    expect(focused()).toBe('next');
  });

  it('leaves the focus where a listener put it', async () => {
    page(
      '<sb-callout id="c" heading="Saved" dismissible></sb-callout><button id="next">Next</button><button id="chosen">Chosen</button>'
    );
    callouts().addEventListener('dismiss', () => find('#chosen').focus());
    await pressClose();
    expect(focused()).toBe('chosen');
  });

  it('does not move a focus that is elsewhere', async () => {
    page(
      '<input id="typing" aria-label="Typing"><sb-callout id="c" heading="Saved" dismissible></sb-callout><button>Next</button>'
    );
    find('#typing').focus();
    close().click();
    expect(callouts().hidden).toBe(true);
    expect(focused()).toBe('typing');
  });

  it('keeps the focus inside a modal dialog', async () => {
    page(
      '<dialog id="box"><sb-callout id="c" heading="Saved" dismissible></sb-callout></dialog><button>Behind</button>'
    );
    find<HTMLDialogElement>('#box').showModal();
    await pressClose();
    expect(focused()).toBe('box');
  });
});
