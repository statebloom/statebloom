// The page of `contract.browser.test.ts`: the elements, and the React and Vue applications the test
// drives through `window.contract`.
import { defineButton } from '@statebloom/ui/button';
import { defineSwitch } from '@statebloom/ui/switch';
import { type ControlAdditions, declaredElement, declareElement } from '@statebloom/view/element';
import { defineElement, html, nothing } from '@statebloom/view/view';
import { createElement, type ReactElement, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, hydrateRoot, type Root } from 'react-dom/client';
import { createApp, h, nextTick, shallowRef } from 'vue';
import { Fields, ROOTS } from './app.js';

const fieldDeclaration = declareElement({
  display: 'contents',
  props: {
    label: { type: 'string' },
    hint: { type: 'string' },
    value: { default: '', defaultProperty: 'defaultValue' },
  },
  required: ['label'],
  control: { authored: 'input', native: ['value'], rendered: 'input' },
});

/** A text field, for what no published element shows yet: typed text and `defaultValue`. */
class FieldElement extends declaredElement(fieldDeclaration) {
  static readonly formAssociated = true;

  formResetCallback(): void {
    this.resetValues();
  }

  protected override decorate(): ControlAdditions {
    return { class: 'x-control', content: this.hint && html`<small>${this.hint}</small>` };
  }

  protected override template(): unknown {
    return html`<label>${this.label} <input .value=${this.value} @input=${this.#edit} /></label
      >${this.hint === undefined ? nothing : html`<small>${this.hint}</small>`}`;
  }

  readonly #edit = (event: Event): void => {
    this.value = (event.target as HTMLInputElement).value;
  };
}

defineElement('x-field', FieldElement);
defineButton();
defineSwitch();

/** What an application shows. The host owns every node and attribute of it. */
interface View {
  readonly buttonClass: string;
  readonly icon: boolean;
  readonly note: boolean;
  readonly start: string;
  readonly text: string;
  readonly tone: string;
}

const errors: string[] = [];
const roots = new Map<string, Root>();
let renderReact: ((view: View) => void) | undefined;
const vueView = shallowRef<View>();

function reactApp(view: View): ReactElement {
  const children: ReactNode[] = [
    view.icon ? createElement('i', { key: 'icon' }, '*') : null,
    createElement(
      'button',
      { className: view.buttonClass, key: 'button', type: 'button' },
      view.text
    ),
    view.note ? createElement('small', { key: 'note' }, 'New') : null,
  ];
  return createElement(
    'form',
    null,
    createElement('sb-button', { tone: view.tone }, children),
    createElement('x-field', { defaultValue: view.start, label: 'City' }),
    createElement('sb-switch', {
      defaultChecked: view.start !== '',
      label: 'Alerts',
      name: 'alerts',
    })
  );
}

const vueApp = () => {
  const view = vueView.value!;
  return h('form', [
    h('sb-button', { tone: view.tone }, [
      view.icon ? h('i', '*') : null,
      h('button', { class: view.buttonClass, type: 'button' }, view.text),
      view.note ? h('small', 'New') : null,
    ]),
    h('x-field', { '.defaultValue': view.start, label: 'City' }),
    h('sb-switch', { '.defaultChecked': view.start !== '', label: 'Alerts', name: 'alerts' }),
  ]);
};

const contract = {
  errors,
  async mount(host: 'react' | 'vue', view: View): Promise<void> {
    const container = document.createElement('main');
    document.body.append(container);
    if (host === 'react') {
      const root = createRoot(container, {
        onUncaughtError: (error) => errors.push(String(error)),
      });
      renderReact = (next) => flushSync(() => root.render(reactApp(next)));
      renderReact(view);
      return;
    }
    vueView.value = view;
    const app = createApp({ render: vueApp });
    app.config.errorHandler = (error) => errors.push(String(error));
    app.mount(container);
  },
  async update(host: 'react' | 'vue', view: View): Promise<void> {
    if (host === 'react') renderReact!(view);
    else {
      vueView.value = view;
      await nextTick();
    }
    // The elements answer in microtasks and mutation observers, which end with this task.
    const { promise, resolve } = Promise.withResolvers<void>();
    setTimeout(resolve, 0);
    await promise;
  },
  hydrate(name: (typeof ROOTS)[number]): void {
    roots.set(
      name,
      hydrateRoot(document.getElementById(name)!, createElement(Fields, { name }), {
        onCaughtError: (error) => errors.push(String(error)),
        onRecoverableError: (error) => errors.push(String(error)),
        onUncaughtError: (error) => errors.push(String(error)),
      })
    );
  },
};

declare global {
  interface Window {
    contract: typeof contract;
  }
}
window.contract = contract;
