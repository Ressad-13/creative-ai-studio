# Change notes

Every branch `claude/<track>-<topic>` adds exactly one change note here, named
`<track>-<topic>.md`. Track branches never edit CHANGELOG.md, PROJECT_STATUS.md or
FEATURES.md (coordinator-only files, see PARALLEL_DEVELOPMENT.md): the coordinator
folds the change notes into those documents after integration, so parallel
branches never conflict on them.

Format:

```
# <track>: <topic>

Branch: claude/<track>-<topic>
Features: <IDs from FEATURES.md, e.g. ACC-001, ACC-002>
Status proposed for each feature: <COMPLETED | IN_PROGRESS>, with the evidence (test names)

## Changes
- ...

## Interfaces
- Endpoints added or changed (contracts/openapi.json regenerated): ...
- Events, environment variables, migrations: ... (or "none")

## Tests run (commands and results)
- ...

## Limits and manual validation needed
- ...
```

A status is only proposed: it becomes COMPLETED in FEATURES.md when the coordinator
has checked the evidence after integration.
