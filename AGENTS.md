# Pi Hermes Memory

## Project overview

Pi Hermes Memory is a TypeScript Pi extension for persistent Markdown memory, project-scoped memory, session search, and background learning.

Current package status: release line at 0.13.0 and onward. `package.json` is the source of truth for the package version.

## Architecture

- Runtime: Pi extension API via jiti-loaded TypeScript.
- Entry point: `src/index.ts` registers tools, commands, and lifecycle handlers.
- Stores: Markdown files plus SQLite/FTS session and memory indexes.
- Default prompt mode: `policy-only`; full prompt injection remains available as `legacy-inject`.
- Background work: direct in-process LLM calls by default, with bounded Pi subprocess fallback.
- Project identity: git/repository root when available; otherwise the project directory name.
- Content safety: memory mutations pass the shared content scanner and schema-safe tool definitions.

## Key files

| File | Purpose |
|---|---|
| `src/index.ts` | Extension wiring and lifecycle registration |
| `src/config.ts` | Config parsing and defaults |
| `src/types.ts` | Shared types and message helpers |
| `src/store/memory-store.ts` | Core memory CRUD, capacity, and persistence |
| `src/store/sqlite/` | SQLite and FTS indexes and migration drivers |
| `src/handlers/background-review.ts` | Direct/subprocess background review |
| `src/handlers/pi-child-process.ts` | Restrictive child Pi argv and provider/auth extension loading |
| `src/handlers/commandcode-session.ts` | CommandCode session/provider integration |
| `src/handlers/session-flush.ts` | Compaction and shutdown flush |
| `src/tools/` | Memory, search, session-search, and skill tools |
| `README.md` | User-facing configuration and behavior |
| `CHANGELOG.md` | Release history |
| `docs/ROADMAP.md` | Current roadmap summary |
| `docs/archive/plans/` | Historical implementation plans; not live guidance |

## Strict background-model routing

The background-review and child paths support these route controls:

- `llmModelOverride`: exact qualified `provider/model` seat when one is required.
- `llmFallbackModels`: explicit ordered direct-transport fallback chain.
- `llmAllowImplicitFallback: false`: require exact canonical resolution and disable implicit active-session/default-model child retries.
- `childExtensionPaths`: trusted provider/auth extensions loaded by subprocesses.
- `reviewRecentMessages`: number of recent transcript messages sent to background review; `0` keeps the existing all-message behavior.

When strict mode is enabled, verify provider/model resolution in the live Pi catalog. Do not add implicit fallback or proxy behavior to work around a provider-resolution error.

## Development

```bash
npm run check
npm test
pi -e ./src/index.ts
```

Run focused tests while iterating, then `npm test` before merge or release. Keep provider and auth behavior secret-safe; never put credentials in config, tests, logs, or commits.

## Release and publishing

Releases are automated. Do not publish with `npm publish` manually.

- `.github/workflows/publish.yml`: npm publish and GitHub Release gate.
- `.github/workflows/release.yml`: one-dispatch version, changelog, tag, and publish flow.
- `docs/PUBLISHING.md`: release setup and recovery.
