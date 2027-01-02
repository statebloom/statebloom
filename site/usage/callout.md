A message that stays in the page, such as a warning above a form or the result of an action. It is what
other libraries call an alert or a banner.

```html
<sb-callout tone="warning" heading="Your trial ends in 3 days" description="Add a payment method."></sb-callout>
```

Written this way, nothing shows before scripts load.

To have the message without scripts, write its lines inside the tag and mark each with `data-callout-heading`, `data-callout-description` and `data-callout-action`. The heading
decides the form. The tag is then the box, the element styles your lines where they are, and the text
attributes have no effect.

```html
<sb-callout tone="warning">
  <h3 data-callout-heading>Your trial ends in 3 days</h3>
  <p data-callout-description>Add a payment method.</p>
  <div data-callout-action><a href="/billing">Add one</a></div>
</sb-callout>
```

```ts
import { callout, defineCallout } from '@statebloom/ui/callout';

defineCallout(); // registers <sb-callout>

callout({ tone: 'success', heading: 'Invitation sent', announce: true, dismissible: true });
```

**There is no `alert()`.** A factory of that name passes the type check without its import and opens the
browser's own alert. The element has no `role="alert"` either: it is silent unless you set `announce`, and
then it is spoken once, politely. Set `announce` on a message that answers something the user did. For a load
that failed and offers Retry, use [`errorState({ layout: 'banner' })`](/components/error-state/), which is
announced at once.

Each `tone` has its own icon and a word that a screen reader reads before the title. `heading` is plain text
unless you set `heading-level`. `action` is a property that takes one or two buttons.

With `dismissible`, the close button fires `dismiss` and then sets `hidden` on the tag. Cancel the event to
keep the message. If the focus was inside, it goes to `returnFocus()`, else to the next control after the
message, else to the one before, else to `<main>`. The message stays closed when the page renders again, and
nothing is remembered after a reload.

## Framework
