"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import styles from "./intelligence.module.css";

type LayerKey = "parking" | "candidates" | "shortage" | "traffic" | "wards";
const layers: { key: LayerKey; label: string; color: string }[] = [
  { key: "parking", label: "Verified parking", color: "green" },
  { key: "candidates", label: "Potential land candidates", color: "lime" },
  { key: "shortage", label: "Parking gap", color: "amber" },
  { key: "traffic", label: "Traffic observations", color: "blue" },
  { key: "wards", label: "Ward boundaries", color: "violet" },
];

const candidates = [
  { id: "CAND-DEMO-001", name: "Candidate parcel A", area: "—", confidence: "Not assessed", status: "Awaiting source data", note: "No licensed imagery or authoritative parcel geometry is connected yet." },
  { id: "CAND-DEMO-002", name: "Candidate parcel B", area: "—", confidence: "Not assessed", status: "Awaiting source data", note: "This is a UI fixture only. It is not a real Nagpur land parcel." },
  { id: "CAND-DEMO-003", name: "Candidate parcel C", area: "—", confidence: "Not assessed", status: "Awaiting source data", note: "No ownership, zoning or parking permission has been inferred." },
];

export default function IntelligencePage() {
  const [activeLayers, setActiveLayers] = useState<LayerKey[]>(["parking", "candidates", "shortage", "wards"]);
  const [selectedId, setSelectedId] = useState(candidates[0].id);
  const [studyArea, setStudyArea] = useState("Nagpur · Citywide");
  const [activeNav, setActiveNav] = useState("Land Intelligence");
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
          {["Overview", "Live Map", "Land Intelligence", "Parking Supply", "Traffic Insights"].map((item, index) => (
            <button key={item} className={activeNav === item ? styles.navActive : ""} onClick={() => setActiveNav(item)}>
              <span className={styles.navIcon}>{["◫", "⌖", "◇", "▦", "⌁"][index]}</span>{item}{item === "Land Intelligence" && <i>NEW</i>}
            </button>
          ))}
        </nav>
        <div className={styles.navLabel}>MANAGEMENT</div>
        <nav className={styles.navList} aria-label="Management navigation">
          {["Facilities", "Data sources", "Review queue", "Reports"].map((item, index) => (
            <button key={item} className={activeNav === item ? styles.navActive : ""} onClick={() => setActiveNav(item)}>
              <span className={styles.navIcon}>{["▤", "◉", "☷", "↗"][index]}</span>{item}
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
          <div className={styles.topActions}><span className={styles.readOnly}><i/> PREVIEW WORKSPACE</span><button aria-label="Notifications">♧</button><div className={styles.topAvatar}>PA</div></div>
        </header>

        <div className={styles.content}>
          <div className={styles.pageHeading}>
            <div><div className={styles.kicker}><span/> URBAN MOBILITY INTELLIGENCE</div><h1>Land Intelligence</h1><p>Understand parking gaps. Investigate potential sites. Keep every decision evidence-led.</p></div>
            <div className={styles.headingActions}><button className={styles.secondaryButton}>↗ Export report</button><button className={styles.primaryButton}>＋ New study area</button></div>
          </div>

          <div className={styles.notice}><span>ⓘ</span><div><strong>Prototype workspace · No live Nagpur geospatial dataset connected</strong><p>Map shapes and candidate rows are interface fixtures, not real parcel boundaries, land availability, traffic observations or measured parking shortages.</p></div><b>DEMO MODE</b></div>

          <div className={styles.metrics}>
            <article><div><span>VERIFIED PARKING FACILITIES</span><i>↗</i></div><strong>—</strong><small>Awaiting authorized inventory</small></article>
            <article><div><span>LAND CANDIDATES</span><i>◇</i></div><strong>—</strong><small>Imagery source not connected</small></article>
            <article><div><span>PARKING GAP COVERAGE</span><i>⌁</i></div><strong>—</strong><small>Demand survey required</small></article>
            <article><div><span>DATA FRESHNESS</span><i>◷</i></div><strong>Pending</strong><small>No source observations</small></article>
          </div>

          <div className={styles.workspaceBar}>
            <div><span className={styles.liveDot}/><strong>GEOSPATIAL WORKSPACE</strong><small>STUDY VIEW</small></div>
            <label>STUDY AREA <select value={studyArea} onChange={(event) => setStudyArea(event.target.value)}><option>Nagpur · Citywide</option><option>Sitabuldi · Pilot proposal</option><option>Itwari · Pilot proposal</option></select></label>
            <div className={styles.barRight}><span>BASEMAP: NOT CONNECTED</span><button>⤢</button></div>
          </div>

          <div className={styles.analysisGrid}>
            <section className={styles.mapCard}>
              <div className={styles.mapToolbar}><div><strong>{studyArea}</strong><span>· CONCEPTUAL VIEW</span></div><div><button>＋</button><button>−</button><button>⌖</button><button>⤢</button></div></div>
              <div className={styles.mapStage}>
                <div className={styles.mapGrid}/>
                <div className={styles.mapLabel}>NAGPUR · STUDY AREA PREVIEW</div>
                <svg className={styles.mapDrawing} viewBox="0 0 900 570" preserveAspectRatio="xMidYMid slice" role="img" aria-label="Abstract conceptual map preview. Shapes are not real geographic boundaries.">
                  <path className={styles.parkShape} d="M55 65 L220 34 255 130 190 185 65 160Z"/><path className={styles.parkShape} d="M670 45 L820 75 840 185 735 205 650 145Z"/><path className={styles.parkShape} d="M75 390 L185 355 245 445 200 525 70 505Z"/>
                  <path className={styles.road} d="M-20 260 C180 210 300 290 480 240 S760 185 930 220"/><path className={styles.road} d="M-10 345 C170 310 300 390 460 355 S720 290 930 330"/><path className={styles.road} d="M340 -30 C300 120 400 210 360 330 S400 470 365 610"/><path className={styles.road} d="M610 -20 C560 130 650 240 610 370 S670 500 635 610"/><path className={styles.minorRoad} d="M30 190 L860 440 M120 20 L760 540 M0 480 L870 80"/>
                  <path className={styles.candidateShape} d="M425 95 L510 80 545 140 500 195 420 180Z"/><path className={styles.candidateShape} d="M685 340 L775 325 805 395 740 430 675 395Z"/><path className={styles.candidateShape} d="M275 405 L350 385 385 440 340 490 270 465Z"/>
                  <circle className={styles.parkingPoint} cx="310" cy="235" r="9"/><circle className={styles.parkingPoint} cx="570" cy="275" r="9"/><circle className={styles.parkingPoint} cx="730" cy="235" r="9"/>
                  <circle className={styles.focusRing} cx="470" cy="140" r="23"/><circle className={styles.focusPoint} cx="470" cy="140" r="7"/>
                  <text x="75" y="220">CONCEPT ZONE A</text><text x="640" y="470">CONCEPT ZONE B</text><text x="370" y="545">STUDY AREA PREVIEW</text>
                </svg>
                <div className={styles.mapOverlayNote}>ILLUSTRATIVE GEOMETRY · NOT TO SCALE</div>
                <div className={styles.mapCompass}>N<br/>↑</div>
                <div className={styles.mapZoom}><button>＋</button><button>−</button></div>
              </div>
              <div className={styles.mapFooter}><span><i className={styles.legendParking}/> Verified facility</span><span><i className={styles.legendCandidate}/> Potential candidate</span><span><i className={styles.legendRoad}/> Road network</span><span className={styles.mapDisclaimer}>No geographic coordinates loaded</span></div>
            </section>

            <aside className={styles.layerPanel}>
              <div className={styles.panelTitle}><div><strong>Map layers</strong><small>CONTROL VISIBILITY</small></div><button>•••</button></div>
              <div className={styles.layerGroup}>INTELLIGENCE LAYERS</div>
              {layers.map((layer) => <label className={styles.layerRow} key={layer.key}><span className={styles.layerSwatch + " " + styles[layer.color]}/><span>{layer.label}</span><input type="checkbox" checked={activeLayers.includes(layer.key)} onChange={() => toggleLayer(layer.key)}/><i/></label>)}
              <div className={styles.layerDivider}/>
              <div className={styles.sourceStatus}><span className={styles.warningIcon}>!</span><div><strong>Map provider pending</strong><p>Connect an approved basemap and licensed data source to enable geographic layers.</p></div></div>
              <button className={styles.manageSources}>Manage data sources <span>↗</span></button>
            </aside>
          </div>

          <div className={styles.lowerGrid}>
            <section className={styles.candidatePanel}>
              <div className={styles.sectionHeader}><div><div className={styles.kicker}>AI-ASSISTED REVIEW</div><h2>Potential land candidates</h2><p>Review queue · illustrative records only</p></div><button>View all <span>↗</span></button></div>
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
          <footer className={styles.footer}>PARKENEXEUS INTELLIGENCE <span>Evidence first. Decisions with context.</span><span>PROTOTYPE · NO LIVE DATA</span></footer>
        </div>
      </section>
    </main>
  );
}
