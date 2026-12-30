// The one registry of StateBloom's diagnostics: the development-time checks and the lint rules of
// `statebloom-lint-preset`. Every diagnostic has a short stable code (`SB` + three digits, the
// hundreds digit names the area) and a section on the public diagnostics page. The registry is the
// single source for:
//   - the code and doc link each diagnostic prints (the emitters import their entry from here; a
//     lint rule's YAML cannot import, so it spells out its entry's code and `url`, and the doc-anchor
//     gate checks the `url`),
//   - the diagnostics page (site/src/pages/diagnostics.astro renders the code table and badges),
//   - `statebloom-help <code>` (help-cli.ts), which prints an entry offline,
//   - the doc anchors on the diagnostics page, which this list is the source of.
//
// Public contract, like the anchors: a code is never renumbered, reused or removed, and an anchor is
// never renamed, so a message copied from a log keeps resolving. `diagnostic-registry.node.test.ts` pins
// the frozen list. Add new diagnostics at the end of their area.
//
// Areas: SB1xx elements and registration, SB2xx reactivity and templates, SB3xx component
// inputs, SB4xx widgets, SB5xx the data store, SB6xx performance gates.
//
// Each diagnostic is its own `const` of plain literals (hence the spelled-out `url`; a template literal
// is not provably pure to a bundler) so a production bundle drops every entry whose emitter sits in a
// development-only branch; only an entry reached from production code stays.
// `diagnostic-registry.node.test.ts` checks `url` against `DIAGNOSTICS_PAGE_URL` and `anchor`.

/** Where a diagnostic's section lives. */
export const DIAGNOSTICS_PAGE_URL = 'https://docs.statebloom.dev/diagnostics/';

/** One diagnostic: its stable code, its docs anchor and the exact rewrite that fixes it. */
export interface DiagnosticEntry {
  /** Fragment of {@link DIAGNOSTICS_PAGE_URL}, the `id` of the diagnostic's section. Never renamed. */
  readonly anchor: string;
  /** Stable code printed in brackets before the message, `SB` + three digits. Never reused. */
  readonly code: string;
  /** Former and symbolic name: the SCREAMING_SNAKE identifier the check used before it had a code. */
  readonly name: string;
  /** The rewrite that fixes the mistake, as one imperative sentence. */
  readonly rewrite: string;
  /** Repo-relative files that emit the diagnostic. */
  readonly sources: readonly string[];
  /** Section heading on the diagnostics page. */
  readonly title: string;
  /** Full URL of the section: what a message links to. */
  readonly url: string;
}

/** SB101: a custom-element tag in the DOM that nothing registered. */
export const UNREGISTERED_ELEMENT = {
  anchor: 'unregistered-custom-element',
  code: 'SB101',
  name: 'UNREGISTERED_ELEMENT',
  rewrite:
    'Call defineView({ tag, ... }) or defineElement(tag, Class) for the tag, and import the module that does.',
  sources: ['packages/view/src/define-unregistered-element-check.ts'],
  title: 'Unregistered custom element in the DOM',
  url: 'https://docs.statebloom.dev/diagnostics/#unregistered-custom-element',
} as const satisfies DiagnosticEntry;

/** SB102: defineElement()/defineView() collision (same tag, different class; same class, second tag). */
export const REGISTRATION_COLLISION = {
  anchor: 'custom-element-registration-safety',
  code: 'SB102',
  name: 'REGISTRATION_COLLISION',
  rewrite:
    'Give each component its own tag name, define a subclass for the second tag, or pass an onCollision option.',
  sources: ['packages/view/src/define-element.ts'],
  title: 'Custom-element registration safety',
  url: 'https://docs.statebloom.dev/diagnostics/#custom-element-registration-safety',
} as const satisfies DiagnosticEntry;

/** SB103: a second copy of `@statebloom/view` on the page. */
export const DUPLICATE_RUNTIME = {
  anchor: 'duplicate-runtime-copies',
  code: 'SB103',
  name: 'DUPLICATE_RUNTIME',
  rewrite:
    'Install one copy: declare @statebloom/view once in your app, let @statebloom/ui, router and devtools use it as a peer, and find the second copy with `pnpm why @statebloom/view`.',
  sources: ['packages/view/src/duplicate-runtime-check.ts'],
  title: 'Duplicate runtime copies',
  url: 'https://docs.statebloom.dev/diagnostics/#duplicate-runtime-copies',
} as const satisfies DiagnosticEntry;

/** SB104: a MountHost whose controllers keep requesting updates and never settle. */
export const MOUNT_HOST_FLUSH_LOOP = {
  anchor: 'mount-host-flush-loop',
  code: 'SB104',
  name: 'MOUNT_HOST_FLUSH_LOOP',
  rewrite:
    'Make the controller request an update only in response to a state change, never unconditionally from hostUpdated().',
  sources: ['packages/view/src/define-view-errors.ts'],
  title: 'MountHost update loop',
  url: 'https://docs.statebloom.dev/diagnostics/#mount-host-flush-loop',
} as const satisfies DiagnosticEntry;

