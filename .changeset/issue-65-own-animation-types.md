---
'@statebloom/view': minor
---

Every entry of `@statebloom/view` now type-checks with TypeScript's default `"skipLibCheck": false` (#65). Before, it re-exported Motion's types, so a project that imported it type-checked Motion's `.d.ts` files and failed with `Cannot find name 'HTMLWebViewElement'`.

**Breaking:** `DOMKeyframesDefinition`, `AnimationOptions`, `AnimationPlaybackControls`, `OnPressStartEvent` and `OnHoverStartEvent` are now this package's own types instead of re-exports of Motion's, and `AnimationEngine` is declared with them instead of `typeof animate`/`hover`/`press`. They cover the keyframes, tween and spring options and gesture callbacks `AnimationController` uses; Motion-only options such as per-property transitions, a function `delay` and `type: 'inertia'` are gone. New type exports: `AnimationKeyframeValue`, `AnimationValueKeyframes`, `AnimationBezier`, `AnimationEasing`, `OnPressEndEvent` and `OnHoverEndEvent`. Migration: code that passes plain keyframes and tween or spring options needs no change; code that used a removed Motion option sets it per call on Motion's own `animate()` instead, and a test engine passed as `engine` implements the new `AnimationEngine` signatures.
