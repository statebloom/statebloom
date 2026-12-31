import { declarativeForm, defineDeclarativeForm } from '@statebloom/ui/forms';
import type { FormSchemaIssue, FormSchemaResult } from '@statebloom/view/forms';
import { html, signal } from '@statebloom/view';
import { readout } from '../readout.js';
import type { GallerySection } from '../section.js';

interface Contact {
  readonly email: string;
  readonly message: string;
  readonly name: string;
  readonly topic: string;
}

const TOPICS = ['support', 'billing', 'feedback'];

function parse(draft: Record<string, boolean | string | string[]>): FormSchemaResult<Contact> {
  const name = String(draft.name ?? '').trim();
  const email = String(draft.email ?? '').trim();
  const topic = String(draft.topic ?? '');
  const message = String(draft.message ?? '').trim();
  const issues: FormSchemaIssue[] = [];
  if (name === '') issues.push({ message: 'Enter your name.', path: ['name'] });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    issues.push({ message: 'Enter an email address such as name@example.com.', path: ['email'] });
  }
  if (!TOPICS.includes(topic)) issues.push({ message: 'Choose a topic.', path: ['topic'] });
  if (message.length < 10) {
    issues.push({ message: 'Write at least 10 characters.', path: ['message'] });
  }
  return issues.length > 0
    ? { error: { issues }, success: false }
    : { data: { email, message, name, topic }, success: true };
}

export const section: GallerySection = {
  id: 'declarative-form',
  title: 'Declarative form',
  group: 'Forms',
  module: '@statebloom/ui/forms',
  summary:
    'A form element built from a list of fields and a parse function: it validates on submit and hands the parsed value to commit.',
  keys: [
    { keys: 'Tab / Shift+Tab', action: 'Move to the next or previous field.' },
    {
      keys: 'Enter (in a single-line field)',
      action: 'Submit the form: it is validated, and a valid one is committed.',
    },
  ],
  render: () => {
    defineDeclarativeForm(); // registers <sb-declarative-form>
    const result = signal('Not submitted yet.');
    const form = declarativeForm({
      fields: [
        {
          kind: 'input',
          label: 'Full name',
          name: 'name',
          autocomplete: 'name',
          required: true,
        },
        {
          kind: 'input',
          label: 'Email',
          name: 'email',
          autocomplete: 'email',
          type: 'email',
          placeholder: 'ada@example.com',
          required: true,
        },
        {
          kind: 'select',
          label: 'Topic',
          name: 'topic',
          required: true,
          options: [
            { label: 'Choose a topic', value: '' },
            { label: 'Support', value: 'support' },
            { label: 'Billing', value: 'billing' },
            { label: 'Feedback', value: 'feedback' },
          ],
        },
        {
          kind: 'textarea',
          label: 'Message',
          name: 'message',
          required: true,
          hint: 'At least 10 characters.',
          rows: 4,
        },
      ],
      hideCancel: true,
      initialValues: { email: '', message: '', name: '', topic: '' },
      commit: (value) => {
        result.set(JSON.stringify(value));
      },
      parse,
      submitLabel: 'Send message',
    });
    return html`<div class="sb-stack sb:w-full sb:max-w-sm">
      <h3 class="sb-heading sb:text-sm sb:text-text-muted">Four fields, errors on submit</h3>
      ${form} ${readout('Submitted', () => result())}
    </div>`;
  },
};