/** SB105: a defineView element whose controllers keep requesting updates and never settle. */
export const DEFINE_VIEW_FLUSH_LOOP = {
  anchor: 'define-view-flush-loop',
  code: 'SB105',
  name: 'DEFINE_VIEW_FLUSH_LOOP',
  rewrite:
    'Make the controller request an update only in response to a state change, never unconditionally from hostUpdated().',
  sources: ['packages/view/src/define-view-errors.ts'],
  title: 'defineView update loop',
  url: 'https://docs.statebloom.dev/diagnostics/#define-view-flush-loop',
} as const satisfies DiagnosticEntry;

/** SB106: an exported `mount*` function that neither composes a `MountHost` nor places an element that owns one. Lint only. */
export const MOUNT_HOST_COMPOSE = {
  anchor: 'mount-host-compose',
  code: 'SB106',
  name: 'MOUNT_HOST_COMPOSE',
  rewrite:
    'Create the element your class defines and append it, or build a real new MountHost(render) and call host.connect() and host.disconnect(); an empty new MountHost(() => {}) satisfies nothing.',
  sources: ['packages/statebloom-lint-preset/rules/mount-host-compose.yml'],
  title: 'mount function without a MountHost',
  url: 'https://docs.statebloom.dev/diagnostics/#mount-host-compose',
} as const satisfies DiagnosticEntry;

/** SB107: an element whose `template()` or `state()` threw, and that shows its fallback instead. */
export const RENDER_ERROR_CONTAINED = {
  anchor: 'render-error-contained',
  code: 'SB107',
  name: 'RENDER_ERROR_CONTAINED',
  rewrite:
    'Fix what template() or state() threw, or handle the data it cannot show; give defineView a fallback for what the user sees meanwhile.',
  sources: ['packages/view/src/render-errors.ts'],
  title: 'Render error contained in its element',
  url: 'https://docs.statebloom.dev/diagnostics/#render-error-contained',
} as const satisfies DiagnosticEntry;

/** SB201: a signal accessor interpolated into a template or string instead of called. */
export const BARE_SIGNAL_READ = {
  anchor: 'bare-signal-read',
  code: 'SB201',
  name: 'SIGNAL_STRINGIFIED',
  rewrite: 'Write ${count()} instead of ${count}: call the signal to read its value.',
  sources: [
    'packages/view/src/signal-stringify-check.ts',
    'scripts/check-template-signal-read.ts',
    'packages/statebloom-lint-preset/rules/bare-signal-read.yml',
    'packages/template-check/lib/check.mjs',
  ],
  title: 'Bare signal read in a template interpolation',
  url: 'https://docs.statebloom.dev/diagnostics/#bare-signal-read',
} as const satisfies DiagnosticEntry;

/** SB202: a `key=` attribute in an `html` template, which reconciles nothing. */
export const INERT_KEY_ATTRIBUTE = {
  anchor: 'inert-key-attribute',
  code: 'SB202',
  name: 'INERT_KEY_ATTRIBUTE',
  rewrite: 'Replace key= with keyedRepeat(items, keyFn, itemTemplate) from @statebloom/view.',
  sources: [
    'scripts/check-inert-key-attr.ts',
    'packages/statebloom-lint-preset/rules/inert-key-attribute.yml',
  ],
  title: 'Inert key= attribute in an html template',
  url: 'https://docs.statebloom.dev/diagnostics/#inert-key-attribute',
} as const satisfies DiagnosticEntry;

/** SB203: a signal or prop read at the top level of `state()`, outside any tracking scope. */
export const UNTRACKED_STATE_READ = {
  anchor: 'top-level-signal-read',
  code: 'SB203',
  name: 'STRICT_READ_UNTRACKED',
  rewrite:
    'Read the signal inside computed(), effect(), template() or a returned closure, or wrap a deliberate snapshot in untrack() or .peek().',
  sources: ['packages/view/src/strict-read-check.ts'],
  title: 'Signal read at the top level of state()',
  url: 'https://docs.statebloom.dev/diagnostics/#top-level-signal-read',
} as const satisfies DiagnosticEntry;

/** SB204: a `setInterval` callback that polls a signal instead of reacting to it. Lint only. */
export const SIGNAL_POLLING = {
  anchor: 'signal-polling',
  code: 'SB204',
  name: 'SIGNAL_POLLING',
  rewrite:
    'Read the signal in effect(() => ...) to act when it changes, or derive a value with computed(), instead of polling it with setInterval.',
  sources: ['packages/statebloom-lint-preset/rules/signal-polling.yml'],
  title: 'Polling a signal with setInterval',
  url: 'https://docs.statebloom.dev/diagnostics/#signal-polling',
} as const satisfies DiagnosticEntry;

