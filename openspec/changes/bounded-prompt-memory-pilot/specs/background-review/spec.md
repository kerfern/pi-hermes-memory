## MODIFIED Requirements

### Requirement: Direct completion result classification
The extension SHALL classify direct completion outcomes as success with applied operations, clean empty results, parse errors, provider errors, missing authentication, or aborts, and SHALL preserve provider error text.

#### Scenario: Clean empty response
- **WHEN** the provider stops cleanly (`stopReason: "stop"`) with no text in either channel, or with thinking output that contains no parsable operations object
- **THEN** the result is `ok: true, appliedCount: 0, fallbackReason: "empty_response"`

#### Scenario: Empty operations list
- **WHEN** the model output parses to an operations array of length 0
- **THEN** the result is `ok: true, appliedCount: 0, fallbackReason: "empty"` and the chain stops

#### Scenario: Parse error
- **WHEN** non-empty text-channel output cannot be parsed into operations, or thinking-channel output yields no parsable operations and the stop reason is not `stop` (for example `length` truncation)
- **THEN** the result is `ok: false, appliedCount: 0, fallbackReason: "parse_error"` and the next model is tried if available

#### Scenario: Operation application error
- **WHEN** parsed operations reject without publishing any operation, including an atomic plan rejection, a non-atomic operation rejection before publication, or only successful duplicate no-op adds followed by a rejection
- **THEN** the result is `ok: false, appliedCount: 0, fallbackReason: "provider_error"` carrying the apply error text
- **AND** the next fallback model is tried if available

#### Scenario: Returned store failures are skipped
- **WHEN** a non-atomic store operation returns `{success: false}` (for example a write conflict) after only duplicate no-op adds without publishing any mutation
- **THEN** it increments `skippedCount` and direct completion returns `ok: true, appliedCount: 0` without trying a fallback model

#### Scenario: Partial publication stops fallback replay
- **WHEN** a non-atomic review operation publishes a mutation and a later operation rejects regardless of cancellation ordering
- **THEN** the result is `ok: true` with `appliedCount` counting only published mutations and the chain is terminal so another model or handler does not replay committed operations

#### Scenario: Provider error response
- **WHEN** the provider response has `stopReason: "error"`
- **THEN** it is treated as a provider error carrying the response's error message, not as a parse error

#### Scenario: Extension-registered provider on an old host
- **WHEN** completion fails with `No API provider registered for api` and the host cannot stream through its model registry
- **THEN** the error text includes a hint to upgrade Pi to 0.86.0 or later
- **AND** no upgrade hint is added when the host can stream through the registry

#### Scenario: Thinking-only provider misconfiguration notice
- **WHEN** a provider returns the entire answer in the thinking channel with an empty text channel
- **THEN** the extension logs a provider-misconfiguration notice including the model reference and `Ask your Pi to fix this as well.` at most once per process state
- **AND** a normal text-channel answer does not log that notice

### Requirement: Applying review operations
The extension SHALL apply validated review operations to the appropriate memory stores, skipping invalid or unavailable targets, and SHALL stop applying on abort.

#### Scenario: Add, replace, and remove operations
- **WHEN** operations target `memory`, `user`, or an available project store with valid content/deltas
- **THEN** `add` calls the store add operation, `replace` requires both `old_text` and non-blank `content`, and `remove` requires `old_text`
- **AND** successful mutations increment `appliedCount` while successful duplicate no-ops (`changed: false`), store-returned failures (`success: false`), and invalid operations increment `skippedCount`

#### Scenario: Project target unavailable
- **WHEN** an operation targets `project` and no project store exists
- **THEN** it is skipped without calling the global store

#### Scenario: Failure target
- **WHEN** an operation adds a failure target
- **THEN** it is stored as a failure using `category` (default `failure`), optional `failure_reason`, and the current project name as project attribution

#### Scenario: Abort stops remaining operations
- **WHEN** the abort signal is already aborted before applying
- **THEN** no operations are applied, every operation is counted as skipped, and the result has `aborted: true` and `appliedCount: 0`
- **AND** an abort mid-list stops further operations and skips the remaining ones

#### Scenario: Atomic plan validation and shrink
- **WHEN** an atomic shrink plan is requested
- **THEN** an empty plan, mixed or missing target, target differing from the expected target, or unavailable project store is rejected with an explanatory error and zero applied operations
- **AND** a plan is rejected without mutation when the resulting total length would not be smaller than the current total, or when a replacement would discard sibling facts in a multi-sentence or multi-line entry
- **AND** a valid atomic plan applies all operations as one atomic mutation, rolling back entirely on failure and reporting `appliedCount` equal to the plan length only on success

## ADDED Requirements

### Requirement: Bounded policy-only review memory selection
In `policy-only` mode the extension SHALL select whole entries for review current memory, user profile, and project memory sections by project-scoped full-text relevance to the review conversation, limited to 2,000 characters per scope, SHALL skip database search for empty scopes, and SHALL fall back to newest entries when search misses or is unavailable after at most one failed search attempt per prompt build.

#### Scenario: Full-text relevance chooses review entries
- **WHEN** a policy-only review conversation shares terms with an older memory entry but not newer entries
- **THEN** the review prompt includes the matching entry and excludes the newer non-matching entries

#### Scenario: Review scopes stay isolated
- **WHEN** matching entries exist globally, in the user profile, under the active project, and under another project in policy-only mode
- **THEN** global memory, user, and project sections contain only their own scoped entries and never another project's entries

#### Scenario: Review budget bounds each scope
- **WHEN** policy-only review candidates exceed 2,000 characters for a scope
- **THEN** the prompt includes whole entries fitting within that scope's budget and omits entries that would exceed it

#### Scenario: Review falls back to newest entries
- **WHEN** full-text search is unavailable or matches no entry during a policy-only review
- **THEN** the review prompt includes the newest whole entries that fit each scope's budget


#### Scenario: Empty review scopes avoid database search
- **WHEN** all memory scopes for a policy-only review are empty
- **THEN** selection performs no database search and the prompt memory sections remain empty

#### Scenario: Failed search is not retried across review scopes
- **WHEN** a database busy or unavailable error occurs during the first non-empty scope search for a policy-only review
- **THEN** selection does not search the database for later scopes and fills each scope from newest entries within budget

#### Scenario: Review database handle is cold
- **WHEN** the Session database handle has not been opened for a policy-only review
- **THEN** selection falls back to newest entries without opening the database

### Requirement: Review selected memory safety and legacy parity
Policy-only review prompt memory sections SHALL omit entries rejected by content scanning or containing reserved memory-context fence markers (including tag case, whitespace, and attribute variants) and SHALL fence each non-empty section as memory context; `legacy-inject` review prompts SHALL keep full-entry joins.

#### Scenario: Unsafe review entries are omitted and safe entries fenced
- **WHEN** a policy-only review scope contains an entry rejected by content scanning and a safe entry
- **THEN** the prompt omits the rejected entry and wraps the safe selection in a memory-context fence

#### Scenario: Reserved fence markers are omitted from review prompts
- **WHEN** a policy-only review scope contains an entry with reserved memory-context markers and a safe entry
- **THEN** the review prompt omits the marker-bearing entry in both search and fallback paths and includes only the safe fenced selection

#### Scenario: Legacy review prompt keeps all entries
- **WHEN** a review runs in `legacy-inject` mode
- **THEN** all unfiltered memory, user, and project entries appear in the prompt sections as before
