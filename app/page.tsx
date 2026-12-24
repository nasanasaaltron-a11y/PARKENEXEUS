"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { InteractiveMap } from "./components/InteractiveMap";
import {
  IncidentReporterPanel,
  IncidentReviewerDashboard,
  type ClusterActivityFeed,
} from "./components/IncidentWorkflow";
import { CuratorDashboard, OperatorDashboard } from "./components/WorkflowDashboards";
import { CLUSTER_ACTIVITY_LABELS } from "../backend/src/incidents.js";
import { formatDistance, NAGPUR_BBOX, NAGPUR_REFERENCE } from "../backend/src/geo.js";

type Facility = {
  id: string;
  name: string;
  displayName: string;
  locality: string;
  address: string;
  latitude: number;
  longitude: number;
  facilityType: "surface" | "garage" | "street" | "other";
  distanceMeters?: number | null;
  operator: { name: string; authorizationVerified: boolean };
  verification: {
    state: "verified" | "unverified" | "demo";
    sourceRight: boolean;
    operatorAuthorization: boolean;
    conditionsVerified: boolean;
    evidence: { type: string; reference: string }[];
    verifiedAt: string | null;
  };
  availability: {
    state: "known" | "unknown" | "stale";
    spacesFree: number | null;
    spacesTotal: number | null;
    source: string | null;
    observedAt: string | null;
  };
  conditions: string[];
  source: {
    name: string;
    url: string;
    license: string;
    attribution: string;
    retrievedAt: string;
  };
  isDemo: boolean;
  isCandidate?: boolean;
  pricing?: { verified: boolean; currency: string; hourlyInr: number; notes: string | null };
  osmType?: string;
  osmId?: number | null;
  osmTags?: Record<string, string>;
  disclaimer: string;
};

type Recommendation = {
  facilityId: string;
  displayName: string;
  distanceMeters: number | null;
  score: number;
  observed: {
    availabilityState: "known" | "unknown" | "stale";
    spacesFree: number | null;
    spacesTotal: number | null;
    observedAt: string | null;
    hourlyInr: number | null;
  };
  forecast: null;
  reasons: string[];
};

type ApiResponse = {
  items: Facility[];
  recommendations?: Recommendation[];
  meta: { total: number; returned: number; generatedAt: string; demoIncluded: boolean };
};

type CandidateItem = {
  id: string;
  osmType: string;
  osmId: number | null;
  name: string;
  locality: string;
  address: string;
  latitude: number;
  longitude: number;
  facilityType: "surface" | "garage" | "street" | "other";
  distanceMeters?: number | null;
  osmTags: Record<string, string>;
  status: "candidate_unverified";
  operatorVerified: false;
  availability: {
    state: "unknown";
    spacesFree: null;
    spacesTotal: null;
    source: null;
    observedAt: null;
  };
  source: {
    name: string;
    url: string;
    license: string;
    attribution: string;
    retrievedAt: string;
  };
  disclaimer: string;
};

type CandidateApiResponse = {
  items: CandidateItem[];
  meta: {
    total: number;
    returned: number;
    generatedAt: string;
    catalogType: string;
    sourceName: string;
    license: string;
    attribution: string;
    rawSha256: string | null;
    retrievedAt: string | null;
  };
};

type Health = {
  status: string;
  dataMode: "demo" | "licensed" | "unpopulated";
  candidatesEnabled?: boolean;
  demoUiAllowed?: boolean;
  demoDisabled?: boolean;
  signingConfigured?: boolean;
  workflowStore?: { configured: boolean; mode: string; reason: string | null };
  basemap?: { license: string; featureCount: number };
};

type WorkspaceSection = "discover" | "operator" | "curator" | "report";

type AssistantResponse = {
  ok: boolean;
  answer: string;
  forecastStatus: string;
  citations: { id: string; displayName: string }[];
};

type Kind = "all" | "garage" | "surface" | "street" | "other";
type CatalogView = "public" | "candidates";

const KIND_LABELS: Record<Kind, string> = {
  all: "All types",
  garage: "Garages",
  surface: "Open lots",
  street: "Street",
  other: "Other",
};

const ACTION_TASKS: {
  id: Exclude<WorkspaceSection, "discover"> | "discover";
  title: string;
  detail: string;
  cta: string;
}[] = [
  {
    id: "discover",
    title: "Verified Public API",
    detail: "Browse curator-verified facilities and inspect the map.",
    cta: "Open discovery",
  },
  {
    id: "operator",
    title: "Operator Portal",
    detail: "Submit facility records or aggregate occupancy.",
    cta: "Open operator tasks",
  },
  {
    id: "curator",
    title: "Curator Review",
    detail: "Review facilities, incidents, redactions, clusters and draft exports.",
    cta: "Open curator tasks",
  },
  {
    id: "report",
    title: "Report Parking Problem",
    detail: "Submit a private geotagged incident with evidence photos.",
    cta: "Open incident report",
  },
];

function availabilitySummary(facility: Facility) {
  if (facility.availability.state === "known" && facility.availability.spacesFree !== null) {
    return `${facility.availability.spacesFree} reported · ${formatTime(facility.availability.observedAt)}`;
  }
  if (facility.availability.state === "stale") {
    return `Stale - not live (last seen ${formatTime(facility.availability.observedAt)})`;
  }
  return "Unknown - no current count";
}

const ICONS: Record<string, string> = {
  garage: "▥",
  surface: "▦",
  street: "⌁",
  other: "⌖",
};

