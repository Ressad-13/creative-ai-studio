<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## Parallel development (project rules)

- Read `PARALLEL_DEVELOPMENT.md` before working on a `claude/<track>-<topic>` branch: change only the paths of your track (`.github/tracks.json`), the generated files and one change note in `changes/`. `python3 scripts/check_scope.py` must pass.
- API changes: edit the FastAPI code, then run `python backend/scripts/export_openapi.py` and `npm run api:types`; never edit `contracts/openapi.json` or `src/types/api.generated.ts` by hand (`API_CONTRACTS.md`).
- New backend module: `python backend/scripts/new_module.py <name>` (from `backend/`); routes are registered automatically.
- No paid service, paid dependency, trial or non-standard CI runner without the owner's explicit authorization. Never merge a branch, never change `main`.
