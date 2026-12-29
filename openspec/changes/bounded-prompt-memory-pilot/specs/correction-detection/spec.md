## ADDED Requirements

### Requirement: Bounded policy-only correction memory selection
In `policy-only` mode correction prompts SHALL select whole entries for current memory, user profile, and project memory sections by project-scoped full-text relevance to the correction text and recent conversation, limited to 2,000 characters per scope, SHALL skip database search for empty scopes, and SHALL fall back to newest entries when search misses or is unavailable after at most one failed search attempt per prompt build.

#### Scenario: Correction relevance chooses memory entries
- **WHEN** a policy-only correction shares terms with one older entry and not newer entries
- **THEN** the correction prompt includes the matching entry and excludes the newer non-matching entries

#### Scenario: Correction scopes stay isolated
- **WHEN** matching entries exist globally, in the user profile, and under the active and another project in policy-only mode
- **THEN** the correction prompt contains each scope's own entries and omits the other project's entries

#### Scenario: Correction budget bounds each scope
- **WHEN** policy-only correction candidates exceed 2,000 characters for a scope
- **THEN** the prompt includes whole entries fitting within that scope's budget and omits entries that would exceed it

#### Scenario: Correction falls back to newest entries
- **WHEN** full-text search is unavailable or matches no entry during a policy-only correction save
- **THEN** the correction prompt includes the newest whole entries that fit each scope's budget


#### Scenario: Empty correction scopes avoid database search
- **WHEN** all memory scopes for a policy-only correction save are empty
- **THEN** selection performs no database search and the prompt memory sections remain empty

#### Scenario: Failed search is not retried across correction scopes
- **WHEN** a database busy or unavailable error occurs during the first non-empty scope search for a policy-only correction save
- **THEN** selection does not search the database for later scopes and fills each scope from newest entries within budget

#### Scenario: Correction database handle is cold
- **WHEN** the Session database handle has not been opened for a policy-only correction save
- **THEN** selection falls back to newest entries without opening the database

### Requirement: Correction selected memory safety and legacy parity
Policy-only correction prompt memory sections SHALL omit entries rejected by content scanning or containing reserved memory-context fence markers (including tag case, whitespace, and attribute variants) and fence each non-empty section; `legacy-inject` correction prompts SHALL keep full-entry joins and existing correction-save behavior.

#### Scenario: Unsafe correction entries are omitted and safe entries fenced
- **WHEN** a policy-only correction scope contains an entry rejected by content scanning and a safe entry
- **THEN** the correction prompt omits the rejected entry and wraps the safe selection in a memory-context fence

#### Scenario: Reserved fence markers are omitted from correction prompts
- **WHEN** a policy-only correction scope contains an entry with reserved memory-context markers and a safe entry
- **THEN** the correction prompt omits the marker-bearing entry and includes only the safe fenced selection

#### Scenario: Legacy correction prompt keeps all entries
- **WHEN** a correction save runs in `legacy-inject` mode
- **THEN** all unfiltered memory, user, and project entries appear in the prompt sections as before
