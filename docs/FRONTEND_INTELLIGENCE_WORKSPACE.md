# Frontend — Urban Intelligence Workspace

## Experience goal
A calm, high-density, professional geospatial operations interface. It should feel like a serious planning and intelligence product, not a consumer landing page stretched into a dashboard.

## Primary shell
- Left navigation: Overview, Live Map, Land Intelligence, Parking Supply, Traffic Insights, Facilities, Data Sources, Reviews, Reports, Settings.
- Top bar: selected city/study area, global search, date/time window, data freshness and role.
- Main workspace: large map canvas with layer controls and selected-feature inspection.
- Right inspector: evidence, confidence, area, road access, constraints, review status and actions.
- Metrics: verified facilities, candidate parcels awaiting review, coverage/freshness. Never invent values; use explicit empty/unknown states until backed by data.

## Map layers
Base map and optional imagery; ward/study boundaries; verified parking facilities; candidate parcel polygons; parking-gap analysis; traffic observations/obstruction reports; sourced and authorized constraints. Every layer shows provider, timestamp, licence/attribution and confidence. Candidate geometry must be visually distinct from verified facilities.

## Land candidate inspector
Show candidate ID/review status; polygon and approximate area with measurement method; imagery source/date/resolution; model class/confidence; road access evidence; nearby verified supply and demand window; known constraints and missing data; separate ownership, zoning and operating-permission statuses; actions to assign field review, add evidence, reject or request legal review.

## Interaction states
Loading/source refresh; no authorized datasets; partial coverage/stale imagery; missing evidence; field review pending; verified facility vs candidate; error/retry; offline-safe read-only state.

## Accessibility and responsive behavior
Keyboard navigable controls, visible focus, semantic headings, accessible map alternatives, color-plus-label status encoding, contrast checks and responsive tablet/mobile inspector. Map must not be the only way to access key information.

## Design direction
Restrained deep-ink/warm-neutral canvas with one controlled lime/teal accent, clear hierarchy, subtle borders and compact data typography. Prioritize legibility, map real estate and evidence status over decorative gradients or excessive cards.
