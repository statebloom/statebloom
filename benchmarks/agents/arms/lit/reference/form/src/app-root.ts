import { html, LitElement, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';

type Errors = { email?: string; password?: string; terms?: string };

@customElement('app-root')
export class AppRoot extends LitElement {
  @state() private errors: Errors = {};
  @state() private created = false;

  private async show(errors: Errors) {
    this.errors = errors;
    await this.updateComplete;
    const [first] = Object.keys(errors);
    if (first !== undefined) this.renderRoot.querySelector<HTMLElement>(`#${first}`)?.focus();
  }

  private async submit(event: SubmitEvent) {
    event.preventDefault();
    const data = new FormData(event.target as HTMLFormElement);
    const email = String(data.get('email'));
    const password = String(data.get('password'));
    const errors: Errors = {
      ...(email.includes('@') ? {} : { email: 'Enter an email address.' }),
      ...(password.length >= 12 ? {} : { password: 'Use at least 12 characters.' }),
      ...(data.has('terms') ? {} : { terms: 'Accept the terms to go on.' }),
    };
    void this.show(errors);
    if (Object.keys(errors).length > 0) return;
    const response = await fetch('/api/accounts', {
      body: JSON.stringify({ email, password }),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    });
    if (response.ok) {
      this.created = true;
      await this.updateComplete;
      this.renderRoot.querySelector('h1')?.focus();
    } else {
      const { field, message } = await response.json();
      void this.show({ [field]: message });
    }
  }

  private field(id: keyof Errors, label: string, type: string) {
    const error = this.errors[id];
    return html`<p>
      <label for=${id}>${label}</label>
      <input
        id=${id}
        name=${id}
        type=${type}
        aria-invalid=${error ? 'true' : nothing}
        aria-describedby=${error ? `${id}-error` : nothing}
      />
      ${error ? html`<span id=${`${id}-error`}>${error}</span>` : nothing}
    </p>`;
  }

  override render() {
    if (this.created) return html`<main><h1 tabindex="-1">Account created</h1></main>`;
    return html`<main>
      <h1>Create account</h1>
      <form novalidate @submit=${this.submit}>
        ${this.field('email', 'Email', 'email')} ${this.field('password', 'Password', 'password')}
        ${this.field('terms', 'I accept the terms', 'checkbox')}
        <button type="submit">Create account</button>
      </form>
    </main>`;
  }
}
