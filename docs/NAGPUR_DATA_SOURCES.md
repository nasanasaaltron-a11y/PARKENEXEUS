# PARKENEXEUS — Nagpur Data Sources & Licensing Register

**Last verified:** 2026-12-23
**Target city:** Nagpur, Maharashtra, India (Reference: Zero Mile `21.1498° N, 79.0806° E`)

This register documents candidate and official data sources researched for Nagpur parking discovery and spatial mapping, along with their licensing terms, attribution requirements, coverage limits, and operator authorization blockers.

---

## 1. Parking Facility & Occupancy Sources

| Source | Licence / Terms | Coverage & Freshness | Operator Authorization | Status |
| --- | --- | --- | --- | --- |
| **Nagpur Municipal Corporation (NMC) / Nagpur Smart & Sustainable City Development Corp. Ltd (NSSCDCL)** | Proprietary / municipal concessionaire terms; no public open-data API or bulk licence published | Pilot smart-parking zones (e.g., Central Bazaar Rd, Ramdaspeth) managed via ICCC / concessionaires | Required: written data-use agreement & operator authorization per facility | **BLOCKED** (no public API or signed agreement) |
| **Open Government Data Platform India (`data.gov.in` / `smartcities.data.gov.in`)** | Government Open Data License – India (GODL-India); requires attribution to publishing agency | Smart-city infrastructure summaries; no verified live Nagpur parking-lot/occupancy feed found | Required separately if dataset lacks explicit public-parking authorization | **BLOCKED** (no Nagpur parking feed verified) |
| **OpenStreetMap (`amenity=parking` in Nagpur)** | Open Database License (**ODbL 1.0**); requires `© OpenStreetMap contributors — ODbL 1.0` and share-alike for derivative DBs | Community-mapped polygons/nodes (e.g., Sitabuldi, Railway Station, Dharampeth); **no live occupancy** | **NOT provided by OSM:** OSM presence does not grant operator authorization or verify current rules/fees | **CANDIDATE ONLY** (cannot be published as `verified`) |
| **Direct Operator Submissions** | Explicit operator submission agreement | Operator-supplied coordinates, hours, fees, conditions | Direct operator sign-off + documented evidence | **PERMITTED PATH** (0 submissions recorded yet) |

### Candidate Discovery vs. Verified Public Facilities
- **Candidate records** (e.g., OSM `amenity=parking` extracts or unverified municipal lists) may be staged and validated through `backend/src/ingest.js` into an unverified candidate pool, **never** into `backend/data/facilities.json` for public discovery.
- A facility becomes **verified** and publicly discoverable only when all four parts of `docs/DATA_AUTHORIZATION_POLICY.md` pass with recorded `{ type, reference }` evidence:
  1. Documented right to use & republish (`sourceRight: true`)
  2. Operator authorization (`operatorAuthorization: true`)
  3. Verified conditions & restrictions (`conditionsVerified: true`)
  4. Non-empty `evidence` array + `verifiedAt` timestamp

---

## 2. Map & Spatial Geometry Sources

| Layer | Licence / Policy | Usage in PARKENEXEUS |
| --- | --- | --- |
| **WGS84 Equirectangular Coordinate Projection + Graticule** | Mathematical projection (no third-party map data) | Currently active: projects true `(latitude, longitude)` coordinates, computes Haversine distances, and renders a calibrated coordinate graticule & scale bar with **zero** fabricated buildings. |
| **OpenStreetMap Vector/Tile Extracts (Future)** | ODbL 1.0; OSMF `tile.openstreetmap.org` forbids heavy/commercial bulk use | Requires commercial/self-hosted tile provider (e.g., Protomaps/MapTiler/Stadia) + visible `© OpenStreetMap contributors (ODbL)` attribution before enabling. |

---

## 3. Exact Blockers Before Nagpur Production Launch
1. **Written data-use licence / API access** from NMC / NSSCDCL or a verified OGD India dataset.
2. **Recorded operator authorization & on-site conditions** for each Nagpur parking facility.
3. **Authorized timestamped occupancy feed** (until connected, `availability.state` must remain `unknown` or fail closed to `stale` after TTL expiry).
