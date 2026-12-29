import { useQuery, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

interface Song {
  id: string;
  title: string;
}

const client = new QueryClient();

function Queue() {
  const { data } = useQuery<Song[]>({
    queryFn: async () => (await fetch('/api/queue')).json(),
    queryKey: ['queue'],
    staleTime: Infinity,
  });
  const [songs, setSongs] = useState<Song[]>([]);
  const list = useRef<HTMLUListElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const focusNext = useRef<string | null>(null);
  useEffect(() => setSongs(data ?? []), [data]);
  useEffect(() => {
    const label = focusNext.current;
    focusNext.current = null;
    if (label === null) return;
    const button = list.current?.querySelector<HTMLButtonElement>(
      `[aria-label="${label}"]:enabled`
    );
    (button ?? list.current?.querySelector('input') ?? heading.current)?.focus();
  }, [songs]);

  function move(index: number, by: 1 | -1) {
    const next = [...songs];
    const [song] = next.splice(index, 1);
    next.splice(index + by, 0, song!);
    const isAtEnd = index + by === (by === 1 ? songs.length - 1 : 0);
    const down = isAtEnd ? by === -1 : by === 1;
    focusNext.current = `Move ${down ? 'down' : 'up'} ${song!.title}`;
    setSongs(next);
  }

  function remove(index: number) {
    const neighbor = songs[index + 1] ?? songs[index - 1];
    focusNext.current = `Remove ${neighbor?.title}`;
    setSongs(songs.filter((_, at) => at !== index));
  }

  return (
    <main className="mx-auto max-w-xl space-y-4 p-6">
      <h1 ref={heading} tabIndex={-1}>
        Queue
      </h1>
      <p role="status">{songs.length === 1 ? '1 song' : `${songs.length} songs`}</p>
      <ul ref={list} className="space-y-2">
        {songs.map(({ id, title }, index) => (
          <li key={id} className="flex items-center gap-2">
            <span>{title}</span>
            <Input aria-label={`Note for ${title}`} />
            <Button
              aria-label={`Move up ${title}`}
              disabled={index === 0}
              onClick={() => move(index, -1)}
            >
              Up
            </Button>
            <Button
              aria-label={`Move down ${title}`}
              disabled={index === songs.length - 1}
              onClick={() => move(index, 1)}
            >
              Down
            </Button>
            <Button aria-label={`Remove ${title}`} onClick={() => remove(index)}>
              Remove
            </Button>
          </li>
        ))}
      </ul>
    </main>
  );
}

export function App() {
  return (
    <QueryClientProvider client={client}>
      <Queue />
    </QueryClientProvider>
  );
}
