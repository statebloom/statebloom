// Shared by the tests of `<sb-declarative-form>`.
import type { declarativeForm, DeclarativeFormElement } from './declarative-form-element.js';

type Options = Parameters<typeof declarativeForm>[0];
type Draft = NonNullable<DeclarativeFormElement['initialValues']>;

type Plain = Omit<Options, 'onDraftChange' | 'onFormCancel'>;

/** The options of `declarativeForm()`, with callbacks that receive the detail alone. */
export type FormTestOptions = { readonly [K in keyof Plain]?: Plain[K] | undefined } & {
  readonly onDraftChange?: (draft: Draft) => void;
  readonly onFormCancel?: () => void;
};

const callbacks = new WeakMap<HTMLElement, FormTestOptions>();

/** Write `options` on `el`. Resolves once they have taken effect, which is at once for an element that is
 * connected afterwards. */
export function configure(el: DeclarativeFormElement, options: FormTestOptions): Promise<void> {
  if (!callbacks.has(el)) {
    el.addEventListener('form-cancel', () => callbacks.get(el)?.onFormCancel?.());
    el.addEventListener('draft-change', (event) =>
      callbacks.get(el)?.onDraftChange?.((event as CustomEvent<Draft>).detail)
    );
  }
  callbacks.set(el, options);
  const { onDraftChange: _change, onFormCancel: _cancel, ...rest } = options;
  Object.assign(el, rest);
  return el.updateComplete;
}
