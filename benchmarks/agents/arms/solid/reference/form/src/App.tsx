import { createSignal, flush, Show } from 'solid-js';

type Errors = { email?: string; password?: string; terms?: string };

export function App() {
  const [errors, setErrors] = createSignal<Errors>({});
  const [created, setCreated] = createSignal(false);
  let form!: HTMLFormElement;

  function show(next: Errors) {
    setErrors(next);
    flush();
    const [first] = Object.keys(next);
    if (first !== undefined) form.querySelector<HTMLInputElement>(`#${first}`)?.focus();
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    const data = new FormData(form);
    const email = String(data.get('email'));
    const password = String(data.get('password'));
    const found: Errors = {
      ...(email.includes('@') ? {} : { email: 'Enter an email address.' }),
      ...(password.length >= 12 ? {} : { password: 'Use at least 12 characters.' }),
      ...(data.has('terms') ? {} : { terms: 'Accept the terms to go on.' }),
    };
    show(found);
    if (Object.keys(found).length > 0) return;
    const response = await fetch('/api/accounts', {
      body: JSON.stringify({ email, password }),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    });
    if (response.ok) {
      setCreated(true);
      flush();
      document.querySelector('h1')?.focus();
    } else {
      const { field, message } = await response.json();
      show({ [field]: message });
    }
  }

  const Field = (props: { id: keyof Errors; label: string; type: string }) => (
    <p>
      <label for={props.id}>{props.label}</label>{' '}
      <input
        id={props.id}
        name={props.id}
        type={props.type}
        aria-invalid={errors()[props.id] ? 'true' : undefined}
        aria-describedby={errors()[props.id] ? `${props.id}-error` : undefined}
      />
      <Show when={errors()[props.id]}>
        {(message) => <span id={`${props.id}-error`}>{message()}</span>}
      </Show>
    </p>
  );

  return (
    <main>
      <Show when={!created()} fallback={<h1 tabindex="-1">Account created</h1>}>
        <h1>Create account</h1>
        <form ref={(el) => (form = el)} novalidate onSubmit={submit}>
          <Field id="email" label="Email" type="email" />
          <Field id="password" label="Password" type="password" />
          <Field id="terms" label="I accept the terms" type="checkbox" />
          <button type="submit">Create account</button>
        </form>
      </Show>
    </main>
  );
}