/** SB205: an effect, computed or reducer that triggers itself, or a graph that never settles. */
export const REACTIVE_CYCLE = {
  anchor: 'reactive-cycle',
  code: 'SB205',
  name: 'REACTIVE_CYCLE',
  rewrite:
    'Break the loop: write to a signal an effect does not read, move the write out of the effect, or read it with .peek() or untrack(). A computed() that reads itself throws with those too.',
  sources: ['packages/view/src/signals.ts'],
  title: 'Reactive cycle',
  url: 'https://docs.statebloom.dev/diagnostics/#reactive-cycle',
} as const satisfies DiagnosticEntry;

/** SB206: `onCleanup()` called with no effect or computed running. */
export const CLEANUP_OUTSIDE_SCOPE = {
  anchor: 'cleanup-outside-scope',
  code: 'SB206',
  name: 'CLEANUP_OUTSIDE_SCOPE',
  rewrite:
    'Call onCleanup() while an effect or computed is running, synchronously in its body or in a helper it calls.',
  sources: ['packages/view/src/signals.ts'],
  title: 'onCleanup() outside a tracked scope',
  url: 'https://docs.statebloom.dev/diagnostics/#cleanup-outside-scope',
} as const satisfies DiagnosticEntry;

/** SB207: `styleProperties` bound anywhere but element position. */
export const STYLE_PROPERTIES_POSITION = {
  anchor: 'style-properties-position',
  code: 'SB207',
  name: 'STYLE_PROPERTIES_POSITION',
  rewrite:
    'Bind styleProperties() on the element itself, <div ${styleProperties(...)}>, never as an attribute value or child.',
  sources: ['packages/view/src/style-properties.ts'],
  title: 'styleProperties outside element position',
  url: 'https://docs.statebloom.dev/diagnostics/#style-properties-position',
} as const satisfies DiagnosticEntry;

/** SB208: `safeUrl()` refused a `javascript:`, `vbscript:` or `data:` URL. */
export const SCRIPT_URL_REFUSED = {
  anchor: 'script-url-refused',
  code: 'SB208',
  name: 'SCRIPT_URL_REFUSED',
  rewrite:
    'Link to a URL with another scheme, or use a <button> for an action; safeUrl() refuses javascript:, vbscript: and data: URLs.',
  sources: ['packages/view/src/safe-url.ts'],
  title: 'Script URL refused',
  url: 'https://docs.statebloom.dev/diagnostics/#script-url-refused',
} as const satisfies DiagnosticEntry;

/** SB209: `render()` refused a bound value that would run as script. */
export const SCRIPT_BINDING_REFUSED = {
  anchor: 'script-binding-refused',
  code: 'SB209',
  name: 'SCRIPT_BINDING_REFUSED',
  rewrite:
    'Bind an event with @event=${handler}, a link with safeUrl(), and markup as a template; wrap markup your application wrote in trustedHtml(), and a script URL or the address of a <script> in trustedUrl().',
  sources: ['packages/view/src/script-sinks.ts'],
  title: 'Script binding refused',
  url: 'https://docs.statebloom.dev/diagnostics/#script-binding-refused',
} as const satisfies DiagnosticEntry;

/** SB210: a value bound in an `on*` attribute, which `render()` refuses (SB209). Lint only. */
export const EVENT_HANDLER_ATTRIBUTE = {
  anchor: 'event-handler-attribute',
  code: 'SB210',
  name: 'EVENT_HANDLER_ATTRIBUTE',
  rewrite: 'Replace onclick=${handler} with @click=${handler}: bind the function to the event.',
  sources: ['packages/statebloom-lint-preset/rules/event-handler-attribute.yml'],
  title: 'Value in an on* attribute',
  url: 'https://docs.statebloom.dev/diagnostics/#event-handler-attribute',
} as const satisfies DiagnosticEntry;

/** SB211: markup or code bound without `trustedHtml()`. Lint only. */
export const UNMARKED_MARKUP_BINDING = {
  anchor: 'unmarked-markup-binding',
  code: 'SB211',
  name: 'UNMARKED_MARKUP_BINDING',
  rewrite:
    'Bind text between tags, or wrap markup your application wrote or sanitized in trustedHtml().',
  sources: ['packages/statebloom-lint-preset/rules/unmarked-markup-binding.yml'],
  title: 'Markup bound without trustedHtml()',
  url: 'https://docs.statebloom.dev/diagnostics/#unmarked-markup-binding',
} as const satisfies DiagnosticEntry;

