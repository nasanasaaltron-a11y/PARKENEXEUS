# PARKENEXEUS — Product Build Roadmap

**Current objective:** complete the product foundation and validate it in feature previews. Production deployment is deferred until the owner authorises release.

## Product workstreams

### 1. Public Discover
**Implemented foundation**
- Responsive discovery interface, facility search, locality and type filters.
- API-backed list and detail records with provenance, conditions, authorization and availability freshness.
- Coordinate-backed MapLibre map centred on Nagpur.
- Verified and demo markers have distinct visual treatment; demo is opt-in.
- OSM context is clearly labelled community-mapped and unverified.

**Remaining**
- Real licensed and operator-authorised parking inventory.
- Real browser QA for map loading, map failure, marker selection, filters and mobile layouts.
- Better map viewport/bounding-box query synchronization and accessible map alternatives.
- Production basemap/data-provider terms and SLA review.

### 2. Urban Intelligence
**Implemented foundation**
- Read-only Intelligence workspace and MapLibre map.
- Study-area view controls and map layer visibility.
- Provider evaluation catalogue.
- Honest no-data states for land candidates and unavailable intelligence layers.

**Remaining**
- Provision and validate PostgreSQL/PostGIS in a disposable environment, then production provider selection.
- Apply migrations only after schema review, migration tests and credentials/security plan.
- Authorised Nagpur ward/parcel/land-use and road-network datasets.
- Documented field survey and parking-demand collection process.
- Traffic observations and parking obstruction data through formal partnerships.
- AI land-suitability pipeline with imagery rights, model evaluation, confidence calibration and human review.
- Parking-gap methodology that separates traffic congestion, parking demand and legal supply.
- Evidence inspector, review queue and audit history behind role-based access control.

### 3. Enterprise and Operators
**Implemented foundation**
- Responsive Enterprise information page for operators, institutions and municipal/planning stakeholders.
- Clear partner onboarding stages and separation of data rights, operator authority, ownership, zoning and operating permission.

**Remaining**
- Organisation and user authentication.
- Roles: platform administrator, municipal analyst, operator owner, operator staff, reviewer and read-only viewer.
- Secure partner application workflow, consent/terms capture and review status.
- Operator facility submission and evidence upload.
- Review/approval queue, audit events and controlled public publication.
- Notifications, reports and export permissions.

### 4. Platform and Operations
**Implemented foundation**
- Next.js frontend and same-origin read-only API routes.
- Snapshot-based data store and 59 regression tests.
- PostGIS migration proposal exists on PR #8 but is not applied.
- Data governance and architecture documentation.

**Remaining**
- Database adapter, migrations, seed-free deployment, backup/restore and retention policy.
- Object storage for evidence with access controls and malware/type validation.
- Server-side auth and authorization enforcement.
- Rate limiting, request logging, monitoring, alerting and operational runbooks.
- CI checks for tests, lint, typecheck, build, dependency/security audit and migration validation.
- Privacy, security, accessibility and legal review before production.

## Delivery sequence and gates

1. **Frontend foundation:** Discover, Intelligence and Enterprise routes; responsive/accessibility QA; empty/error/loading states.
2. **Data platform:** validate PostGIS schema against disposable PostGIS; implement server-side repository adapter and migrations.
3. **Identity and permissions:** authentication, organisations, roles, least privilege, protected review routes and audit log.
4. **Operator workflow:** submit facilities/evidence, review, approve/reject, publish only after independent checks.
5. **Municipal intelligence:** ingest licensed roads, wards, parcels and land-use data; provenance and freshness checks.
6. **Analytics and AI:** parking supply/demand and traffic metrics; land candidate pipeline; human verification.
7. **Production readiness:** independent security/privacy/legal/accessibility review, load testing, backups, monitoring and rollback rehearsal.
8. **Release:** explicit owner approval, staged production deployment and post-release smoke tests.

## Non-negotiable data rules

- Empty licensed inventory stays empty until evidence and permissions are verified.
- Demo records remain opt-in and visibly synthetic.
- OSM presence does not establish legal parking availability.
- A vacant-looking satellite image does not establish vacancy, ownership, zoning or operating permission.
- Ownership, land-use/zoning, data-use rights and permission to operate parking are independent checks.
- Traffic congestion and parking congestion are measured separately.
- CCTV/vehicle sensing, if ever approved, must use privacy-preserving aggregate counts; no face recognition or unnecessary personal tracking.
- No unauthorized scraping or unlicensed imagery reuse.

## Release policy

Feature previews are allowed for QA. Do not merge to production `main`, provision paid infrastructure, apply production migrations, connect live data or promote a production deployment without the required explicit owner approval.
