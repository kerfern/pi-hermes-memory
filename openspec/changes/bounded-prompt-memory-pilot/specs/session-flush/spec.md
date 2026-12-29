## MODIFIED Requirements

### Requirement: Compact and shutdown time budgets
The extension SHALL cap compact flushes at `flushCompactTimeoutMs` (default 60,000 ms, configured values honored) and shutdown flushes at a fixed 10,000 ms independent of `flushCompactTimeoutMs`, treating a non-positive timeout as a silent skip.

#### Scenario: Compact ceiling
- **WHEN** `flushCompactTimeoutMs` is unset and prior selection consumes no time
- **THEN** the compact flush direct completion timeout is 60,000 ms

#### Scenario: Configured compact ceiling
- **WHEN** `flushCompactTimeoutMs` is 120,000 ms and prior selection consumes no time
- **THEN** the compact flush direct completion timeout is 120,000 ms

#### Scenario: Shutdown fixed cap
- **WHEN** `flushCompactTimeoutMs` is 120,000 ms and a shutdown flush is attempted with subprocess transport
- **THEN** the child budget is 10,000 ms (10,000 ms plus 5,000 ms watchdog grace for the outer exec timeout)

#### Scenario: Non-positive budget
- **WHEN** `flushCompactTimeoutMs` is 0 or negative
- **THEN** no direct completion or child process runs and no notification is shown

## ADDED Requirements

### Requirement: Bounded policy-only flush memory selection
In `policy-only` mode direct session flush prompts SHALL select whole entries for current memory, user profile, and project memory sections by project-scoped full-text relevance to the flush conversation, limited to 2,000 characters per scope, SHALL skip database search for empty scopes, and SHALL fall back to newest entries when search misses or is unavailable after at most one failed search attempt per prompt build.

#### Scenario: Flush relevance chooses memory entries
- **WHEN** a policy-only direct flush conversation shares terms with one older entry and not newer entries
- **THEN** the direct flush prompt includes the matching entry and excludes the newer non-matching entries

#### Scenario: Flush scopes stay isolated
- **WHEN** matching entries exist globally, in the user profile, and under the active and another project in policy-only mode
- **THEN** the direct flush prompt contains each scope's own entries and omits the other project's entries

#### Scenario: Flush budget bounds each scope
- **WHEN** policy-only flush candidates exceed 2,000 characters for a scope
- **THEN** the prompt includes whole entries fitting within that scope's budget and omits entries that would exceed it

#### Scenario: Flush falls back to newest entries
- **WHEN** full-text search is unavailable or matches no entry during a policy-only flush
- **THEN** the direct flush prompt includes the newest whole entries that fit each scope's budget


#### Scenario: Empty flush scopes avoid database search
- **WHEN** all memory scopes for a policy-only flush are empty
- **THEN** selection performs no database search and the prompt memory sections remain empty

#### Scenario: Failed search is not retried across flush scopes
- **WHEN** a database busy or unavailable error occurs during the first non-empty scope search for a policy-only flush
- **THEN** selection does not search the database for later scopes and fills each scope from newest entries within budget

#### Scenario: Flush database handle is cold
- **WHEN** the Session database handle has not been opened for a policy-only flush
- **THEN** selection falls back to newest entries without opening the database

### Requirement: Flush selected memory safety and legacy parity
Policy-only direct flush memory sections SHALL omit entries rejected by content scanning or containing reserved memory-context fence markers (including tag case, whitespace, and attribute variants) and fence each non-empty section; `legacy-inject` direct flush prompts and the subprocess flush message SHALL keep existing full-entry and shape behavior.

#### Scenario: Unsafe flush entries are omitted and safe entries fenced
- **WHEN** a policy-only flush scope contains an entry rejected by content scanning and a safe entry
- **THEN** the direct flush prompt omits the rejected entry and wraps the safe selection in a memory-context fence

#### Scenario: Reserved fence markers are omitted from flush prompts
- **WHEN** a policy-only flush scope contains an entry with reserved memory-context markers and a safe entry
- **THEN** the direct flush prompt omits the marker-bearing entry and includes only the safe fenced selection

#### Scenario: Legacy flush prompt keeps all entries
- **WHEN** a direct flush runs in `legacy-inject` mode
- **THEN** all unfiltered memory, user, and project entries appear in the prompt sections as before


### Requirement: Direct flush respects remaining deadline after selection
In `policy-only` mode direct session flush SHALL recheck its deadline after synchronous prompt memory selection, skip direct and fallback calls when no budget remains, pass only the remaining timeout to the direct completion call, and arm its shared abort timer after selection using the duration remaining at timer start.

#### Scenario: Selection exhausts flush budget
- **WHEN** synchronous memory selection consumes the full compact flush timeout
- **THEN** direct completion and subprocess fallback do not run and compact flush reports the timeout

#### Scenario: Selection leaves partial flush budget
- **WHEN** synchronous memory selection consumes part of the compact flush timeout
- **THEN** direct completion receives only the remaining timeout

#### Scenario: Direct deadline timer starts after selection
- **WHEN** selection leaves remaining budget and direct completion is still pending
- **THEN** the shared abort signal fires at the original flush deadline so the whole direct fallback chain stops

### Requirement: Deadline cancellation preserves started publication
Direct session flush SHALL stop stalled auth or provider work at the shared deadline while allowing a publication already started to finish and account for applied operations, returning `aborted` only when no mutation was applied.

#### Scenario: Deadline abort interrupts stalled direct work
- **WHEN** the flush deadline aborts during a stalled auth lookup or an abort-ignoring fallback provider call
- **THEN** direct completion stops without overrunning the deadline and returns `aborted` before starting any memory write

#### Scenario: Deadline abort preserves started publication
- **WHEN** the flush deadline aborts after a memory publication has begun
- **THEN** publication finishes and direct completion accounts for the applied operations instead of returning aborted

#### Scenario: Committed operations survive a later rejection
- **WHEN** a non-atomic publication commits an operation and a later operation rejects before deadline cancellation
- **THEN** direct completion reports the applied count as terminal success and does not replay operations through another model or subprocess

#### Scenario: Duplicate no-op does not count as published
- **WHEN** a non-atomic publication receives a successful duplicate add (`changed: false`) and a later operation rejects without an earlier publication
- **THEN** direct completion treats the applied count as zero and may use fallback rather than suppressing it as committed
