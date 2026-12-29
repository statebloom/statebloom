import { createSignal, flush, For, onSettled } from 'solid-js';

interface Song {
  id: string;
  title: string;
}

const SIZE = { 'min-height': '24px', 'min-width': '24px' };

export function App() {
  const [songs, setSongs] = createSignal<readonly Song[]>([]);
  let main!: HTMLElement;
  onSettled(() => {
    void fetch('/api/queue')
      .then((response) => response.json())
      .then((loaded: Song[]) => setSongs(loaded));
  });

  function change(next: readonly Song[], label: string) {
    setSongs(next);
    flush();
    const button = main.querySelector<HTMLElement>(`[aria-label="${label}"]:enabled`);
    (button ?? main.querySelector('h1'))?.focus();
  }

  function move(song: Song, by: 1 | -1) {
    const next = [...songs()];
    const index = next.indexOf(song);
    next.splice(index, 1);
    next.splice(index + by, 0, song);
    const isAtEnd = index + by === (by === 1 ? next.length - 1 : 0);
    change(next, `Move ${(by === 1) !== isAtEnd ? 'down' : 'up'} ${song.title}`);
  }

  function remove(song: Song) {
    const index = songs().indexOf(song);
    const neighbor = songs()[index + 1] ?? songs()[index - 1];
    change(
      songs().filter((each) => each !== song),
      `Remove ${neighbor?.title}`
    );
  }

  return (
    <main ref={(el) => (main = el)}>
      <h1 tabindex="-1">Queue</h1>
      <p role="status">{songs().length === 1 ? '1 song' : `${songs().length} songs`}</p>
      <ul>
        <For each={songs()}>
          {(song, index) => (
            <li>
              {song.title} <input style={SIZE} aria-label={`Note for ${song.title}`} />
              <button
                style={SIZE}
                aria-label={`Move up ${song.title}`}
                disabled={index() === 0}
                onClick={() => move(song, -1)}
              >
                Up
              </button>
              <button
                style={SIZE}
                aria-label={`Move down ${song.title}`}
                disabled={index() === songs().length - 1}
                onClick={() => move(song, 1)}
              >
                Down
              </button>
              <button style={SIZE} aria-label={`Remove ${song.title}`} onClick={() => remove(song)}>
                Remove
              </button>
            </li>
          )}
        </For>
      </ul>
    </main>
  );
}
