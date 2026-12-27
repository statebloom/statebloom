// Input Group coverage: prefix/suffix addon composition onto `input.ts`. The plain-input contract
// lives in `input.a11y.test.ts`.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { html } from '@statebloom/view';
import { InputElement, type InputAddon, type InputConfiguration } from './input.js';
import { descriptionIdOf } from './error-description.test.support.js';

// Guard registration: the transform may prune the module-level `defineElement` side effect when
// the element is only referenced in erased type positions, leaving an un-upgraded element
//. `input.a11y.test.ts` carries the identical guard.
beforeAll(() => {
  if (!customElements.get('sb-input')) {
    customElements.define('sb-input', InputElement);
  }
});

function mount(config: Partial<InputConfiguration> = {}): InputElement {
  const el = document.createElement('sb-input') as InputElement;
  document.body.append(el);
  el.configuration = { label: 'Full name', ...config };
  return el;
}

const inputOf = (el: InputElement): HTMLInputElement => el.querySelector('input')!;

afterEach(() => {
  document.body.replaceChildren();
});

// Fixture addon content: plain lit-html templates, not an icon catalog. `input.ts` takes
// addon content as caller-supplied `TemplateResult`/`string` and owns no icon catalog itself (see
// `InputAddon`'s doc in `input.ts`).
const decorativeIcon: InputAddon = {
  content: html`<svg data-testid="fixture-icon" viewBox="0 0 24 24">
    <circle cx="12" cy="12" r="4" />
  </svg>`,
  kind: 'icon',
};

const currencyText: InputAddon = { content: 'USD', kind: 'text' };
const protocolText: InputAddon = { content: 'https://', kind: 'text' };

function actionAddon(onClick: () => void): InputAddon {
  return {
    content: html`<button
      aria-label="Clear"
      data-testid="fixture-clear"
      type="button"
      @click=${onClick}
    >
      x
    </button>`,
    kind: 'action',
  };
}

