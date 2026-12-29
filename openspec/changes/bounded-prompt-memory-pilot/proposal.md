## Why

Policy-only memory keeps stored memories out of the main system prompt, but background review, session flush, and correction prompts still embed every MEMORY, USER, and project entry. A large store then consumes prompt budget and adds unrelated noise to every background completion.

Tier: full. Capabilities: `background-review`, `session-flush`, `correction-detection`. Not breaking.

## What Changes

- Add a shared policy-only prompt memory selector that ranks whole entries by project-scoped full-text relevance to the current conversation, caps each global memory, user profile, and project memory section at 2,000 characters, skips database search for empty scopes, uses full-text ranking only through an already-open Session database handle, and falls back to newest entries when search misses or is unavailable after at most one failed search attempt per prompt build (including a cold database handle).
- Content-scan selected entries, reject reserved memory-context fence markers, and fence each selected section as memory context.
- Apply the selector to background review, direct session flush, and correction prompts only in `policy-only` mode; preserve full-entry joins in `legacy-inject`. Direct flush must recheck its remaining deadline after selection, pass only the remaining timeout, arm its shared abort timer after selection, and cancel only stalled auth or provider attempts at that deadline while allowing an already-started memory publication to finish and report its applied operations; background review rechecks session cancellation after its awaited failure-memory read before selection; successful no-op adds and store-returned failures are not counted as applied publication; a later rejected non-atomic review operation preserves the count of genuinely published operations regardless of rejection/cancellation ordering, and only a non-zero published count ends the direct chain so fallback models or handlers do not replay committed operations.
- Keep failure-memory selection, target routing, correction capture, subprocess prompt shapes, and frozen system-prompt injection behavior unchanged.
- Widen the internal memory search `project` option type to accept `null` as the existing specification requires.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `background-review`: policy-only review prompts select bounded, relevant memory per scope.
- `session-flush`: policy-only direct flush prompts select bounded, relevant memory per scope.
- `correction-detection`: policy-only correction prompts select bounded, relevant memory per scope.

## Impact

- **Code**: `src/handlers/background-review.ts`, `src/handlers/session-flush.ts`, `src/handlers/correction-detector.ts`, `src/store/sqlite-memory-store.ts`.
- **Tests**: `tests/handlers/background-review.test.ts`, `tests/handlers/session-flush.test.ts`, `tests/handlers/correction-detector.test.ts`, `tests/handlers/review-memory-ops.test.ts`, `tests/store/sqlite-memory-store.test.ts`.
- **Docs**: No README behavior claim changes.

## Out of scope

- Changing system-prompt injection, `memoryMode` defaults, memory capacity limits, consolidation, pruning, or retention.
- Adding a config key, embedding index, runtime dependency, storage format, tool, or command.
- Changing failure-memory selection, review cadence, flush budgets, or correction-save behavior.
