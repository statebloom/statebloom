// The code samples of the docs site's Forms and "Async resources" pages
// (site/src/pages/forms.astro, site/src/pages/async-resources.astro), each a `docgen-example`
// region (site/scripts/lib/doc-examples.mjs) the page prints as is. forms-and-data.test.ts checks
// what the pages say each one does.
import {
  computed,
  createRef,
  defineView,
  html,
  nothing,
  ref,
  signal,
  type TemplateResult,
} from '@statebloom/view';
import { createAsyncResource, createLazyComponent, type AsyncState } from '@statebloom/view/async';
import { field } from '@statebloom/view/forms';

// docgen-example:start field
export const TitleForm = defineView({
  tag: 'docs-title-form',
  state: () => {
    const title = signal('');
    const submitted = signal(false);
    const error = computed(() =>
      submitted() && title().trim() === '' ? 'Enter a title.' : undefined
    );
    return { title, submitted, error };
  },
  template: ({ title, submitted, error }) => html`
    <form
      novalidate
      @submit=${(event: SubmitEvent) => {
        event.preventDefault();
        submitted.set(true);
      }}
    >
      ${field(
        { id: 'docs-title', label: 'Title', required: true, errorMessage: error() },
        ({ id, describedBy, ariaInvalid, ariaRequired }) =>
          html`<input
            id=${id}
            .value=${title()}
            aria-describedby=${describedBy ?? nothing}
            aria-invalid=${ariaInvalid}
            aria-required=${ariaRequired}
            @input=${(event: Event) => title.set((event.target as HTMLInputElement).value)}
          />`
      )}
      <button type="submit">Save</button>
    </form>
  `,
});
// docgen-example:end field

// docgen-example:start async-resource
const loadItems = async (signal: AbortSignal): Promise<string[]> => {
  const response = await fetch('/api/items', { signal });
  // `fetch` resolves for an HTTP error too; without this its body would be taken for the items.
  if (!response.ok) throw new Error(`/api/items answered ${response.status}`);
  return response.json();
};

// With a return type, a kind without a case is a type error.
const notice = (status: AsyncState<string[], unknown>): TemplateResult | typeof nothing => {
  switch (status.kind) {
    case 'idle':
    case 'success':
      return nothing;
    case 'loading':
      return html`<p role="status">Loading the items…</p>`;
    case 'refreshing':
      return html`<p role="status">Refreshing ${status.data.length} items…</p>`;
    case 'error':
      return html`<p role="alert">The items could not be loaded.</p>`;
    case 'stale':
      return html`<p role="alert">The items could not be refreshed. They may be out of date.</p>`;
  }
};

export const ItemList = defineView({
  tag: 'docs-item-list',
  state: (_inputs, host) => {
    const items = createAsyncResource<string[]>();
    host.addDisposer(() => items.dispose());
    const reload = () => void items.run(loadItems);
    reload();
    return { items, reload };
  },
  template: ({ items, reload }) => html`
    ${notice(items.status())}
    <ul>
      ${(items.data() ?? []).map((item) => html`<li>${item}</li>`)}
    </ul>
    <button type="button" @click=${reload}>Reload</button>
  `,
});
// docgen-example:end async-resource

// docgen-example:start lazy
const reportChart = createLazyComponent(async () => {
  // A separate chunk, fetched the first time load() is called.
  const { defineReportChart } = await import('./report-chart.js');
  return defineReportChart();
});

export const ReportPanel = defineView({
  tag: 'docs-report-panel',
  state: () => {
    const chart = createRef<HTMLDivElement>();
    const show = () => {
      // A click during the load, which `aria-disabled` does not stop, joins that load.
      reportChart.load().then(
        () => chart.value?.focus(),
        () => {} // the template shows the error
      );
    };
    return { chart, show };
  },
  template: ({ chart, show }) => {
    if (reportChart.data() !== undefined) {
      return html`<div tabindex="-1" ${ref(chart)}><docs-report-chart></docs-report-chart></div>`;
    }
    const loading = reportChart.loading();
    const failed = !loading && reportChart.error() !== undefined;
    // One button in every state before the chart: replacing or disabling it would drop focus.
    return html`
      ${loading ? html`<p role="status">Loading the chart…</p>` : nothing}
      ${failed ? html`<p role="alert">The chart could not be loaded.</p>` : nothing}
      <button type="button" aria-disabled=${loading ? 'true' : 'false'} @click=${show}>
        Show the chart
      </button>
    `;
  },
});
// docgen-example:end lazy
