# PARKENEXEUS — Incident Evidence Workflow (C2a backend + C2b UI)

Status: implemented on `feature/commercial-hardening`; UI added in C2b, no real PostgreSQL
execution in this environment, and no deployment. Synthetic fixtures only in tests.

Migrations: `002_incidents.sql` (schema/RLS), `003_incident_redaction_replace.sql` (curator may
replace redaction regions for a photo before approval).

## Purpose and boundaries

Verified parking-problem reports with authorized, geotagged photo evidence, private storage,
reviewer redaction and deduplication, and a reviewer-approved **draft** export for traffic
police. The system never contacts police, never sends anything, and never makes an automated
allegation. There is no surveillance, no scraping, no facial recognition, and no public
exposure of incident records or photos.

## Data model

`incident_reports` (PostgreSQL `002_incidents.sql`; mirrored in the JSON dev repository):

| Field | Rules |
|---|---|
| `reportId` | server-generated `inc_<uuid>` |
| `problemType` | bounded enum: `illegal_parking`, `blocked_access`, `double_parking`, `obstruction` |
| `reporterId`, `reporterOrgId` | authenticated actor only; client cannot choose them |
| `facilityId` | optional, bounded string, must exist in Postgres when supplied |
| `location` | `lat` (-90..90), `lon` (-180..180), `accuracyMeters` finite 0..1000 (device geolocation accuracy) |
| `description` | plain text, 1..2000 chars, control characters rejected |
| `capturedAt` | client claim, canonical UTC, not more than 5 min in the future |
| `submittedAt` | server clock |
| `geohash7` | server-computed cell for deduplication/clustering |
| `review` | `status` pending/approved/rejected/duplicate, `reviewerId`, `reviewedAt`, `reason`, `canonicalReportId` |
| `photos` | private metadata: content address, dimensions, redacted derivative presence |
| `history` | append-only transitions (`SUBMITTED`, `REVIEW_APPROVED`, `REVIEW_REJECTED`, `DUPLICATE_LINKED`) |
| audit events | `INCIDENT_REPORTED`, `INCIDENT_REVIEWED`, `INCIDENT_EXPORT_DRAFT_CREATED` |

## Authorization and privacy

- Reporters submit (`operator`/`admin` routes); curators review (`curator` routes).
- The reviewer must be a different person from the reporter (`SEPARATION_OF_DUTIES`),
  enforced in the service **and** by a `CHECK (reviewer_id <> reporter_id)` plus RLS.
- Reads are tenant-scoped: a reporter's organization sees only its own reports; curators
  see the review queue. Originals and redacted derivatives are streamed only through
  authenticated handlers (`/api/workflow/incidents/[reportId]/photos/[photoId]`), with
  `Cache-Control: no-store, private`. They are never statically served.
- API views exclude reporter/reviewer identity and every private storage key. Storage keys
  are derived only from sha256 digests (`originals/ab/<64 hex>.jpg`), so path traversal is
  impossible; keys are re-validated on every read.
- Private storage defaults to `backend/data/private/` (git-ignored) and contains no
  original in any export or log.

## Upload validation

- JPEG/PNG **magic bytes only**; SVG, HTML, PDF, HEIC, executables are rejected.
- Max 10 MB, sides 64..8192 px, single page/frame only.
- Polyglots (markup/document payload in the header or trailer window) and undecodable
  files are rejected.
- Re-encoding with sharp strips EXIF/GPS/XMP/IPTC; only the client-supplied report fields
  (`capturedAt`, `accuracyMeters`) are kept. Nothing is inferred from the image metadata.
- Content address = sha256 of the sanitized stored bytes; exact duplicate photos in one
  report are rejected.

## Redaction and export gate

Curators supply normalized `0..1` bounding boxes per photo (empty array = explicitly
reviewed, nothing to hide). A pixelated derivative is rendered and stored separately under
`redacted/…`. Region writes (insert/update/delete) are restricted by RLS to reports still in
`pending` status, so a reviewed report's evidence cannot be altered even by the curator role.
Approval is refused until every photo has an entry and a derivative exists.
The export is refused until the report is approved, non-duplicate, and every photo has a
redacted derivative.

The draft export (Markdown + JSON) includes problem type, description, timestamps, accuracy,
an OpenStreetMap link, and redacted evidence references (`redactedSha256`, counts) only. An
optional Google Maps URL is labelled `external map link - not evidence`. It carries the
disclaimer `UNREVIEWED DRAFT … Not sent`. Export generation is audit-logged.

## Freshness and history labels

Window is configurable and clamped to **60..120 minutes** (default 90):

- `Fresh (<= 90 min)` — age at most the window.
- `Stale (captured N min ago)` — older than the window; never presented as live.
- `Unknown capture time` — missing/invalid capture time or a materially future claim.

History keeps capture/submit/review timestamps and every transition; it is append-only
(database trigger blocks update/delete) and returned as clones.

## Deduplication and clustering

- Duplicate when the same `problemType` is in the same geohash-7 cell and
  `|capturedAt difference| <= freshness window`. The report is linked to the canonical
  report (`canonicalReportId`), kept, and marked `duplicate`; nothing is deleted.
- Clustering returns only **approved, non-duplicate** reports grouped by geohash cell with
  counts by problem type, the geohash cell centroid, and `lastReviewedAt`. Minimum 3 by
  default, never below 2. No reporter identity, photos, or individual records are returned.
- Each cluster separates capture times at query time using the freshness window (60..120
  min, default 90): `freshReports`, `historicalReports`, `unknownCaptureTime`,
  `latestCapturedAt` and `latestCaptureAgeMinutes`. The explicit `state` is
  `active_fresh` (`Active hotspot - fresh observations`), `historical`
  (`Historical hotspot - no fresh observations`), or `unknown` (`Unknown capture time`).
  Historical or unknown data is never presented as live.

