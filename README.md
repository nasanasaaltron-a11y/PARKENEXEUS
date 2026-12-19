# PARKENEXEUS

**AI-powered discovery, verification and management of authorized, underutilized parking.**

PARKENEXEUS addresses **Hidden Parking in Nagpur's Side Lanes**. It helps drivers discover legitimate lesser-known parking, owners manage facilities, and municipal teams understand utilization and demand.

> Trust principle: an empty-looking space is not automatically legal parking. Authorization and access must be verified separately from occupancy.

## Users
- **Drivers:** discover availability, compare fees and navigate to verified entrances.
- **Owners/operators:** register facilities, submit authorization evidence and manage capacity, pricing and updates.
- **Municipal authorities:** review verified inventory and aggregated utilization, demand and congestion patterns.
- **Verifiers/admins:** review evidence, resolve reports and maintain audit trails.

## Proposed architecture
A modular monorepo with web, admin and later mobile apps; API, AI and IoT services; shared contracts/UI; database migrations; infrastructure; tests; and documentation.

Candidate technologies include Next.js/TypeScript, Python/FastAPI, PostgreSQL/PostGIS, Redis, PyTorch/OpenCV, MapLibre, MQTT, Docker and GitHub Actions. These are proposed baselines, not claims that dependencies or services are installed.

## Documentation
- Product requirements: docs/PRODUCT_REQUIREMENTS.md
- Architecture: docs/ARCHITECTURE.md
- Delivery roadmap: docs/ROADMAP.md
- Security and privacy: docs/SECURITY_PRIVACY.md
- Architecture decisions: docs/decisions/README.md
- Contributing: CONTRIBUTING.md

## Trust and safety
1. Only facilities with reviewed authorization and access conditions may be marked verified.
2. AI occupancy detection is not legal authorization.
3. No face recognition. Minimize identifiable camera data and retention.
4. Availability must show source and freshness; stale/conflicting data becomes unknown.
5. No feature is called live until tested in its real target environment.

## Current status
Repository foundation and documentation stage. Local tools, cloud services, sensors and deployment are not yet verified as installed or configured.

## License
No open-source license has been selected. Standard copyright restrictions apply until one is added.
