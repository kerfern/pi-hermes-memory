# Design: Bounded policy-only prompt memory

## Context

In `legacy-inject` mode stored memory is injected into the system prompt from the frozen snapshot. In `policy-only` mode the system prompt contains only policy and standing instructions, but three background prompts still concatenate every entry from `MemoryStore.getMemoryEntries()` and `getUserEntries()`:

- background review (`src/handlers/background-review.ts`) builds both direct and subprocess prompts;
- direct session flush (`src/handlers/session-flush.ts`) builds the direct user prompt; the subprocess message intentionally has no memory sections;
- correction saves (`src/handlers/correction-detector.ts`) build the shared direct/subprocess prompt body.

With large stores these sections dominate the prompt even though only a few entries are relevant to the current conversation.

## Goals and non-goals

Goals: bound each memory, user, and project section in policy-only background prompts; prefer entries relevant to the conversation; preserve existing legacy behavior and failure-memory handling; add no new dependency or storage.

Non-goals: system-prompt injection changes, configurable budgets, semantic embeddings, pruning/consolidation, changes to model routing or failure memories.

## Decision

Put a shared `selectPromptMemories` helper in `src/handlers/background-review.ts` next to the existing prompt builders and failure formatter. It accepts the memory config, optional `DatabaseManager`, active project name, conversation query text, and the store/projectStore snapshots (global memory and user entry arrays, and the active project memory array). It returns `{ currentMemory, currentUser, currentProject }`.

Behavior:

1. If `config.memoryMode !== "policy-only"`, return the existing full joins (`ENTRY_DELIMITER`) so `legacy-inject` and tests without a mode retain current behavior.
2. In `policy-only` mode, for each available scope run `searchMemories` with the conversation query and exact scope filters:
   - global memory: `{ target: "memory", project: null }`;
   - user profile: `{ target: "user", project: null }`;
   - project memory: `{ target: "project", project: activeProjectName }`.
   `searchMemories` currently types `project?: string`; widen it to `string | null`, matching its existing runtime behavior and the memory-search specification.
3. Collect whole entries from search hits in rank order, skipping entries that fail `scanContent`, contain reserved memory-context fence markers (`<memory-context` or `</memory-context` tags with optional whitespace, attributes, or case variants, or `═══ END MEMORY ═══` with optional whitespace), duplicate a selected entry, are absent from the supplied store snapshot, or would exceed the 2,000-character budget for that scope. Use `ENTRY_DELIMITER.length` for separators. Check whole-entry length before content scanning so oversized entries are rejected without regex work, and stop once no remaining budget can fit another entry.
4. Empty scopes skip database search entirely. Database search runs only when `DatabaseManager.isOpen()` is already true so a cold handle is never opened or migrated from prompt selection; if the database is cold or unavailable (after at most one failed search attempt per prompt build), the query has no usable terms, or search yields no selectable entry, fall back to iterating the supplied store entries newest-first, applying the same fence-marker, content-scan, whole-entry, duplicate, and 2,000-character rules; later scopes in the same prompt build skip search after the first database error so a busy database cannot multiply its open wait.
5. Return an empty string for a scope with no selected entries so existing prompt builders still render `(empty)`. For non-empty policy-only selections wrap the entries with `fenceMemoryContext`; handlers do not add a second fence.
6. Query text is the conversation part text for review and flush, and the correction text plus recent conversation parts for correction saves. Failure-memory selection stays in `formatExistingFailures` (newest-first whole entries, 2,000 chars, separate fence) and is not routed through this selector.

Integration: each handler replaces only the three store joins used for its prompt inputs with one selector call. Routing guidance, section headers, transport shapes, review thresholds, flush budget ceilings, correction rate limiting, failure storage, and system-prompt injection stay unchanged. Because selection is synchronous, direct session flush rechecks the clock after selection, skips direct and subprocess work when the deadline is exhausted, passes only the remaining timeout to the direct completion call, and arms a scoped shared abort timer after selection whose fiber computes the duration remaining at start; background review also rechecks session cancellation immediately after its awaited failure-memory disk read before starting synchronous selection; the fallback chain observes that shared abort signal and the direct completion call races only its auth lookup and provider-attempt chain against that signal (rechecking an already-aborted signal when the cancellation watcher installs) so stalled auth lookups or abort-ignoring providers stop and return the existing `aborted` result before any write; a memory publication that has already started is allowed to settle and report its applied operations so resource shutdown waits for ownership accounting; successful duplicate adds are marked as no-changes (`changed: false`) and do not increment the applied count; if a later non-atomic review operation rejects while earlier operations actually published, regardless of whether cancellation had fired, the published count is preserved and the partial result is terminal so fallback models or handlers do not replay committed operations, while rejection after only no-op successes still allows fallback.

## Compatibility and failure handling

- No config key, storage format, command, tool, or dependency changes.
- SQLite and memory-row reads are read-only; empty scopes are not searched, search failures/absence fall back to snapshot entry arrays after at most one failed attempt per prompt build, and never fail a background prompt.
- Reserved memory-context fence markers are omitted so persisted memory cannot forge or close a prompt fence; legacy full-entry joins remain unchanged by contract.
- The selector never mutates usage-hit counts (the search tool owns those signals).
- Legacy-inject output remains byte-identical because it takes the original join path.
- The 2,000-character constant is shared between failure formatting and selection semantics but each scope has its own budget; the fence overhead is outside the stored-entry budget.

## Resource lifecycle

No locks, child processes, or new resources are acquired. The direct flush path links a scoped abort timer to the existing deadline after selection; its duration is computed inside the timer fiber. `DatabaseManager` is owned by existing extension lifecycle and only queried synchronously through `searchMemories` when `isOpen()` is already true; prompt selection never opens a cold handle. Any thrown query/read error is caught inside the selector, marks the database unavailable for remaining scopes in the same prompt build, and resolves by the newest-entry fallback before the handler proceeds.

## Alternatives considered

- Embedding/semantic retrieval: rejected for the pilot (new dependency, storage, and model cost).
- Configurable prompt budget: rejected to avoid public config surface before pilot evidence.
- Pruning failure/memory stores: out of scope; reversible bounded retrieval is the first step.
- Selector inside `MemoryStore`: rejected because SQLite search already lives in the store layer and prompt assembly belongs with handlers.

## Risks

- FTS misses or natural-language query broadening can prefer stale matching entries over newer relevant entries when both match; fallback covers zero-match cases. Tests pin relevance ordering, scope isolation, budget, fence-marker rejection, filtering/fencing, subprocess parity, flush remaining-budget behavior, and legacy preservation.
- If SQLite mirror lags the Markdown snapshot, filtering hits to supplied snapshot entries may fall back to newest entries; this is intentionally safe and preserves frozen-snapshot behavior for handler prompts.
