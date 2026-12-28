// What the page does with its own writes to the bookmarks it shows, until the store worker answers. The page
// gives this to `createOptimisticStore`, and the projection in bookmark-store.ts spreads it. Its imports are
// types, so it brings neither the engine nor the store core into the page.
// docgen-example:start optimistic-rows
import type { OptimisticProjection } from '@statebloom/local-first';
import type { BookmarkRow, BookmarkValue } from './bookmark-app';

export const bookmarkRows: OptimisticProjection<BookmarkRow, BookmarkValue> = {
  name: 'bookmarks',
  optimistic: {
    // The columns of BOOKMARK_OVERLAY_COLUMNS and no other: the query shows an edit of `sort_order` only
    // once the server's row has it, and an edit of `folder_id` never here.
    apply: (row, { title = row.title, url = row.url }) => ({
      ...row,
      optimistic: true,
      title,
      url,
    }),
    key: (row) => row.id,
    table: 'bookmarks',
  },
};
// docgen-example:end optimistic-rows