function formatTime(value: string | null) {
  if (!value) return "No recent observation";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Time unavailable";
  return date.toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

async function readJsonSafe<T>(response: Response): Promise<T> {
  const text = await response.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    throw new Error(
      `Server returned an unexpected non-JSON response (HTTP ${response.status}). Please retry.`,
    );
  }
  if (!response.ok) {
    const errObj = parsed as { error?: { message?: string } } | null;
    throw new Error(errObj?.error?.message || `Request failed with HTTP ${response.status}.`);
  }
  return parsed as T;
}

function candidateToFacility(c: CandidateItem): Facility {
  return {
    id: c.id,
    name: c.name,
    displayName: c.name,
    locality: c.locality,
    address: c.address,
    latitude: c.latitude,
    longitude: c.longitude,
    facilityType: c.facilityType,
    distanceMeters: c.distanceMeters,
    operator: { name: c.osmTags?.operator || "Unverified / not recorded", authorizationVerified: false },
    verification: {
      state: "unverified",
      sourceRight: true,
      operatorAuthorization: false,
      conditionsVerified: false,
      evidence: [{ type: "osm_map_tag", reference: `${c.osmType}/${c.osmId ?? c.id}` }],
      verifiedAt: null,
    },
    availability: c.availability,
    conditions: ["Mapped in OpenStreetMap — operator not verified, access & availability unknown"],
    source: c.source,
    isDemo: false,
    isCandidate: true,
    osmType: c.osmType,
    osmId: c.osmId,
    osmTags: c.osmTags ?? {},
    disclaimer: c.disclaimer,
  };
}

function Availability({ facility, detailed = false }: { facility: Facility; detailed?: boolean }) {
  if (facility.availability.state === "known" && facility.availability.spacesFree !== null) {
    return (
      <div className="availability known">
        <span className="availability-dot" aria-hidden="true" />
        <span>
          {facility.availability.spacesFree} of {facility.availability.spacesTotal ?? "—"} spaces
          shown
        </span>
        <small>{facility.isDemo ? "DEMO / REPORTED" : "REPORTED"}</small>
        {detailed && (facility.availability.source || facility.availability.observedAt) && (
          <small className="availability-meta">
            {facility.availability.source ? `${facility.availability.source} · ` : ""}
            Observed {formatTime(facility.availability.observedAt)}
          </small>
        )}
      </div>
    );
  }
  if (facility.availability.state === "stale") {
    return (
      <div className="availability stale">
        <span className="availability-dot" aria-hidden="true" />
        <span>Availability unknown</span>
        <small>Last seen {formatTime(facility.availability.observedAt)}</small>
      </div>
    );
  }
  return (
    <div className="availability unknown">
      <span className="availability-dot" aria-hidden="true" />
      <span>Availability unknown</span>
    </div>
  );
}

