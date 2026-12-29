import {
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { useEffect, useRef, type ReactNode } from 'react';

interface Person {
  id: string;
  name: string;
  role: string;
}

const load = async (): Promise<Person[]> => (await fetch('/api/people')).json();

let isFirstPage = true;

function Page({ children, heading }: { children: ReactNode; heading: string }) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    document.title = `${heading} · Directory`;
    if (!isFirstPage) title.current?.focus();
    isFirstPage = false;
  }, [heading]);
  return (
    <main className="mx-auto max-w-xl space-y-4 p-6">
      <h1 ref={title} tabIndex={-1}>
        {heading}
      </h1>
      {children}
    </main>
  );
}

const NotFound = () => (
  <Page heading="Page not found">
    <Link to="/">All people</Link>
  </Page>
);

const root = createRootRoute({ component: Outlet, notFoundComponent: NotFound });
const people = createRoute({
  component: function People() {
    return (
      <Page heading="People">
        <ul>
          {people.useLoaderData().map(({ id, name }) => (
            <li key={id}>
              <Link to="/people/$id" params={{ id }}>
                {name}
              </Link>
            </li>
          ))}
        </ul>
      </Page>
    );
  },
  getParentRoute: () => root,
  loader: load,
  path: '/',
});
const person = createRoute({
  component: function PersonPage() {
    const found = person.useLoaderData();
    if (found === undefined) return <NotFound />;
    return (
      <Page heading={found.name}>
        <p>{found.role}</p>
        <Link to="/">All people</Link>
      </Page>
    );
  },
  getParentRoute: () => root,
  loader: async ({ params }) => (await load()).find(({ id }) => id === params.id),
  path: '/people/$id',
});

const router = createRouter({ routeTree: root.addChildren([people, person]) });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

export const App = () => <RouterProvider router={router} />;
