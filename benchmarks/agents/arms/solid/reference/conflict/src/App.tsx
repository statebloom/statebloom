import { createSignal, flush, For, onSettled, Show } from 'solid-js';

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
  const [notes, setNotes] = createSignal<readonly Note[]>([]);
  const [conflicts, setConflicts] = createSignal<readonly Conflict[]>([]);
  const [editing, setEditing] = createSignal<string | null>(null);
  onSettled(() => {
    void fetch('/api/notes')
      .then((response) => response.json())
      .then((loaded: Note[]) => setNotes(loaded));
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

  function focus(id: string) {
    flush();
    document.getElementById(id)?.focus();
  }
  function edit(id: string | null, target: string) {
    setEditing(id);
    focus(target);
  }
  function settle({ mine, theirs }: Conflict, keep: boolean) {
    setConflicts((all) => all.filter((each) => each.theirs !== theirs));
    if (keep) void save(theirs, mine);
    else put(theirs);
    focus(`edit-${theirs.id}`);
  }
  function submit(event: SubmitEvent, note: Note) {
    event.preventDefault();
    const title = String(new FormData(event.currentTarget as HTMLFormElement).get('title'));
    void save(note, title);
    edit(null, `edit-${note.id}`);
  }

  return (
    <main>
      <h1>Notes</h1>
      <div role="status">
        <For each={conflicts()}>
          {(conflict) => (
            <div>
              <p>Someone else changed this note.</p>
              <p>Yours: {conflict.mine}</p>
              <p>Theirs: {conflict.theirs.title}</p>
              <button onClick={() => settle(conflict, true)}>Keep mine</button>{' '}
              <button onClick={() => settle(conflict, false)}>Use theirs</button>
            </div>
          )}
        </For>
      </div>
      <ul>
        <For each={notes()}>
          {(note) => (
            <li>
              <Show
                when={editing() === note.id}
                fallback={
                  <>
                    {note.title}{' '}
                    <button
                      id={`edit-${note.id}`}
                      aria-label={`Edit ${note.title}`}
                      onClick={() => edit(note.id, 'title')}
                    >
                      Edit
                    </button>
                  </>
                }
              >
                <form onSubmit={(event) => submit(event, note)}>
                  <label for="title">Title</label>{' '}
                  <input id="title" name="title" value={note.title} />{' '}
                  <button type="submit">Save</button>{' '}
                  <button type="button" onClick={() => edit(null, `edit-${note.id}`)}>
                    Cancel
                  </button>
                </form>
              </Show>
            </li>
          )}
        </For>
      </ul>
    </main>
  );
}
