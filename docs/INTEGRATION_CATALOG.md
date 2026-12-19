# PARKENEXEUS Integration Catalog

**Status:** Evaluation register. Listing a provider does not mean integration, permission, coverage or production readiness has been confirmed.

| Integration | Intended role | Initial posture | Gate / limitation |
|---|---|---|---|
| OpenStreetMap | Road network, POIs and contextual geography | Evaluate first | Follow ODbL attribution/share-alike obligations; verify derived database use. |
| MapLibre GL JS | Interactive vector/raster map rendering | Integrated in the intelligence preview via pinned browser bundle | Requires a separately licensed/operated tile source; MapLibre is not a tile provider. |
| OpenFreeMap | OSM-derived vector basemap tiles | Initial preview basemap | Public instance is free and permits commercial use, but has no SLA; review current terms and plan self-hosted/contracted service for production. |
| OpenMapTiles schema | Parking POIs and mapped parking land-use polygons | Rendered directly from OpenFreeMap vector tiles in the preview | OSM-derived map features are community-mapped, not field-verified; verify provider schema and freshness before relying on counts. |
| ISRO Bhuvan | Thematic maps, land-use/land-cover and geospatial context | Coverage evaluation | Confirm dataset-specific terms, attribution, service stability and Nagpur coverage. |
| ISRO Bhoonidhi | Satellite imagery discovery/access | Research phase | Confirm resolution, acquisition date, access and reuse rights per scene. |
| NMC / development-plan records | Ward boundaries, land-use/zoning, public assets and constraints | Official request/research | Obtain authoritative records and written reuse conditions. |
| Traffic Police / NMC | Congestion, obstruction, enforcement and restrictions | Partnership required | Historical reports are not live conditions. Confirm aggregation and freshness. |
| Operator feeds | Capacity, opening hours, prices and occupancy | Partner integration | Written authorization, schema, cadence and audit trail. |
| Google Maps Platform | Optional geocoding, places and routing | Defer pending budget | API key, billing, quotas, attribution and contractual review required. |
| Citizen reporting | Field observations and corrections | Later phase | Moderation, abuse prevention, consent, privacy and evidence review. |
| Weather / events / works | Context for demand and traffic variation | Later phase | Official/licensed feed, timestamp and coverage validation. |

## Provider abstraction
Use internal adapters for geocoding, base-map styles, road networks, imagery catalogs, land-use, parking inventory, traffic observations and operator availability. Each adapter returns source metadata, terms/attribution, timestamps, CRS and quality status. No provider bypasses authorization checks.

## Initial recommendation
Build a MapLibre-compatible, provider-neutral map interface. Use only a tile service whose terms and operational suitability have been reviewed. Keep paid Google services disabled until a budget and API credentials are explicitly approved.
