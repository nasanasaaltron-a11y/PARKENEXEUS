"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";

type Facility = {
  id: string; name: string; displayName: string; locality: string; address: string;
  latitude: number; longitude: number; facilityType: "surface" | "garage" | "street" | "other";
  operator: { name: string; authorizationVerified: boolean };
  verification: { state: "verified" | "unverified" | "demo"; sourceRight: boolean; operatorAuthorization: boolean; conditionsVerified: boolean; evidence: {type:string;reference:string}[]; verifiedAt: string | null };
  availability: { state: "known" | "unknown" | "stale"; spacesFree: number | null; spacesTotal: number | null; source: string | null; observedAt: string | null };
  conditions: string[]; source: { name: string; url: string; license: string; attribution: string; retrievedAt: string };
  isDemo: boolean; disclaimer: string;
};
type ApiResponse = { items: Facility[]; meta: { total:number; returned:number; generatedAt:string; demoIncluded:boolean } };
type Health = { status:string; dataMode:"demo"|"licensed" };
type Kind = "all" | "garage" | "surface" | "street" | "other";

const kindLabels: Record<Kind,string> = { all:"All types", garage:"Garages", surface:"Open lots", street:"Street", other:"Other" };
const icons: Record<string,string> = { garage:"▥", surface:"▦", street:"⌁", other:"⌖" };

function formatTime(value: string | null) {
  if (!value) return "No recent observation";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Time unavailable";
  return date.toLocaleString(undefined, { day:"numeric", month:"short", hour:"2-digit", minute:"2-digit" });
}

function MapPanel({ items, selected, onSelect }: { items:Facility[]; selected:string|null; onSelect:(id:string)=>void }) {
  const positions = [[22,30],[66,22],[48,62],[78,72],[25,78]];
  return <div className="map-panel">
    <div className="map-toolbar"><div><span className="map-live-dot"/> DISCOVERY MAP</div><span>SCHEMATIC VIEW · NOT TO SCALE</span></div>
    <div className="map-canvas" role="img" aria-label="Schematic map illustration with selectable facility markers">
      <div className="map-gridlines"/>
      <div className="map-park park-a"/><div className="map-park park-b"/><div className="map-park park-c"/>
      <div className="map-road road-horizontal road-one"/><div className="map-road road-horizontal road-two"/><div className="map-road road-vertical road-three"/><div className="map-road road-diagonal"/>
      <span className="map-place place-a">CENTRAL DISTRICT</span><span className="map-place place-b">RIVER WALK</span><span className="map-place place-c">MARKET QUARTER</span>
      {items.map((item,index)=><button key={item.id} className={`map-pin ${selected===item.id?"active":""}`} style={{left:`${positions[index%positions.length][0]}%`,top:`${positions[index%positions.length][1]}%`}} onClick={()=>onSelect(item.id)} aria-label={`Select ${item.displayName}`} title={item.displayName}><span>{icons[item.facilityType] || "⌖"}</span></button>)}
      {items.length===0 && <div className="map-empty">No facilities to plot yet</div>}
      <div className="map-scale-note">Illustrative layout. Markers are not navigational coordinates.</div>
    </div>
    <div className="map-legend"><span><i className="legend-verified"/> Verified listing</span><span><i className="legend-demo"/> Demo fixture</span><span><i className="legend-selected"/> Selected</span></div>
  </div>;
}

function Availability({ facility }: {facility:Facility}) {
  if (facility.availability.state === "known" && facility.availability.spacesFree !== null) {
    return <div className="availability known"><span className="availability-dot"/> {facility.availability.spacesFree} of {facility.availability.spacesTotal ?? "—"} spaces shown <small>DEMO / REPORTED</small></div>;
  }
  if (facility.availability.state === "stale") return <div className="availability stale"><span className="availability-dot"/> Availability unknown <small>Last seen {formatTime(facility.availability.observedAt)}</small></div>;
  return <div className="availability unknown"><span className="availability-dot"/> Availability unknown</div>;
}

