# web: design-system

Branch: claude/web-design-system (from claude/integration-1d at 576fc9f)
Scope: design tokens, light/dark themes, shared components, app shell, dashboard, /design showcase.

## Changes
- Tokens (`src/app/globals.css`): deep neutral canvas with stepped surfaces (surface-sunken < canvas < surface <
  surface-raised < surface-hover), overlay, lines, three text levels, one signature accent (iris) with `accent-fg` for accent
  text, highlight, success/warning/danger/info, focus ring; radius (sm/md/lg/xl), elevation (panel/raised/overlay), motion
  (`--duration-fast|base|slow`, `ease-standard|emphasized|exit`), type scale (`text-2xs`, `text-heading`, `text-title`,
  `text-display`, `tracking-eyebrow`). Under prefers-reduced-motion all durations are 0 and animations/transitions stop.
- Fonts: Geist and Geist Mono variable woff2, SIL OFL 1.1, self-hosted in `public/fonts/geist/` (licence `OFL.txt`, source in
  `README.md`), loaded with `next/font/local` (replaces `next/font/google`, which downloaded from Google at build time).
- Themes: system / light / dark. `src/lib/theme.ts` (pure helpers + serialized boot function) runs as an inline script in
  `<head>` before first paint (allowed by the existing CSP `script-src 'unsafe-inline'`; no nonce needed), sets
  `<html data-theme>`; preference in localStorage `cas.theme` ("system" removes the key). `ThemeProvider` follows the OS
  setting live and other tabs. Without JavaScript the dark tokens apply. theme-color meta per color scheme.
- Contrast: `src/lib/contrast.ts`; `tests/unit/design-tokens.test.mjs` parses globals.css and checks WCAG AA for every text
  token on every surface, buttons, tinted pills, focus ring, in both themes.
- Components (`src/components/ui`, existing props/exports unchanged): Button gains variants `outline`, `subtle`, sizes `lg`,
  `iconSm`, `loading`; `sm`/`iconSm` grow to 44 px on touch (pointer: coarse); new `IconButton`, `Spinner`, `Progress`
  (determinate/indeterminate), `Badge`, `EmptyState`, `Select`, `Textarea`, `Switch`, `Slider`, `SegmentedControl` (radiogroup,
  roving focus), `Menu`/`MenuItem`/`MenuRadioItem` (APG menu button: arrows, Home/End, typeahead, Escape returns focus,
  outside click/Tab closes), `Tabs`, `Tooltip` (hover delay, focus, Escape), `Sheet` (bottom sheet on phones, side panel from
  sm), `Panel` + `InspectorSection`; `src/components/feedback/toast.tsx` (polite and assertive live regions, pause on
  hover/focus, errors stay until dismissed). Icon set extended (sun, moon, monitor, chevrons, sidebar, settings, more, layers,
  sliders, swatch, activity, bell, minus, grid) and `iconNames` exported. Dialog/mobile drawer use the overlay tokens.
- Shell: collapsible desktop sidebar (icons only, state in localStorage `cas.sidebar`, applied before paint), studio groups
  with honest status (not started: "Soon"; in progress: warning dot + screen-reader text), top bar with page context, theme
  menu and account menu (signed in: settings + sign out; signed out: "Sign in" link). No search field (no search feature).
- Dashboard: removed the stale "Foundation" checklist and note (it said authentication was not done). Real data only:
  recent projects (unchanged logic; signed out now invites to sign in), new "Media library" card with the 5 latest files from
  GET /api/v1/media (no totals: the API has no count), backend status, studios from `src/config/modules.ts` (in-progress ones
  highlighted, not-started ones say "Not available yet"), library and tools list. No activity feed and no assistant.
- `/design` page (`src/app/design`): tokens with live contrast ratios, type scale, radius/elevation/motion, every component;
  demo values are labelled as examples.

## Coordinator-only file touched
- `src/proxy.ts`: allow the single-segment page `design` (otherwise the proxy answers 404). 3 lines.
- No package.json or next.config.ts change (no new dependency).

## Tests
- Unit: `tests/unit/theme.test.mjs` (theme + sidebar helpers and boot scripts), `tests/unit/design-tokens.test.mjs`.
- e2e `e2e/design-system.spec.ts`: theme switch applies and persists, applied before hydration, system follows the OS
  live, keyboard menu, contrast in both themes, no horizontal scroll, visible focus, reduced motion, sidebar collapse,
  segmented control/tabs/toasts, 44 px targets on phones.
- `e2e/dashboard.spec.ts` adjusted: signed-out copy ("Sign in to see your projects"); cover queries filtered by project_id
  because the new Media library card also lists media.

## Limits
- Without JavaScript the theme is always dark. Tooltips are hints only (on touch they appear on focus).
- Menus are positioned with CSS (no collision detection); fine for the shell, revisit for menus near screen edges.
