import { css, html, LitElement } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { repeat } from 'lit/directives/repeat.js';

interface Song {
  id: string;
  title: string;
}

@customElement('app-root')
export class AppRoot extends LitElement {
  static override styles = css`
    button,
    input {
      min-height: 24px;
      min-width: 24px;
    }
  `;
  @state() private songs: readonly Song[] = [];

  override connectedCallback() {
    super.connectedCallback();
    void fetch('/api/queue')
      .then((response) => response.json())
      .then((songs) => (this.songs = songs));
  }

  private async change(songs: readonly Song[], label: string) {
    this.songs = songs;
    await this.updateComplete;
    const button = this.renderRoot.querySelector<HTMLElement>(`[aria-label="${label}"]:enabled`);
    (button ?? this.renderRoot.querySelector<HTMLElement>('h1'))?.focus();
  }

  private move(index: number, by: 1 | -1) {
    const next = [...this.songs];
    const [song] = next.splice(index, 1);
    next.splice(index + by, 0, song!);
    const isAtEnd = index + by === (by === 1 ? next.length - 1 : 0);
    void this.change(next, `Move ${(by === 1) !== isAtEnd ? 'down' : 'up'} ${song!.title}`);
  }

  private takeOut(index: number) {
    const neighbor = this.songs[index + 1] ?? this.songs[index - 1];
    void this.change(
      this.songs.filter((_, at) => at !== index),
      `Remove ${neighbor?.title}`
    );
  }

  override render() {
    const { length } = this.songs;
    return html`<main>
      <h1 tabindex="-1">Queue</h1>
      <p role="status">${length === 1 ? '1 song' : `${length} songs`}</p>
      <ul>
        ${repeat(
          this.songs,
          ({ id }) => id,
          ({ title }, index) =>
            html`<li>
              ${title}
              <input aria-label=${`Note for ${title}`} />
              <button
                aria-label=${`Move up ${title}`}
                ?disabled=${index === 0}
                @click=${() => this.move(index, -1)}
              >
                Up
              </button>
              <button
                aria-label=${`Move down ${title}`}
                ?disabled=${index === length - 1}
                @click=${() => this.move(index, 1)}
              >
                Down
              </button>
              <button aria-label=${`Remove ${title}`} @click=${() => this.takeOut(index)}>
                Remove
              </button>
            </li>`
        )}
      </ul>
    </main>`;
  }
}
