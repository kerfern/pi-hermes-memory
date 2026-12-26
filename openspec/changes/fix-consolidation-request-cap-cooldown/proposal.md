## Why

A policy-only overflow episode that spends its six-request cap is persisted as paused with no next-eligible time. The next session or maintenance trigger immediately starts another six requests, so an over-goal store can burn quota continuously instead of waiting for the overflow cooldown.

Tier: mini. Capabilities: `consolidation`. Not breaking.

## What Changes

- When an automatic overflow trigger has spent its six-request cap, persist a cooldown of one overflow cooldown window from the pause time on request-cap, deadline, and retry pauses, respecting the bounded Retry-After parser contract (10-minute cap; the longer overflow cooldown wins when applicable).
- Keep the episode open and resume from the saved cursor after the cooldown; do not label cap-coincident pauses as provider or deadline failures.
- Surface storage failures while persisting those pauses instead of silently ignoring them.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `consolidation`: bound request-cap pauses with the overflow cooldown so repeated triggers cannot immediately spend another six requests.

## Impact

- **Code**: `src/handlers/consolidation-sweep.ts`.
- **Tests**: `tests/handlers/auto-consolidate.test.ts` gains regression coverage for request-cap cooldown, coincident deadline, and the bounded Retry-After contract.

## Out of scope

- Changing policy-only storage, consolidation prompts, batch sizing, timeouts, or manual consolidation.
- Deleting or rewriting existing failure memories.
