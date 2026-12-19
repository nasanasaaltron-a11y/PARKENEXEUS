# Contributing

## Workflow
1. Create a focused branch from the agreed base.
2. Keep changes scoped to one concern.
3. Add/update tests for behavior changes.
4. Update docs when setup, interfaces or behavior changes.
5. Run relevant checks before a pull request.
6. Never commit secrets, personal data, raw camera footage or production exports.

## Pull requests
Include problem/intent, scope, design choices, test commands and actual results, UI screenshots where relevant, plus security/privacy/migration/rollback notes.

## Standards
- Prefer typed contracts and explicit error handling.
- Validate all external input.
- Keep authorization checks server-side.
- Do not claim features are live before target-environment testing.
- Never list unverified parking as authorized.
- Do not add face recognition.

## Branch naming
Use descriptive names such as feat/facility-registry, fix/availability-freshness and docs/developer-setup.
