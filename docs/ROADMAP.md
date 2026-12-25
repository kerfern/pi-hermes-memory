# Pi Hermes Memory — Roadmap

> Current status is derived from `package.json`, `CHANGELOG.md`, and `README.md`. Historical version plans live under `docs/archive/plans/` and are not live instructions.

## Current: 0.13.x

Pi Hermes Memory already provides:

- Persistent global and project Markdown memory.
- Policy-only prompt injection and opt-in legacy full injection.
- SQLite-backed memory and session indexing, FTS search, retention, and live backfill.
- Direct background LLM calls with a restricted subprocess fallback.
- Configurable review timeout and recent-message scope.
- Explicit model fallback chains and strict provider/model resolution.
- Trusted provider/auth extension loading in isolated child processes.
- Skills, auto-consolidation, correction detection, standing instructions, and tool-call-aware nudges.
- Project/worktree rebinding and project-scoped memory.
- Memory aging, context fencing, and usage-hit tracking.

## Near-term reliability work

- Keep direct and subprocess provider resolution behavior aligned.
- Strengthen tests around seat providers, auth adapters, and exact model catalogs.
- Extend retention and corruption-recovery coverage across SQLite runtimes.
- Keep docs and changelog tied to observable behavior rather than version-era plans.

## Longer-term candidates

These remain candidates, not committed release scope:

- Pluggable external memory backends.
- Opt-in external synchronization providers.
- Community skill discovery and distribution.
- Additional session search projection formats.
- Cross-agent memory interoperability.

## Contributing

Read `AGENTS.md`, `README.md`, and `CHANGELOG.md` before implementation. Run `npm run check` and `npm test` for changes. Add focused tests for behavior changes and update README/changelog for user-visible configuration or fixes.

Historical implementation plans from v0.1-v0.7 are archived under `docs/archive/plans/`. Release-specific task checklists there describe completed work only.
