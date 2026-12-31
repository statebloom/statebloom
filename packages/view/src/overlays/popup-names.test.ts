// The role and accessible name of menu and popover content, as the engine-side accessibility
// queries of `page.getByRole` compute them.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { html } from 'lit-html';
import { render } from '../render.js';
import { defineContextMenu } from './context-menu.js';
import { defineMenu } from './menu.js';
import { defineMenubar } from './menubar.js';
import { definePopover } from './popover.js';

beforeAll(() => {
  defineContextMenu();
  defineMenu();
  defineMenubar();
  definePopover();
});

afterEach(() => {
  document.body.replaceChildren();
});

function mount(markup: string): (selector: string) => HTMLElement {
  document.body.innerHTML = markup;
  return (selector) => document.querySelector<HTMLElement>(selector)!;
}

const named = (role: 'dialog' | 'menu' | 'menuitem', name: string): Element | null =>
  page.getByRole(role, { exact: true, name }).query();

describe('menu names', () => {
  it('names a menu after its trigger', () => {
    const $ = mount(
      '<sb-menu><button data-menu-trigger>Actions</button><div data-menu-content><button data-menu-item>Rename</button></div></sb-menu>'
    );
    $('button').click();
    expect(named('menu', 'Actions')).toBe($('[data-menu-content]'));
  });

  it.each([
    ['aria-label="Invoice 7"', 'Invoice 7'],
    ['aria-labelledby="number"', 'Number 7'],
  ])('names a context menu after the %s of its trigger', (attribute, name) => {
    const $ = mount(
      `<sb-context-menu><div id="row" data-context-menu-trigger ${attribute}><b id="number">Number 7</b> due in May</div><div data-context-menu-content><button data-context-menu-item>Rename</button></div></sb-context-menu>`
    );
    $('#row').dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }));
    expect(named('menu', name)).toBe($('[data-context-menu-content]'));
  });

  it('does not name a context menu after the text of its trigger area', () => {
    const $ = mount(
      '<sb-context-menu><div data-context-menu-trigger>A whole card of text</div><div data-context-menu-content><button data-context-menu-item>Rename</button></div></sb-context-menu>'
    );
    const content = $('[data-context-menu-content]');
    expect(content.hasAttribute('aria-label')).toBe(false);
    expect(content.hasAttribute('aria-labelledby')).toBe(false);
  });

  it('names a menu after a trigger that is itself named by aria-labelledby', () => {
    const $ = mount(
      '<span id="name">Row actions</span><sb-menu><button data-menu-trigger aria-labelledby="name">…</button><div data-menu-content><button data-menu-item>Rename</button></div></sb-menu>'
    );
    $('button').click();
    expect(named('menu', 'Row actions')).toBe($('[data-menu-content]'));
  });

  it.each([
    ['aria-label="File actions"', 'File actions'],
    ['aria-labelledby="heading"', 'Heading'],
    ['title="From title"', 'From title'],
  ])('keeps an authored %s', (attribute, name) => {
    const $ = mount(
      `<p id="heading">Heading</p><sb-menu><button data-menu-trigger>Actions</button><div data-menu-content ${attribute}><button data-menu-item>Rename</button></div></sb-menu>`
    );
    $('button').click();
    expect(named('menu', name)).toBe($('[data-menu-content]'));
  });

  it('gives way to an aria-label the author sets after connect', () => {
    const $ = mount(
      '<sb-menu><button data-menu-trigger>Actions</button><div data-menu-content><button data-menu-item>Rename</button></div></sb-menu>'
    );
    $('[data-menu-content]').setAttribute('aria-label', 'Later');
    $('button').click();
    expect(named('menu', 'Later')).toBe($('[data-menu-content]'));
  });

  it('names each menubar level after the text of the item that owns it, as it is on open', () => {
    const template = (file: string) =>
      html`<sb-menubar aria-label="App">
        <button data-menubar-item>${file}</button>
        <div data-menu-content>
          <button data-menu-item>Open recent</button>
          <div data-menu-content><button data-menu-item>a.txt</button></div>
        </div>
      </sb-menubar>`;
    render(template('File'), document.body);
    render(template('Datei'), document.body);
    const top = document.querySelector<HTMLElement>('[data-menubar-item]')!;
    top.click();
    const menu = document.querySelector('[data-menu-content]')!;
    expect(named('menu', 'Datei')).toBe(menu);
    const recent = document.querySelector<HTMLElement>('[data-menu-item]')!;
    recent.click();
    expect(named('menu', 'Open recent')).toBe(menu.querySelector('[data-menu-content]'));
    // With both levels open, the owners are still named by their own text alone.
    expect(named('menuitem', 'Datei')).toBe(top);
    expect(named('menuitem', 'Open recent')).toBe(recent);
    render(html``, document.body);
  });

  it('names a menubar level after the aria-labelledby of its owner', () => {
    const $ = mount(
      '<span id="name">Edit menu</span><sb-menubar aria-label="App"><button data-menubar-item aria-labelledby="name"><svg></svg></button><div data-menu-content><button data-menu-item>Cut</button></div></sb-menubar>'
    );
    $('[data-menubar-item]').click();
    expect(named('menu', 'Edit menu')).toBe($('[data-menu-content]'));
  });
});

describe('popover role', () => {
  it('makes content without a role a dialog named after its trigger', async () => {
    const $ = mount(
      '<sb-popover><button data-popover-trigger>Share</button><div data-popover-content>Text</div></sb-popover>'
    );
    expect($('button').getAttribute('aria-haspopup')).toBe('dialog');
    $('button').click();
    await expect.poll(() => named('dialog', 'Share')).toBe($('[data-popover-content]'));
  });

  it.each([
    ['listbox', 'listbox'],
    ['alertdialog', 'dialog'],
    ['region', null],
  ])('keeps an authored role=%s and sets aria-haspopup to %s', (role, haspopup) => {
    const $ = mount(
      `<sb-popover><button data-popover-trigger>Share</button><div data-popover-content role="${role}" aria-label="Mine">Text</div></sb-popover>`
    );
    expect($('[data-popover-content]').getAttribute('role')).toBe(role);
    expect($('[data-popover-content]').hasAttribute('aria-labelledby')).toBe(false);
    expect($('button').getAttribute('aria-haspopup')).toBe(haspopup);
  });
});
