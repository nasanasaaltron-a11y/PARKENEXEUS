# PARKENEXEUS — Data Authorization Policy

**STATUS: PROPOSED POLICY (CTO-approved direction) — not yet implemented.** No source has been verified as licensed for use.

## The four-part test (all required before any public listing)

1. **Legitimate source and right to use.** We must have a documented right (open licence, API terms, operator submission) to ingest and republish the information. Scraping, access-control bypass, and use contrary to terms are forbidden.
2. **Operator authorization.** The facility operator must have authorized parking (or we must clearly not imply they did).
3. **Conditions and restrictions verified.** Applicable rules (hours, permits, fees, access) must be captured or explicitly marked unknown.
4. **Sufficient evidence.** Each decision needs recorded evidence: `{type, reference}` pointing at a licence text, an operator authorization record, or an official conditions document.

If any part is missing: the record is `unverified` and **excluded from public discovery**.

## Evidence requirements

| State | Minimum evidence |
| --- | --- |
| `verified` | Source licence/terms reference + operator authorization reference + conditions reference |
| `unverified` | Anything less; never public |
| `demo` | Synthetic marker only; never public; `[DEMO DATA]` label mandatory |

## Demo data rules

- Synthetic fixtures are permitted **only** for development and demonstration.
- Every demo record must carry `isDemo: true`, `verification.state: "demo"`, and a `[DEMO DATA]` display-name prefix.
- Demo records are hidden unless `includeDemo=true` is explicitly requested.
- Never fabricate real parking facilities, permissions, availability, or legal status.

## Operator submission workflow (foundation only)

An operator submits: facility identity (name, address, coordinates), authorization statement, conditions, and evidence (licence/authorization document reference). Submission creates an `unverified` record. It becomes `verified` only after a human review records all four parts. **No approval automation. No enforcement.**

## Source register

| Source | Terms verified | Verdict |
| --- | --- | --- |
| GOV.UK National Parking Platform | Not public-facing; API terms unverified | BLOCKED |
| ParkenDD (Germany) | OpenData page confirms open data; per-city licences unverified | BLOCKED per city |
| SF Open Data Portal | Portal moved to data.sf.gov; terms unverified | BLOCKED |
| Operator submissions | Policy above | Permitted path (manual) |
| Synthetic fixtures | N/A | Permitted, DEMO DATA only |

## Release gates

Production release, any payment/booking feature, any real personal data, or any public deployment requires explicit owner approval and legal/privacy sign-off. Not legal advice; requires owner/legal review.