/** SB212: the address of a `<script>` bound without `trustedUrl()`. Lint only. */
export const UNMARKED_SCRIPT_ADDRESS = {
  anchor: 'unmarked-script-address',
  code: 'SB212',
  name: 'UNMARKED_SCRIPT_ADDRESS',
  rewrite: 'Wrap an address your application wrote in trustedUrl(): src=${trustedUrl(url)}.',
  sources: ['packages/statebloom-lint-preset/rules/unmarked-script-address.yml'],
  title: 'Script address bound without trustedUrl()',
  url: 'https://docs.statebloom.dev/diagnostics/#unmarked-script-address',
} as const satisfies DiagnosticEntry;

/** SB213: an import of a lit-html directive that turns a string into markup. Lint only. */
export const UNSAFE_DIRECTIVE_IMPORT = {
  anchor: 'unsafe-directive-import',
  code: 'SB213',
  name: 'UNSAFE_DIRECTIVE_IMPORT',
  rewrite:
    'Remove the import: write the markup as an html or svg template, or bind markup your application wrote or sanitized with .innerHTML=${trustedHtml(value)}.',
  sources: ['packages/statebloom-lint-preset/rules/unsafe-directive-import.yml'],
  title: 'Import of an unsafe lit-html directive',
  url: 'https://docs.statebloom.dev/diagnostics/#unsafe-directive-import',
} as const satisfies DiagnosticEntry;

/** SB214: a view that renders many times between two frames, outside an input event. */
export const RENDERS_BETWEEN_FRAMES = {
  anchor: 'renders-between-frames',
  code: 'SB214',
  name: 'RENDERS_BETWEEN_FRAMES',
  rewrite:
    'Write data that arrives on its own with createFrameWriter() from @statebloom/view/async, or put writes that are one change in batch().',
  sources: ['packages/view/src/frame-commit-check.ts'],
  title: 'Many renders between two frames',
  url: 'https://docs.statebloom.dev/diagnostics/#renders-between-frames',
} as const satisfies DiagnosticEntry;

/** SB215: an effect of `state()` that still runs after its element was removed. */
export const EFFECT_OUTLIVES_ELEMENT = {
  anchor: 'effect-outlives-element',
  code: 'SB215',
  name: 'EFFECT_OUTLIVES_ELEMENT',
  rewrite:
    "Register the effect with the element, host.addDisposer(effect(...)), or start it in a controller's hostConnected() when it has to run again after a reconnect.",
  sources: [
    'packages/view/src/state-effects-check.ts',
    'packages/statebloom-lint-preset/rules/effect-without-disposer.yml',
  ],
  title: 'Effect that outlives its element',
  url: 'https://docs.statebloom.dev/diagnostics/#effect-outlives-element',
} as const satisfies DiagnosticEntry;

/** SB301: a host framework turned an `on*` callback prop into an event listener. */
export const CALLBACK_PROP_INTERCEPTED = {
  anchor: 'callback-prop-intercepted',
  code: 'SB301',
  name: 'CALLBACK_PROP_INTERCEPTED',
  rewrite:
    'Assign the callback as a DOM property (a ref in React and Svelte, .onX= in Vue, prop:onX= in Solid) instead of an event binding.',
  sources: ['packages/view/src/define-view-callback-collision-check.ts'],
  title: 'Callback prop taken for an event listener',
  url: 'https://docs.statebloom.dev/diagnostics/#callback-prop-intercepted',
} as const satisfies DiagnosticEntry;

/** SB302: an attribute value the prop's parse or validate rejected. */
export const INVALID_ATTRIBUTE_VALUE = {
  anchor: 'invalid-attribute-value',
  code: 'SB302',
  name: 'INVALID_ATTRIBUTE_FALLBACK',
  rewrite:
    'Pass a value the prop declaration accepts (its parse and validate), or remove the attribute to use the declared default.',
  sources: ['packages/view/src/define-view-attributes.ts', 'packages/view/src/invalid-value.ts'],
  title: 'Invalid attribute value',
  url: 'https://docs.statebloom.dev/diagnostics/#invalid-attribute-value',
} as const satisfies DiagnosticEntry;

/** SB303: `emit()` of an event the definition does not declare. */
export const UNDECLARED_EVENT = {
  anchor: 'undeclared-event',
  code: 'SB303',
  name: 'UNDECLARED_EVENT',
  rewrite: "Declare the event in the definition's events option, or emit a name that is declared.",
  sources: ['packages/view/src/define-view-element.ts'],
  title: 'Emitting an undeclared event',
  url: 'https://docs.statebloom.dev/diagnostics/#undeclared-event',
} as const satisfies DiagnosticEntry;

/** SB304: two `props` that resolve to one attribute name. */
export const DUPLICATE_ATTRIBUTE_NAME = {
  anchor: 'duplicate-attribute-name',
  code: 'SB304',
  name: 'DUPLICATE_ATTRIBUTE_NAME',
  rewrite: 'Give one of the two props a different key or a different attribute name.',
  sources: ['packages/view/src/define-view-definition.ts'],
  title: 'Two props with one attribute name',
  url: 'https://docs.statebloom.dev/diagnostics/#duplicate-attribute-name',
} as const satisfies DiagnosticEntry;