describe('InputElement addons', () => {
  // The safety property: configuring neither addon renders the plain input look. `input.a11y.test.ts`
  // covers that markup. `template()` renders one template for both shapes, so the wrapper `<div>` is
  // always there, and these are the structural assertions a unit test can make on top of that.
  describe('safety property — no addon configured', () => {
    // `exactOptionalPropertyTypes` means a real caller cannot construct `{ prefixAddon: undefined }`
    // against `InputConfiguration`: omitting the key is the only way to reach the no-addon shape, so
    // the safety property collapses to one case, asserted directly against the exact literal class
    // string `inputBase` (input.ts) produces.
    it('renders the exact plain-input class string on the <input> — no addon classes', () => {
      const el = mount();
      const input = inputOf(el);
      expect(input.getAttribute('class')).toBe(
        'font-[family-name:inherit] flex w-full rounded-control border bg-surface text-app-fg placeholder:text-text-soft focus:outline-hidden focus:ring-focus focus:ring-focus-ring disabled:cursor-not-allowed disabled:opacity-50 h-10 px-3 py-2 text-base md:text-sm border-border-control'
      );
    });

    it('wraps the <input> in a plain, unstyled <div> that carries no segment classes', () => {
      const el = mount();
      const wrapper = inputOf(el).parentElement!;
      expect(wrapper.tagName).toBe('DIV');
      expect(wrapper.parentElement).toBe(el);
      expect(wrapper.hasAttribute('class')).toBe(false);
    });
  });

  describe('the <input> node is stable across addon changes', () => {
    it('keeps the same <input> node when an addon is added, changed and removed', () => {
      const el = mount();
      const input = inputOf(el);
      const configure = (config: Partial<InputConfiguration>): void => {
        el.configuration = { label: 'Full name', ...config };
      };
      configure({ suffixAddon: currencyText });
      expect(inputOf(el)).toBe(input);
      configure({ prefixAddon: decorativeIcon, suffixAddon: protocolText });
      expect(inputOf(el)).toBe(input);
      configure({});
      expect(inputOf(el)).toBe(input);
    });

    it('keeps focus, the caret and the typed value when a clear button appears on the first keystroke', () => {
      const el = mount();
      const input = inputOf(el);
      input.focus();
      input.value = 'abc';
      input.setSelectionRange(2, 2);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      el.configuration = {
        label: 'Full name',
        suffixAddon: actionAddon(() => undefined),
      };
      expect(inputOf(el)).toBe(input);
      expect(document.activeElement).toBe(input);
      expect(input.value).toBe('abc');
      expect(input.selectionStart).toBe(2);
    });
  });

  describe('label/control association survives an addon', () => {
    it('keeps <label for> pointed at the <input> id with a prefix addon', () => {
      const el = mount({ prefixAddon: decorativeIcon });
      const label = el.querySelector('label')!;
      const input = inputOf(el);
      expect(label.getAttribute('for')).toBe(input.id);
      expect(input.id).not.toBe('');
    });

    it('keeps <label for> pointed at the <input> id with a suffix addon', () => {
      const el = mount({ suffixAddon: decorativeIcon });
      const label = el.querySelector('label')!;
      const input = inputOf(el);
      expect(label.getAttribute('for')).toBe(input.id);
    });

    it('keeps <label for> pointed at the <input> id with BOTH a prefix and a suffix addon', () => {
      const el = mount({ prefixAddon: decorativeIcon, suffixAddon: currencyText });
      const label = el.querySelector('label')!;
      const input = inputOf(el);
      expect(label.getAttribute('for')).toBe(input.id);
    });
  });

  describe('decorative icon addon', () => {
    it('is aria-hidden and carries no tabindex (not focusable)', () => {
      const el = mount({ prefixAddon: decorativeIcon });
      const wrapper = el.querySelector('span[aria-hidden="true"]')!;
      expect(wrapper).not.toBeNull();
      expect(wrapper.querySelector('[data-testid="fixture-icon"]')).not.toBeNull();
      expect(wrapper.hasAttribute('tabindex')).toBe(false);
    });

    it('does not add an id and does not appear in aria-describedby', () => {
      const el = mount({ prefixAddon: decorativeIcon });
      const input = inputOf(el);
      expect(input.hasAttribute('aria-describedby')).toBe(false);
    });
  });

  // `aria-describedby` composition with addons. The documented order is prefix text, hint, error,
  // suffix text (see InputAddon's doc in input.ts for why).
  describe('meaningful text addon — aria-describedby composition', () => {
    it('folds a prefix text addon id into aria-describedby (no hint, no error)', () => {
      const el = mount({ prefixAddon: currencyText });
      const input = inputOf(el);
      const span = el.querySelector('span:not([aria-hidden], [hidden])')!;
      expect(span.textContent?.trim()).toBe('USD');
      expect(span.id).toBeTruthy();
      expect(input.getAttribute('aria-describedby')).toBe(span.id);
    });

    it('composes prefix + hint + error, in that order, when all three are present', () => {
      const el = mount({
        errorMessage: 'Amount is required',
        hint: 'Enter the total in US dollars',
        invalid: true,
        prefixAddon: currencyText,
      });
      const input = inputOf(el);
      const prefix = el.querySelector('span:not([aria-hidden], [hidden])')!;
      const hint = el.querySelector('p:not([role="alert"])')!;
      const error = el.querySelector('[role="alert"]')!;
      expect(input.getAttribute('aria-describedby')).toBe(
        `${prefix.id} ${hint.id} ${descriptionIdOf(error)}`
      );
    });

    it('composes prefix + hint (no error present)', () => {
      const el = mount({ hint: 'Enter the total in US dollars', prefixAddon: currencyText });
      const input = inputOf(el);
      const prefix = el.querySelector('span:not([aria-hidden], [hidden])')!;
      const hint = el.querySelector('p:not([role="alert"])')!;
      expect(input.getAttribute('aria-describedby')).toBe(`${prefix.id} ${hint.id}`);
    });

    it('composes prefix + error (no hint present)', () => {
      const el = mount({
        errorMessage: 'Amount is required',
        invalid: true,
        prefixAddon: currencyText,
      });
      const input = inputOf(el);
      const prefix = el.querySelector('span:not([aria-hidden], [hidden])')!;
      const error = el.querySelector('[role="alert"]')!;
      expect(input.getAttribute('aria-describedby')).toBe(`${prefix.id} ${descriptionIdOf(error)}`);
    });

    it('composes prefix alone (neither hint nor error present)', () => {
      const el = mount({ prefixAddon: currencyText });
      const input = inputOf(el);
      const prefix = el.querySelector('span:not([aria-hidden], [hidden])')!;
      expect(input.getAttribute('aria-describedby')).toBe(prefix.id);
    });

    it('places a suffix text addon LAST: prefix -> hint -> error -> suffix', () => {
      const el = mount({
        errorMessage: 'Amount is required',
        hint: 'Enter the total in US dollars',
        invalid: true,
        prefixAddon: currencyText,
        suffixAddon: protocolText,
      });
      const input = inputOf(el);
      const spans = Array.from(el.querySelectorAll('span:not([aria-hidden], [hidden])'));
      expect(spans).toHaveLength(2);
      const [prefix, suffix] = spans;
      const hint = el.querySelector('p:not([role="alert"])')!;
      const error = el.querySelector('[role="alert"]')!;
      expect(input.getAttribute('aria-describedby')).toBe(
        `${prefix!.id} ${hint.id} ${descriptionIdOf(error)} ${suffix!.id}`
      );
    });
  });

  describe('interactive (action) addon', () => {
    it('is keyboard-focusable, not aria-hidden, has an accessible name, and is not nested inside <label>', () => {
      const onClick = vi.fn();
      const el = mount({ suffixAddon: actionAddon(onClick) });
      const button = el.querySelector<HTMLButtonElement>('[data-testid="fixture-clear"]')!;
      expect(button).not.toBeNull();
      expect(button.closest('[aria-hidden="true"]')).toBeNull();
      expect(button.getAttribute('aria-label')).toBe('Clear');
      expect(button.closest('label')).toBeNull();

      button.focus();
      expect(document.activeElement).toBe(button);

      button.click();
      expect(onClick).toHaveBeenCalledTimes(1);
    });

    it('does not itself gain an id / does not appear in aria-describedby', () => {
      const el = mount({ suffixAddon: actionAddon(() => {}) });
      const input = inputOf(el);
      expect(input.hasAttribute('aria-describedby')).toBe(false);
    });
  });

  describe('validity channels stay intact with an addon present', () => {
    it('toggles aria-invalid on the input and data-invalid on the host together, with a prefix addon', () => {
      const el = mount({
        errorMessage: 'Amount is required',
        invalid: true,
        prefixAddon: currencyText,
      });
      const input = inputOf(el);
      expect(input.getAttribute('aria-invalid')).toBe('true');
      expect(el.hasAttribute('data-invalid')).toBe(true);
    });

    it('drops both channels when valid, with a prefix addon', () => {
      const el = mount({ invalid: false, prefixAddon: currencyText });
      const input = inputOf(el);
      expect(input.getAttribute('aria-invalid')).toBe('false');
      expect(el.hasAttribute('data-invalid')).toBe(false);
    });
  });

  // SC 1.4.12: a text addon is a flowed-text container, so, unlike input.ts's own <input> (which
  // keeps a fixed h-10 because a native input never wraps its own value), it must use a min-h
  // floor, never a fixed h-*, so wrapped text under the spacing overrides is not clipped.
  describe('text spacing — no fixed height on a text addon', () => {
    it('uses a min-h utility (a floor), never a fixed h-* utility, on the text addon segment', () => {
      const el = mount({ prefixAddon: currencyText });
      const span = el.querySelector('span:not([aria-hidden], [hidden])')!;
      const cls = span.getAttribute('class') ?? '';
      expect(cls).toMatch(/(?:^|\s)min-h-\S+/);
      expect(cls).not.toMatch(/(?:^|\s)h-\d/);
    });
  });
});
