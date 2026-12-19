"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import MapLibreMap from "./MapLibreMap";
import styles from "./intelligence.module.css";

type LayerKey = "parking" | "candidates" | "shortage" | "traffic" | "wards";
const layers: { key: LayerKey; label: string; color: string; available: boolean }[] = [
  { key: "parking", label: "OSM-mapped parking · unverified", color: "green", available: true },
  { key: "candidates", label: "Potential land candidates", color: "lime", available: false },
  { key: "shortage", label: "Parking gap", color: "amber", available: false },
  { key: "traffic", label: "Traffic observations", color: "blue", available: false },
  { key: "wards", label: "Ward boundaries", color: "violet", available: false },
];

const candidates = [
  { id: "CAND-DEMO-001", name: "Candidate fixture A", area: "—", confidence: "Not assessed", status: "Awaiting source data", note: "Illustrative interface fixture. No real parcel geometry is connected." },
  { id: "CAND-DEMO-002", name: "Candidate fixture B", area: "—", confidence: "Not assessed", status: "Awaiting source data", note: "This is a UI fixture only. It is not a real Nagpur land parcel." },
  { id: "CAND-DEMO-003", name: "Candidate fixture C", area: "—", confidence: "Not assessed", status: "Awaiting source data", note: "No ownership, zoning or parking permission has been inferred." },
];