export default function Home() {
  const [section, setSection] = useState<WorkspaceSection>("discover");
  const [catalogView, setCatalogView] = useState<CatalogView>("public");
  const [items, setItems] = useState<Facility[]>([]);
  const [recommendations, setRecommendations] = useState<Record<string, Recommendation>>({});
  const [candidateMeta, setCandidateMeta] = useState<CandidateApiResponse["meta"] | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [locality, setLocality] = useState("");
  const [bbox, setBbox] = useState("");
  const [refLat, setRefLat] = useState("");
  const [refLon, setRefLon] = useState("");
  const [refLabel, setRefLabel] = useState("Manual reference");
  const [showSpatial, setShowSpatial] = useState(false);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<Kind>("all");
  const [includeDemo, setIncludeDemo] = useState(false);
  const [demoIncluded, setDemoIncluded] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [updated, setUpdated] = useState("");

  const [assistantQ, setAssistantQ] = useState("");
  const [assistantReply, setAssistantReply] = useState<AssistantResponse | null>(null);
  const [assistantErr, setAssistantErr] = useState("");
  const [assistantBusy, setAssistantBusy] = useState(false);
  const [hotspotFeed, setHotspotFeed] = useState<ClusterActivityFeed | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const candidatesEnabled = health?.candidatesEnabled === true;
  const demoUiAllowed = health?.demoUiAllowed === true && health?.demoDisabled !== true;
  const signingConfigured = health?.signingConfigured === true;
  const workflowDbConfigured = health?.workflowStore?.configured !== false;
  const workflowDbReason = health?.workflowStore?.reason ?? "";

  const activeRefPoint = useMemo(() => {
    const lat = Number(refLat.trim());
    const lon = Number(refLon.trim());
    if (
      refLat.trim() !== "" &&
      refLon.trim() !== "" &&
      Number.isFinite(lat) &&
      Number.isFinite(lon) &&
      lat >= -90 &&
      lat <= 90 &&
      lon >= -180 &&
      lon <= 180
    ) {
      return { latitude: lat, longitude: lon, label: refLabel };
    }
    return null;
  }, [refLat, refLon, refLabel]);

  const loadData = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ limit: "100" });
      if (locality.trim()) params.set("locality", locality.trim());
      if (bbox.trim()) params.set("bbox", bbox.trim());
      if (refLat.trim() || refLon.trim()) {
        params.set("refLat", refLat.trim());
        params.set("refLon", refLon.trim());
      }

      if (catalogView === "candidates") {
        const response = await fetch(`/api/candidates?${params.toString()}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        const result = await readJsonSafe<CandidateApiResponse>(response);
        const mapped = result.items.map(candidateToFacility);
        setItems(mapped);
        setCandidateMeta(result.meta);
        setUpdated(result.meta.generatedAt);
        setDemoIncluded(false);
        setSelected((current) =>
          current && mapped.some((item) => item.id === current)
            ? current
            : (mapped[0]?.id ?? null),
        );
      } else {
        if (demoUiAllowed && includeDemo) params.set("includeDemo", "true");
        params.set("recommend", "true");
        const response = await fetch(`/api/facilities?${params.toString()}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        const result = await readJsonSafe<ApiResponse>(response);
        setItems(result.items);
        const recMap: Record<string, Recommendation> = {};
        for (const r of result.recommendations ?? []) recMap[r.facilityId] = r;
        setRecommendations(recMap);
        setCandidateMeta(null);
        setUpdated(result.meta.generatedAt);
        setDemoIncluded(Boolean(result.meta.demoIncluded));
        setSelected((current) =>
          current && result.items.some((item) => item.id === current)
            ? current
            : (result.items[0]?.id ?? null),
        );
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setError(err instanceof Error ? err.message : "Something went wrong. Please retry.");
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [catalogView, locality, bbox, refLat, refLon, includeDemo, demoUiAllowed]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadData();
    }, 180);
    return () => {
      clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [loadData]);

  useEffect(() => {
    let active = true;
    fetch("/api/health", { cache: "no-store" })
      .then((res) => readJsonSafe<Health>(res))
      .then((data) => {
        if (active) setHealth(data);
      })
      .catch(() => {
        if (active) setHealth(null);
      });
    return () => {
      active = false;
    };
  }, []);

  const filtered = useMemo(
    () =>
      items.filter(
        (item) =>
          (kind === "all" || item.facilityType === kind) &&
          (!query.trim() ||
            [item.displayName, item.locality, item.address]
              .join(" ")
              .toLowerCase()
              .includes(query.trim().toLowerCase())),
      ),
    [items, kind, query],
  );

  const active = filtered.find((item) => item.id === selected) ?? filtered[0] ?? null;

  const rankedRecommendations = useMemo(
    () =>
      Object.values(recommendations)
        .map((rec) => ({
          rec,
          facility: items.find((item) => item.id === rec.facilityId) ?? null,
        }))
        .filter(
          ({ facility }) =>
            facility !== null &&
            facility.isDemo === false &&
            facility.verification.state === "verified",
        )
        .sort(
          (a, b) =>
            b.rec.score - a.rec.score || a.rec.facilityId.localeCompare(b.rec.facilityId),
        )
        .slice(0, 3),
    [recommendations, items],
  );

  const handleSearchSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void loadData();
  };

  const handleAssistantSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!assistantQ.trim()) return;
    setAssistantBusy(true);
    setAssistantErr("");
    try {
      const res = await fetch("/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: assistantQ }),
      });
      const data = await readJsonSafe<AssistantResponse>(res);
      setAssistantReply(data);
    } catch (err) {
      setAssistantErr(err instanceof Error ? err.message : "Assistant query failed.");
    } finally {
      setAssistantBusy(false);
    }
  };

  const openTask = (id: WorkspaceSection) => {
    setSection(id);
    if (id === "discover") setCatalogView("public");
    document.getElementById("dashboard-workspace")?.scrollIntoView({ block: "start" });
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <Link className="brand" href="/" aria-label="PARKENEXEUS home">
          <span className="brand-symbol" aria-hidden="true">
            P
          </span>
          <span>
            PARKEN<span className="brand-muted">EXEUS</span>
          </span>
        </Link>
        <nav className="top-nav" aria-label="Primary">
          <a className="nav-active" href="#discover">
            Discover
          </a>
          <a href="#how-it-works">How it works</a>
          <a href="mailto:hello@parkenexeus.in">For operators ↗</a>
        </nav>
        <div className="top-status" role="status" aria-live="polite">
          <span
            className={health?.status === "ok" ? "status-dot" : "status-dot offline"}
            aria-hidden="true"
          />
          {health?.status === "ok"
            ? `API ONLINE · ${
                health.dataMode === "unpopulated"
                  ? "UNPOPULATED (0 VERIFIED)"
                  : `${health.dataMode.toUpperCase()} MODE`
              }`
            : "API OFFLINE / CONNECTING"}
        </div>
      </header>

      <main>
        <section className="welcome-band">
          <div>
            <div className="eyebrow">
              <span aria-hidden="true" /> NAGPUR · VERIFICATION-FIRST PARKING DISCOVERY
            </div>
            <h1>
              Find your space.
              <br />
              <em>Make the city yours.</em>
            </h1>
            <p>
              Cartographic parking discovery for Nagpur with transparent source rights, curator
              authorization checks, and honest availability freshness.
            </p>
          </div>
          <div className="welcome-aside">
            <div className="aside-icon" aria-hidden="true">
              ⌖
            </div>
            <div>
              <strong>Discovery, not guesswork.</strong>
              <span>
                Public listings require curator-approved licence rights, operator authorization, and
                verified conditions. Research candidates stay isolated and disabled by default in
                production.
              </span>
            </div>
          </div>
        </section>

        {catalogView === "public" && (demoIncluded || includeDemo) && (
          <div className="demo-banner" role="region" aria-label="Demo data notice">
            <span className="demo-banner-icon" aria-hidden="true">
              ⓘ
            </span>
            <div>
              <strong>DEMO DATA IS ON</strong>
              <span>
                These are synthetic sample records, not real Nagpur parking facilities. No real-world
                availability or parking permission is implied.
              </span>
            </div>
            <button type="button" onClick={() => setIncludeDemo(false)}>
              Hide demo data <span aria-hidden="true">×</span>
            </button>
          </div>
        )}

        {catalogView === "candidates" && (
          <div className="candidate-banner" role="region" aria-label="Unverified candidate notice">
            <span className="demo-banner-icon" aria-hidden="true">
              ⌖
            </span>
            <div>
              <strong>LOCAL RESEARCH CANDIDATES · MAPPED / OPERATOR NOT VERIFIED</strong>
              <span>
                Real OpenStreetMap amenity=parking locations in central Nagpur (ODbL 1.0). Operator
                permission, public access, and live availability are unknown; not published as
                verified parking.
              </span>
            </div>
            <button type="button" onClick={() => setCatalogView("public")}>
              Back to verified API <span aria-hidden="true">×</span>
            </button>
          </div>
        )}

        <section className="dashboard-hero" id="discover" aria-label="Map-first parking dashboard">
          <div className="dashboard-map">
            <ErrorBoundary fallbackTitle="Map display encountered an error">
              <InteractiveMap
                items={filtered}
                selected={active?.id ?? null}
                onSelect={setSelected}
                refPoint={activeRefPoint}
              />
            </ErrorBoundary>
          </div>

          <aside className="dashboard-rail" aria-label="Dashboard problem, solution and action">
            <section className="rail-card" aria-labelledby="rail-problem-title">
              <div className="rail-head">
                <span className="rail-index" aria-hidden="true">01</span>
                <h2 id="rail-problem-title">Problem</h2>
              </div>
              <dl className="rail-facts">
                <div>
                  <dt>Data mode</dt>
                  <dd>
                    {health
                      ? health.dataMode === "unpopulated"
                        ? "Unpopulated (0 verified)"
                        : health.dataMode
                      : "API status unknown"}
                  </dd>
                </div>
                <div>
                  <dt>Basemap</dt>
                  <dd>
                    {health?.basemap
                      ? `${health.basemap.license} · ${health.basemap.featureCount} features`
                      : "Basemap status unknown"}
                  </dd>
                </div>
                <div>
                  <dt>Active source</dt>
                  <dd>{active ? active.source.name : "No facility selected"}</dd>
                </div>
                <div>
                  <dt>Availability</dt>
                  <dd>{active ? availabilitySummary(active) : "No facility selected"}</dd>
                </div>
                <div>
                  <dt>Freshness window</dt>
                  <dd>
                    {hotspotFeed
                      ? `${hotspotFeed.freshnessWindowMinutes} min`
                      : "90 min default (hotspots not loaded)"}
                  </dd>
                </div>
              </dl>
              <div className="rail-hotspots">
                <h3>Reviewed-only hotspots</h3>
                {hotspotFeed === null ? (
                  <p className="rail-hint">
                    Not loaded. Open Curator Review, authenticate, and load approved clusters.
                    Nothing is inferred from pending or unreviewed reports.
                  </p>
                ) : (
                  <>
                    <ul className="hotspot-states">
                      {(["active_fresh", "historical", "unknown"] as const).map((state) => (
                        <li key={state} className={`hotspot-state is-${state}`}>
                          <span>{CLUSTER_ACTIVITY_LABELS[state]}</span>
                          <strong>
                            {hotspotFeed.clusters.filter((cluster) => cluster.state === state).length}
                          </strong>
                        </li>
                      ))}
                    </ul>
                    <p className="rail-hint">
                      {hotspotFeed.clusters.reduce((sum, cluster) => sum + cluster.reportCount, 0)}{" "}
                      approved report(s) in {hotspotFeed.clusters.length} cell(s) · threshold{" "}
                      {hotspotFeed.minimumReports}
                    </p>
                  </>
                )}
              </div>
            </section>

            <section className="rail-card" aria-labelledby="rail-solution-title">
              <div className="rail-head">
                <span className="rail-index" aria-hidden="true">02</span>
                <h2 id="rail-solution-title">Solution</h2>
              </div>
              <dl className="rail-facts">
                <div>
                  <dt>Verified results</dt>
                  <dd>
                    {loading
                      ? "Loading…"
                      : `${filtered.length} shown${demoIncluded ? " · demo included" : ""}`}
                  </dd>
                </div>
                <div>
                  <dt>Selected facility</dt>
                  <dd>{active ? active.displayName : "None selected"}</dd>
                </div>
                <div>
                  <dt>Recommendation</dt>
                  <dd>
                    {rankedRecommendations.length > 0
                      ? `${rankedRecommendations.length} explainable option(s) ranked`
                      : "Not loaded for the current results"}
                  </dd>
                </div>
              </dl>

              <div className="rail-recommendations">
                <h3>Ranked options (verified only)</h3>
                {rankedRecommendations.length === 0 ? (
                  <p className="rail-hint">
                    No verified recommendation is available for the current results. Unknown
                    availability is never presented as free.
                  </p>
                ) : (
                  <ol>
                    {rankedRecommendations.map(({ rec, facility }) => (
                      <li key={rec.facilityId}>
                        <div className="rail-recommendation">
                          <div className="rail-rec-head">
                            <strong>{facility?.displayName ?? rec.facilityId}</strong>
                            <span className="portal-badge">Score {rec.score}</span>
                            <button
                              type="button"
                              aria-label={`Inspect ${facility?.displayName ?? rec.facilityId}`}
                              onClick={() => setSelected(rec.facilityId)}
                            >
                              Inspect
                            </button>
                          </div>
                          <span className="rail-hint">
                            {rec.observed.availabilityState === "known" &&
                            rec.observed.spacesFree !== null
                              ? `${rec.observed.spacesFree} of ${rec.observed.spacesTotal ?? "?"} verified spaces observed`
                              : rec.observed.availabilityState === "stale"
                                ? "Availability stale - not live"
                                : "Availability unknown - never shown as free"}
                          </span>
                          <ul>
                            {rec.reasons.slice(0, 4).map((reason) => (
                              <li key={reason}>{reason}</li>
                            ))}
                          </ul>
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </div>

              <section className="assistant-panel rail-assistant" aria-label="Grounded verified-records assistant">
                <div className="assistant-head">
                  <strong>GROUNDED ASSISTANT</strong>
                  <span>Verified DB records only · forecasts withheld</span>
                </div>
                <form className="assistant-form" onSubmit={handleAssistantSubmit}>
                  <input
                    value={assistantQ}
                    onChange={(e) => setAssistantQ(e.target.value)}
                    placeholder="Ask about verified Nagpur parking…"
                    aria-label="Ask grounded assistant"
                    maxLength={240}
                  />
                  <button type="submit" disabled={assistantBusy}>
                    {assistantBusy ? "Checking…" : "Ask"}
                  </button>
                </form>
                {assistantErr && (
                  <p className="assistant-error" role="alert">
                    {assistantErr}
                  </p>
                )}
                {assistantReply && (
                  <div className="assistant-reply" role="status">
                    <p>{assistantReply.answer}</p>
                  </div>
                )}
              </section>
            </section>

            <section className="rail-card" aria-labelledby="rail-action-title">
              <div className="rail-head">
                <span className="rail-index" aria-hidden="true">03</span>
                <h2 id="rail-action-title">Action</h2>
              </div>
              <div className="task-grid">
                {ACTION_TASKS.map((task) => (
                  <button
                    key={task.id}
                    type="button"
                    className="task-card"
                    onClick={() => openTask(task.id as WorkspaceSection)}
                  >
                    <strong>{task.title}</strong>
                    <span>{task.detail}</span>
                    <em>{task.cta} →</em>
                  </button>
                ))}
              </div>
            </section>
          </aside>
        </section>

        <section className="workspace" id="dashboard-workspace">
          <div className="workspace-heading">
            <div>
              <div className="eyebrow">
                <span aria-hidden="true" /> DISCOVER FACILITIES
              </div>
              <h2>Nagpur parking discovery</h2>
              <p>
                Cartographic 2D navigation and optional 3D perspective over Nagpur ODbL-1.0
                geography.
              </p>
            </div>
            <div className="record-count" aria-live="polite">
              <strong>{loading ? "—" : filtered.length.toString().padStart(2, "0")}</strong>
              <span>RESULTS SHOWN</span>
            </div>
          </div>

          <div className="catalog-switcher" role="group" aria-label="Workspace workflow tabs">
            <button
              type="button"
              className={section === "discover" && catalogView === "public" ? "catalog-active" : ""}
              aria-pressed={section === "discover" && catalogView === "public"}
              onClick={() => {
                setSection("discover");
                setCatalogView("public");
              }}
            >
              Verified Public API (/api/facilities)
            </button>
            <button
              type="button"
              className={section === "operator" ? "catalog-active" : ""}
              aria-pressed={section === "operator"}
              onClick={() => setSection("operator")}
            >
              Operator Portal
            </button>
            <button
              type="button"
              className={section === "curator" ? "catalog-active" : ""}
              aria-pressed={section === "curator"}
              onClick={() => setSection("curator")}
            >
              Curator Review
            </button>
            <button
              type="button"
              className={section === "report" ? "catalog-active" : ""}
              aria-pressed={section === "report"}
              onClick={() => setSection("report")}
            >
              Report Parking Problem
            </button>
            {candidatesEnabled ? (
              <button
                type="button"
                className={section === "discover" && catalogView === "candidates" ? "catalog-active" : ""}
                aria-pressed={section === "discover" && catalogView === "candidates"}
                onClick={() => {
                  setSection("discover");
                  setCatalogView("candidates");
                }}
              >
                Nagpur OSM Candidates
              </button>
            ) : (
              <span className="candidates-locked-note">
                Research candidate API disabled in production mode
              </span>
            )}
          </div>

          {section === "operator" && (
            <OperatorDashboard
              workflowDbConfigured={workflowDbConfigured}
              workflowDbReason={workflowDbReason}
              onVerifiedChange={() => void loadData()}
            />
          )}

          {section === "curator" && (
            <>
              <CuratorDashboard
                signingConfigured={signingConfigured}
                workflowDbConfigured={workflowDbConfigured}
                workflowDbReason={workflowDbReason}
                onVerifiedChange={() => void loadData()}
              />
              <IncidentReviewerDashboard
                workflowDbConfigured={workflowDbConfigured}
                workflowDbReason={workflowDbReason}
                onClustersChange={setHotspotFeed}
              />
            </>
          )}

          {section === "report" && (
            <IncidentReporterPanel
              workflowDbConfigured={workflowDbConfigured}
              workflowDbReason={workflowDbReason}
            />
          )}

          {section === "discover" && (
            <>

          <form className="search-panel-wrap" onSubmit={handleSearchSubmit}>
            <div className="search-panel">
              <label className="search-field">
                <span aria-hidden="true">⌕</span>
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search facility, address or area…"
                  aria-label="Search facility, address or area"
                />
              </label>
              <label className="area-field">
                <span aria-hidden="true">⌖</span>
                <input
                  value={locality}
                  onChange={(e) => setLocality(e.target.value)}
                  placeholder="City or locality (e.g. Nagpur, Sitabuldi)"
                  aria-label="Filter by city or locality"
                  maxLength={100}
                />
              </label>
              <button type="submit" className="search-button" disabled={loading}>
                {loading ? "Searching…" : "Search options"} <span aria-hidden="true">↗</span>
              </button>
            </div>

            <div className="bbox-bar">
              <button
                type="button"
                className="bbox-toggle"
                aria-expanded={showSpatial}
                onClick={() => setShowSpatial((v) => !v)}
              >
                {showSpatial
                  ? "Hide spatial filters (bounding box & reference distance)"
                  : "Spatial filters: bounding box & manual distance reference"}
              </button>

              {showSpatial && (
                <div className="spatial-controls">
                  <div className="bbox-controls">
                    <label className="bbox-field">
                      <span>Bounding box (minLon,minLat,maxLon,maxLat)</span>
                      <input
                        value={bbox}
                        onChange={(e) => setBbox(e.target.value)}
                        placeholder={NAGPUR_BBOX}
                        aria-label="Coordinate bounding box minLon,minLat,maxLon,maxLat"
                      />
                    </label>
                    <button
                      type="button"
                      className="bbox-preset"
                      onClick={() => setBbox(NAGPUR_BBOX)}
                    >
                      Nagpur bbox
                    </button>
                    {catalogView === "public" && demoUiAllowed && (
                      <button
                        type="button"
                        className="bbox-preset"
                        onClick={() => {
                          setBbox("13.38,52.50,13.43,52.55");
                          setIncludeDemo(true);
                        }}
                      >
                        Demo City bbox
                      </button>
                    )}
                    {bbox && (
                      <button type="button" className="bbox-clear" onClick={() => setBbox("")}>
                        Clear bbox
                      </button>
                    )}
                  </div>

                  <div className="bbox-controls">
                    <label className="bbox-field ref-coord">
                      <span>Reference Latitude (no GPS)</span>
                      <input
                        value={refLat}
                        onChange={(e) => {
                          setRefLat(e.target.value);
                          setRefLabel("Manual reference");
                        }}
                        placeholder="e.g. 21.1498"
                        aria-label="Manual reference latitude"
                      />
                    </label>
                    <label className="bbox-field ref-coord">
                      <span>Reference Longitude (no GPS)</span>
                      <input
                        value={refLon}
                        onChange={(e) => {
                          setRefLon(e.target.value);
                          setRefLabel("Manual reference");
                        }}
                        placeholder="e.g. 79.0806"
                        aria-label="Manual reference longitude"
                      />
                    </label>
                    <button
                      type="button"
                      className="bbox-preset"
                      onClick={() => {
                        setRefLat(String(NAGPUR_REFERENCE.latitude));
                        setRefLon(String(NAGPUR_REFERENCE.longitude));
                        setRefLabel(NAGPUR_REFERENCE.label);
                      }}
                    >
                      Nagpur Zero Mile
                    </button>
                    {(refLat || refLon) && (
                      <button
                        type="button"
                        className="bbox-clear"
                        onClick={() => {
                          setRefLat("");
                          setRefLon("");
                        }}
                      >
                        Clear ref
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </form>

          <div className="filter-row">
            <div className="filter-tabs" role="group" aria-label="Facility type filter">
              {(Object.keys(KIND_LABELS) as Kind[]).map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={kind === value}
                  className={kind === value ? "filter-active" : ""}
                  onClick={() => setKind(value)}
                >
                  {KIND_LABELS[value]}
                </button>
              ))}
            </div>
            {catalogView === "public" && demoUiAllowed ? (
              <label className="demo-toggle">
                <input
                  type="checkbox"
                  checked={includeDemo}
                  onChange={(e) => setIncludeDemo(e.target.checked)}
                />
                <span className="toggle-track" aria-hidden="true" />
                <span>Include demo records</span>
              </label>
            ) : catalogView === "candidates" ? (
              <span className="candidate-meta-pill">
                {candidateMeta?.license ?? "ODbL-1.0"} · Raw SHA-256 verified
              </span>
            ) : (
              <span className="candidate-meta-pill">Production mode · Demo hidden</span>
            )}
          </div>

          <div className="results-layout">
            <section className="results-column" aria-label="Facility results">
              <div className="results-top">
                <span>
                  {catalogView === "candidates" ? "CANDIDATES" : "FACILITIES"}{" "}
                  <b>{filtered.length}</b>
                </span>
                <span>
                  {activeRefPoint
                    ? "SORTED BY STRAIGHT-LINE DISTANCE"
                    : catalogView === "candidates"
                      ? "UNVERIFIED RESEARCH CATALOG"
                      : "READ-ONLY DISCOVERY"}
                </span>
              </div>

              {error && (
                <div className="error-panel" role="alert">
                  <strong>Could not load results</strong>
                  <span>{error}</span>
                  <button type="button" onClick={() => void loadData()}>
                    Try again ↻
                  </button>
                </div>
              )}

              {loading && (
                <div className="loading-state" role="status" aria-live="polite">
                  <span className="spinner" aria-hidden="true" /> Loading facility information…
                </div>
              )}

              {!loading && !error && filtered.length === 0 && (
                <div className="empty-state">
                  <div className="empty-icon" aria-hidden="true">
                    ⌖
                  </div>
                  <h3>
                    {catalogView === "candidates"
                      ? "No OSM candidates match current filters"
                      : "No verified Nagpur facilities loaded yet"}
                  </h3>
                  <p>
                    {catalogView === "candidates"
                      ? "Try clearing locality, bounding box, or facility type filters."
                      : includeDemo
                        ? "No records match the current area, bounding box, or type filters."
                        : "Real Nagpur public inventory remains empty until NMC/NSSCDCL or operator-authorized source licences and conditions are curator-verified. Synthetic demo fixtures remain isolated and opt-in."}
                  </p>
                  <div className="empty-actions">
                    {catalogView === "public" && candidatesEnabled && (
                      <button
                        type="button"
                        className="primary-empty-btn"
                        onClick={() => setCatalogView("candidates")}
                      >
                        Inspect Nagpur OSM candidates ↗
                      </button>
                    )}
                    {catalogView === "public" && demoUiAllowed && !includeDemo && (
                      <button type="button" onClick={() => setIncludeDemo(true)}>
                        Explore demo fixtures
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setQuery("");
                        setLocality("");
                        setBbox("");
                        setRefLat("");
                        setRefLon("");
                        setKind("all");
                      }}
                    >
                      Reset filters
                    </button>
                  </div>
                </div>
              )}

              {!loading &&
                !error &&
                filtered.map((item, index) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={active?.id === item.id}
                    className={`facility-card ${active?.id === item.id ? "facility-selected" : ""}`}
                    onClick={() => setSelected(item.id)}
                  >
                    <div className="facility-card-top">
                      <span className="facility-icon" aria-hidden="true">
                        {ICONS[item.facilityType] || "⌖"}
                      </span>
                      <span
                        className={
                          item.isCandidate
                            ? "tag-candidate"
                            : item.isDemo
                              ? "tag-demo"
                              : "tag-verified"
                        }
                      >
                        {item.isCandidate
                          ? "OSM CANDIDATE · UNVERIFIED"
                          : item.isDemo
                            ? "DEMO RECORD"
                            : "VERIFIED"}
                      </span>
                      {item.distanceMeters !== undefined && item.distanceMeters !== null && (
                        <span className="distance-pill">
                          {formatDistance(item.distanceMeters)} straight-line
                        </span>
                      )}
                      <span className="card-number">{String(index + 1).padStart(2, "0")}</span>
                    </div>
                    <h3>{item.displayName}</h3>
                    <p className="facility-location">
                      ⌖ {item.locality} <span aria-hidden="true">·</span> {item.address}
                    </p>
                    <div className="facility-card-bottom">
                      <span className="facility-type">{item.facilityType.toUpperCase()}</span>
                      <Availability facility={item} />
                      <span className="card-arrow" aria-hidden="true">
                        ↗
                      </span>
                    </div>
                  </button>
                ))}

              <div className="list-footnote">
                {catalogView === "candidates"
                  ? "Local research candidates from OpenStreetMap (ODbL 1.0). Individual curator authorization is required before any record enters the public verified API."
                  : "Showing source-backed records only when curator authorization checks pass. Demo records are opt-in and visibly labelled."}
              </div>
            </section>

            <section className="detail-column" aria-label="Selected facility details">
              {active ? (
                <article className="detail-panel" aria-label="Selected facility details">
                  <div className="detail-head">
                    <div>
                      <div className="eyebrow">
                        <span aria-hidden="true" />{" "}
                        {active.isCandidate ? "SELECTED OSM CANDIDATE" : "SELECTED FACILITY"}
                      </div>
                      <h3>{active.displayName}</h3>
                      <p>
                        {active.locality} · {active.address}
                      </p>
                    </div>
                    <span
                      className={
                        active.isCandidate
                          ? "tag-candidate"
                          : active.isDemo
                            ? "tag-demo"
                            : "tag-verified"
                      }
                    >
                      {active.isCandidate ? "CANDIDATE" : active.isDemo ? "DEMO" : "VERIFIED"}
                    </span>
                  </div>

                  <div className="detail-stats">
                    <div>
                      <span>FACILITY TYPE</span>
                      <strong>{active.facilityType}</strong>
                    </div>
                    <div>
                      <span>AVAILABILITY</span>
                      <strong>
                        {active.availability.state === "known" &&
                        active.availability.spacesFree !== null
                          ? `${active.availability.spacesFree} spaces`
                          : "Unknown"}
                      </strong>
                    </div>
                    <div>
                      <span>
                        {active.distanceMeters !== undefined && active.distanceMeters !== null
                          ? "STRAIGHT-LINE DIST (NO ROUTING)"
                          : "OPERATOR"}
                      </span>
                      <strong>
                        {active.distanceMeters !== undefined && active.distanceMeters !== null
                          ? `${formatDistance(active.distanceMeters)} geodesic`
                          : `${active.operator.name} (${active.operator.authorizationVerified ? "authorized" : "unverified"})`}
                      </strong>
                    </div>
                  </div>

                  <div className="detail-availability">
                    <Availability facility={active} detailed />
                  </div>

                  <div className="detail-section">
                    <h4>ACCESS &amp; CONDITIONS</h4>
                    {active.conditions.map((condition) => (
                      <p key={condition}>• {condition}</p>
                    ))}
                  </div>

                  {recommendations[active.id] && (
                    <div className="detail-section provenance">
                      <h4>EXPLAINABLE RECOMMENDATION</h4>
                      <p>
                        <strong>Score</strong>
                        <span>{recommendations[active.id].score} (observed facts only)</span>
                      </p>
                      <p>
                        <strong>Forecast</strong>
                        <span>Withheld (requires qualified model &amp; holdout evidence)</span>
                      </p>
                      {recommendations[active.id].reasons.map((reason) => (
                        <p key={reason}>
                          <strong>Factor</strong>
                          <span>{reason}</span>
                        </p>
                      ))}
                    </div>
                  )}

                  {active.isCandidate && active.osmTags && (
                    <div className="detail-section provenance">
                      <h4>RAW OSM TAGS (NOT CURATOR-VERIFIED)</h4>
                      {Object.entries(active.osmTags).map(([k, v]) => (
                        <p key={k}>
                          <strong>{k}</strong>
                          <span>{v}</span>
                        </p>
                      ))}
                    </div>
                  )}

                  <div className="detail-section provenance">
                    <h4>AUTHORIZATION &amp; CURATION GATE</h4>
                    <p>
                      <strong>Operator</strong>
                      <span>
                        {active.operator.name} (
                        {active.operator.authorizationVerified ? "authorized" : "not verified"})
                      </span>
                    </p>
                    <p>
                      <strong>State</strong>
                      <span>{active.verification.state}</span>
                    </p>
                    <p>
                      <strong>Source right</strong>
                      <span>{active.verification.sourceRight ? "Verified" : "Not verified"}</span>
                    </p>
                    <p>
                      <strong>Operator auth</strong>
                      <span>
                        {active.verification.operatorAuthorization ? "Verified" : "Not verified"}
                      </span>
                    </p>
                    <p>
                      <strong>Conditions</strong>
                      <span>
                        {active.verification.conditionsVerified ? "Verified" : "Not verified"}
                      </span>
                    </p>
                    <p>
                      <strong>Verified at</strong>
                      <span>
                        {active.verification.verifiedAt
                          ? formatTime(active.verification.verifiedAt)
                          : "Not verified"}
                      </span>
                    </p>
                    <p>
                      <strong>Evidence</strong>
                      <span>
                        {active.verification.evidence.length > 0
                          ? active.verification.evidence
                              .map((e) => `${e.type}: ${e.reference || "none"}`)
                              .join("; ")
                          : "None recorded"}
                      </span>
                    </p>
                  </div>

                  <div className="detail-section provenance">
                    <h4>DATA PROVENANCE</h4>
                    <p>
                      <strong>Source</strong>
                      <span>{active.source.name}</span>
                    </p>
                    <p>
                      <strong>Attribution</strong>
                      <span>{active.source.attribution}</span>
                    </p>
                    <p>
                      <strong>Licence</strong>
                      <span>{active.source.license}</span>
                    </p>
                    <p>
                      <strong>Retrieved</strong>
                      <span>{formatTime(active.source.retrievedAt)}</span>
                    </p>
                    <p>
                      <strong>Coordinates</strong>
                      <span>
                        {active.latitude.toFixed(5)}, {active.longitude.toFixed(5)}
                      </span>
                    </p>
                    {active.source.url && (
                      <p>
                        <strong>Reference</strong>
                        <span>
                          {active.source.url.startsWith("https://") ? (
                            <a
                              href={active.source.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="provenance-link"
                            >
                              {active.source.url} ↗
                            </a>
                          ) : (
                            active.source.url
                          )}
                        </span>
                      </p>
                    )}
                  </div>

                  <div className="disclaimer">
                    <strong>Before you park</strong>
                    <span>{active.disclaimer}</span>
                  </div>
                </article>
              ) : (
                <div className="detail-placeholder">
                  <span aria-hidden="true">⌖</span>
                  <p>
                    Select a facility to inspect its coordinates, authorization status, and
                    provenance.
                  </p>
                </div>
              )}
            </section>
          </div>

          <div className="data-footnote">
            <span aria-hidden="true">ⓘ</span>
            <p>
              Availability is shown only when an authorized source reports a fresh observation.
              Stale or unknown values fail closed and are never presented as current capacity.
            </p>
          </div>
          {updated && (
            <div className="last-updated">
              DATA RESPONSE GENERATED {formatTime(updated).toUpperCase()}
            </div>
          )}
            </>
          )}
        </section>

        <section className="how-section" id="how-it-works">
          <div className="how-inner">
            <div>
              <div className="eyebrow">
                <span aria-hidden="true" /> BUILT AROUND TRUST
              </div>
              <h2>
                More than a pin
                <br />
                <em>on a map.</em>
              </h2>
            </div>
            <div className="how-points">
              <article>
                <b>01</b>
                <div>
                  <h3>Clear provenance</h3>
                  <p>
                    Every record states its source, licence, attribution, and exact WGS84 coordinates.
                  </p>
                </div>
              </article>
              <article>
                <b>02</b>
                <div>
                  <h3>Fail-closed freshness</h3>
                  <p>
                    Expired or unverified occupancy feeds fail closed to stale/unknown rather than
                    showing guessed counts.
                  </p>
                </div>
              </article>
              <article>
                <b>03</b>
                <div>
                  <h3>Authorization first</h3>
                  <p>
                    Candidate discoveries stay separated from public listings until curator-signed
                    source rights, operator authorization, and conditions are evidenced.
                  </p>
                </div>
              </article>
            </div>
          </div>
        </section>
      </main>

      <footer className="footer">
        <Link className="brand" href="/">
          <span className="brand-symbol" aria-hidden="true">
            P
          </span>
          <span>
            PARKEN<span className="brand-muted">EXEUS</span>
          </span>
        </Link>
        <span>NAGPUR PARKING DISCOVERY · VERIFICATION-FIRST PLATFORM</span>
        <span>© 2026 PARKENEXEUS</span>
      </footer>
    </div>
  );
}
