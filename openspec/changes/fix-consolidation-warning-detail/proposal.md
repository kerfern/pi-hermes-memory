## Why

An automatic overflow-consolidation failure can say only "provider refused or rejected" or "invalid proposal", hiding whether credentials, a model request, a truncated response, or a proposal rule failed. Including the fixed sanitized failure detail makes the single warning actionable without mutating memory or exposing raw provider text.

Tier: mini. Capabilities: `consolidation`. Not breaking.

## What Changes

- Include the bounded, fixed diagnostic already classified for a failed proposal in that target's single terminal warning.
- Keep commit-rejection diagnostics in their existing sweep note and do not add duplicate notes for failed proposals.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `consolidation`: automatic failure warnings identify the specific bounded failure cause.

## Impact

- **Code**: `src/handlers/consolidation-sweep.ts`.
- **Tests**: `tests/handlers/auto-consolidate.test.ts` covers provider and invalid detail in one warning and its whitespace/size bound.

## Out of scope

- Changing provider routing, thinking level, retry policy, cooldowns, proposal parsing, or stale-write handling.
- Including raw provider responses, credentials, or untrusted text in warnings.
