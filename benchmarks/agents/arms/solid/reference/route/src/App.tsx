import { createRouter, useParams } from '@solidjs/router';
import { createEffect, createSignal, For, onSettled, Show, type ParentProps } from 'solid-js';

interface Person {
  id: string;
  name: string;
  role: string;
}

const [people, setPeople] = createSignal<readonly Person[] | null>(null);
let isFirstPage = true;

function Page(props: ParentProps<{ heading: string }>) {
  let title!: HTMLHeadingElement;
  createEffect(
    () => props.heading,
    (heading) => {
      document.title = `${heading} · Directory`;
    }
  );
  onSettled(() => {
    if (!isFirstPage) title.focus();
    isFirstPage = false;
  });
  return (
    <main>
      <h1 ref={(el) => (title = el)} tabindex="-1">
        {props.heading}
      </h1>
      {props.children}
    </main>
  );
}

const NotFound = () => (
  <Page heading="Page not found">
    <a href="/">All people</a>
  </Page>
);

const People = () => (
  <Page heading="People">
    <ul style={{ 'line-height': 2 }}>
      <For each={people() ?? []}>
        {({ id, name }) => (
          <li>
            <a href={`/people/${id}`}>{name}</a>
          </li>
        )}
      </For>
    </ul>
  </Page>
);

function PersonPage() {
  const params = useParams<{ id: string }>();
  return (
    <Show when={people()}>
      {(loaded) => (
        <Show when={loaded().find(({ id }) => id === params.id)} fallback={<NotFound />}>
          {(person) => (
            <Page heading={person().name}>
              <p>{person().role}</p>
              <a href="/">All people</a>
            </Page>
          )}
        </Show>
      )}
    </Show>
  );
}

const Router = createRouter({
  routes: [
    { component: People, path: '/' },
    { component: PersonPage, path: '/people/:id' },
    { component: NotFound, path: '*404' },
  ],
});

export function App() {
  onSettled(() => {
    void fetch('/api/people')
      .then((response) => response.json())
      .then((loaded: Person[]) => setPeople(loaded));
  });
  return <Router>{(props) => props.children}</Router>;
}
