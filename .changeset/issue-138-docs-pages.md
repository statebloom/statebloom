---
'@statebloom/view': patch
'@statebloom/store': patch
'create-statebloom': patch
---

The agent skill (`skills/statebloom/SKILL.md` in `@statebloom/view`, and the copy `create-statebloom` writes into a new project) links the docs pages that replace the long Getting Started and Concepts pages: one page per concept (signals, computed values and effects; templates; defining components; composition and context; lifecycle and controllers; forms; async resources) and the Tools and Without a build step guides. Its "What the framework handles for you" rows point at those pages instead of anchors of `/concepts/` and `/getting-started/`, and the tutorial is listed under its new title (#138).

The scaffold's `vite.config.ts` marks its code as the sample the docs' Tools page prints; the file's code is unchanged. Doc comments of `MenuElement`, `PopoverElement`, `TooltipElement`, `createSyncBackSinks`, `EntityMutationAdapter` and the schema loader no longer refer to the application StateBloom was extracted from, and the `MenuElement` example no longer stops its generated API entry halfway through.
