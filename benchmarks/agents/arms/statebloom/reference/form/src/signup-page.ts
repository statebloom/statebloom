import { button } from '@statebloom/ui/button';
import { checkbox } from '@statebloom/ui/checkbox';
import { input } from '@statebloom/ui/input';
import { defineView, html, signal } from '@statebloom/view';

type Errors = { email?: string; password?: string; terms?: string };

export const SignupPage = defineView({
  tag: 'sb-signup-page',
  state: (_inputs, host) => {
    const email = signal('');
    const password = signal('');
    const terms = signal(false);
    const errors = signal<Errors>({});
    const created = signal(false);
    const show = async (next: Errors) => {
      errors.set(next);
      await host.updateComplete;
      const [first] = Object.keys(next);
      if (first !== undefined) host.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
    };
    const submit = async (event: Event) => {
      event.preventDefault();
      const found: Errors = {
        ...(email().includes('@') ? {} : { email: 'Enter an email address.' }),
        ...(password().length >= 12 ? {} : { password: 'Use at least 12 characters.' }),
        ...(terms() ? {} : { terms: 'Accept the terms to go on.' }),
      };
      void show(found);
      if (Object.keys(found).length > 0) return;
      const response = await fetch('/api/accounts', {
        body: JSON.stringify({ email: email(), password: password() }),
        headers: { 'content-type': 'application/json' },
        method: 'POST',
      });
      if (response.ok) {
        created.set(true);
        await host.updateComplete;
        host.querySelector('h1')?.focus();
      } else {
        const { field, message } = (await response.json()) as { field: string; message: string };
        void show({ [field]: message });
      }
    };
    return { created, email, errors, password, submit, terms };
  },
  template: ({ created, email, errors, password, submit, terms }) => {
    if (created()) return html`<h1 tabindex="-1">Account created</h1>`;
    return html`
      <h1>Create account</h1>
      <form class="sb-stack" novalidate @submit=${submit}>
        ${input({ errorMessage: errors().email, invalid: 'email' in errors(), label: 'Email', name: 'email', onInput: (text) => email.set(text), type: 'email', value: email() })}
        ${input({ errorMessage: errors().password, invalid: 'password' in errors(), label: 'Password', name: 'password', onInput: (text) => password.set(text), type: 'password', value: password() })}
        ${checkbox({ checked: terms(), errorMessage: errors().terms, invalid: 'terms' in errors(), label: 'I accept the terms', name: 'terms', onChange: (on) => terms.set(on) })}
        ${button({ type: 'submit' }, 'Create account')}
      </form>
    `;
  },
});
