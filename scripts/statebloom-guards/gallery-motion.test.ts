// scripts/lib/gallery-motion.mjs: which animations check:gallery lets run under reduced motion.
import { describe, expect, it } from 'vitest';
import { motionProblem } from '../lib/gallery-motion.mjs';

const fade = {
  properties: ['background-color', 'opacity'],
  turns: [],
  duration: 120,
  loading: false,
  size: 200,
};
const ring = {
  properties: ['transform'],
  turns: ['none', 'rotate(360deg)'],
  duration: null,
  loading: true,
  size: 48,
};

describe('motionProblem', () => {
  it.each([
    ['a fade as long as the slowest token', { ...fade, duration: 300 }],
    ['the largest loading ring', ring],
    ['a ring that turns with `rotate`', { ...ring, properties: ['rotate'], turns: [] }],
  ])('allows %s', (_name, motion) => {
    expect(motionProblem(motion)).toBeNull();
  });

  it.each([
    ['a slide', { ...fade, properties: ['opacity', 'translate'] }, 'moves (translate)'],
    ['a scale', { ...fade, properties: ['scale'] }, 'moves (scale)'],
    ['a property it does not know', { ...fade, properties: ['--x'] }, 'moves (--x)'],
    ['a slow fade', { ...fade, duration: 301 }, 'longer than 300ms'],
    ['keyframes it cannot read', { ...fade, properties: [] }, 'no readable property'],
    ['an endless pulse, loading or not', { ...ring, properties: ['opacity'] }, 'never stops'],
    [
      'a loading bar that slides without end',
      { ...ring, turns: ['translateX(-100%)', 'translateX(100%)'] },
      'never stops',
    ],
    ['a ring that also grows', { ...ring, turns: ['rotate(360deg) scale(2)'] }, 'never stops'],
    ['a turning ring that is not loading', { ...ring, loading: false }, 'does not say'],
    ['a turning page', { ...ring, size: 600 }, 'larger than 48'],
  ])('rejects %s', (_name, motion, message) => {
    expect(motionProblem(motion)).toContain(message);
  });
});