/** SB305: one name declared in both `props` and `properties`. */
export const INPUT_IN_TWO_CHANNELS = {
  anchor: 'input-in-two-channels',
  code: 'SB305',
  name: 'INPUT_IN_TWO_CHANNELS',
  rewrite:
    'Declare the name in only one of props (reflected attribute) and properties (property only).',
  sources: ['packages/view/src/define-view-definition.ts'],
  title: 'Input declared in both props and properties',
  url: 'https://docs.statebloom.dev/diagnostics/#input-in-two-channels',
} as const satisfies DiagnosticEntry;

/** SB306: an input named `content`. */
export const RESERVED_CONTENT_INPUT = {
  anchor: 'reserved-content-input',
  code: 'SB306',
  name: 'RESERVED_CONTENT_INPUT',
  rewrite:
    'Rename the props or properties entry; inputs.content already carries the light-DOM children.',
  sources: ['packages/view/src/define-view-definition.ts'],
  title: 'Reserved input name content',
  url: 'https://docs.statebloom.dev/diagnostics/#reserved-content-input',
} as const satisfies DiagnosticEntry;

/** SB307: an `events` entry with a blank name. */
export const EMPTY_EVENT_NAME = {
  anchor: 'empty-event-name',
  code: 'SB307',
  name: 'EMPTY_EVENT_NAME',
  rewrite: 'Name every entry of the events option with the event type a consumer listens for.',
  sources: ['packages/view/src/define-view-definition.ts'],
  title: 'Empty event name',
  url: 'https://docs.statebloom.dev/diagnostics/#empty-event-name',
} as const satisfies DiagnosticEntry;

/** SB308: a `cssStates` name that is not a CSS `<custom-ident>`. */
export const INVALID_CSS_STATE_NAME = {
  anchor: 'invalid-css-state-name',
  code: 'SB308',
  name: 'INVALID_CSS_STATE_NAME',
  rewrite:
    'Start the state name with a letter, underscore or dash, and use only letters, digits, underscores and dashes.',
  sources: ['packages/view/src/define-view-definition.ts'],
  title: 'Invalid CSS state name',
  url: 'https://docs.statebloom.dev/diagnostics/#invalid-css-state-name',
} as const satisfies DiagnosticEntry;

/** SB309: a required option of a published element that nobody set. */
export const MISSING_REQUIRED_OPTION = {
  anchor: 'missing-required-option',
  code: 'SB309',
  name: 'MISSING_REQUIRED_OPTION',
  rewrite:
    'Set the options the message names, as attributes or as properties in the task that adds the element.',
  sources: ['packages/view/src/declared-element-checks.ts'],
  title: 'Required option not set',
  url: 'https://docs.statebloom.dev/diagnostics/#missing-required-option',
} as const satisfies DiagnosticEntry;

/** SB310: children a published element has no use for. */
export const UNUSABLE_CHILDREN = {
  anchor: 'unusable-children',
  code: 'SB310',
  name: 'UNUSABLE_CHILDREN',
  rewrite:
    'Write the native control inside the tag, or leave the tag empty and set its label attribute, as the message shows.',
  sources: ['packages/view/src/declared-element-checks.ts'],
  title: 'Children the element cannot use',
  url: 'https://docs.statebloom.dev/diagnostics/#unusable-children',
} as const satisfies DiagnosticEntry;

/** SB311: an option written on the tag that belongs to the native control inside it. */
export const OPTION_OF_AUTHORED_CONTROL = {
  anchor: 'option-of-authored-control',
  code: 'SB311',
  name: 'OPTION_OF_AUTHORED_CONTROL',
  rewrite: 'Move the attribute from the tag to the native control you wrote inside it.',
  sources: ['packages/view/src/declared-element-checks.ts'],
  title: 'Option of the control written on the tag',
  url: 'https://docs.statebloom.dev/diagnostics/#option-of-authored-control',
} as const satisfies DiagnosticEntry;

/** SB312: a `formAssociated` option `defineView` cannot use, or an input or event that repeats it. */
export const FORM_ASSOCIATED_OPTION = {
  anchor: 'form-associated-option',
  code: 'SB312',
  name: 'FORM_ASSOCIATED_OPTION',
  rewrite:
    'Write formAssociated: formValue({ default }) with formValue from @statebloom/view/forms, and use host.field for the value, the name, disabled, required, input and change.',
  sources: ['packages/view/src/define-view-form-check.ts'],
  title: 'formAssociated option not usable',
  url: 'https://docs.statebloom.dev/diagnostics/#form-associated-option',
} as const satisfies DiagnosticEntry;

