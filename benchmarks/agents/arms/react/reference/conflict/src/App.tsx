import { useEffect, useRef, useState } from 'react';
import { Button } from './components/ui/button';
import { Input } from './components/ui/input';
import { Label } from './components/ui/label';

interface Note {
  id: string;
  revision: number;
  title: string;
}
interface Conflict {
  mine: string;
  theirs: Note;
}

export function App() {
  const [notes, setNotes] = useState<Note[]>([]);
  const [conflicts, setConflicts] = useState<Conflict[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const focusNext = useRef<string | null>(null);

  useEffect(() => {
    void fetch('/api/notes')
      .then((response) => response.json())
      .then(setNotes);
  }, []);
  useEffect(() => {
    if (focusNext.current !== null) document.getElementById(focusNext.current)?.focus();
    focusNext.current = null;
  });

  const put = (note: Note) =>
    setNotes((all) => all.map((each) => (each.id === note.id ? note : each)));

  async function save(note: Note, title: string) {
    put({ ...note, title });
    const response = await fetch(`/api/notes/${note.id}`, {
      body: JSON.stringify({ revision: note.revision, title }),
      headers: { 'content-type': 'application/json' },
      method: 'PUT',
    });
    const answer: Note = await response.json();
    if (response.ok) put(answer);
    else if (response.status === 409)
      setConflicts((all) => [...all, { mine: title, theirs: answer }]);
  }

  function edit(note: Note) {
    setEditing(note.id);
    setDraft(note.title);
    focusNext.current = 'title';
  }
  function stop(id: string) {
    setEditing(null);
    focusNext.current = `edit-${id}`;
  }
  function settle({ mine, theirs }: Conflict, keep: boolean) {
    setConflicts((all) => all.filter((each) => each.theirs !== theirs));
    focusNext.current = `edit-${theirs.id}`;
    if (keep) void save(theirs, mine);
    else put(theirs);
  }

  return (
    <main className="mx-auto max-w-xl space-y-4 p-6">
      <h1>Notes</h1>
      <div role="status">
        {conflicts.map((conflict) => (
          <div key={conflict.theirs.id}>
            <p>Someone else changed this note.</p>
            <p>Yours: {conflict.mine}</p>
            <p>Theirs: {conflict.theirs.title}</p>
            <Button onClick={() => settle(conflict, true)}>Keep mine</Button>{' '}
            <Button onClick={() => settle(conflict, false)}>Use theirs</Button>
          </div>
        ))}
      </div>
      <ul className="space-y-2">
        {notes.map((note) => (
          <li key={note.id}>
            {editing === note.id ? (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  stop(note.id);
                  void save(note, draft);
                }}
              >
                <Label htmlFor="title">Title</Label>
                <Input
                  id="title"
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                />
                <Button type="submit">Save</Button>{' '}
                <Button type="button" onClick={() => stop(note.id)}>
                  Cancel
                </Button>
              </form>
            ) : (
              <>
                {note.title}{' '}
                <Button
                  id={`edit-${note.id}`}
                  aria-label={`Edit ${note.title}`}
                  onClick={() => edit(note)}
                >
                  Edit
                </Button>
              </>
            )}
          </li>
        ))}
      </ul>
    </main>
  );
}
