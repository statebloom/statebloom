// moved-anchors.mjs: the sections that left Getting Started, For coding agents, Concepts, Coming from
// React and Accessible components for pages of their own, stated once.
//
// Each entry keeps an old link working: `id` is the anchor the section had on the old page (the
// key), `to` is where it lives now and `title` names it. src/components/MovedSections.astro, placed
// at the foot of the old page, renders one list item per entry with that `id` and a link to `to`,
// so a reader who follows an old link lands on the item and its link (with or without script), and
// a small script forwards `location.hash` to `to`. The build-output guard
// (scripts/statebloom-guards/docs-site-build-output.mjs) fails when a `to` does not resolve.
//
// Add an entry when a section with an inbound link moves off one of these pages; never reuse an
// `id` the old page still has for content of its own.

/** @typedef {{ id: string, to: string, title: string }} MovedAnchor */

/** @type {Record<string, MovedAnchor[]>} old page route => its moved sections */
export const MOVED_ANCHORS = {
  '/getting-started/': [
    { id: 'inputs', to: '/defining-components/#inputs', title: 'Attributes and properties' },
    {
      id: 'declarative-content-user-card-user-card',
      to: '/defining-components/#content',
      title: 'Children written between the tags',
    },
    { id: 'lists', to: '/templates/#lists', title: 'Lists and keyedRepeat' },
    { id: 'classes', to: '/templates/#classes', title: 'Classes with cx' },
    { id: 'from-object', to: '/signals/#from-object', title: 'Several fields with fromObject' },
    { id: 'kernel', to: '/data-store/', title: 'Data that is shared or stored: Data store' },
    { id: 'mount-star', to: '/tutorial/#stage-2--stage-3-the-eject', title: 'mount* functions: the tutorial’s eject stage' },
    { id: 'no-build-step', to: '/no-build/', title: 'Without a build step' },
    { id: 'hot-reloading-statebloom-vite-hmr', to: '/tools/#hot-reloading', title: 'Hot reloading' },
    { id: 'debugging-statebloom-devtools', to: '/tools/#devtools', title: 'Devtools' },
    { id: 'agents', to: '/agents/', title: 'Setting up a coding agent' },
    { id: 'agent-prompt', to: '/agents/#agent-prompt', title: 'The starter prompt' },
  ],
  '/agents/': [
    { id: 'json', to: '/agent-tools/#json', title: 'JSON output' },
    { id: 'mcp', to: '/agent-tools/#mcp', title: 'The MCP server' },
    { id: 'snapshot', to: '/agent-tools/#snapshot', title: 'Read what a running page did' },
  ],
  '/concepts/': [
    { id: 'signals', to: '/signals/#signals', title: 'Signals' },
    { id: 'computed', to: '/signals/#computed', title: 'Computed values' },
    { id: 'effects', to: '/signals/#effects', title: 'Effects and cleanup' },
    { id: 'templates', to: '/templates/', title: 'Templates' },
    { id: 'inputs', to: '/defining-components/#inputs', title: 'Component inputs and outputs' },
    { id: 'content', to: '/defining-components/#content', title: 'Content composition' },
    { id: 'context', to: '/composition/#context', title: 'Context' },
    { id: 'lifecycle', to: '/controllers/', title: 'Lifecycle and controllers' },
    { id: 'forms', to: '/forms/', title: 'Forms' },
    { id: 'routing', to: '/routing/', title: 'Routing' },
    { id: 'async', to: '/async-resources/', title: 'Async resources' },
    { id: 'testing', to: '/testing/', title: 'Testing components' },
    { id: 'accessibility', to: '/accessibility/', title: 'Accessible components' },
    { id: 'announcing', to: '/announcements/#announcing', title: 'Announcing a message' },
    {
      id: 'notification-policy',
      to: '/announcements/#notification-policy',
      title: 'Toasts and errors that stay',
    },
    {
      id: 'focus-not-obscured',
      to: '/announcements/#focus-not-obscured',
      title: 'Keeping focus visible',
    },
    { id: 'debugging', to: '/tools/#devtools', title: 'Devtools' },
  ],
  '/accessibility/': [
    { id: 'testing', to: '/accessibility-testing/', title: 'Testing accessibility' },
  ],
  '/coming-from-react/': [
    { id: 'rmw', to: '/signals/#rmw', title: 'Writing from the current value' },
    { id: 'sync-timing', to: '/signals/#sync-timing', title: 'When effects run' },
  ],
};
