import { defineSparkline, sparkline } from '@statebloom/ui/sparkline';
import { html } from '@statebloom/view/view';
import type { GallerySection } from '../section.js';

interface Series {
  readonly color: string;
  readonly data: number[];
  readonly description: string;
  readonly title: string;
}

const SERIES: ReadonlyArray<Series> = [
  {
    color: 'var(--accent-strong)',
    data: [12, 15, 14, 19, 24, 22, 31, 36, 41, 48],
    description: 'Queued changes sent per minute rose from 12 to 48 over ten minutes.',
    title: 'Rising',
  },
  {
    color: 'var(--danger-strong)',
    data: [9, 8, 8, 6, 7, 4, 3, 3, 2, 1],
    description: 'Open bugs fell from 9 to 1 over ten days.',
    title: 'Falling',
  },
  {
    color: 'var(--info-strong)',
    data: [-4, 6, -2, 8, -6, 5, -3, 7, -5, 4],
    description: 'Daily balance swung between minus 6 and plus 8 over ten days.',
    title: 'Volatile, with negative values',
  },
  {
    color: 'var(--neutral-strong)',
    data: [5, 5, 5, 5, 5, 5],
    description: 'Response time held at 5 milliseconds for six samples.',
    title: 'Flat',
  },
  {
    color: 'var(--accent-strong)',
    data: [7],
    description: 'Not enough data to draw a line: one sample.',
    title: 'Too little data',
  },
];

export const section: GallerySection = {
  id: 'sparkline',
  title: 'Sparkline',
  group: 'Data display',
  module: '@statebloom/ui/sparkline',
  summary:
    'A tiny inline trend line scaled to its own data. Pass a `label` to expose it as an image with that name; without one the drawing is hidden from assistive technology.',
  render: () => {
    defineSparkline(); // registers <sb-sparkline>
    return html`<div class="gallery-grid">
      ${SERIES.map(
        (series) =>
          html`<div class="gallery-stack">
            <h3 class="gallery-label">${series.title}</h3>
            ${sparkline(series.data, series.color, { label: series.description })}
            <p>${series.description}</p>
          </div>`
      )}
      <div class="gallery-stack">
        <h3 class="gallery-label">As an element</h3>
        <sb-sparkline
          .configuration=${{
            color: 'var(--accent-strong)',
            data: [3, 4, 4, 6, 9, 8, 12],
            label: 'Sign-ups rose from 3 to 12 over seven days.',
          }}
        ></sb-sparkline>
        <p>Sign-ups rose from 3 to 12 over seven days.</p>
      </div>
    </div>`;
  },
};
