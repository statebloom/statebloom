// The HMR gate must not report `swapped` after an edit to a prop's default or attribute name: the
// per-definition prop maps are resolved once from the original options.
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, freshTag, mountElement } from '@statebloom/testing';
import { html } from 'lit-html';
import { defineView } from './define-view.js';
import {
  applyDefineViewHmrUpdate,
  installDefineViewHmr,
  uninstallDefineViewHmr,
} from './define-view-hmr.js';

afterEach(() => {
  cleanup();
  uninstallDefineViewHmr();
});

const template = (_state: object, { caption }: { caption: () => string }) =>
  html`<p>${caption()}</p>`;

describe('HMR after editing a prop declaration without renaming the prop', () => {
  it('a changed default forces a reload', () => {
    installDefineViewHmr();
    const tag = freshTag('sb-zz-hmr-default');
    defineView({ tag, props: { caption: 'Draft' }, state: () => ({}), template });
    const result = applyDefineViewHmrUpdate(tag, {
      tag,
      props: { caption: 'Published' },
      state: () => ({}),
      template,
    });
    expect(result.kind).toBe('reload');
  });

  it('a changed attribute name forces a reload', () => {
    installDefineViewHmr();
    const tag = freshTag('sb-zz-hmr-attr');
    defineView({
      tag,
      props: { caption: { default: '', attribute: 'old-caption' } },
      state: () => ({}),
      template,
    });
    const result = applyDefineViewHmrUpdate(tag, {
      tag,
      props: { caption: { default: '', attribute: 'new-caption' } },
      state: () => ({}),
      template,
    });
    expect(result.kind).toBe('reload');
  });

  it('re-spelling a bare default as a declaration still swaps', () => {
    installDefineViewHmr();
    const tag = freshTag('sb-zz-hmr-same');
    defineView({ tag, props: { caption: 'Draft' }, state: () => ({}), template });
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });
    const result = applyDefineViewHmrUpdate(tag, {
      tag,
      props: { caption: { default: 'Draft' } },
      state: () => ({}),
      template,
    });
    expect(result.kind).toBe('swapped');
  });
});
