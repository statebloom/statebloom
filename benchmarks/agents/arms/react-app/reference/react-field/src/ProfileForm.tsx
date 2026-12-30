import { defineInput } from '@statebloom/ui/input';
import type {} from '@statebloom/ui/jsx/react';
import '@statebloom/ui/styles.css';
import { useState, type FormEvent } from 'react';

defineInput();

const EMPTY = { city: '', name: '', nickname: '' };

export function ProfileForm() {
  const [profile, setProfile] = useState(EMPTY);

  async function save(event: FormEvent) {
    event.preventDefault();
    await fetch('/api/profile', {
      body: JSON.stringify(profile),
      headers: { 'content-type': 'application/json' },
      method: 'PUT',
    });
  }

  return (
    <main>
      <h1>Profile</h1>
      <form onSubmit={save}>
        <p>
          <label htmlFor="name">Name</label>{' '}
          <input
            id="name"
            value={profile.name}
            onChange={(event) => setProfile({ ...profile, name: event.target.value })}
          />
        </p>
        <sb-input
          label="Nickname"
          hint="Shown to other people"
          value={profile.nickname}
          onInput={(event) =>
            setProfile({ ...profile, nickname: (event.target as HTMLInputElement).value })
          }
        ></sb-input>
        <p>
          <label htmlFor="city">City</label>{' '}
          <input
            id="city"
            value={profile.city}
            onChange={(event) => setProfile({ ...profile, city: event.target.value })}
          />
        </p>
        <button type="submit">Save</button>{' '}
        <button type="button" onClick={() => setProfile(EMPTY)}>
          Reset
        </button>
      </form>
      <p>Hello, {profile.nickname || profile.name}</p>
    </main>
  );
}
