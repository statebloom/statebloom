```html
<sb-error-state message="Members did not load." action-label="Retry"></sb-error-state>
```

Written this way, nothing shows before scripts load.

To have the message without scripts, write its lines inside the tag and mark each with `data-error-state-message` and `data-error-state-actions`. The heading
or the message decides the form. The tag is then the box, the element styles your lines where they are, and
the text attributes have no effect. An action is your own link or button, so `action-activate` does not fire.

```html
<sb-error-state>
  <p data-error-state-message>Members did not load.</p>
  <div data-error-state-actions><a href="/members">Retry</a></div>
</sb-error-state>
```

```ts
import { defineErrorState } from '@statebloom/ui/error-state';

defineErrorState(); // registers <sb-error-state>

document.querySelector('sb-error-state')!.addEventListener('action-activate', (event) => {
  if (event.detail.action === 'primary') retry();
});
```

It is always `role="alert"`, so it is announced at once. For a message that is no failure, or one the user
can close, use [`sb-callout`](/components/callout/).

## Framework
