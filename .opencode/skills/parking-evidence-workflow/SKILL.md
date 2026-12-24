---
name: parking-evidence-workflow
description: Implement and audit authenticated parking observations, geotagged evidence, privacy and report drafts.
---

Only authorized actual observations; capture/ingest/review timestamps, accuracy, confidence, 60–120 minute freshness, deduplication, audit and review. Enforce private tenant-scoped access, validate uploads and redact faces/plates before export. Unknown/stale are not live; use fixtures only in tests. Aggregate only reviewed incidents, no individual surveillance or automated allegations. Generate reviewable draft report only; never contact police without approval.
