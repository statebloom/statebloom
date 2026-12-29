import { useRef, useState, type FormEvent } from 'react';
import { Button } from './components/ui/button';
import { Input } from './components/ui/input';
import { Label } from './components/ui/label';

type Errors = { email?: string; password?: string; terms?: string };

function check(email: string, password: string, terms: boolean): Errors {
  return {
    ...(email.includes('@') ? {} : { email: 'Enter an email address.' }),
    ...(password.length >= 12 ? {} : { password: 'Use at least 12 characters.' }),
    ...(terms ? {} : { terms: 'Accept the terms to go on.' }),
  };
}

export function App() {
  const [errors, setErrors] = useState<Errors>({});
  const [created, setCreated] = useState(false);
  const form = useRef<HTMLFormElement>(null);

  function show(next: Errors) {
    setErrors(next);
    const [first] = Object.keys(next);
    if (first !== undefined) form.current?.querySelector<HTMLInputElement>(`#${first}`)?.focus();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const data = new FormData(form.current!);
    const email = String(data.get('email'));
    const password = String(data.get('password'));
    const found = check(email, password, data.has('terms'));
    show(found);
    if (Object.keys(found).length > 0) return;
    const response = await fetch('/api/accounts', {
      body: JSON.stringify({ email, password }),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    });
    if (response.ok) setCreated(true);
    else {
      const { field, message } = await response.json();
      show({ [field]: message });
    }
  }

  if (created) {
    return (
      <main>
        <h1 tabIndex={-1} ref={(heading) => heading?.focus()}>
          Account created
        </h1>
      </main>
    );
  }
  const describe = (id: keyof Errors) => ({
    'aria-describedby': errors[id] ? `${id}-error` : undefined,
    'aria-invalid': errors[id] ? true : undefined,
    id,
    name: id,
  });
  const message = (id: keyof Errors) => errors[id] && <p id={`${id}-error`}>{errors[id]}</p>;
  return (
    <main className="mx-auto max-w-md space-y-4 p-6">
      <h1>Create account</h1>
      <form ref={form} noValidate onSubmit={submit} className="space-y-4">
        <div>
          <Label htmlFor="email">Email</Label>
          <Input type="email" autoComplete="email" {...describe('email')} />
          {message('email')}
        </div>
        <div>
          <Label htmlFor="password">Password</Label>
          <Input type="password" autoComplete="new-password" {...describe('password')} />
          {message('password')}
        </div>
        <div>
          <input type="checkbox" className="size-6" {...describe('terms')} />{' '}
          <Label htmlFor="terms">I accept the terms</Label>
          {message('terms')}
        </div>
        <Button type="submit">Create account</Button>
      </form>
    </main>
  );
}