/** SB313: a host changed the children of a light DOM view after the view had captured them. */
export const CAPTURED_CHILDREN_CHANGED = {
  anchor: 'captured-children-changed',
  code: 'SB313',
  name: 'CAPTURED_CHILDREN_CHANGED',
  rewrite:
    'Give the defineView call shadow: shadowRoot(), with shadowRoot from @statebloom/view/shadow, or take the content that changes as a property of type Renderable.',
  sources: ['packages/view/src/captured-children-check.ts'],
  title: 'Children changed after the element took them',
  url: 'https://docs.statebloom.dev/diagnostics/#captured-children-changed',
} as const satisfies DiagnosticEntry;

/** SB401: `createVirtualList` selection or edits keyed by rank because `rowId` is missing. */
export const VLIST_RANK_IDENTITY = {
  anchor: 'virtual-list-row-identity',
  code: 'SB401',
  name: 'VLIST_RANK_IDENTITY',
  rewrite: 'Pass rowId: (row) => row.id to createVirtualList.',
  sources: ['packages/view/src/virtual-list.ts'],
  title: 'Virtual list without a row identity',
  url: 'https://docs.statebloom.dev/diagnostics/#virtual-list-row-identity',
} as const satisfies DiagnosticEntry;

/** SB402: `icon()` of a name nothing registered. */
export const UNREGISTERED_ICON = {
  anchor: 'unregistered-icon',
  code: 'SB402',
  name: 'UNREGISTERED_ICON',
  rewrite: 'Register the icon with registerIcons({ name: entry }) at boot, or correct the name.',
  sources: ['packages/view/src/icon.ts'],
  title: 'Unregistered icon name',
  url: 'https://docs.statebloom.dev/diagnostics/#unregistered-icon',
} as const satisfies DiagnosticEntry;

/** SB403: a dialog, menu, popover or tooltip built by hand where a primitive exists. Lint only. */
export const HAND_BUILT_OVERLAY = {
  anchor: 'hand-built-overlay',
  code: 'SB403',
  name: 'HAND_BUILT_OVERLAY',
  rewrite:
    'Use openDialog(), openAlertDialog() or openDrawer() from @statebloom/ui, or sb-popover, sb-menu, sb-tooltip, sb-select or sb-combobox from @statebloom/view.',
  sources: ['packages/statebloom-lint-preset/rules/hand-built-overlay.yml'],
  title: 'Hand-built overlay',
  url: 'https://docs.statebloom.dev/diagnostics/#hand-built-overlay',
} as const satisfies DiagnosticEntry;

/** SB404: an `sb-menu` inside the popup of another menu. */
export const NESTED_MENU = {
  anchor: 'nested-menu',
  code: 'SB404',
  name: 'NESTED_MENU',
  rewrite:
    'Use a submenu: follow an item of the outer menu with its popup as the next sibling, instead of nesting sb-menu.',
  sources: ['packages/view/src/nested-menu-check.ts'],
  title: 'Menu nested in a menu popup',
  url: 'https://docs.statebloom.dev/diagnostics/#nested-menu',
} as const satisfies DiagnosticEntry;

/** SB405: an interactive element or composite widget with no accessible name. */
export const UNNAMED_CONTROL = {
  anchor: 'unnamed-control',
  code: 'SB405',
  name: 'UNNAMED_CONTROL',
  rewrite:
    'Name the control with a label, a <label for>, text content, aria-label or aria-labelledby; the message says which fits the element.',
  sources: ['packages/view/src/name-check.ts'],
  title: 'Control without a name',
  url: 'https://docs.statebloom.dev/diagnostics/#unnamed-control',
} as const satisfies DiagnosticEntry;

/** SB406: an authored control with a role its element cannot work with. */
export const CONTROL_ROLE_CONFLICT = {
  anchor: 'control-role-conflict',
  code: 'SB406',
  name: 'CONTROL_ROLE_CONFLICT',
  rewrite: 'Remove the role attribute from the native control; the element sets the one it needs.',
  sources: ['packages/view/src/declared-element-checks.ts'],
  title: 'Authored control with another role',
  url: 'https://docs.statebloom.dev/diagnostics/#control-role-conflict',
} as const satisfies DiagnosticEntry;

/** SB407: built-in English text on a page in another language. */
export const UNTRANSLATED_TEXT = {
  anchor: 'untranslated-text',
  code: 'SB407',
  name: 'UNTRANSLATED_TEXT',
  rewrite:
    'Register a translation with provideMessages() from @statebloom/view/messages, or set the messages property of the element.',
  sources: ['packages/view/src/untranslated-text-check.ts'],
  title: 'Built-in text in English',
  url: 'https://docs.statebloom.dev/diagnostics/#untranslated-text',
} as const satisfies DiagnosticEntry;

