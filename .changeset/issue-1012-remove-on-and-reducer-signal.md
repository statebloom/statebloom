---
'@statebloom/view': minor
'create-statebloom': patch
---

**Breaking:** `on` and `reducerSignal` are removed (#1012). Migration: replace `effect(on(source, fn))` with `effect(() => { const value = source(); untrack(() => fn(value)); })`. Replace `reducerSignal(initial, apply)` with `const state = signal(initial)` and `state.set(apply(state.peek(), action))` where the action was dispatched.
