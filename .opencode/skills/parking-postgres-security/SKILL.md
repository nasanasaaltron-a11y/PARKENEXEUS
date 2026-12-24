---
name: parking-postgres-security
description: Review database migrations, transactional workflows, authentication, RLS and release safety.
---

Separate migration/admin and runtime non-owner NOBYPASSRLS roles. Validate effective grants and identity, transaction/replay/revision constraints, authorization checks and safe isolated ephemeral test DB guards. Never truncate or modify shared databases. Inspect names not secret values. Fail closed; skipped tests are not passes. Preserve zero vs unknown, timestamps and tenant isolation.
