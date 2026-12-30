// the shared tone-to-forced-colors channel map that badge.ts and card.ts both use.
import { describe, expect, it } from 'vitest';
import { TONE_FORCED_COLORS_CLASS, type ForcedColorsTone } from './tone-forced-colors.js';

const TONES: readonly ForcedColorsTone[] = ['neutral', 'info', 'success', 'warning', 'danger'];

describe('TONE_FORCED_COLORS_CLASS', () => {
  it('defines every tone in the shared badge/card tone union', () => {
    for (const tone of TONES) {
      expect(TONE_FORCED_COLORS_CLASS[tone]).toBeTruthy();
    }
  });

  it('gives every tone a distinct combination of forced-colors classes', () => {
    const signatures = TONES.map((tone) => TONE_FORCED_COLORS_CLASS[tone]);
    expect(new Set(signatures).size).toBe(TONES.length);
  });

  it('never reaches for forced-color-adjust, so nothing opts out of the user palette', () => {
    for (const tone of TONES) {
      expect(TONE_FORCED_COLORS_CLASS[tone]).not.toContain('forced-color-adjust');
    }
  });

  it('keeps neutral as the plain, non-decorated baseline', () => {
    expect(TONE_FORCED_COLORS_CLASS.neutral).not.toContain('underline');
    expect(TONE_FORCED_COLORS_CLASS.neutral).not.toContain('font-bold');
  });

  it('gives every tone literal print: cues, distinct per tone', () => {
    const sigs = TONES.map((tone) => {
      const m = TONE_FORCED_COLORS_CLASS[tone].match(/print:\S+/g) ?? [];
      expect(m.length, `${tone} needs print: cues`).toBeGreaterThan(0);
      return m.sort().join(' ');
    });
    expect(new Set(sigs).size).toBe(TONES.length);
  });

  it('mirrors every forced-colors cue with the same print cue', () => {
    for (const tone of TONES) {
      const cls = TONE_FORCED_COLORS_CLASS[tone];
      const forced = (cls.match(/forced-colors:\S+/g) ?? []).map((c) =>
        c.replace('forced-colors:', '')
      );
      const print = (cls.match(/print:\S+/g) ?? []).map((c) => c.replace('print:', ''));
      expect(print.sort()).toEqual(forced.sort());
    }
  });

  it('never emits print-color-adjust or forced-color-adjust', () => {
    for (const tone of TONES) {
      expect(TONE_FORCED_COLORS_CLASS[tone]).not.toMatch(/print-color-adjust|forced-color-adjust/);
    }
  });
});
