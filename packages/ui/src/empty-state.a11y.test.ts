// a11y coverage for the generic EmptyState primitive. Contract: the title renders as a real heading
// (at the caller's level), optional description/action compose in, and the two `size`s produce two shapes
// (icon+heading+body vs one compact line).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { html, render } from '@statebloom/view';
import { ANNOUNCE_DEDUPE_WINDOW_MS, teardownAnnouncer } from '@statebloom/view/announcer';
import { emptyState, emptyStateClass } from './empty-state.js';

let container: HTMLDivElement;

function mount(node: unknown): HTMLElement {
  container = document.createElement('div');
  document.body.append(container);
  render(node, container);
  return container.firstElementChild as HTMLElement;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('emptyState — semantics', () => {
  it('renders the title as a heading', () => {
    const el = mount(emptyState({ headingLevel: 3, heading: 'No portfolios' }));
    expect(el.querySelector('h3')?.textContent).toBe('No portfolios');
  });

  it('renders an optional description and icon', () => {
    const el = mount(
      emptyState({
        headingLevel: 3,
        icon: html`<svg data-testid="stub-icon"></svg>`,
        heading: 'No members found',
        description: 'Invite teammates to collaborate.',
      })
    );
    expect(el.querySelector('p')?.textContent).toBe('Invite teammates to collaborate.');
    expect(el.querySelector('[data-testid="stub-icon"]')).not.toBeNull();
  });

  it('omits description/icon/action when absent', () => {
    const el = mount(emptyState({ headingLevel: 3, heading: 'No crews' }));
    expect(el.querySelector('p')).toBeNull();
    expect(el.querySelector('svg')).toBeNull();
  });

  it('renders a trailing action', () => {
    const el = mount(
      emptyState({
        headingLevel: 3,
        heading: 'No results',
        action: html`<button data-testid="clear">Clear</button>`,
      })
    );
    expect(el.querySelector('[data-testid="clear"]')).not.toBeNull();
  });

  it('renders the sm title upright, not italic', () => {
    const el = mount(emptyState({ headingLevel: 3, heading: 'No crews', size: 'sm' }));
    const titleClass = el.querySelector('h3')?.className ?? '';
    expect(titleClass).not.toContain('italic');
    expect(titleClass).toContain('sb:text-text-muted');
  });

  // The container stays `text-center` (title and action want it), but center-set text reads badly
  // past a short label. The description is bounded to a readable ~60ch measure and overrides the
  // inherited center alignment, so the block is centered (via the container's `items-center`)
  // without its text being center-set across that whole width. Asserted on the rendered `<p>`'s
  // className, in the style the `emptyStateClass` describe block below uses (not a screenshot).
  it('bounds the description to a readable measure and left-aligns it, at lg', () => {
    const el = mount(
      emptyState({
        headingLevel: 3,
        heading: 'No signals',
        // A real app string (capacity.empty.body, i18n/en/ui.json): 163 chars / 22 words.
        description:
          'Coordination pressure is derived from task assignments across disciplines. Ensure ' +
          'members are assigned to relevant disciplines to see system movement signals here.',
      })
    );
    const descriptionClass = el.querySelector('p')?.className ?? '';
    expect(descriptionClass).toContain('sb:max-w-[60ch]');
    expect(descriptionClass).toContain('sb:text-start');
  });

  // AC-4: `size: 'sm'` also renders a description (the template renders `description` outside any
  // size conditional, and app callers pass one at `sm`), so it is asserted separately rather than
  // letting the `lg` case above stand in for it.
  it('bounds the description to a readable measure and left-aligns it, at sm too', () => {
    const el = mount(
      emptyState({
        headingLevel: 3,
        heading: 'No tasks match the current filters',
        size: 'sm',
        description: "Adjust or clear the filters to see more of this project's tasks.",
      })
    );
    const descriptionClass = el.querySelector('p')?.className ?? '';
    expect(descriptionClass).toContain('sb:max-w-[60ch]');
    expect(descriptionClass).toContain('sb:text-start');
  });

  it('applies data-testid passthrough, and omits it when absent', () => {
    expect(
      mount(emptyState({ headingLevel: 3, heading: 'x', testId: 'member.empty' })).getAttribute(
        'data-testid'
      )
    ).toBe('member.empty');
    expect(mount(emptyState({ headingLevel: 3, heading: 'x' })).hasAttribute('data-testid')).toBe(
      false
    );
  });
});

describe('emptyState — announcement', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    teardownAnnouncer();
  });
  afterEach(() => {
    teardownAnnouncer();
    vi.useRealTimers();
  });

  /** What the polite region says once pending announcements are written, past the de-dupe window. */
  async function spoken(): Promise<string> {
    await vi.advanceTimersByTimeAsync(ANNOUNCE_DEDUPE_WINDOW_MS);
    return document.querySelector('[data-sb-live-region="polite"]')?.textContent ?? '';
  }

  const noMatch = (heading: string) =>
    emptyState({
      headingLevel: 3,
      action: html`<button>Clear filters</button>`,
      announce: true,
      description: html`Try <em>fewer</em> filters.`,
      icon: html`<svg><title>Magnifier</title></svg>`,
      heading,
    });

  it('speaks the title and description, without the icon and action', async () => {
    mount(noMatch('No matches.'));
    expect(await spoken()).toBe('No matches. Try fewer filters.');
  });

  it('is silent on a re-render and speaks a changed text', async () => {
    mount(noMatch('No matches.'));
    await spoken();
    teardownAnnouncer();
    render(noMatch('No matches.'), container);
    expect(await spoken()).toBe('');
    render(noMatch('No matches for “ann”.'), container);
    expect(await spoken()).toBe('No matches for “ann”. Try fewer filters.');
  });

  it('speaks when `announce` is turned on later, and not without it', async () => {
    mount(emptyState({ headingLevel: 3, heading: 'No members' }));
    expect(await spoken()).toBe('');
    render(emptyState({ headingLevel: 3, announce: true, heading: 'No members' }), container);
    expect(await spoken()).toBe('No members');
  });
});

describe('emptyStateClass — size mapping (bridged @theme utilities only)', () => {
  it('defaults to the lg (icon+heading+body) padding', () => {
    expect(emptyStateClass({})).toContain('sb:p-12');
  });

  it('maps sm to compact padding', () => {
    expect(emptyStateClass({ size: 'sm' })).toContain('sb:p-6');
  });

  it('appends escape-hatch class last', () => {
    expect(emptyStateClass({ class: 'mt-4' }).endsWith('mt-4')).toBe(true);
  });
});

// The heading rank follows the caller's outline instead of a fixed `<h3>`.
describe('emptyState — heading level', () => {
  it('renders the title at the requested heading level', () => {
    const el = mount(emptyState({ headingLevel: 2, heading: 'No portfolios' }));
    expect(el.querySelector('h2')?.textContent).toBe('No portfolios');
    expect(el.querySelector('h3')).toBeNull();
  });
});
