// The framework samples of the docs (src/samples/), each mounted by its framework: what the "Coming
// from" pages say about `defaultValue`, `value`, events and `defer-hydration` holds for the code
// they print.
import '@angular/compiler';
// As an adopter's page has it. Without it SB415 lands in whichever test is running when the check looks.
import '@statebloom/ui/styles.css';
import { createComponent as createAngularComponent } from '@angular/core';
import { provideZonelessChangeDetection, type Type } from '@angular/core';
import { createApplication } from '@angular/platform-browser';
import {
  defineAppShell,
  defineAvatar,
  defineBadge,
  defineBreadcrumb,
  defineButton,
  defineCallout,
  defineCard,
  defineCheckbox,
  defineCheckboxGroup,
  defineConflictNotice,
  defineDataList,
  defineDatePicker,
  defineEmptyState,
  defineErrorState,
  defineInput,
  defineFileInput,
  defineOtpInput,
  defineItem,
  defineNumberInput,
  definePagination,
  defineProgress,
  defineRejectNotice,
  defineSideNav,
  defineSkeleton,
  defineSlider,
  defineSparkline,
  defineSpinner,
  defineSwitch,
  defineSyncStatus,
  defineTabs,
  defineTextarea,
} from '@statebloom/ui';
import { defineDeclarativeForm } from '@statebloom/ui/forms';
import { defineCombobox, defineCommand, defineDialog } from '@statebloom/view/overlays';
import { defineReorderList } from '@statebloom/view/reorder-list';
import { defineTable } from '@statebloom/view/table';
import { defineVirtualList } from '@statebloom/view/virtual-list';
import { h, render as renderPreact } from 'preact';
import { act as actPreact } from 'preact/test-utils';
import { act, createElement, type FunctionComponent } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { createComponent as createSolidComponent, render as renderSolid } from 'solid-js/web';
import { mount as mountSvelte, unmount as unmountSvelte } from 'svelte';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from 'vue';
import uiReadme from '../../../packages/ui/README.md?raw';
import * as angular from './samples/angular.js';
import * as preact from './samples/preact.js';
import EmailFieldSvelte from './samples/EmailField.svelte';
import EmailFieldVue from './samples/EmailField.vue';
import ProfileFormSvelte from './samples/ProfileForm.svelte';
import ProfileFormVue from './samples/ProfileForm.vue';
import * as componentSamples from './samples/react-components.js';
import * as react from './samples/react.js';
import reactSource from './samples/react.tsx?raw';
import * as solid from './samples/solid.js';

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);

beforeAll(() => {
  for (const define of [
    defineAppShell,
    defineAvatar,
    defineBadge,
    defineBreadcrumb,
    defineButton,
    defineCallout,
    defineCard,
    defineCheckbox,
    defineCheckboxGroup,
    defineCombobox,
    defineCommand,
    defineConflictNotice,
    defineDataList,
    defineDatePicker,
    defineDeclarativeForm,
    defineEmptyState,
    defineErrorState,
    defineInput,
    defineFileInput,
    defineOtpInput,
    defineItem,
    defineNumberInput,
    defineDialog,
    definePagination,
    defineProgress,
    defineRejectNotice,
    defineReorderList,
    defineSideNav,
    defineSkeleton,
    defineSlider,
    defineSparkline,
    defineSpinner,
    defineSwitch,
    defineSyncStatus,
    defineTable,
    defineTabs,
    defineTextarea,
    defineVirtualList,
  ]) {
    define();
  }
});

/** What the console got during the test: a framework's warning, or a diagnostic of an element. */
const reported: unknown[] = [];

