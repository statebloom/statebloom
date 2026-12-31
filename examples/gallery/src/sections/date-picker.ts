import { datePicker, type DateRange, defineDatePicker } from '@statebloom/ui/date-picker';
import { html, ref, signal, type TemplateResult } from '@statebloom/view';
import { live } from '../live.js';
import type { GallerySection } from '../section.js';

const MIN = '2026-01-01';
const MAX = '2026-12-31';

type Options = Parameters<typeof datePicker>[0];

// The element renders its own trigger button, so the overlay marker the browser check looks for goes
// onto it once it is there.
const markTrigger = (demo?: Element): void => {
  queueMicrotask(() =>
    demo?.querySelector('[data-date-picker-trigger]')?.setAttribute('data-gallery-open', '')
  );
};

function single(title: string, options: Options): TemplateResult {
  const value = signal('');
  return html`<div class="sb-stack sb:w-full sb:max-w-sm" ${ref(markTrigger)}>
    <h3 class="sb-heading sb:text-sm sb:text-text-muted">${title}</h3>
    ${live(() =>
      datePicker({ ...options, onChange: (next) => value.set(next as string), value: value() })
    )}
    ${live(() => html`<p>Selected: ${value() === '' ? 'none' : value()}</p>`)}
  </div>`;
}

function range(title: string, options: Options): TemplateResult {
  const value = signal<DateRange>(['', '']);
  return html`<div class="sb-stack sb:w-full sb:max-w-sm" ${ref(markTrigger)}>
    <h3 class="sb-heading sb:text-sm sb:text-text-muted">${title}</h3>
    ${live(() =>
      datePicker({
        ...options,
        mode: 'range',
        onChange: (next) => value.set(next as DateRange),
        value: value(),
      })
    )}
    ${live(() => {
      const [start, end] = value();
      return html`<p>Selected: ${start === '' ? 'none' : `${start} to ${end}`}</p>`;
    })}
  </div>`;
}

export const section: GallerySection = {
  id: 'date-picker',
  title: 'Date picker',
  group: 'Forms',
  module: '@statebloom/ui/date-picker',
  summary:
    'A calendar picker for one date or a range, in the calendar of the locale, with optional typed entry in the YYYY-MM-DD format and minimum and maximum dates.',
  keys: [
    { keys: 'Arrow Down, Enter or Space (on the trigger)', action: 'Open the calendar.' },
    {
      keys: 'Alt+Arrow Down (in the text field)',
      action: 'Open the calendar from the typed-entry field.',
    },
    { keys: 'Enter (in the text field)', action: 'Commit the typed YYYY-MM-DD date.' },
    {
      keys: 'Arrow Left / Arrow Right',
      action: 'Move to the previous or next day. Swapped in right-to-left.',
    },
    { keys: 'Arrow Up / Arrow Down', action: 'Move to the previous or next week.' },
    { keys: 'Home / End', action: 'Move to the first or last day of the week.' },
    { keys: 'Page Up / Page Down', action: 'Move to the previous or next month.' },
    {
      keys: 'Ctrl+Page Up / Ctrl+Page Down',
      action: 'Move to the previous or next year; Shift works too.',
    },
    {
      keys: 'Enter or Space (on a day)',
      action: 'Choose the day, commit it and close the calendar.',
    },
    {
      keys: 'Escape',
      action: 'Close the calendar without choosing and return focus to the trigger.',
    },
  ],
  render: () => {
    defineDatePicker(); // registers <sb-date-picker>
    return html`<div class="sb-grid">
      ${single('Single date', { label: 'Start date' })}
      ${single('Single date, 2026 only', { label: 'Delivery date', min: MIN, max: MAX })}
      ${single('Single date with typed entry', {
        label: 'Due date',
        min: MIN,
        max: MAX,
        textEntry: true,
      })}
      ${single('Single date in the Persian calendar', {
        label: 'Persian date',
        locale: 'en-US-u-ca-persian',
      })}
      ${range('Date range', { label: 'Report period' })}
      ${range('Date range with typed entry, 2026 only', {
        label: 'Booking dates',
        min: MIN,
        max: MAX,
        textEntry: true,
      })}
    </div>`;
  },
};
