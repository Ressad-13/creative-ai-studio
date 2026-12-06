# creative-ai-studio
Professional AI-powered photo editing, video creation, generation and post-production platform.

> **Current state:** roadmap phase 1 (foundation). The web application shell, navigation, dashboard and design system exist. **No creative or AI engine is implemented yet.** Every module page only describes its planned scope. See [PROJECT_STATUS.md.](PROJECT_STATUS.md.) for the verified status.

## Requirements

- Node.js **20.9 or later** (developed and verified with Node.js 22.23)
- npm 10 or later

## Installation

```bash
git clone https://github.com/Ressad-13/creative-ai-studio.git
cd creative-ai-studio
npm install
```

Optional: copy `.env.example` to `.env.local`. The frontend currently reads only `NEXT_PUBLIC_APP_NAME`, and it falls back to "Creative AI Studio" if that variable is not set. The other variables are reserved for the future backend. Never put secrets in `NEXT_PUBLIC_*` variables, because those variables are sent to the browser.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Development server on http://localhost:3000 |
| `npm run build` | Production build |
| `npm start` | Serve the production build (run `npm run build` first) |
| `npm run typecheck` | Generate route types, then run `tsc --noEmit` (strict mode) |
| `npm run lint` | ESLint (Next.js core-web-vitals + TypeScript rules) |
| `npm run check` | Type check, lint, then production build |

## Technology

| Area | Choice |
| --- | --- |
| Framework | Next.js 16.5 (App Router, Turbopack, Cache Components) |
| UI | React 19.3 |
| Language | TypeScript 5, `strict: true` |
| Styling | Tailwind CSS 4.3 with CSS-variable design tokens |
| Linting | ESLint 10 with `eslint-config-next` |

There are no runtime dependencies besides `next`, `react` and `react-dom`. Icons are an in-house SVG set (`src/components/ui/icon.tsx`). The Geist fonts come from `next/font`, which downloads them at build time and serves them from the app. The browser makes no request to Google.

## Project structure

```
src/
  app/                    Routes (App Router)
    layout.tsx            Root layout: fonts, metadata, AppShell
    page.tsx              Dashboard
    [module]/page.tsx     Status page of each registered module (prerendered)
    loading.tsx           Route loading state
    error.tsx             Route error boundary (inside the shell)
    global-error.tsx      Root-layout error boundary
    not-found.tsx         404 page
    globals.css           Design tokens and base styles
    icon.svg              App icon
  components/
    ui/                   Generic primitives: Button, Card, StatusBadge, Icon, Skeleton
    layout/               AppShell, sidebar and mobile navigation, PageHeader
    feedback/             Shared ErrorState
  modules/
    dashboard/            Dashboard view and foundation checklist
    workspace/            Module overview page for modules not built yet
  config/
    app.ts                Non-secret application configuration
    modules.ts            Module registry (single source of truth)
    navigation.ts         Navigation derived from the registry
  lib/                    Small utilities
  types/                  Shared types
```

Folders such as `services/`, `hooks/` and `stores/` are not created yet. They will be added together with the code that needs them, so the tree holds no empty placeholders.

### Conventions

- **Module registry:** to add a module, add an entry to `src/config/modules.ts`. The navigation, the dashboard and the route at `/<module-id>` update automatically. The `status` field must match reality: only set `completed` once the module's processing engine works and its tests pass.
- **Design tokens:** colors, shadows and animations are CSS variables in `globals.css`. Tailwind exposes them as semantic utilities (`bg-surface`, `text-fg-muted`, `border-line`, `bg-accent`…). Do not use raw color values in components. Dark is the default theme. A light token set exists under `[data-theme="light"]` but is not exposed in the UI yet.
- **Errors:** route errors render `ErrorState` inside the shell, so navigation keeps working. Raw error messages are never displayed (SECURITY.md §4). Only the server digest is shown.
- **Loading:** `loading.tsx` provides a skeleton. `Skeleton` respects `prefers-reduced-motion`.
- **Accessibility:** skip link, landmarks, `aria-current` on the active link, visible focus rings, 44 px minimum touch targets, and a mobile drawer based on the native `<dialog>` element (focus trap, Escape to close).

## Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md): target architecture
- [ROADMAP.md](ROADMAP.md): development phases
- [FEATURES.md](FEATURES.md): functional specification
- [AI_MODELS.md](AI_MODELS.md): AI model registry requirements
- [TECHNICAL_DECISIONS.md](TECHNICAL_DECISIONS.md): decision register
- [SECURITY.md](SECURITY.md): security policy
- [CONTRIBUTING.md](CONTRIBUTING.md): workflow
- [DEVELOPMENT_RULES.md.](DEVELOPMENT_RULES.md.): development rules
- [PROJECT_STATUS.md.](PROJECT_STATUS.md.): verified implementation status
