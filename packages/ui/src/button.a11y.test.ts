// a11y coverage for the generic Button primitive. Like the other `.a11y.test.ts` files, it renders
// the template into a container and asserts the ARIA/semantic state a screen reader consumes and
// real focus, not just class strings.
// `cn` merges Tailwind conflicts only once the merge entry is loaded (a host does so at boot).
import './merge.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { html, render } from '@statebloom/view';
import { button, buttonClass } from './button.js';

let container: HTMLDivElement;

function mount(node: unknown): HTMLButtonElement {
  container = document.createElement('div');
  document.body.append(container);
  render(node, container);
  return container.querySelector('button')!;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('button — semantics + focus', () => {
  it('renders a real <button type="button"> with the text content as its accessible name', () => {
    const btn = mount(button({}, 'Save plan'));
    expect(btn.tagName).toBe('BUTTON');
    expect(btn.type).toBe('button');
    expect(btn.textContent?.trim()).toBe('Save plan');
  });

  it('is keyboard-focusable (native button, real focus)', () => {
    const btn = mount(button({}, 'Focus me'));
    btn.focus();
    expect(document.activeElement).toBe(btn);
  });

  it('honours type=submit/reset', () => {
    expect(mount(button({ type: 'submit' }, 'Go')).type).toBe('submit');
    expect(mount(button({ type: 'reset' }, 'Clear')).type).toBe('reset');
  });

  it('runs onClick when clicked, and never when disabled', () => {
    const onClick = vi.fn();
    mount(button({ onClick: onClick }, 'Click')).click();
    expect(onClick).toHaveBeenCalledOnce();

    const disabledOnClick = vi.fn();
    const disabled = mount(button({ disabled: true, onClick: disabledOnClick }, 'Nope'));
    expect(disabled.disabled).toBe(true);
    disabled.click();
    expect(disabledOnClick).not.toHaveBeenCalled();
  });

  it('applies aria-label (icon-only accessible name) and data-testid passthrough', () => {
    const btn = mount(button({ label: 'Delete', testId: 'button.delete' }, html`<svg></svg>`));
    expect(btn.getAttribute('aria-label')).toBe('Delete');
    expect(btn.getAttribute('data-testid')).toBe('button.delete');
  });

  it('omits optional attributes entirely when not supplied (no stringy empties)', () => {
    const btn = mount(button({}, 'Plain'));
    expect(btn.hasAttribute('aria-label')).toBe(false);
    expect(btn.hasAttribute('data-testid')).toBe(false);
    expect(btn.hasAttribute('title')).toBe(false);
  });
});

// Loading state: spinner overlay + aria-busy, no layout shift (children stay in the DOM,
// visually hidden but still sizing the button), no native `disabled` (so `disabled:opacity-50`
// doesn't dim it) and no click firing while loading.
describe('button — loading state', () => {
  it('sets aria-busy/aria-disabled, drops native disabled, disables pointer interaction, shows a spinner, and keeps the label present for width-preservation', () => {
    const btn = mount(button({ loading: true }, 'Save'));
    expect(btn.getAttribute('aria-busy')).toBe('true');
    expect(btn.getAttribute('aria-disabled')).toBe('true');
    expect(btn.hasAttribute('disabled')).toBe(false);
    expect(btn.disabled).toBe(false);
    expect(btn.className).toContain('sb:pointer-events-none');
    expect(btn.querySelector(String.raw`.sb\:animate-spin`)).not.toBeNull();
    // The original label stays in the DOM (inside an opacity-0 wrapper) so the button's content
    // reserves the same width as the loaded state: no layout shift.
    expect(btn.textContent?.trim()).toBe('Save');
  });

  it('does not run onClick while loading', () => {
    const onClick = vi.fn();
    const btn = mount(button({ loading: true, onClick: onClick }, 'Save'));
    btn.click();
    expect(onClick).not.toHaveBeenCalled();
  });

  it('has no aria-busy and no spinner when not loading', () => {
    const btn = mount(button({}, 'Save'));
    expect(btn.hasAttribute('aria-busy')).toBe(false);
    expect(btn.hasAttribute('aria-disabled')).toBe(false);
    expect(btn.querySelector(String.raw`.sb\:animate-spin`)).toBeNull();
  });
});

// The real-DOM-event handler channel (`onClick`, `onKeydown`, …). Named after the DOM events
// (`onDblclick`, never `onDoubleClick`). Activation events (`click`/`dblclick`) do not fire while loading or disabled.
describe('button — DOM event handlers', () => {
  it('delivers a real MouseEvent through onClick and fires on .click()', () => {
    const onEvent = vi.fn();
    const btn = mount(button({ onClick: onEvent }, 'Click'));
    btn.click();
    expect(onEvent).toHaveBeenCalledOnce();
    const [event] = onEvent.mock.calls[0]!;
    expect(event).toBeInstanceOf(MouseEvent);
    expect(event.type).toBe('click');
  });

  it('delivers a real KeyboardEvent through on.keydown on a dispatched keydown', () => {
    const onEvent = vi.fn();
    const btn = mount(button({ onKeydown: onEvent }, 'Type'));
    btn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(onEvent).toHaveBeenCalledOnce();
    const [event] = onEvent.mock.calls[0]!;
    expect(event).toBeInstanceOf(KeyboardEvent);
    expect(event.type).toBe('keydown');
    expect(event.key).toBe('Enter');
  });

  it('does not run onClick while disabled', () => {
    const onEvent = vi.fn();
    const btn = mount(button({ disabled: true, onClick: onEvent }, 'Nope'));
    expect(btn.disabled).toBe(true);
    btn.click();
    expect(onEvent).not.toHaveBeenCalled();
  });

  it('does not run onClick while loading', () => {
    const onEvent = vi.fn();
    const btn = mount(button({ loading: true, onClick: onEvent }, 'Save'));
    btn.click();
    expect(onEvent).not.toHaveBeenCalled();
  });
});

// Icon-slot convention: a consistent gap between icon and label children, provided by the
// primitive itself rather than by each call site.
describe('buttonClass — icon gap convention', () => {
  it('includes a consistent gap utility alongside the flex layout', () => {
    const cls = buttonClass({});
    expect(cls).toContain('sb:gap-2');
    expect(cls).toContain('inline-flex');
    expect(cls).toContain('sb:items-center');
    expect(cls).toContain('sb:justify-center');
  });
});

describe('buttonClass — variant/size/tone mapping (bridged @theme utilities only)', () => {
  it('defaults to primary/md/accent, a filled accent button', () => {
    const cls = buttonClass({});
    expect(cls).toContain('sb:bg-accent-strong');
    expect(cls).toContain('sb:text-accent-contrast');
    expect(cls).toBe(buttonClass({ size: 'md', tone: 'accent', variant: 'primary' }));
  });

  it.each(['outline', 'ghost', 'subtle'] as const)('defaults %s to the neutral tone', (variant) => {
    expect(buttonClass({ variant })).toBe(buttonClass({ variant, tone: 'neutral' }));
  });

  it('maps each variant to its weight for the neutral tone', () => {
    expect(buttonClass({ variant: 'ghost' })).toContain('sb:bg-transparent');
    expect(buttonClass({ variant: 'outline' })).toContain('sb:border-border-strong');
    expect(buttonClass({ variant: 'subtle' })).toContain('sb:bg-surface-muted');
  });

  // Low-emphasis variants must stay visually distinct: `subtle` carries a neutral
  // `border-border-control` edge (distinct from `outline`'s tone-colored, stronger
  // `border-border-strong`/`-soft-border`), and `disabled` explicitly drops any border rather than
  // relying on the opacity fade alone.
  it('gives subtle a neutral border-control edge, distinct from outline’s tone-colored border', () => {
    expect(buttonClass({ variant: 'subtle' })).toContain('sb:border-border-control');
    expect(buttonClass({ variant: 'subtle', tone: 'info' })).toContain('sb:border-border-control');
    expect(buttonClass({ variant: 'subtle', tone: 'success' })).toContain(
      'sb:border-border-control'
    );
    expect(buttonClass({ variant: 'subtle', tone: 'warning' })).toContain(
      'sb:border-border-control'
    );
    expect(buttonClass({ variant: 'subtle', tone: 'destructive' })).toContain(
      'sb:border-border-control'
    );
  });

  it('drops any border on disabled regardless of variant', () => {
    expect(buttonClass({})).toContain('sb:disabled:border-transparent');
    expect(buttonClass({ variant: 'outline' })).toContain('sb:disabled:border-transparent');
    expect(buttonClass({ variant: 'subtle' })).toContain('sb:disabled:border-transparent');
  });

  it('keeps outline/ghost/subtle/disabled-outline distinct by border-related classes for the neutral tone', () => {
    const outline = buttonClass({ variant: 'outline' });
    const ghost = buttonClass({ variant: 'ghost' });
    const subtle = buttonClass({ variant: 'subtle' });
    // Token-exact membership, not substring: `hover:bg-surface-muted` legitimately appears on both
    // `outline` and `ghost` (their hover state shows the tint `subtle` shows at rest), so a
    // `.toContain('bg-surface-muted')` substring check would false-fail on the hover-prefixed token.
    const tokensOf = (cls: string) => cls.split(/\s+/);

    // outline: tone-colored border, no background tint at rest
    expect(tokensOf(outline)).toContain('sb:border-border-strong');
    expect(tokensOf(outline)).not.toContain('sb:border-border-control');
    expect(tokensOf(outline)).not.toContain('sb:bg-surface-muted');

    // ghost: no border at all, no background tint at rest
    expect(tokensOf(ghost)).not.toContain('sb:border-border-strong');
    expect(tokensOf(ghost)).not.toContain('sb:border-border-control');
    expect(tokensOf(ghost)).not.toContain('sb:bg-surface-muted');

    // subtle: neutral border-control edge + background tint at rest
    expect(tokensOf(subtle)).toContain('sb:border-border-control');
    expect(tokensOf(subtle)).not.toContain('sb:border-border-strong');
    expect(tokensOf(subtle)).toContain('sb:bg-surface-muted');

    // all three differ from one another
    expect(outline).not.toBe(ghost);
    expect(ghost).not.toBe(subtle);
    expect(outline).not.toBe(subtle);
  });

  it('gives every variant and tone a hover background that differs from its rest background', () => {
    for (const tone of [
      'accent',
      'neutral',
      'info',
      'success',
      'warning',
      'destructive',
    ] as const) {
      for (const variant of ['primary', 'outline', 'ghost', 'subtle'] as const) {
        const tokens = buttonClass({ tone, variant }).split(/\s+/);
        const rest = tokens.find((t) => t.startsWith('sb:bg-'));
        const hover = tokens.find((t) => t.startsWith('sb:hover:bg-'));
        expect(hover, `${tone} ${variant}`).toBeDefined();
        expect(hover?.replace('hover:', ''), `${tone} ${variant}`).not.toBe(rest);
        // The pressed state: a background for touch screens (no hover there) and the shift.
        expect(
          tokens.some((t) => t.startsWith('sb:active:bg-')),
          `${tone} ${variant}`
        ).toBe(true);
        expect(tokens, `${tone} ${variant}`).toContain('sb:active:translate-y-px');
      }
    }
  });

  it('destructive tone uses the destructive token family', () => {
    expect(buttonClass({ tone: 'destructive' })).toContain('sb:bg-destructive');
    expect(buttonClass({ tone: 'destructive', variant: 'ghost' })).toContain(
      'sb:text-destructive-soft-text'
    );
  });

  it('info tone uses the real info token family (not the accent-soft borrow)', () => {
    expect(buttonClass({ tone: 'info' })).toContain('sb:bg-info-strong');
    expect(buttonClass({ tone: 'info', variant: 'outline' })).toContain(
      'sb:border-info-soft-border'
    );
    expect(buttonClass({ tone: 'info', variant: 'ghost' })).toContain('sb:text-info-soft-text');
  });

  it('appends escape-hatch class last', () => {
    expect(buttonClass({ class: 'w-full' }).endsWith('w-full')).toBe(true);
  });

  // The override contract: a consumer `class` is merged via tailwind-merge, so a conflicting
  // consumer utility deterministically beats the primitive default (the last of a conflicting group
  // wins), rather than both surviving in the string and leaving the winner to CSS source order.
  it('lets a conflicting consumer utility deterministically win the primitive default', () => {
    const cls = buttonClass({ class: 'px-8' });
    expect(cls).toContain('px-8');
    expect(cls).not.toContain('sb:px-4');
  });
});

describe('button — loading vs native form submission', () => {
  function mountForm(opts: Parameters<typeof button>[0]) {
    const host = document.createElement('div');
    document.body.append(host);
    const submit = vi.fn((e: Event) => e.preventDefault());
    render(
      html`<form @submit=${(e: Event) => submit(e)}>
        <input name="t" value="x" />${button(opts, 'Save')}
      </form>`,
      host
    );
    return { submit, btn: host.querySelector('button')!, input: host.querySelector('input')! };
  }

  it('a loading submit button dispatches no submit event (click/Enter/Space all synthesize a click)', () => {
    const { submit, btn } = mountForm({ type: 'submit', loading: true });
    btn.click();
    expect(submit).not.toHaveBeenCalled();
  });

  it('implicit submission from a text field does not submit through a loading default button', () => {
    const { submit, input } = mountForm({ type: 'submit', loading: true });
    // jsdom has no implicit submission; Enter in a field activates the default button via click().
    input.form!.querySelector('button')!.click();
    expect(submit).not.toHaveBeenCalled();
  });

  it('onClick is not called while loading', () => {
    const click = vi.fn();
    const { btn } = mountForm({ type: 'submit', loading: true, onClick: click });
    btn.click();
    expect(click).not.toHaveBeenCalled();
  });

  it('a non-loading submit button still submits', () => {
    const { submit, btn } = mountForm({ type: 'submit' });
    btn.click();
    expect(submit).toHaveBeenCalledTimes(1);
  });
});

describe('button — name/value/form/id/attrs passthrough', () => {
  it('a submit button with name/value contributes name=value to the owning form FormData', () => {
    const host = document.createElement('div');
    document.body.append(host);
    let data: FormData | undefined;
    render(
      html`<form
        @submit=${(e: SubmitEvent) => {
          e.preventDefault();
          data = new FormData(e.target as HTMLFormElement, e.submitter);
        }}
      >
        ${button({ name: 'a', type: 'submit', value: 'b' }, 'Go')}
      </form>`,
      host
    );
    host.querySelector('button')!.click();
    expect(data?.get('a')).toBe('b');
  });

  it('renders id and form, and omits them when absent', () => {
    const btn = mount(button({ form: 'edit-form', id: 'save-btn' }, 'Save'));
    expect(btn.id).toBe('save-btn');
    expect(btn.getAttribute('form')).toBe('edit-form');
    const plain = mount(button({}, 'x'));
    for (const attr of ['id', 'form', 'name', 'value'])
      expect(plain.hasAttribute(attr)).toBe(false);
  });

  it('applies aria-*/data-* attrs, removes dropped ones on re-render, and never overrides owned attributes', () => {
    container = document.createElement('div');
    document.body.append(container);
    const draw = (opts: Parameters<typeof button>[0]) => render(button(opts, 'Menu'), container);
    draw({ attrs: { 'aria-expanded': true, 'aria-pressed': false, 'data-x': 1 } });
    const btn = container.querySelector('button')!;
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    expect(btn.getAttribute('aria-pressed')).toBe('false');
    expect(btn.getAttribute('data-x')).toBe('1');
    draw({ attrs: { 'aria-expanded': false } });
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    expect(btn.hasAttribute('aria-pressed')).toBe(false);
    expect(btn.hasAttribute('data-x')).toBe(false);
    draw({ attrs: { 'aria-busy': 'false' }, loading: true });
    expect(btn.getAttribute('aria-busy')).toBe('true');
    draw({});
    expect(btn.hasAttribute('aria-expanded')).toBe(false);
  });

  it('refuses an attrs name that would run as script, which untyped code can pass', () => {
    const attrs = { onclick: 'x' } as unknown as NonNullable<
      NonNullable<Parameters<typeof button>[0]>['attrs']
    >;
    const root = document.createElement('div');
    expect(() => render(button({ attrs }, 'Menu'), root)).toThrow('[SB209]');
    expect(root.querySelector('[onclick]')).toBeNull();
  });
});
