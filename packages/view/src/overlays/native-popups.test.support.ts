// The first `html` block of each of these component pages. `scripts/statebloom-guards/native-popups-markup.test.ts`
// holds the two equal: a package's tests read no file of the site, so that a change of the site runs none.
export const DOCUMENTED = {
  popover: `<sb-popover>
  <button type="button" data-popover-trigger popovertarget="share-panel">Share</button>
  <div id="share-panel" data-popover-content popover aria-label="Share">
    <a href="/plans/42">Link to this plan</a>
  </div>
</sb-popover>
`,
  menu: `<sb-menu>
  <button type="button" data-menu-trigger popovertarget="plan-menu">Plan</button>
  <div id="plan-menu" data-menu-content popover>
    <a href="/plans/42/history" data-menu-item>History</a>
    <a href="/plans/42/settings" data-menu-item>Settings</a>
    <button type="button" data-menu-item>Duplicate</button>
  </div>
</sb-menu>
`,
  menubar: `<sb-menubar aria-label="Editor">
  <button type="button" data-menubar-item popovertarget="file-menu">File</button>
  <div id="file-menu" data-menu-content popover>
    <a href="/files/new" data-menu-item>New file</a>
    <button type="button" data-menu-item>Save</button>
  </div>
  <button type="button" data-menubar-item popovertarget="help-menu">Help</button>
  <div id="help-menu" data-menu-content popover>
    <a href="/help/keys" data-menu-item>Keyboard shortcuts</a>
  </div>
</sb-menubar>
`,
  'context-menu': `<sb-context-menu>
  <button type="button" data-context-menu-trigger popovertarget="report-menu">Quarterly report</button>
  <div id="report-menu" data-context-menu-content popover aria-label="Quarterly report">
    <a href="/reports/q3" data-context-menu-item>Open</a>
    <button type="button" data-context-menu-item>Rename</button>
  </div>
</sb-context-menu>
`,
} as const;