beforeEach(() => {
  for (const method of ['warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((...args) => void reported.push(args));
  }
});

afterEach(() => {
  expect(reported.splice(0)).toEqual([]);
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function appendDiv(): HTMLDivElement {
  const div = document.createElement('div');
  document.body.append(div);
  return div;
}

interface Props {
  readonly save: (name: string) => void;
  readonly user: { readonly name: string };
}
type Unmount = () => unknown;
interface Host {
  /** Absent for a host whose sample has no hydration block. */
  email?(container: HTMLElement): Promise<Unmount>;
  form(container: HTMLElement, props: Props): Promise<Unmount>;
  readonly name: string;
}

async function mountReact(container: HTMLElement, node: React.ReactNode): Promise<Unmount> {
  const root = createRoot(container);
  await act(async () => root.render(node));
  return () => act(async () => root.unmount());
}

async function mountAngular<T>(
  container: HTMLElement,
  component: Type<T>,
  inputs: object = {}
): Promise<Unmount> {
  const app = await createApplication({ providers: [provideZonelessChangeDetection()] });
  const hostElement = document.createElement('div');
  container.append(hostElement);
  const ref = createAngularComponent(component, {
    environmentInjector: app.injector,
    hostElement,
  });
  for (const [name, value] of Object.entries(inputs)) ref.setInput(name, value);
  app.attachView(ref.hostView);
  // As `bootstrapApplication` does, in the task that creates the elements.
  app.tick();
  return () => app.destroy();
}

const hosts: readonly Host[] = [
  {
    name: 'React',
    form: (container, props) => mountReact(container, createElement(react.ProfileForm, props)),
    email: (container) => mountReact(container, createElement(react.EmailField)),
  },
  {
    name: 'Vue',
    async form(container, props) {
      const app = createApp(ProfileFormVue, { ...props });
      app.mount(container);
      return () => app.unmount();
    },
    async email(container) {
      const app = createApp(EmailFieldVue);
      app.mount(container);
      return () => app.unmount();
    },
  },
  {
    name: 'Svelte',
    async form(container, props) {
      const component = mountSvelte(ProfileFormSvelte, { target: container, props: { ...props } });
      return () => unmountSvelte(component);
    },
    async email(container) {
      const component = mountSvelte(EmailFieldSvelte, { target: container });
      return () => unmountSvelte(component);
    },
  },
  {
    name: 'Solid',
    async form(container, props) {
      return renderSolid(() => createSolidComponent(solid.ProfileForm, props), container);
    },
    async email(container) {
      return renderSolid(() => createSolidComponent(solid.EmailField, {}), container);
    },
  },
  {
    name: 'Angular',
    form: (container, props) => mountAngular(container, angular.ProfileForm, props),
    email: (container) => mountAngular(container, angular.EmailField),
  },
  {
    name: 'Preact',
    async form(container, props) {
      await actPreact(() => renderPreact(h(preact.ProfileForm, props), container));
      return () => renderPreact(null, container);
    },
  },
];

/** What the browser does when the user types into `input` and leaves it. */
function type(input: HTMLInputElement, text: string): void {
  input.value = text;
  input.dispatchEvent(new InputEvent('input', { bubbles: true }));
}

describe.each(hosts)('the $name samples', (host) => {
  it('starts from `defaultValue`, follows `value` and hears the events', async () => {
    const save = vi.fn();
    const container = appendDiv();
    const unmount = await host.form(container, { user: { name: 'Maya' }, save });
    const step = (run: () => unknown): Promise<void> =>
      act(async () => {
        run();
        await settle();
      });
    await step(() => {});
    const [name, search] = [...container.querySelectorAll<HTMLInputElement>('sb-input input')];
    expect([name!.value, search!.value]).toEqual(['Maya', '']);

    await step(() => {
      type(name!, 'Noor');
      name!.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(save.mock.calls).toEqual([['Noor']]);

    await step(() => type(search!, 'oslo'));
    await step(() =>
      [...container.querySelectorAll('button')]
        .find((button) => button.textContent?.trim() === 'Clear')!
        .click()
    );
    expect(search!.value).toBe('');

    await step(() =>
      container.querySelector<HTMLButtonElement>('sb-pagination [aria-label*="2"]')!.click()
    );
    expect(container.querySelector('output')!.textContent).toBe('Page 2');
    // The host has rendered again, and the typed text is still there.
    expect(name!.value).toBe('Noor');
    await step(() => container.querySelector('form')!.reset());
    expect(name!.value).toBe('Maya');
    await unmount();
  });

  it.skipIf(!host.email)('turns the field on once the host has mounted', async () => {
    const container = appendDiv();
    const unmount = await host.email!(container);
    await act(settle);
    const field = container.querySelector('sb-input')!;
    expect(field.hasAttribute('defer-hydration')).toBe(false);
    expect(field.querySelector('input')!.className).not.toBe('');
    await unmount();
  });
});

describe('server-rendered React', () => {
  it('leaves the field alone until it has hydrated, and keeps what was typed', async () => {
    const container = appendDiv();
    container.innerHTML = renderToString(createElement(react.EmailField));
    const input = container.querySelector('input')!;
    expect(input.className).toBe('');
    input.value = 'maya@example.com';
    const errors: unknown[] = [];
    await act(async () => {
      hydrateRoot(container, createElement(react.EmailField), {
        onRecoverableError: (error) => errors.push(error),
      });
    });
    await act(settle);
    expect(errors).toEqual([]);
    expect(container.querySelector('input')).toBe(input);
    expect(input.value).toBe('maya@example.com');
    expect(input.className).not.toBe('');
  });

  it('is the sample the `@statebloom/ui` README prints', () => {
    const block = /docgen-example:start hydration\n([\s\S]*?)\n\/\/ docgen-example:end/.exec(
      reactSource
    )![1]!;
    expect(uiReadme).toContain(`\`\`\`tsx\n${block}\n\`\`\``);
  });
});

describe('the React samples of the component pages', () => {
  it('mount with nothing reported, and a change reaches the application', async () => {
    const container = appendDiv();
    // Every export but `told` is a sample.
    const samples = Object.entries(componentSamples).flatMap(([name, value]) =>
      typeof value === 'function' ? [[name, value as FunctionComponent] as const] : []
    );
    const unmount = await mountReact(
      container,
      samples.map(([name, sample]) =>
        createElement('section', { key: name, id: name }, createElement(sample))
      )
    );
    await act(settle);
    for (const [name] of samples) {
      const element = container.querySelector(`#${name} > :first-child`)!;
      expect(element.matches(':defined'), `${name}: <${element.localName}>`).toBe(true);
    }
    await act(async () => {
      container.querySelector<HTMLElement>('#Switch [role="switch"]')!.click();
      await settle();
    });
    expect(componentSamples.told.at(-1)).toBe(false);
    await unmount();
  });
});
