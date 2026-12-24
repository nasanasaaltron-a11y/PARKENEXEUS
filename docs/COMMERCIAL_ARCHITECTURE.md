# PARKENEXEUS — Commercial Architecture & Operations

## 1. Role-Separated Onboarding, Signing & Audit (`backend/src/onboarding.js`)
- **Operator / Admin Role (`submitOperatorFacility`):** Submits candidate facility identity, coordinates, operator statement, and conditions. Every submission initializes as `pending_review` (`verification.state: "unverified"`) and appends an immutable `FACILITY_SUBMITTED` audit event.
- **Curator Role (`reviewSubmission`):** Enforces strict separation of duties (`curatorId !== submission.submittedBy`). Approval requires all three authorization booleans (`sourceRight`, `operatorAuthorization`, `conditionsVerified`), non-empty evidence `{ type, reference }`, `sourceId`, `sourceRevision`, canonical UTC `verifiedAt`, optional canonical `expiresAt`, and computes a deterministic SHA-256 `approvedDigest` (`computeApprovedRecordDigest`) over static approved fields (excluding changing occupancy).
- **Signed Evidence (`signAuthorizationDecision` / `verifyAuthorizationSignature`):** Supports HMAC-SHA256 signing using an environment-injected secret (`CURATOR_SIGNING_SECRET`, never stored in git or client code).
- **Revocation & Conflict Isolation (`backend/src/store.js`):** Duplicate or conflicting authorization entries for a `facilityId` fail closed (quarantined); revocations and expired `expiresAt` timestamps fail closed at read time; private `reference` paths and `reviewedBy` identities are redacted (`ev_<hash>`) before leaving the server.

## 2. Server-Side Candidate Isolation & Security (`backend/src/security.js`, `next.config.ts`)
- **`/api/candidates` Default OFF in Production:** `isCandidatesEndpointEnabled()` returns `false` when `NODE_ENV === "production"` unless `ENABLE_RESEARCH_CANDIDATES=true` is explicitly configured for internal curator inspection. Requests when disabled receive `403 CANDIDATES_DISABLED`.
- **Rate Limiting:** Sliding-window per-IP rate limiting (`429 RATE_LIMITED` with `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `Retry-After`) on `/api/facilities`, `/api/facilities/[id]`, `/api/candidates`, and `/api/assistant`.
- **Security Headers:** `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and `Permissions-Policy: geolocation=(), camera=(), microphone=()` enforced globally.

## 3. Reproducible Deployment, Monitoring & Rollback
- **Pre-deploy Gate (`npm run vercel-build`):** Runs `npm test`, `eslint .`, `tsc --noEmit`, and `next build`. No deploy proceeds on any test/type/lint failure.
- **Health & Metrics (`GET /api/health`):** Reports `status`, `dataMode` (`demo` | `licensed`), `candidatesEnabled`, basemap `license` / `bounds` / `featureCount`, `uptimeSeconds`, `totalRequests`, `rateLimitedRequests`, and `errorResponses` (zero PII).
- **Rollback Procedure:** Snapshots (`facilities.json`, `authorizations.json`, `nagpur.basemap.json`) are immutable git-tracked artifacts with SHA-256 checksums. Rollback consists of reverting to the prior release commit and re-running `npm run vercel-build`.