export default function Home() {
  const [items,setItems] = useState<Facility[]>([]);
  const [health,setHealth] = useState<Health|null>(null);
  const [locality,setLocality] = useState("");
  const [query,setQuery] = useState("");
  const [kind,setKind] = useState<Kind>("all");
  const [includeDemo,setIncludeDemo] = useState(true);
  const [selected,setSelected] = useState<string|null>(null);
  const [loading,setLoading] = useState(true);
  const [error,setError] = useState("");
  const [updated,setUpdated] = useState("");

  const loadFacilities = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const params = new URLSearchParams({limit:"100"});
      if (locality.trim()) params.set("locality",locality.trim());
      if (includeDemo) params.set("includeDemo","true");
      const response = await fetch(`/api/facilities?${params.toString()}`,{cache:"no-store"});
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error?.message || "Could not load facilities.");
      const result = data as ApiResponse;
      setItems(result.items); setUpdated(result.meta.generatedAt);
      setSelected(current=>current && result.items.some(item=>item.id===current)?current:(result.items[0]?.id ?? null));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please retry.");
    } finally { setLoading(false); }
  }, [locality, includeDemo]);

  useEffect(()=>{ void loadFacilities(); },[loadFacilities]);
  useEffect(()=>{ fetch("/api/health").then(r=>r.json()).then(setHealth).catch(()=>setHealth(null)); },[]);

  const filtered = useMemo(()=>items.filter(item=>
    (kind==="all" || item.facilityType===kind) &&
    (!query.trim() || [item.displayName,item.locality,item.address].join(" ").toLowerCase().includes(query.trim().toLowerCase()))
  ),[items,kind,query]);
  const active = filtered.find(item=>item.id===selected) ?? filtered[0] ?? null;

  return <main className="app-shell">
    <aside className="sidebar" aria-label="Main navigation">
      <Link className="brand" href="/" aria-label="PARKENEXEUS home"><span className="brand-symbol">P</span><span>PARKEN<span className="brand-muted">EXEUS</span></span></Link>
      <div className="nav-section">
        <div className="nav-label">PLATFORM</div>
        <nav className="nav-list" aria-label="Platform navigation">
          <a className="nav-item nav-active" href="#discover" aria-current="page"><span className="nav-icon">⌖</span>Discover</a>
          <a className="nav-item" href="/intelligence"><span className="nav-icon">◇</span>Intelligence</a>
        </nav>
      </div>
      <div className="nav-section">
        <div className="nav-label">INFORMATION</div>
        <nav className="nav-list" aria-label="Information navigation">
          <a className="nav-item" href="#how-it-works"><span className="nav-icon">?</span>How it works</a>
          <a className="nav-item" href="mailto:hello@parkenexeus.in"><span className="nav-icon">✉</span>For operators</a>
        </nav>
      </div>
      <div className="nav-status">
        <span className={health?.status==="ok"?"status-dot":"status-dot offline"}></span>
        <span style={{fontSize:"10px",color:"#6c7770"}}>{health?.status==="ok"?"System online":"Connecting"}</span>
      </div>
    </aside>
    <header className="topbar">
      <nav className="top-nav"><a className="nav-active" href="#discover">Discover</a><a href="/intelligence">Intelligence ↗</a><a href="#how-it-works">How it works</a><a href="mailto:hello@parkenexeus.in">For operators ↗</a></nav>
      <div className="top-status"><span className={health?.status==="ok"?"status-dot":"status-dot offline"}/>{health?.status==="ok"?"SYSTEM ONLINE":"CONNECTING"}</div>
    </header>

    <section className="welcome-band">
      <div><div className="eyebrow"><span/> PARKING, WITH MORE CLARITY</div><h1>Find your space.<br/><em>Make the city yours.</em></h1><p>Explore parking information with transparent sources, clear conditions and honest availability.</p></div>
      <div className="welcome-aside"><div className="aside-icon">⌖</div><div><strong>Discovery, not guesswork.</strong><span>Every listing shows what is known, what is not, and where the information came from.</span></div></div>
    </section>

    {includeDemo && <div className="demo-banner"><span className="demo-banner-icon">ⓘ</span><div><strong>DEMO DATA IS ON</strong><span>These are synthetic sample records, not real parking facilities. No real-world availability or parking permission is implied.</span></div><button onClick={()=>setIncludeDemo(false)}>Hide demo data <span>×</span></button></div>}

    <section className="workspace" id="discover">
      <div className="workspace-heading"><div><div className="eyebrow"><span/> DISCOVER FACILITIES</div><h2>Parking discovery</h2><p>Search an area and compare the information available.</p></div><div className="record-count"><strong>{loading?"—":filtered.length.toString().padStart(2,"0")}</strong><span>RESULTS SHOWN</span></div></div>
      <div className="search-panel">
        <label className="search-field"><span>⌕</span><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search facility, address or area…" aria-label="Search facility, address or area"/></label>
        <label className="area-field"><span>⌖</span><input value={locality} onChange={e=>setLocality(e.target.value)} placeholder="Enter city or locality" aria-label="Filter by city or locality"/></label>
        <button className="search-button" onClick={()=>void loadFacilities()} disabled={loading}>{loading?"Searching…":"Search options"} <span>↗</span></button>
      </div>
      <div className="filter-row"><div className="filter-tabs" aria-label="Facility type filter">{(Object.keys(kindLabels) as Kind[]).map(value=><button key={value} className={kind===value?"filter-active":""} onClick={()=>setKind(value)}>{kindLabels[value]}</button>)}</div><label className="demo-toggle"><input type="checkbox" checked={includeDemo} onChange={e=>setIncludeDemo(e.target.checked)}/><span className="toggle-track"/><span>Include demo records</span></label></div>

      <div className="results-layout">
        <section className="results-column" aria-label="Facility results">
          <div className="results-top"><span>FACILITIES <b>{filtered.length}</b></span><span>READ-ONLY DISCOVERY</span></div>
          {error && <div className="error-panel"><strong>Could not load results</strong><span>{error}</span><button onClick={()=>void loadFacilities()}>Try again ↻</button></div>}
          {loading && <div className="loading-state"><span className="spinner"/> Loading facility information…</div>}
          {!loading && !error && filtered.length===0 && <div className="empty-state"><div className="empty-icon">⌖</div><h3>No facilities found</h3><p>{includeDemo?"Try another area or remove a filter. Real verified inventory has not been added yet.":"There are no verified public listings in this area. Turn on demo records to explore the interface."}</p><button onClick={()=>{setQuery("");setLocality("");setKind("all");setIncludeDemo(true)}}>Reset discovery filters ↗</button></div>}
          {!loading && !error && filtered.map((item,index)=><button key={item.id} className={`facility-card ${active?.id===item.id?"facility-selected":""}`} onClick={()=>setSelected(item.id)}>
            <div className="facility-card-top"><span className="facility-icon">{icons[item.facilityType]}</span><span className={item.isDemo?"tag-demo":"tag-verified"}>{item.isDemo?"DEMO RECORD":"VERIFIED"}</span><span className="card-number">0{index+1}</span></div>
            <h3>{item.displayName}</h3><p className="facility-location">⌖ {item.locality} <span>·</span> {item.address}</p>
            <div className="facility-card-bottom"><span className="facility-type">{item.facilityType.toUpperCase()}</span><Availability facility={item}/><span className="card-arrow">↗</span></div>
          </button>)}
          <div className="list-footnote">Showing source-backed records only when authorization checks pass. Demo records are visibly labelled.</div>
        </section>

        <section className="map-column" aria-label="Map and facility details">
          <MapPanel items={filtered} selected={active?.id ?? null} onSelect={setSelected}/>
          {active ? <article className="detail-panel">
            <div className="detail-head"><div><div className="eyebrow"><span/> SELECTED FACILITY</div><h3>{active.displayName}</h3><p>{active.locality} · {active.address}</p></div><span className={active.isDemo?"tag-demo":"tag-verified"}>{active.isDemo?"DEMO":"VERIFIED"}</span></div>
            <div className="detail-stats"><div><span>FACILITY TYPE</span><strong>{active.facilityType}</strong></div><div><span>AVAILABILITY</span><strong>{active.availability.state==="known" && active.availability.spacesFree!==null?active.availability.spacesFree+" spaces":"Unknown"}</strong></div><div><span>OPERATOR</span><strong>{active.operator.name}</strong></div></div>
            <div className="detail-availability"><Availability facility={active}/></div>
            <div className="detail-section"><h4>ACCESS & CONDITIONS</h4>{active.conditions.map(condition=><p key={condition}>• {condition}</p>)}</div>
            <div className="detail-section provenance"><h4>DATA PROVENANCE</h4><p><strong>Source</strong>{active.source.name}</p><p><strong>Attribution</strong>{active.source.attribution}</p><p><strong>Licence</strong>{active.source.license}</p><p><strong>Retrieved</strong>{formatTime(active.source.retrievedAt)}</p></div>
            <div className="disclaimer"><strong>Before you park</strong><span>{active.disclaimer}</span></div>
          </article> : <div className="detail-placeholder"><span>⌖</span><p>Select a facility to inspect its details and source information.</p></div>}
        </section>
      </div>
      <div className="data-footnote"><span>ⓘ</span><p>Availability is shown only when the source reports a known value. Unknown or stale values are never presented as current capacity. Always confirm permissions, restrictions and signage on site.</p></div>
      {updated && <div className="last-updated">DATA RESPONSE GENERATED {formatTime(updated).toUpperCase()}</div>}
    </section>

    <section className="how-section" id="how-it-works"><div className="how-inner"><div><div className="eyebrow"><span/> BUILT AROUND TRUST</div><h2>More than a pin<br/><em>on a map.</em></h2></div><div className="how-points"><article><b>01</b><div><h3>Clear provenance</h3><p>Understand where facility information comes from and what licence or attribution applies.</p></div></article><article><b>02</b><div><h3>Honest availability</h3><p>Fresh, stale and unknown observations are kept distinct. No made-up live counts.</p></div></article><article><b>03</b><div><h3>Authorization first</h3><p>Public discovery is reserved for records with source rights, operator authorization and verified conditions.</p></div></article></div></div></section>
    <footer className="footer"><Link className="brand" href="/"><span className="brand-symbol">P</span><span>PARKEN<span className="brand-muted">EXEUS</span></span></Link><span>BUILT FOR BETTER ARRIVALS · INDIA</span><span>© 2026 PARKENEXEUS</span></footer>
  </main>;
}
