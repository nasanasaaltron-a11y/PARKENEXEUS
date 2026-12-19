# PARKENEXEUS — Project Status

**STATUS: DISCOVERY MVP DEPLOYED TO PRODUCTION**
**Last verified:** 2026-12-19
**Repository:** `nasanasaaltron-a11y/PARKENEXEUS`
**Main commit:** `dbc55d42360a85cae4a52cf05a76dc766fafd3e6`
**Release PR:** #3, merged.

## Delivered

- Responsive discovery dashboard with search, locality and facility-type filters, selectable schematic markers, facility details, provenance, conditions and availability freshness.
- Same-origin Next.js routes: `/api/health`, `/api/facilities`, `/api/facilities/{id}`.
- Standalone read-only API and regression suite in `backend/` (moved out of Vercel's reserved root `api/` directory).
- Authorization-first public filtering, strict validation, hidden-record non-disclosure and conservative availability handling.
- Five synthetic demo fixtures. Real licensed inventory intentionally remains empty.
- README and implementation docs updated.

## Verification

- API tests: **59 passed, 0 failed, 0 skipped**.
- Vercel production deployment for main commit `dbc55d4`: **READY**.
- Next.js production compilation, lint/type validation and static generation passed.
- Only three Next.js API route handlers were deployed; the Vercel Hobby 12-function limit was avoided by moving the standalone API to `backend/`.
- Project SSO protection is enabled. An authenticated browser/API smoke test could not be completed from this session.

## Outstanding

- No external data source has passed licence/terms verification; `backend/data/facilities.json` remains empty.
- No operator authorization evidence or verified facility conditions are loaded. Public real-facility discovery therefore returns zero records.
- Manual browser/API smoke test while authenticated to Vercel remains outstanding.
- Frontend-specific independent browser review remains outstanding.
- Do not represent synthetic demo records as real facilities or real availability.

## Production

- App: https://parkenexeus-git.vercel.app
- Health: https://parkenexeus-git.vercel.app/api/health
- Demo listing: https://parkenexeus-git.vercel.app/api/facilities?includeDemo=true

The Vercel deployment is READY; SSO protection may require signing in before these URLs can be opened.
