import { html, LitElement } from 'lit';
import { customElement, state } from 'lit/decorators.js';

interface Note {
  id: string;
  revision: number;
  title: string;
}
interface Conflict {
  mine: string;
  theirs: Note;
}

@customElement('app-root')
export class AppRoot extends LitElement {
  @state() private notes: readonly Note[] = [];
  @state() private conflicts: readonly Conflict[] = [];
  @state() private editing: string | null = null;

  override connectedCallback() {
    super.connectedCallback();
    void fetch('/api/notes')
      .then((response) => response.json())
      .then((notes) => (this.notes = notes));
  }

  private put(note: Note) {
    this.notes = this.notes.map((each) => (each.id === note.id ? note : each));
  }

  private async save(note: Note, title: string) {
    this.put({ ...note, title });
    const response = await fetch(`/api/notes/${note.id}`, {
      body: JSON.stringify({ revision: note.revision, title }),
      headers: { 'content-type': 'application/json' },
      method: 'PUT',
    });
    const answer: Note = await response.json();
    if (response.ok) this.put(answer);
    else if (response.status === 409) {
      this.conflicts = [...this.conflicts, { mine: title, theirs: answer }];
    }
  }

  private async edit(id: string | null, focus: string) {
    this.editing = id;
    await this.updateComplete;
    this.renderRoot.querySelector<HTMLElement>(`#${focus}`)?.focus();
  }

  private settle({ mine, theirs }: Conflict, keep: boolean) {
    this.conflicts = this.conflicts.filter((each) => each.theirs !== theirs);
    void this.edit(this.editing, `edit-${theirs.id}`);
    if (keep) void this.save(theirs, mine);
    else this.put(theirs);
  }

  private submit(event: SubmitEvent, note: Note) {
    event.preventDefault();
    const title = String(new FormData(event.target as HTMLFormElement).get('title'));
    void this.save(note, title);
    void this.edit(null, `edit-${note.id}`);
  }

  private row(note: Note) {
    if (this.editing !== note.id) {
      return html`<li>
        ${note.title}
        <button
          id=${`edit-${note.id}`}
          aria-label=${`Edit ${note.title}`}
          @click=${() => this.edit(note.id, 'title')}
        >
          Edit
        </button>
      </li>`;
    }
    return html`<li>
      <form @submit=${(event: SubmitEvent) => this.submit(event, note)}>
        <label for="title">Title</label>
        <input id="title" name="title" .value=${note.title} />
        <button type="submit">Save</button>
        <button type="button" @click=${() => this.edit(null, `edit-${note.id}`)}>Cancel</button>
      </form>
    </li>`;
  }

  override render() {
    return html`<main>
      <h1>Notes</h1>
      <div role="status">
        ${this.conflicts.map(
          (conflict) => html`
            <p>Someone else changed this note.</p>
            <p>Yours: ${conflict.mine}</p>
            <p>Theirs: ${conflict.theirs.title}</p>
            <button @click=${() => this.settle(conflict, true)}>Keep mine</button>
            <button @click=${() => this.settle(conflict, false)}>Use theirs</button>
          `
        )}
      </div>
      <ul>
        ${this.notes.map((note) => this.row(note))}
      </ul>
    </main>`;
  }
}
