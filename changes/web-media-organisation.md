# web-media: library organisation

Branch: claude/web-media-organisation (merges claude/backend-media-consolidation)

## Changes
- Media library toolbar (src/modules/media/components/library-toolbar.tsx): file name search (type="search", labelled, debounced 300 ms, Enter sends at once, max 100 characters), type filter (All / Images / Videos / Audio, aria-pressed buttons), sort menu (native select: Newest first, Oldest first, Name A to Z / Z to A, Largest / Smallest first) and the existing status filter. Built from existing components only (Button, Input, Label, inputClasses); controls 44 px tall; no overflow on mobile.
- Everything is applied by the server (GET /api/v1/media ?q, ?kind, ?status, ?sort with its cursor), so the filters combine with each other, with ?project_id= and with "Load more files". Behaviour change: the status filter used to filter the loaded pages only; it is now sent to the server (results come from the whole library). The page still drops items that do not match status/kind, in case an older backend ignores those parameters.
- URL sync (src/modules/media/use-library-query.ts, library-query.ts): ?q=, ?kind=, ?status=, ?sort= (default omitted) and ?project_id= are read after hydration (the page stays prerendered) and written with history.replaceState; other URL parameters are kept; back/forward re-read them. Unknown values are ignored.
- Empty states: "No files yet" (or "No files in this project yet") without filters; with filters, "No files match "<search>"[ with these filters]." / "No files match these filters." and a "Clear search and filters" button (keeps the sort and project). A polite live region announces the number of files shown.
- A finished upload is added to the visible list only if it matches the current search and filters.
- Camera RAW: preview reason "raw" accepted by the parser and derived by derivePreview for image/x-adobe-dng, -canon-cr2, -canon-cr3, -nikon-nef, -sony-arw, -fuji-raf; message "Preview unavailable for RAW photos. The original is kept."; the six types added to ALLOWED_MEDIA_TYPES and declared from the extension (.dng .cr2 .cr3 .nef .arw .raf) when the browser leaves File.type empty or generic.
- Media API client: ListMediaQuery gains q, kind, sort; error messages for cursor_sort_mismatch and invalid_if_match. Types MediaListKind, MediaListSort, PreviewReason (from the generated OpenAPI types).

## Tests
- Unit: tests/unit/media-library-query.test.mjs (new), media-preview.test.mjs (raw).
- e2e (mocked): e2e/media-organisation.spec.ts (new: debounced search and URL, combined filters + sort + pagination from/to the URL, type filter, no results + clear, 44 px / no overflow, RAW message); media-library.spec.ts status test updated (server-side status, URL). Mock: q, kind, sort.
- e2e (live): e2e/media-organisation-live.spec.ts (new: search with literal % and _, sort, type filter, RAW file declared from its extension).
