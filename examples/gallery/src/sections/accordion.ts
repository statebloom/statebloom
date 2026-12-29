import {
  accordionClass,
  accordionHeadingClass,
  accordionItemClass,
  accordionPanelClass,
  accordionTriggerClass,
} from '@statebloom/ui/accordion';
import { html, type TemplateResult } from '@statebloom/view';
import { defineAccordion } from '@statebloom/view/primitives';
import type { GallerySection } from '../section.js';

interface Entry {
  readonly body: string;
  readonly disabled?: boolean;
  readonly label: string;
  readonly value: string;
}

const ENTRIES: ReadonlyArray<Entry> = [
  {
    value: 'shipping',
    label: 'Shipping',
    body: 'Orders placed before noon ship the same day. Delivery takes two to four working days.',
  },
  {
    value: 'returns',
    label: 'Returns',
    body: 'Unused items can be returned within 30 days. The return label is in your account.',
  },
  {
    value: 'payment',
    label: 'Payment',
    body: 'We accept cards and bank transfers. Invoices are sent by email.',
  },
];

const DISABLED_ENTRY: Entry = {
  value: 'warranty',
  label: 'Warranty',
  body: 'Warranty claims are handled by the manufacturer.',
  disabled: true,
};

/** One `<sb-accordion-item>`: the consumer wraps the trigger in a heading (an `<h4>` here, below
 * the demo's `<h3>` labels). */
function item(entry: Entry, open: boolean): TemplateResult {
  return html`<sb-accordion-item
    class=${accordionItemClass()}
    value=${entry.value}
    ?disabled=${entry.disabled === true}
  >
    <h4 class=${accordionHeadingClass()}>
      <sb-accordion-trigger class=${accordionTriggerClass()}>${entry.label}</sb-accordion-trigger>
    </h4>
    <sb-accordion-panel class=${accordionPanelClass()} ?hidden=${!open}
      >${entry.body}</sb-accordion-panel
    >
  </sb-accordion-item>`;
}

/** `open` names what the Root's `value` names: the other panels are `hidden` until it says otherwise. */
const items = (entries: readonly Entry[], open: readonly string[] = []): TemplateResult[] =>
  entries.map((entry) => item(entry, open.includes(entry.value)));

export const section: GallerySection = {
  id: 'accordion',
  title: 'Accordion',
  group: 'Layout',
  module: '@statebloom/ui/accordion',
  summary:
    'Class strings for the headless sb-accordion: a bordered list of sections, each opened and closed by a full-width heading row.',
  keys: [
    { keys: 'Enter or Space', action: 'Open or close the focused section.' },
    {
      keys: 'Arrow Down / Arrow Up',
      action: 'Move focus to the next or previous heading, wrapping at the ends.',
    },
    { keys: 'Home / End', action: 'Move focus to the first or last heading.' },
    { keys: 'Tab / Shift+Tab', action: 'Move between headings; each one is a tab stop.' },
  ],
  render: () => {
    // Registers <sb-accordion>, <sb-accordion-item>, <sb-accordion-trigger>, <sb-accordion-panel>.
    defineAccordion();
    return html`<div class="sb-grid">
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Single (one item always open)</h3>
        <sb-accordion class=${accordionClass()} type="single" value="shipping">
          ${items(ENTRIES, ['shipping'])}
        </sb-accordion>
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Single, collapsible</h3>
        <sb-accordion class=${accordionClass()} type="single" collapsible>
          ${items(ENTRIES)}
        </sb-accordion>
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Multiple, with a disabled item</h3>
        <sb-accordion class=${accordionClass()} type="multiple" value="shipping,returns">
          ${items([...ENTRIES, DISABLED_ENTRY], ['shipping', 'returns'])}
        </sb-accordion>
      </div>
    </div>`;
  },
};