## Endpoints (backend only)

| Method | Path | Role |
|---|---|---|
| POST | `/api/workflow/incidents` | reporter |
| GET | `/api/workflow/incidents` | reporter / curator (scoped) |
| GET | `/api/workflow/incidents/[reportId]` | reporter / curator (scoped) |
| GET | `/api/workflow/incidents/[reportId]/photos/[photoId]?variant=original\|redacted` | reporter / curator (scoped) |
| GET | `/api/workflow/curator/incidents` | curator review queue |
| POST | `/api/workflow/curator/incidents/[reportId]/review` | curator |
| POST | `/api/workflow/curator/incidents/[reportId]/redactions` | curator (persist boxes + regenerate derivative) |
| GET | `/api/workflow/curator/incidents/clusters` | curator aggregates |
| POST | `/api/workflow/curator/incidents/[reportId]/export` | curator draft export |

Writes require `Idempotency-Key` / `X-Request-Nonce`, like the existing workflow routes.

## UI (C2b)

Entry points on the home page:

- **Report Parking Problem** tab: manual lat/lon/accuracy inputs (no GPS), problem type,
  plain-text description, client capture time, and a JPEG/PNG picker (1-4 photos, 10 MB each).
  Client validation reuses the same `validateIncidentSubmission()` function as the server, so
  the rules cannot drift. On success the created report shows the server's freshness label and
  review status; failures show the real API error envelope.
- **Curator Review** tab, Incident section: pending queue, report detail (capture/submit/review
  timestamps, accuracy, history timeline, dedup/canonical link), private photo previews through
  the authenticated photo endpoint, the redaction editor, approve/reject actions, reviewed-only
  clusters, and the draft export preview/download.

The redaction editor draws normalized `0..1` rectangles by dragging over the photo and offers a
numeric form as the keyboard path. Regions are saved with `POST .../redactions`, which renders
and stores the pixelated derivative; approval then requires every photo to be redacted.

Export preview shows the Markdown draft (and collapsible JSON) with a download link. The
disclaimer is always visible: *unreviewed draft - not sent; external map link is not evidence*.
There is no email, send, or contact control anywhere in the incident UI.

### Run the UI locally

```bash
npm run dev
# open http://localhost:3000
```

Use the **Report Parking Problem** and **Curator Review** tabs. Both require a bearer token,
exactly like the existing Operator/Curator dashboards: provision users in the active workflow
repository (`backend/data/*.json` file dev repo via `PARKENEXEUS_WORKFLOW_DB`, or the PostgreSQL
`organizations`/`users` tables inserted by the migration admin) with `tokenSha256 = sha256(token)`.
No demo token is shipped and no fixture incident is bundled. Private photo storage defaults to
`backend/data/private/` (git-ignored; configure with
`PARKENEXEUS_EVIDENCE_STORAGE_DRIVER=local` and `PARKENEXEUS_EVIDENCE_STORAGE_ROOT`). In
production an absent driver/root fails every evidence operation closed with
`503 EVIDENCE_STORAGE_NOT_CONFIGURED`. No genuinely shared durable hosted driver is
implemented. Explicit hosted deployment always fails closed; only non-hosted production
may acknowledge single-instance local-only mode with
`PARKENEXEUS_EVIDENCE_STORAGE_LOCAL_ONLY=true`.

Evidence writes are staged with a promotion manifest and promoted inside the database
transaction's writer lock, before persistence, to prevent reconciliation deleting the object and a
crash between rename and manifest cleanup recovers on retry. Failures never delete committed
objects synchronously (a concurrent request may share the content address); unreferenced
committed objects are removed by reconciliation only after
a grace period (`PARKENEXEUS_EVIDENCE_UNREFERENCED_GRACE_HOURS`, default 24 h). Writers and
reconciliation share the local transaction queue or PostgreSQL advisory lock 88002; promotion
through DB commit is serialized with deletion. Reconciliation re-checks references and legacy pending markers
before each delete. `npm run evidence:reconcile` runs a dry run by default (`-- --apply`
deletes; production also needs `-- --allow-production`) and removes stale staged objects and
pending markers, unreferenced evidence of rejected/duplicate reports past retention, and
unreferenced committed objects past grace (staging 24 h, rejected 30 days, grace 24 h;
approved/pending, shared, and pending-referenced objects are retained).

The real-PostgreSQL suite now applies migrations 001-003 inside its disposable `parkenexeus_ephem_*`
database and still skips honestly without `PARKENEXEUS_TEST_ADMIN_DATABASE_URL`.

## Dependencies

`sharp` is pinned at exactly `0.34.5` in `package.json`. It was already installed as Next.js's
optional image-optimization dependency; declaring it explicitly removes reliance on a
transitive optional dependency (a `next` upgrade could otherwise drop it) and keeps the
version fixed. The lockfile was updated offline (`npm install --package-lock-only --offline`);
no registry fetch was needed because the exact version was already resolved and present.

## Known limits

- Redaction is manual reviewer bounding boxes with pixelation; there is no automated face
  or plate detection, and no claim that pixelation is irreversible.
- The export is a draft for human review; it is not legal advice and is never sent.
- Real PostgreSQL execution of `002_incidents.sql` and the RLS policies was **not**
  performed here (no server); the suite covers the file repository, mocked Postgres, and
  static migration assertions.
- The private storage driver is a local filesystem directory. A genuinely shared durable
  object-store driver and key management are not implemented, so hosted production is
  fail-closed unless explicitly acknowledged as single-instance local-only mode.