export default function IntelligencePage() {
  const [activeLayers, setActiveLayers] = useState<LayerKey[]>(["parking"]);
  const [selectedId, setSelectedId] = useState(candidates[0].id);
  const [studyArea, setStudyArea] = useState("Nagpur · Citywide");
  const [activeNav, setActiveNav] = useState("Land Intelligence");
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const selected = useMemo(() => candidates.find((item) => item.id === selectedId) ?? candidates[0], [selectedId]);

  function toggleLayer(key: LayerKey) {
    setActiveLayers((current) => current.includes(key) ? current.filter((item) => item !== key) : [...current, key]);
  }

  return (
    <main className={styles.shell}>
      <aside className={styles.sidebar}>
        <Link className={styles.brand} href="/"><span className={styles.brandMark}>P</span><span>PARKEN<span>EXEUS</span></span></Link>
        <div className={styles.workspaceLabel}>WORKSPACE <span>01</span></div>
        <div className={styles.cityCard}><span className={styles.cityGlyph}>⌖</span><div><strong>Nagpur Region</strong><small>MAHARASHTRA, INDIA</small></div><span className={styles.chevron}>⌄</span></div>
        <div className={styles.navLabel}>PLATFORM</div>
        <nav className={styles.navList} aria-label="Main navigation">
          {[
            { item: "Overview", target: "workspace-overview" },
            { item: "Live Map", target: "map-workspace" },
            { item: "Land Intelligence", target: "candidate-review" },
            { item: "Parking Supply", target: "map-layers" },
            { item: "Traffic Insights", target: "map-layers" },
          ].map(({ item, target }, index) => (
            <button key={item} className={activeNav === item ? styles.navActive : ""} aria-current={activeNav === item ? "page" : undefined} onClick={() => { setActiveNav(item); document.getElementById(target)?.scrollIntoView({ behavior: "smooth", block: "start" }); }}>
              <span className={styles.navIcon}>{["◫", "⌖", "◇", "▦", "⌁"][index]}</span>{item}{item === "Land Intelligence" && <i>NEW</i>}
            </button>
          ))}
        </nav>
        <div className={styles.navLabel}>MANAGEMENT</div>
        <nav className={styles.navList} aria-label="Management navigation">
          {["Facilities", "Review queue", "Reports"].map((item, index) => (
            <button key={item} type="button" disabled title="This workspace module is planned but not implemented yet" aria-label={item + ", planned"}>
              <span className={styles.navIcon}>{["▤", "☷", "↗"][index]}</span>{item}<i>PLANNED</i>
            </button>
          ))}
        </nav>
        <div className={styles.sidebarBottom}>
          <div className={styles.connection}><span/> DATA CONNECTORS <b>NOT CONNECTED</b></div>
          <div className={styles.profile}><div className={styles.avatar}>PA</div><div><strong>Project Admin</strong><small>Workspace owner</small></div><span>•••</span></div>
        </div>
      </aside>

      <section className={styles.main}>
        <header className={styles.topbar}>
          <div className={styles.breadcrumb}>PARKENEXEUS <span>/</span> INTELLIGENCE <span>/</span> <b>{activeNav.toUpperCase()}</b></div>
          <div className={styles.topActions}><span className={styles.readOnly}><i/> PREVIEW WORKSPACE</span><button type="button" aria-label="Notifications unavailable in preview" disabled title="Notifications are not connected yet">♧</button><div className={styles.topAvatar}>PA</div></div>
        </header>

        <div className={styles.content} id="workspace-overview">
          <div className={styles.pageHeading}>
            <div><div className={styles.kicker}><span/> URBAN MOBILITY INTELLIGENCE</div><h1>Land Intelligence</h1><p>Understand parking gaps. Investigate potential sites. Keep every decision evidence-led.</p></div>
            <div className={styles.headingActions}><button className={styles.secondaryButton} disabled title="Report export is planned for a later milestone">↗ Export report · Coming soon</button><button className={styles.primaryButton} disabled title="Study-area creation is not connected yet">＋ New study area · Coming soon</button></div>
          </div>

          <div className={styles.notice}><span>ⓘ</span><div><strong>Street map connected · operational data still pending</strong><p>Parking markers are community-mapped OpenStreetMap records, not field-verified facilities. Candidate rows remain UI fixtures.</p></div><b>DEMO MODE</b></div>

          <div className={styles.metrics}>
            <article><div><span>OSM PARKING MAP LAYER</span><i>↗</i></div><strong>—</strong><small>OSM features · not field verified</small></article>
            <article><div><span>LAND CANDIDATES</span><i>◇</i></div><strong>—</strong><small>No imagery or parcel data connected</small></article>
            <article><div><span>PARKING GAP COVERAGE</span><i>⌁</i></div><strong>—</strong><small>Demand survey required</small></article>
            <article><div><span>DATA FRESHNESS</span><i>◷</i></div><strong>Pending</strong><small>No source observations</small></article>
          </div>

          <div className={styles.workspaceBar} id="map-workspace">
            <div><span className={styles.liveDot}/><strong>GEOSPATIAL WORKSPACE</strong><small>STUDY VIEW</small></div>
            <label>STUDY AREA <select value={studyArea} onChange={(event) => setStudyArea(event.target.value)}><option>Nagpur · Citywide</option><option>Sitabuldi · Pilot proposal</option><option>Itwari · Pilot proposal</option></select></label>
            <div className={styles.barRight}><span>BASEMAP: OPENFREEMAP</span><button type="button" disabled aria-label="Expand map, planned" title="Map expansion is planned">⤢</button></div>
          </div>

          <div className={styles.analysisGrid}>
            <section className={styles.mapCard}>
              <div className={styles.mapToolbar}><div><strong>{studyArea}</strong><span>· INTERACTIVE STREET MAP</span></div><span className={styles.mapSourceLabel}>OPENFREEMAP BASEMAP</span></div>
              <MapLibreMap showParking={activeLayers.includes("parking")} studyArea={studyArea} />
              <div className={styles.mapFooter}><span><i className={styles.legendParking}/> OSM-mapped parking</span><span><i className={styles.legendCandidate}/> Potential candidate</span><span><i className={styles.legendRoad}/> Road network</span><span className={styles.mapDisclaimer}>© OpenStreetMap contributors</span></div>
            </section>

            <aside className={styles.layerPanel} id="map-layers">
              <div className={styles.panelTitle}><div><strong>Map layers</strong><small>CONTROL VISIBILITY</small></div><button type="button" disabled aria-label="Layer options, planned" title="Layer options are planned">•••</button></div>
              <div className={styles.layerGroup}>INTELLIGENCE LAYERS</div>
              {layers.map((layer) => <label className={styles.layerRow} key={layer.key}><span className={styles.layerSwatch + " " + styles[layer.color]}/><span>{layer.label}{!layer.available && <small className={styles.layerPending}>SOURCE PENDING</small>}</span><input type="checkbox" checked={activeLayers.includes(layer.key)} disabled={!layer.available} onChange={() => toggleLayer(layer.key)}/><i className={!layer.available ? styles.layerDisabled : ""}/></label>)}
              <div className={styles.layerDivider}/>
              <div className={styles.sourceStatus}><span className={styles.warningIcon}>!</span><div><strong>Imagery & parcel sources pending</strong><p>Basemap is live. Satellite imagery, official parcels and municipal boundaries still need authorized sources.</p></div></div>
              <button className={styles.manageSources} type="button" aria-expanded={sourcesOpen} aria-controls="source-catalogue" onClick={() => setSourcesOpen((open) => !open)}>{sourcesOpen ? "Hide" : "View"} data-source catalogue <span>{sourcesOpen ? "−" : "+"}</span></button>
            </aside>
          </div>

          {sourcesOpen ? (
            <section className={styles.sourceCatalogue} id="source-catalogue" aria-label="Data source evaluation catalogue">
              <div className={styles.sourceCatalogueHeader}><div><strong>Data source catalogue</strong><p>Provider evaluation only. No external data feeds are connected.</p></div><span>6 PROVIDERS</span></div>
              <div className={styles.sourceCatalogueGrid}>
                <article><div><strong>OpenStreetMap</strong><span className={styles.sourceStatusMapped}>MAPPED BASE DATA</span></div><p>Community road and parking features. Not field verified.</p><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">Data licence & attribution ↗</a></article>
                <article><div><strong>OpenFreeMap</strong><span className={styles.sourceStatusMapped}>BASEMAP PREVIEW</span></div><p>Vector basemap tiles used by this preview. Public service has no production SLA.</p><a href="https://openfreemap.org/" target="_blank" rel="noreferrer">Provider terms ↗</a></article>
                <article><strong>ISRO Bhuvan</strong><span className={styles.sourceStatusPending}>EVALUATION</span><p>Potential thematic maps and land-use context. Dataset terms need review.</p><a href="https://bhuvan.nrsc.gov.in/" target="_blank" rel="noreferrer">Official portal ↗</a></article>
                <article><strong>ISRO Bhoonidhi</strong><span className={styles.sourceStatusPending}>EVALUATION</span><p>Satellite imagery discovery. Scene access and reuse rights need confirmation.</p><a href="https://bhoonidhi.nrsc.gov.in/" target="_blank" rel="noreferrer">Official portal ↗</a></article>
                <article><strong>NMC / planning records</strong><span className={styles.sourceStatusPending}>REQUEST REQUIRED</span><p>Authoritative ward, parcel, zoning and public-asset records.</p><span className={styles.sourceNoLink}>No authorised feed connected</span></article>
                <article><strong>Traffic Police / operators</strong><span className={styles.sourceStatusPending}>PARTNERSHIP REQUIRED</span><p>Aggregated congestion, restrictions, facility capacity and occupancy.</p><span className={styles.sourceNoLink}>No authorised feed connected</span></article>
              </div>
            </section>
          ) : null}
          <div className={styles.lowerGrid}>
            <section className={styles.candidatePanel} id="candidate-review">
              <div className={styles.sectionHeader}><div><div className={styles.kicker}>AI-ASSISTED REVIEW</div><h2>Potential land candidates</h2><p>Review queue · illustrative records only</p></div><button type="button" disabled title="A full candidate queue is not connected yet">View all · Planned <span>↗</span></button></div>
              <div className={styles.candidateTable}>
                <div className={styles.tableHead}><span>CANDIDATE</span><span>AREA</span><span>MODEL CONFIDENCE</span><span>REVIEW STATUS</span></div>
                {candidates.map((candidate) => <button key={candidate.id} className={selectedId === candidate.id ? styles.candidateSelected : ""} onClick={() => setSelectedId(candidate.id)}><span><b>{candidate.name}</b><small>{candidate.id}</small></span><span>{candidate.area}</span><span>{candidate.confidence}</span><span><i/> {candidate.status}</span></button>)}
              </div>
            </section>
            <aside className={styles.inspector}>
              <div className={styles.panelTitle}><div><strong>Evidence inspector</strong><small>SELECTED RECORD</small></div><span className={styles.fixtureTag}>UI FIXTURE</span></div>
              <div className={styles.inspectorBody}><div className={styles.recordId}>{selected.id}</div><h3>{selected.name}</h3><p>{selected.note}</p>
                <div className={styles.evidenceRows}><div><span>Estimated area</span><b>{selected.area}</b></div><div><span>Model confidence</span><b>{selected.confidence}</b></div><div><span>Imagery source</span><b>Not connected</b></div><div><span>Field verification</span><b>Not started</b></div></div>
                <div className={styles.permissionBlock}><strong>Permission checks</strong><div><span>Ownership / title</span><b>Unknown</b></div><div><span>Land-use / zoning</span><b>Unknown</b></div><div><span>Parking operation</span><b>Unknown</b></div></div>
                <button className={styles.reviewButton} disabled>Field review actions · Coming later</button>
              </div>
            </aside>
          </div>
          <footer className={styles.footer}>PARKENEXEUS INTELLIGENCE <span>Evidence first. Decisions with context.</span><span>OSM BASEMAP · COMMUNITY DATA ONLY</span></footer>
        </div>
      </section>
    </main>
  );
}
