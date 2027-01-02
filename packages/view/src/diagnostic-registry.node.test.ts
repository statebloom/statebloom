// @vitest-environment node
// Node only: reads the source files through `node:fs`.
//
// Contract test for the diagnostic registry: codes and anchors are public, so they are unique and
// frozen, and every dev check that reports through `emitDiagnostic` takes its code from the registry.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DefineViewFlushLoopError, MountHostFlushLoopError } from './define-view-errors.js';
import * as registry from './diagnostic-registry.js';
import {
  DEFINE_VIEW_FLUSH_LOOP,
  DIAGNOSTICS,
  DIAGNOSTICS_PAGE_URL,
  findDiagnostic,
  LATENCY_BUDGET_EXCEEDED,
  MOUNT_HOST_FLUSH_LOOP,
  REACTIVE_CYCLE,
} from './diagnostic-registry.js';
import { LatencyBudgetError } from './latency-budget.js';
import { ReactiveCycleError } from './signals.js';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../../..');

/**
 * Lint rules of `@statebloom/lint-preset` that have no code: they advise, and no check of the runtime
 * reports what they find. The id of every other rule is the anchor of its diagnostic.
 */
const ADVISORY_LINT_RULES: readonly string[] = [
  'bare-custom-element-define',
  'click-on-non-interactive',
  'custom-element-registration',
];

// Every code ever released, with its anchor. A code is never renumbered, reused or
// removed and an anchor is never renamed, so an entry here only ever gains neighbours. Adding a
// diagnostic means registering it and appending it here; nothing else edits this table.
const FROZEN: Readonly<Record<string, string>> = {
  SB101: 'unregistered-custom-element',
  SB102: 'custom-element-registration-safety',
  SB103: 'duplicate-runtime-copies',
  SB104: 'mount-host-flush-loop',
  SB105: 'define-view-flush-loop',
  SB106: 'mount-host-compose',
  SB107: 'render-error-contained',
  SB201: 'bare-signal-read',
  SB202: 'inert-key-attribute',
  SB203: 'top-level-signal-read',
  SB204: 'signal-polling',
  SB205: 'reactive-cycle',
  SB206: 'cleanup-outside-scope',
  SB207: 'style-properties-position',
  SB208: 'script-url-refused',
  SB209: 'script-binding-refused',
  SB210: 'event-handler-attribute',
  SB211: 'unmarked-markup-binding',
  SB212: 'unmarked-script-address',
  SB213: 'unsafe-directive-import',
  SB214: 'renders-between-frames',
  SB301: 'callback-prop-intercepted',
  SB302: 'invalid-attribute-value',
  SB303: 'undeclared-event',
  SB304: 'duplicate-attribute-name',
  SB305: 'input-in-two-channels',
  SB306: 'reserved-content-input',
  SB307: 'empty-event-name',
  SB308: 'invalid-css-state-name',
  SB309: 'missing-required-option',
  SB310: 'unusable-children',
  SB311: 'option-of-authored-control',
  SB312: 'form-associated-option',
  SB313: 'captured-children-changed',
  SB401: 'virtual-list-row-identity',
  SB402: 'unregistered-icon',
  SB403: 'hand-built-overlay',
  SB404: 'nested-menu',
  SB405: 'unnamed-control',
  SB406: 'control-role-conflict',
  SB407: 'untranslated-text',
  SB408: 'too-many-cells',
  SB409: 'selection-column-setup',
  SB410: 'row-height-length',
  SB411: 'row-growth-setup',
  SB412: 'form-without-novalidate',
  SB413: 'pinned-column-order',
  SB414: 'shortcut-setup',
  SB415: 'missing-stylesheet',
  SB416: 'reorder-column-setup',
  SB501: 'store-data-any-cast',
  SB601: 'latency-budget-exceeded',
};

// Codes that were removed before the first release, each with its anchor. A new diagnostic takes neither.
const RETIRED: Readonly<Record<string, string>> = {
  SB215: 'effect-outlives-element',
};