/** SB408: a list or table with more cells rendered than it stays quick with. */
export const TOO_MANY_CELLS = {
  anchor: 'too-many-cells',
  code: 'SB408',
  name: 'TOO_MANY_CELLS',
  rewrite:
    'Give the grid a height, so that only the rows in view render, and it and its columns a width, so that only the columns in view do.',
  sources: ['packages/view/src/vlist-rows.ts'],
  title: 'Too many rendered cells',
  url: 'https://docs.statebloom.dev/diagnostics/#too-many-cells',
} as const satisfies DiagnosticEntry;

/** SB409: a selection column that is not shown, or whose checkboxes have no names of their own. */
export const SELECTION_COLUMN_SETUP = {
  anchor: 'selection-column-setup',
  code: 'SB409',
  name: 'SELECTION_COLUMN_SETUP',
  rewrite:
    'Set multiselectable together with selectionColumn, and give the grid a rowLabel function that returns what the user calls a row.',
  sources: ['packages/view/src/vlist-selection-column.ts'],
  title: 'Incomplete selection column',
  url: 'https://docs.statebloom.dev/diagnostics/#selection-column-setup',
} as const satisfies DiagnosticEntry;

/** SB410: a row height that is neither a number of pixels nor a CSS length above zero. */
export const ROW_HEIGHT_LENGTH = {
  anchor: 'row-height-length',
  code: 'SB410',
  name: 'ROW_HEIGHT_LENGTH',
  rewrite:
    "Set rowHeight to a number of pixels above zero, or to a CSS length with a unit and no percentage, such as 'calc(1lh + 0.75rem)'.",
  sources: ['packages/view/src/vlist-row-height.ts'],
  title: 'Row height that cannot be measured',
  url: 'https://docs.statebloom.dev/diagnostics/#row-height-length',
} as const satisfies DiagnosticEntry;

/** SB411: `rowHeight: 'auto'` in a grid whose rows cannot grow. */
export const ROW_GROWTH_SETUP = {
  anchor: 'row-growth-setup',
  code: 'SB411',
  name: 'ROW_GROWTH_SETUP',
  rewrite:
    "For rowHeight 'auto', call enableGrowingRows() from '@statebloom/view/growing-rows' before the grid is created, pass rowId, and keep to 1,000,000 rows.",
  sources: ['packages/view/src/vlist-row-height.ts'],
  title: 'Rows that cannot grow',
  url: 'https://docs.statebloom.dev/diagnostics/#row-growth-setup',
} as const satisfies DiagnosticEntry;

/** SB412: a `FormAssociatedElement` whose own form the browser validates before it submits. */
export const FORM_WITHOUT_NOVALIDATE = {
  anchor: 'form-without-novalidate',
  code: 'SB412',
  name: 'FORM_WITHOUT_NOVALIDATE',
  rewrite:
    'Write novalidate on the <form> in the template of the FormAssociatedElement; parseDraft decides what is valid.',
  sources: ['packages/view/src/native-validation-check.ts'],
  title: 'Form without novalidate',
  url: 'https://docs.statebloom.dev/diagnostics/#form-without-novalidate',
} as const satisfies DiagnosticEntry;

/** SB413: a pinned column that is declared after one that is not pinned. */
export const PINNED_COLUMN_ORDER = {
  anchor: 'pinned-column-order',
  code: 'SB413',
  name: 'PINNED_COLUMN_ORDER',
  rewrite: 'Declare the columns with pinned: true before all others in columns.',
  sources: ['packages/view/src/vlist-columns.ts'],
  title: 'Pinned column after others',
  url: 'https://docs.statebloom.dev/diagnostics/#pinned-column-order',
} as const satisfies DiagnosticEntry;

/** SB414: a keyboard shortcut that cannot be read, or that another one of its scope hides. */
export const SHORTCUT_SETUP = {
  anchor: 'shortcut-setup',
  code: 'SB414',
  name: 'SHORTCUT_SETUP',
  rewrite:
    'Give each shortcut of a scope keys of its own, written like "mod+shift+k", "g i" or "?", and none that another sequence starts with.',
  sources: ['packages/view/src/shortcut-check.ts'],
  title: 'Shortcut that cannot work',
  url: 'https://docs.statebloom.dev/diagnostics/#shortcut-setup',
} as const satisfies DiagnosticEntry;

/** SB415: components of `@statebloom/ui` on a page without their stylesheet. */
export const MISSING_STYLESHEET = {
  anchor: 'missing-stylesheet',
  code: 'SB415',
  name: 'MISSING_STYLESHEET',
  rewrite:
    'Without Tailwind, load @statebloom/ui/styles.css. In a Tailwind CSS file, import @statebloom/ui/variants.css and add an @source line for the dist of @statebloom/ui and of @statebloom/view. With styles of your own, set :root { --sb-styles: own }.',
  sources: ['packages/ui/src/stylesheet-check.ts'],
  title: 'Stylesheet of the components is missing',
  url: 'https://docs.statebloom.dev/diagnostics/#missing-stylesheet',
} as const satisfies DiagnosticEntry;

