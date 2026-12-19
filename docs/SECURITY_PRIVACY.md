# Security and Privacy Baseline

- Never commit keys, passwords, tokens, private keys, database dumps or production data.
- Keep local secrets in ignored environment files; commit placeholder names only.
- Enforce authentication and role-based authorization in backend handlers.
- Verify facility authorization through documented human review.
- Treat camera/sensor feeds as untrusted input.
- Do not implement face recognition or identity inference.
- Minimize precise driver-location collection and identifiable camera retention.
- Restrict municipal analytics to authorized roles and aggregate where possible.
- Audit verification and sensitive administrative actions.

## Camera/CV safeguards
Focus configured camera zones on parking bays; prefer edge processing or derived occupancy events over raw footage retention; define retention/access/deletion policies before pilots; evaluate false positives/negatives across lighting and weather. CV must never establish legal ownership, authorization or public access.

## Availability integrity
Retain source identity, event time, receive time, confidence/quality and processing status. Stale, missing or contradictory data is uncertain.

## Production gate
Complete threat modeling, access-control and dependency/license review, backup/restore testing, security testing, privacy impact assessment and incident response. Confirm applicable Indian privacy, traffic, municipal and property requirements with qualified stakeholders.
