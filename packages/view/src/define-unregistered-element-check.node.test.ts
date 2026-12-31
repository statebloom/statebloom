// @vitest-environment happy-dom
// Node only: a browser does not let a test delete `document`.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_TAG_PREFIX, setTagPrefix } from './define-element.js';
import {
  installUnregisteredElementCheck,
  resetUnregisteredElementCheckState,
} from './define-unregistered-element-check.js';

const uninstalls: Array<() => void> = [];

let warns: string[];
beforeEach(() => {
  warns = [];
  resetUnregisteredElementCheckState();
  document.body.innerHTML = '';
});
afterEach(() => {
  for (const uninstall of uninstalls.splice(0)) uninstall();
  resetUnregisteredElementCheckState();
  setTagPrefix(DEFAULT_TAG_PREFIX);
  document.body.innerHTML = '';
});

const warn = (message: string): void => {
  warns.push(message);
};

describe('installUnregisteredElementCheck', () => {
  it('no-ops (does not throw) in a non-DOM host', () => {
    const savedDocument = globalThis.document;
    // Simulate SSR: remove `document` entirely for the duration of the call.
    delete (globalThis as { document?: unknown }).document;
    try {
      expect(() => installUnregisteredElementCheck({ warn })()).not.toThrow();
    } finally {
      (globalThis as { document?: unknown }).document = savedDocument;
    }
  });
});