/** SB501: `as any` or `: any` on data read from a data store. Lint only. */
export const STORE_DATA_ANY_CAST = {
  anchor: 'store-data-any-cast',
  code: 'SB501',
  name: 'STORE_DATA_ANY_CAST',
  rewrite:
    'Type the store (createLocalStore<Todo>(...)) and use the typed projection, or parse the value, instead of casting it to any.',
  sources: ['packages/statebloom-lint-preset/rules/store-data-any-cast.yml'],
  title: 'any on store data',
  url: 'https://docs.statebloom.dev/diagnostics/#store-data-any-cast',
} as const satisfies DiagnosticEntry;

/**
 * SB601: a latency-budget gate whose measurement ran over budget: thrown in strict mode by an
 * application's own gate, or reported as a development warning by a library gate, which never throws.
 */
export const LATENCY_BUDGET_EXCEEDED = {
  anchor: 'latency-budget-exceeded',
  code: 'SB601',
  name: 'LATENCY_BUDGET_EXCEEDED',
  rewrite:
    "Make the measured work faster, or raise the budget for that gate on purpose. To report overruns without throwing, call setBudgetMode('lenient') at bootstrap or pass { mode: 'lenient' } to that gate; the library's own gates never throw.",
  sources: ['packages/view/src/latency-budget.ts', 'packages/view/src/vlist-input.ts'],
  title: 'Latency budget exceeded',
  url: 'https://docs.statebloom.dev/diagnostics/#latency-budget-exceeded',
} as const satisfies DiagnosticEntry;

/** Every diagnostic, in code order. Dropped from a production bundle unless reached from production code. */
export const DIAGNOSTICS: readonly DiagnosticEntry[] = [
  UNREGISTERED_ELEMENT,
  REGISTRATION_COLLISION,
  DUPLICATE_RUNTIME,
  MOUNT_HOST_FLUSH_LOOP,
  DEFINE_VIEW_FLUSH_LOOP,
  MOUNT_HOST_COMPOSE,
  RENDER_ERROR_CONTAINED,
  BARE_SIGNAL_READ,
  INERT_KEY_ATTRIBUTE,
  UNTRACKED_STATE_READ,
  SIGNAL_POLLING,
  REACTIVE_CYCLE,
  CLEANUP_OUTSIDE_SCOPE,
  STYLE_PROPERTIES_POSITION,
  SCRIPT_URL_REFUSED,
  SCRIPT_BINDING_REFUSED,
  EVENT_HANDLER_ATTRIBUTE,
  UNMARKED_MARKUP_BINDING,
  UNMARKED_SCRIPT_ADDRESS,
  UNSAFE_DIRECTIVE_IMPORT,
  RENDERS_BETWEEN_FRAMES,
  EFFECT_OUTLIVES_ELEMENT,
  CALLBACK_PROP_INTERCEPTED,
  INVALID_ATTRIBUTE_VALUE,
  UNDECLARED_EVENT,
  DUPLICATE_ATTRIBUTE_NAME,
  INPUT_IN_TWO_CHANNELS,
  RESERVED_CONTENT_INPUT,
  EMPTY_EVENT_NAME,
  INVALID_CSS_STATE_NAME,
  MISSING_REQUIRED_OPTION,
  UNUSABLE_CHILDREN,
  OPTION_OF_AUTHORED_CONTROL,
  FORM_ASSOCIATED_OPTION,
  CAPTURED_CHILDREN_CHANGED,
  VLIST_RANK_IDENTITY,
  UNREGISTERED_ICON,
  HAND_BUILT_OVERLAY,
  NESTED_MENU,
  UNNAMED_CONTROL,
  CONTROL_ROLE_CONFLICT,
  UNTRANSLATED_TEXT,
  TOO_MANY_CELLS,
  SELECTION_COLUMN_SETUP,
  ROW_HEIGHT_LENGTH,
  ROW_GROWTH_SETUP,
  FORM_WITHOUT_NOVALIDATE,
  PINNED_COLUMN_ORDER,
  SHORTCUT_SETUP,
  MISSING_STYLESHEET,
  STORE_DATA_ANY_CAST,
  LATENCY_BUDGET_EXCEEDED,
];

/** The entry for a code (`SB201`), anchor (`bare-signal-read`) or former name (`SIGNAL_STRINGIFIED`),
 * compared case-insensitively. */
export function findDiagnostic(query: string): DiagnosticEntry | undefined {
  const needle = query.trim().toLowerCase();
  return DIAGNOSTICS.find(
    (entry) =>
      entry.code.toLowerCase() === needle ||
      entry.anchor === needle ||
      entry.name.toLowerCase() === needle
  );
}
