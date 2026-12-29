import { button } from '@statebloom/ui/button';
import { input } from '@statebloom/ui/input';
import { defineView, html, keyedRepeat, signal } from '@statebloom/view';

interface Song {
  readonly id: string;
  readonly title: string;
}

export const QueuePage = defineView({
  tag: 'sb-queue-page',
  state: (_inputs, host) => {
    const songs = signal<readonly Song[]>([]);
    void fetch('/api/queue')
      .then((response) => response.json())
      .then((loaded: readonly Song[]) => songs.set(loaded))
      .catch(() => {});
    const change = async (next: readonly Song[], label: string) => {
      songs.set(next);
      await host.updateComplete;
      const target = host.querySelector<HTMLElement>(`[aria-label="${label}"]:enabled`);
      (target ?? host.querySelector('h1'))?.focus();
    };
    const move = (song: Song, by: 1 | -1) => {
      const next = [...songs()];
      const index = next.indexOf(song);
      next.splice(index, 1);
      next.splice(index + by, 0, song);
      const isAtEnd = index + by === (by === 1 ? next.length - 1 : 0);
      void change(next, `Move ${(by === 1) !== isAtEnd ? 'down' : 'up'} ${song.title}`);
    };
    const remove = (song: Song) => {
      const index = songs().indexOf(song);
      const neighbor = songs()[index + 1] ?? songs()[index - 1];
      void change(
        songs().filter((each) => each !== song),
        `Remove ${neighbor?.title}`
      );
    };
    return { move, remove, songs };
  },
  template: ({ move, remove, songs }) => html`
    <h1 tabindex="-1">Queue</h1>
    <p role="status">${songs().length === 1 ? '1 song' : `${songs().length} songs`}</p>
    <ul>
      ${keyedRepeat(
        songs(),
        ({ id }) => id,
        (song, index) =>
          html`<li>
            ${song.title} ${input({ hideLabel: true, label: `Note for ${song.title}` })}
            ${button({ label: `Move up ${song.title}`, disabled: index === 0, onClick: () => move(song, -1) }, 'Up')}
            ${button({ label: `Move down ${song.title}`, disabled: index === songs().length - 1, onClick: () => move(song, 1) }, 'Down')}
            ${button({ label: `Remove ${song.title}`, onClick: () => remove(song) }, 'Remove')}
          </li>`
      )}
    </ul>
  `,
});
