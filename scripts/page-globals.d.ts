// What the scripts put on `window` in the pages they drive. The functions that read it run in the page, where
// no script can import a type.
/* eslint-disable typescript/no-explicit-any */
interface Window {
  __conformance: any;
  __contrast: any;
  __galleryAdded: any;
  __galleryBefore: any;
  __galleryDescribe: any;
  __galleryMotion: any;
  __galleryNested: any;
  __galleryOperable: any;
  __galleryOverlay: any;
  __galleryParent: any;
  __gallerySeen: any;
  __galleryStates: any;
  __galleryStops: any;
  __ready: any;
  probe: any;
}
declare const probe: any;

// `getAnimations()` returns the subclasses, which these read behind a check.
interface Animation {
  readonly animationName?: string;
  readonly transitionProperty?: string;
}
interface AnimationEffect {
  readonly pseudoElement?: string | null;
  readonly target?: Element | null;
}
