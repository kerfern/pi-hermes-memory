## ADDED Requirements

### Requirement: Actionable failure diagnostic
A failed automatic consolidation warning SHALL include the bounded, sanitized failure detail supplied for that result, while still emitting at most one warning per failed target and never duplicating the detail as a sweep note. Details SHALL collapse whitespace and be capped at 200 characters with an ellipsis when truncated.

#### Scenario: Failed proposal detail
- **WHEN** an automatic proposal fails with a classified provider or invalid-proposal diagnostic and warnings are enabled
- **THEN** the single warning includes that diagnostic without adding a sweep note