describe('diagnostic registry', () => {
  it('gives every diagnostic a unique SB code and anchor', () => {
    for (const key of ['code', 'anchor'] as const) {
      const values = DIAGNOSTICS.map((entry) => entry[key]);
      expect(new Set(values).size, `duplicate ${key}`).toBe(values.length);
    }
    for (const entry of DIAGNOSTICS) {
      expect(entry.code).toMatch(/^SB[1-6]\d{2}$/);
      expect(entry.anchor).toMatch(/^[a-z]+(?:-[a-z]+)*$/);
      expect(entry.url).toBe(`${DIAGNOSTICS_PAGE_URL}#${entry.anchor}`);
      expect(entry.rewrite.length).toBeGreaterThan(0);
      expect(entry.sources.length).toBeGreaterThan(0);
    }
  });

  it('never changes or drops a released code or anchor', () => {
    const current = Object.fromEntries(DIAGNOSTICS.map((entry) => [entry.code, entry.anchor]));
    expect(current).toMatchObject(FROZEN);
    expect(Object.keys(current).sort()).toEqual(Object.keys(FROZEN).sort());
  });

  it('never uses a retired code or anchor again', () => {
    const anchors = Object.values(RETIRED);
    expect(
      DIAGNOSTICS.filter(({ code, anchor }) => code in RETIRED || anchors.includes(anchor))
    ).toEqual([]);
  });

  it('names each constant after its anchor and only source files that exist', () => {
    const constants = new Map<unknown, string>(
      Object.entries(registry).map(([constant, value]) => [value, constant])
    );
    for (const entry of DIAGNOSTICS) {
      expect(constants.get(entry)).toBe(entry.anchor.toUpperCase().replaceAll('-', '_'));
      for (const source of entry.sources) {
        expect(existsSync(join(repoRoot, source)), source).toBe(true);
      }
    }
  });

  it('gives every lint rule a diagnostic or lists it as advisory', () => {
    const rules = join(repoRoot, 'packages/lint-preset/rules');
    const ids = readdirSync(rules).map((file) => {
      const id = /^id: (.+)$/m.exec(readFileSync(join(rules, file), 'utf8'))?.[1] ?? file;
      // The `.tsx` twin of a rule finds the same mistake in a `.tsx` file.
      return id.replace(/-tsx$/, '');
    });
    const anchors = new Set(DIAGNOSTICS.map((entry) => entry.anchor));
    expect(ids.filter((id) => !anchors.has(id) && !ADVISORY_LINT_RULES.includes(id))).toEqual([]);
    expect(ADVISORY_LINT_RULES.filter((id) => !ids.includes(id) || anchors.has(id))).toEqual([]);
  });

  it('takes the code of every emitDiagnostic call from the registry', () => {
    const emitters = readdirSync(here)
      .filter((file) => file.endsWith('.ts') && !/\.test(\.support)?\.ts$/.test(file))
      .filter((file) => file !== 'diagnostics.ts')
      .filter((file) => readFileSync(join(here, file), 'utf8').includes('emitDiagnostic('));
    expect(emitters.length).toBeGreaterThan(0);
    for (const file of emitters) {
      const text = readFileSync(join(here, file), 'utf8');
      expect(text, `${file} must import its entry from ./diagnostic-registry.js`).toContain(
        './diagnostic-registry.js'
      );
      expect(text, `${file} must not hand-write a diagnostic code`).not.toMatch(/code:\s*['"`]/);
    }
  });

  it('gives the always-on runtime errors their registry code and docs link', () => {
    const report = { budgetMs: 1, durationMs: 2, name: 'x', withinBudget: false };
    const cases = [
      [new ReactiveCycleError('boom'), REACTIVE_CYCLE],
      [new MountHostFlushLoopError('boom'), MOUNT_HOST_FLUSH_LOOP],
      [new DefineViewFlushLoopError('boom'), DEFINE_VIEW_FLUSH_LOOP],
      [new LatencyBudgetError(report), LATENCY_BUDGET_EXCEEDED],
    ] as const;
    for (const [error, entry] of cases) {
      expect(error.message).toContain(`[${entry.code}]`);
      expect(error.message).toContain(entry.url);
    }
  });

  it('finds an entry by code, anchor or constant, ignoring case', () => {
    const entry = findDiagnostic('SB201');
    expect(entry?.anchor).toBe('bare-signal-read');
    expect(findDiagnostic('sb201')).toBe(entry);
    expect(findDiagnostic('bare-signal-read')).toBe(entry);
    expect(findDiagnostic('bare_signal_read')).toBe(entry);
    expect(findDiagnostic('SB999')).toBeUndefined();
  });
});
