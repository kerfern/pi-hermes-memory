## MODIFIED Requirements

### Requirement: Bounded automatic proposal batches
Policy-only overflow sweeps SHALL always request proposals without mutation tools, regardless of consolidationChunking. Each trigger SHALL share consolidationTimeoutMs across at most six requests including up to two transient retries, stop below 10 seconds remaining and limit each request to 45 seconds or the remaining budget, whichever is less.

#### Scenario: Upgrade with chunking disabled
- **WHEN** an existing eligible overflow episode opens with consolidationChunking false
- **THEN** the sweep uses scoped proposals while manual legacy consolidation remains single-shot

#### Scenario: Slow response
- **WHEN** a request times out with budget remaining
- **THEN** the next request uses a smaller whole-entry batch when possible and stays within the request and retry limits

#### Scenario: Budget exhausted
- **WHEN** less than ten seconds remain with eligible batches pending and fewer than six requests have been used
- **THEN** the episode pauses without consuming the terminal cooldown or warning twice

## ADDED Requirements

### Requirement: Request-cap cooldown
Once a trigger has spent its six-request cap, automatic overflow consolidation SHALL persist a cooldown of one overflow cooldown window from the pause time on request-cap, deadline, or retry pauses, and SHALL NOT label cap-coincident pauses as provider or deadline failures. The existing bounded Retry-After parser contract remains: Retry-After values are clamped to 10 minutes before comparison, so a provider deadline longer than that bound is not preserved and the overflow cooldown may be longer.

#### Scenario: Request cap exhausted
- **WHEN** a trigger has used six requests and pauses at the request cap, deadline, or retry path
- **THEN** the episode remains open and its next eligible time is at least one overflow cooldown window after the pause
- **AND** an immediate retrigger makes zero requests and the episode resumes from its saved cursor after the cooldown expires

#### Scenario: Retry-After within the bounded parser contract
- **WHEN** a trigger reaches the request cap on a retry pause with a Retry-After at the 10-minute parser bound, shorter than the overflow cooldown window
- **THEN** the episode's next eligible time is one overflow cooldown window after the pause
