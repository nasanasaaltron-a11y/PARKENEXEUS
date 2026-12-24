"use client";

// Incident evidence UI: reporter intake, curator review with a redaction editor,
// reviewed-only clusters, and a draft export preview. Every list renders real API
// data only; empty states are explicit and no fixture data is bundled here.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  CLUSTER_ACTIVITY_LABELS,
  INCIDENT_PROBLEM_TYPES,
  validateIncidentSubmission,
} from "../../backend/src/incidents.js";
import { makeNonce, readApiJson } from "./WorkflowDashboards";

type Freshness = { state: "fresh" | "stale" | "unknown"; label: string };

type RedactionBox = { x: number; y: number; width: number; height: number };

type IncidentPhotoView = {
  photoId: string;
  width: number;
  height: number;
  bytes: number;
  redacted: boolean;
  redactions: RedactionBox[];
};

type IncidentHistoryView = {
  at: string;
  event: string;
  actorRole: string;
  detail: Record<string, unknown>;
};

type IncidentView = {
  reportId: string;
  problemType: string;
  facilityId: string | null;
  location: { lat: number; lon: number; accuracyMeters: number };
  description: string;
  capturedAt: string;
  submittedAt: string;
  freshness: Freshness;
  review: {
    status: "pending" | "approved" | "rejected" | "duplicate";
    reviewedAt: string | null;
    reason: string | null;
    canonicalReportId: string | null;
  };
  photos: IncidentPhotoView[];
  history: IncidentHistoryView[];
  createdAt: string;
  updatedAt: string;
};

export type ClusterView = {
  cell: string;
  reportCount: number;
  countsByProblemType: Record<string, number>;
  freshReports: number;
  historicalReports: number;
  unknownCaptureTime: number;
  state: "active_fresh" | "historical" | "unknown";
  latestCapturedAt: string | null;
  latestCaptureAgeMinutes: number | null;
  centroid: { latitude: number; longitude: number } | null;
  lastReviewedAt: string | null;
};

export type ClusterActivityFeed = {
  clusters: ClusterView[];
  minimumReports: number;
  freshnessWindowMinutes: number;
};

type ExportDraft = { exportId: string; markdown: string; json: Record<string, unknown> };

const PROBLEM_TYPE_LABELS: Record<string, string> = {
  illegal_parking: "Illegal parking",
  blocked_access: "Blocked access",
  double_parking: "Double parking",
  obstruction: "Obstruction",
};

const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const ACCEPTED_PHOTO_TYPES = ["image/jpeg", "image/png"];
const MAX_PHOTOS = 4;

function problemTypeLabel(value: string) {
  return PROBLEM_TYPE_LABELS[value] ?? value;
}

function formatTimestamp(value: string | null | undefined) {
  if (!value) return "Not recorded";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Invalid timestamp";
  return date.toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function clamp01(value: number) {
  return Math.min(1, Math.max(0, value));
}

function formatCaptureAge(minutes: number | null) {
  if (minutes === null || minutes === undefined) return "unknown";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.floor(hours / 24)} d ago`;
}

function toLocalDateTimeInput(date: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

async function fileToBase64(file: File): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.readAsDataURL(file);
  });
  const comma = dataUrl.indexOf(",");
  if (comma < 0) throw new Error(`Could not read ${file.name}`);
  return dataUrl.slice(comma + 1);
}

function FreshnessPill({ freshness }: { freshness: Freshness }) {
  return (
    <span className={`freshness-pill is-${freshness.state}`} title="Capture-time freshness, not live occupancy">
      {freshness.label}
    </span>
  );
}

function StatusBadge({ status }: { status: IncidentView["review"]["status"] }) {
  return <span className={`incident-status is-${status}`}>{status.toUpperCase()}</span>;
}

function IncidentPhoto({
  token,
  reportId,
  photoId,
  variant,
  refreshKey,
  alt,
}: {
  token: string;
  reportId: string;
  photoId: string;
  variant: "original" | "redacted";
  refreshKey: string;
  alt: string;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    setSrc(null);
    setErr("");
    fetch(`/api/workflow/incidents/${reportId}/photos/${photoId}?variant=${variant}`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    })
      .then(async (res) => {
        if (!res.ok) {
          const body = await res.json().catch(() => null);
          throw new Error(body?.error?.message ?? `Photo request failed (HTTP ${res.status})`);
        }
        const blob = await res.blob();
        objectUrl = URL.createObjectURL(blob);
        if (active) setSrc(objectUrl);
        else URL.revokeObjectURL(objectUrl);
      })
      .catch((error) => {
        if (active) setErr(error instanceof Error ? error.message : "Photo unavailable");
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [token, reportId, photoId, variant, refreshKey]);

  if (err) {
    return (
      <p className="incident-photo-error" role="status">
        {err}
      </p>
    );
  }
  if (!src) {
    return (
      <p className="incident-photo-loading" role="status">
        Loading private {variant} photo…
      </p>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- private no-store blob from an authenticated fetch; next/image cannot optimize private evidence
    <img className="incident-photo-img" src={src} alt={alt} />
  );
}

function RedactionEditor({
  token,
  reportId,
  photo,
  refreshKey,
  onSaved,
}: {
  token: string;
  reportId: string;
  photo: IncidentPhotoView;
  refreshKey: string;
  onSaved: (updated: IncidentView) => void;
}) {
  const [boxes, setBoxes] = useState<RedactionBox[]>(photo.redactions ?? []);
  const [draft, setDraft] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [numeric, setNumeric] = useState({ x: "0.1", y: "0.1", width: "0.2", height: "0.2" });
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const boxesKey = JSON.stringify(photo.redactions ?? []);
  useEffect(() => {
    setBoxes(JSON.parse(boxesKey) as RedactionBox[]);
  }, [boxesKey, photo.photoId]);

  const draftRect = useMemo(() => {
    if (!draft) return null;
    const x = Math.min(draft.x0, draft.x1);
    const y = Math.min(draft.y0, draft.y1);
    return { x, y, width: Math.abs(draft.x1 - draft.x0), height: Math.abs(draft.y1 - draft.y0) };
  }, [draft]);

  const toNormalized = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: clamp01((event.clientX - rect.left) / Math.max(1, rect.width)),
      y: clamp01((event.clientY - rect.top) / Math.max(1, rect.height)),
    };
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (busy) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = toNormalized(event);
    setDraft({ x0: point.x, y0: point.y, x1: point.x, y1: point.y });
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!draft) return;
    const point = toNormalized(event);
    setDraft((current) => (current ? { ...current, x1: point.x, y1: point.y } : current));
  };

  const onPointerUp = () => {
    if (draftRect && draftRect.width >= 0.01 && draftRect.height >= 0.01) {
      setBoxes((current) => [...current, draftRect]);
    }
    setDraft(null);
  };

  const addNumericRegion = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    const x = Number(numeric.x);
    const y = Number(numeric.y);
    const width = Number(numeric.width);
    const height = Number(numeric.height);
    if (
      ![x, y, width, height].every((value) => Number.isFinite(value)) ||
      x < 0 ||
      y < 0 ||
      width <= 0 ||
      height <= 0 ||
      x + width > 1.000001 ||
      y + height > 1.000001
    ) {
      setError("Region must be normalized: 0<=x, 0<=y, width/height>0, x+width<=1, y+height<=1.");
      return;
    }
    setBoxes((current) => [...current, { x, y, width, height }]);
  };

  const saveRedaction = async () => {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const res = await fetch(`/api/workflow/curator/incidents/${reportId}/redactions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "Idempotency-Key": makeNonce(),
        },
        body: JSON.stringify({ photoId: photo.photoId, boxes }),
      });
      const data = await readApiJson<{ incident: IncidentView }>(res);
      setStatus(
        `Redacted derivative stored for ${photo.photoId} (${boxes.length} region(s)). The original stays private.`,
      );
      onSaved(data.incident);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Redaction failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="redaction-editor">
      <h5>Redaction editor · {photo.photoId}</h5>
      <p className="portal-hint">
        Drag over the photo to draw a face/plate region, or add one with the numeric fields
        (keyboard path). Regions are normalized 0..1 and stored with the redacted derivative.
      </p>

      <div
        ref={stageRef}
        className="redaction-stage"
        style={{ aspectRatio: `${photo.width} / ${photo.height}` }}
        role="application"
        aria-label={`Redaction region drawing surface for photo ${photo.photoId}. Keyboard users can add regions with the numeric fields below.`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => setDraft(null)}
      >
        <IncidentPhoto
          token={token}
          reportId={reportId}
          photoId={photo.photoId}
          variant="original"
          refreshKey={refreshKey}
          alt={`Private original evidence photo ${photo.photoId}, for curator redaction only`}
        />
        <div className="redaction-overlay" aria-hidden="true">
          {boxes.map((box, index) => (
            <span
              key={`${index}-${box.x}-${box.y}`}
              className="redaction-box"
              style={{
                left: `${box.x * 100}%`,
                top: `${box.y * 100}%`,
                width: `${box.width * 100}%`,
                height: `${box.height * 100}%`,
              }}
            />
          ))}
          {draftRect && (
            <span
              className="redaction-box is-draft"
              style={{
                left: `${draftRect.x * 100}%`,
                top: `${draftRect.y * 100}%`,
                width: `${draftRect.width * 100}%`,
                height: `${draftRect.height * 100}%`,
              }}
            />
          )}
        </div>
      </div>

      <form className="redaction-numeric" onSubmit={addNumericRegion} aria-label="Add a redaction region numerically">
        {(
          [
            ["x", "X (0..1)"],
            ["y", "Y (0..1)"],
            ["width", "Width"],
            ["height", "Height"],
          ] as const
        ).map(([field, label]) => (
          <label key={field}>
            <span>{label}</span>
            <input
              inputMode="decimal"
              value={numeric[field]}
              onChange={(e) => setNumeric((current) => ({ ...current, [field]: e.target.value }))}
            />
          </label>
        ))}
        <button type="submit" disabled={busy}>
          Add region
        </button>
      </form>

      {boxes.length === 0 ? (
        <p className="portal-hint">
          No regions yet. Saving with zero regions records an explicit &quot;nothing to
          redact&quot; decision and still generates a clean derivative.
        </p>
      ) : (
        <ul className="redaction-regions">
          {boxes.map((box, index) => (
            <li key={`${index}-${box.x}-${box.y}`}>
              <span>
                Region {index + 1}: x {box.x.toFixed(3)} · y {box.y.toFixed(3)} · w{" "}
                {box.width.toFixed(3)} · h {box.height.toFixed(3)}
              </span>
              <button
                type="button"
                aria-label={`Remove redaction region ${index + 1}`}
                onClick={() => setBoxes((current) => current.filter((_, i) => i !== index))}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}

      {error && (
        <div className="error-panel portal-msg" role="alert">
          <strong>Redaction blocked</strong>
          <span>{error}</span>
        </div>
      )}
      {status && (
        <div className="portal-status" role="status">
          {status}
        </div>
      )}

      <div className="incident-actions">
        <button type="button" className="portal-submit" onClick={() => void saveRedaction()} disabled={busy}>
          {busy ? "Generating…" : "Save regions & generate redacted derivative"}
        </button>
      </div>

      {photo.redacted && (
        <div className="redaction-preview">
          <h6>Redacted derivative (safe for export)</h6>
          <IncidentPhoto
            token={token}
            reportId={reportId}
            photoId={photo.photoId}
            variant="redacted"
            refreshKey={refreshKey}
            alt={`Redacted derivative of evidence photo ${photo.photoId}`}
          />
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Reporter
// ---------------------------------------------------------------------------

export function IncidentReporterPanel({
  workflowDbConfigured = true,
  workflowDbReason = "",
}: {
  workflowDbConfigured?: boolean;
  workflowDbReason?: string;
}) {
  const [token, setToken] = useState("");
  const [problemType, setProblemType] = useState(INCIDENT_PROBLEM_TYPES[0]);
  const [description, setDescription] = useState("");
  const [latitude, setLatitude] = useState("21.1456");
  const [longitude, setLongitude] = useState("79.0816");
  const [accuracy, setAccuracy] = useState("15");
  const [capturedAtLocal, setCapturedAtLocal] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [created, setCreated] = useState<IncidentView | null>(null);
  const [mine, setMine] = useState<IncidentView[]>([]);

  useEffect(() => {
    setCapturedAtLocal(toLocalDateTimeInput(new Date()));
  }, []);

  const loadMine = useCallback(async (tokenValue: string) => {
    const res = await fetch("/api/workflow/incidents", {
      headers: { Authorization: `Bearer ${tokenValue}` },
      cache: "no-store",
    });
    const data = await readApiJson<{ incidents: IncidentView[] }>(res);
    setMine(data.incidents);
  }, []);

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    setStatus("");
    setCreated(null);
    if (!token.trim()) {
      setError("A bearer token is required.");
      return;
    }
    if (files.length < 1 || files.length > MAX_PHOTOS) {
      setError(`Attach 1-${MAX_PHOTOS} JPEG/PNG photos.`);
      return;
    }
    for (const file of files) {
      if (!ACCEPTED_PHOTO_TYPES.includes(file.type)) {
        setError(`${file.name}: only JPEG or PNG photos are accepted.`);
        return;
      }
      if (file.size > MAX_PHOTO_BYTES) {
        setError(`${file.name}: photo exceeds the 10 MB limit.`);
        return;
      }
    }
    const capturedAt = new Date(capturedAtLocal);
    if (Number.isNaN(capturedAt.getTime())) {
      setError("Capture time is required.");
      return;
    }

    setBusy(true);
    try {
      const photos = await Promise.all(
        files.map(async (file) => ({ dataBase64: await fileToBase64(file) })),
      );
      const payload = {
        problemType,
        description,
        location: {
          lat: Number(latitude),
          lon: Number(longitude),
          accuracyMeters: Number(accuracy),
        },
        capturedAt: capturedAt.toISOString(),
        photos,
      };
      // Client mirror of the server rules (same pure validator as the backend).
      const check = validateIncidentSubmission(payload, { nowMs: Date.now() });
      if ('code' in check) {
        setError(`${check.code}: ${check.message}`);
        return;
      }

      const res = await fetch("/api/workflow/incidents", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "Idempotency-Key": makeNonce(),
        },
        body: JSON.stringify(payload),
      });
      const data = await readApiJson<{ incident: IncidentView }>(res);
      setCreated(data.incident);
      setStatus(
        `Reported ${data.incident.reportId}. Freshness: ${data.incident.freshness.label}. Review status: ${data.incident.review.status}.`,
      );
      setFiles([]);
      await loadMine(token);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Incident submission failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="portal-shell" aria-label="Parking problem reporter">
      {!workflowDbConfigured && (
        <div className="error-panel portal-msg" role="alert">
          <strong>Production Database Not Configured</strong>
          <span>
            {workflowDbReason ||
              "DATABASE_URL is missing. Single-process file/memory repositories fail closed in production."}
          </span>
        </div>
      )}

      <div className="portal-auth-bar">
        <label>
          <span>Reporter Bearer Token (memory only)</span>
          <input
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="Enter provisioned operator token"
            autoComplete="off"
          />
        </label>
        <button type="button" onClick={() => void loadMine(token)} disabled={!token.trim()}>
          Load My Organization Reports
        </button>
      </div>

      {error && (
        <div className="error-panel portal-msg" role="alert">
          <strong>Reporter action blocked</strong>
          <span>{error}</span>
        </div>
      )}
      {status && (
        <div className="portal-status" role="status">
          {status}
        </div>
      )}

      {created && (
        <article className="incident-card" aria-label="Created incident report">
          <div className="incident-card-head">
            <strong>{created.reportId}</strong>
            <FreshnessPill freshness={created.freshness} />
            <StatusBadge status={created.review.status} />
          </div>
          <p className="portal-hint">
            Submitted {formatTimestamp(created.submittedAt)} · captured {formatTimestamp(created.capturedAt)} ·
            location accuracy ±{created.location.accuracyMeters} m
          </p>
          <p>{created.description}</p>
        </article>
      )}

      <div className="portal-grid">
        <form className="portal-card" onSubmit={submit}>
          <h3>Report a Parking Problem</h3>
          <p className="portal-hint">
            No GPS is used: enter coordinates manually. Photos are private evidence and are never
            published. Nothing is sent to police from this app.
          </p>

          <fieldset className="incident-fieldset">
            <legend>Problem type</legend>
            {INCIDENT_PROBLEM_TYPES.map((value) => (
              <label key={value} className="incident-radio">
                <input
                  type="radio"
                  name="problemType"
                  value={value}
                  checked={problemType === value}
                  onChange={() => setProblemType(value)}
                />
                <span>{problemTypeLabel(value)}</span>
              </label>
            ))}
          </fieldset>

          <div className="portal-fields">
            <label className="portal-full">
              <span>Description (plain text, max 2000)</span>
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={3}
                maxLength={2000}
                required
                placeholder="What is blocked or parked illegally? Do not include personal names."
              />
            </label>
            <label>
              <span>Latitude (-90..90)</span>
              <input value={latitude} onChange={(e) => setLatitude(e.target.value)} inputMode="decimal" required />
            </label>
            <label>
              <span>Longitude (-180..180)</span>
              <input value={longitude} onChange={(e) => setLongitude(e.target.value)} inputMode="decimal" required />
            </label>
            <label>
              <span>Accuracy meters (0..1000)</span>
              <input value={accuracy} onChange={(e) => setAccuracy(e.target.value)} inputMode="decimal" required />
            </label>
            <label>
              <span>Capture time (client claim)</span>
              <input
                type="datetime-local"
                value={capturedAtLocal}
                onChange={(e) => setCapturedAtLocal(e.target.value)}
                required
              />
            </label>
            <label className="portal-full">
              <span>Evidence photos (JPEG/PNG, 1-{MAX_PHOTOS}, max 10 MB each)</span>
              <input
                type="file"
                accept="image/jpeg,image/png"
                multiple
                onChange={(e) => {
                  const chosen = [...(e.target.files ?? [])];
                  if (chosen.length > MAX_PHOTOS) {
                    setError(`At most ${MAX_PHOTOS} photos can be attached; extra files were ignored.`);
                  }
                  setFiles(chosen.slice(0, MAX_PHOTOS));
                }}
              />
            </label>
          </div>

          {files.length > 0 && (
            <ul className="incident-file-list">
              {files.map((file) => (
                <li key={`${file.name}-${file.size}`}>
                  {file.name} · {(file.size / 1024).toFixed(0)} KB · {file.type || "unknown type"}
                </li>
              ))}
            </ul>
          )}

          <button type="submit" className="portal-submit" disabled={busy || !token.trim()}>
            {busy ? "Submitting…" : "Submit Private Incident Report"}
          </button>
        </form>

        <div className="portal-card">
          <h3>My Organization Reports ({mine.length})</h3>
          {mine.length === 0 ? (
            <p className="portal-hint">
              No incident reports loaded for your organization. Nothing is displayed until a real
              report exists and you authenticate.
            </p>
          ) : (
            <ul className="portal-list">
              {mine.map((report) => (
                <li key={report.reportId}>
                  <div className="incident-list-row">
                    <strong>{problemTypeLabel(report.problemType)}</strong>
                    <FreshnessPill freshness={report.freshness} />
                    <StatusBadge status={report.review.status} />
                  </div>
                  <div className="portal-hint">
                    {report.reportId} · captured {formatTimestamp(report.capturedAt)} · photos{" "}
                    {report.photos.length} ({report.photos.filter((p) => p.redacted).length} redacted)
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Reviewer
// ---------------------------------------------------------------------------

export function IncidentReviewerDashboard({
  workflowDbConfigured = true,
  workflowDbReason = "",
  onClustersChange,
}: {
  workflowDbConfigured?: boolean;
  workflowDbReason?: string;
  onClustersChange?: (feed: ClusterActivityFeed) => void;
}) {
  const [token, setToken] = useState("");
  const [pending, setPending] = useState<IncidentView[]>([]);
  const [allReports, setAllReports] = useState<IncidentView[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<IncidentView | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [clusters, setClusters] = useState<ClusterView[] | null>(null);
  const [clusterMinimum, setClusterMinimum] = useState<number | null>(null);
  const [clusterWindow, setClusterWindow] = useState<number | null>(null);
  const [includeExternalMapLink, setIncludeExternalMapLink] = useState(false);
  const [exportDraft, setExportDraft] = useState<ExportDraft | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!exportDraft) {
      setDownloadUrl(null);
      return;
    }
    const url = URL.createObjectURL(new Blob([exportDraft.markdown], { type: "text/markdown" }));
    setDownloadUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [exportDraft]);

  const loadLists = useCallback(async (tokenValue: string) => {
    const headers = { Authorization: `Bearer ${tokenValue}` };
    const [pendingRes, allRes] = await Promise.all([
      fetch("/api/workflow/curator/incidents", { headers, cache: "no-store" }),
      fetch("/api/workflow/incidents", { headers, cache: "no-store" }),
    ]);
    const pendingData = await readApiJson<{ incidents: IncidentView[] }>(pendingRes);
    const allData = await readApiJson<{ incidents: IncidentView[] }>(allRes);
    setPending(pendingData.incidents);
    setAllReports(allData.incidents);
  }, []);

  const loadDetail = useCallback(async (tokenValue: string, reportId: string) => {
    const res = await fetch(`/api/workflow/incidents/${reportId}`, {
      headers: { Authorization: `Bearer ${tokenValue}` },
      cache: "no-store",
    });
    const data = await readApiJson<{ incident: IncidentView }>(res);
    setDetail(data.incident);
  }, []);

  const authenticate = async () => {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await loadLists(token);
      setStatus("Curator queue loaded.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load curator queue");
    } finally {
      setBusy(false);
    }
  };

  const selectReport = async (reportId: string) => {
    setSelectedId(reportId);
    setExportDraft(null);
    setError("");
    try {
      await loadDetail(token, reportId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load report");
    }
  };

  const afterMutation = async (message: string) => {
    setStatus(message);
    await loadLists(token);
    if (selectedId) await loadDetail(token, selectedId);
  };

  const review = async (decision: "approved" | "rejected") => {
    if (!detail) return;
    if (decision === "rejected" && !reason.trim()) {
      setError("A reason is required to reject a report.");
      return;
    }
    if (decision === "approved" && !detail.photos.every((photo) => photo.redacted)) {
      setError("Every photo must have a saved redacted derivative before approval.");
      return;
    }
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const res = await fetch(`/api/workflow/curator/incidents/${detail.reportId}/review`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "Idempotency-Key": makeNonce(),
        },
        body: JSON.stringify({ decision, reason: reason.trim() || undefined }),
      });
      const data = await readApiJson<{ incident: IncidentView }>(res);
      setDetail(data.incident);
      setReason("");
      await afterMutation(
        data.incident.review.status === "duplicate"
          ? `Linked as duplicate of ${data.incident.review.canonicalReportId}. Nothing was deleted.`
          : `Recorded ${data.incident.review.status} for ${data.incident.reportId}.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Review failed");
    } finally {
      setBusy(false);
    }
  };

  const loadClusters = async () => {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/workflow/curator/incidents/clusters", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const data = await readApiJson<{
        clusters: ClusterView[];
        minimumReports: number;
        freshnessWindowMinutes: number;
      }>(res);
      setClusters(data.clusters);
      setClusterMinimum(data.minimumReports);
      setClusterWindow(data.freshnessWindowMinutes);
      onClustersChange?.({
        clusters: data.clusters,
        minimumReports: data.minimumReports,
        freshnessWindowMinutes: data.freshnessWindowMinutes,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load clusters");
    } finally {
      setBusy(false);
    }
  };

  const previewExport = async () => {
    if (!detail) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/workflow/curator/incidents/${detail.reportId}/export`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "Idempotency-Key": makeNonce(),
        },
        body: JSON.stringify({ includeExternalMapLink }),
      });
      const data = await readApiJson<{ draft: ExportDraft }>(res);
      setExportDraft(data.draft);
      setStatus(`Draft export ${data.draft.exportId} generated and audit-logged. Nothing was sent.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Export preview failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="portal-shell incident-reviewer" aria-label="Incident review dashboard">
      {!workflowDbConfigured && (
        <div className="error-panel portal-msg" role="alert">
          <strong>Production Database Not Configured</strong>
          <span>
            {workflowDbReason ||
              "DATABASE_URL is missing. Single-process file/memory repositories fail closed in production."}
          </span>
        </div>
      )}

      <div className="portal-auth-bar">
        <label>
          <span>Curator Bearer Token (memory only)</span>
          <input
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="Enter independent curator token"
            autoComplete="off"
          />
        </label>
        <button type="button" onClick={() => void authenticate()} disabled={busy || !token.trim()}>
          Authenticate &amp; Load Incident Queue
        </button>
      </div>

      {error && (
        <div className="error-panel portal-msg" role="alert">
          <strong>Incident review blocked</strong>
          <span>{error}</span>
        </div>
      )}
      {status && (
        <div className="portal-status" role="status">
          {status}
        </div>
      )}

      <div className="incident-review-grid">
        <div className="portal-card">
          <h3>Pending Incident Queue ({pending.length})</h3>
          {pending.length === 0 ? (
            <p className="portal-hint">
              No pending incident reports. The queue stays empty until a real report is submitted.
            </p>
          ) : (
            <ul className="incident-select-list">
              {pending.map((report) => (
                <li key={report.reportId}>
                  <button
                    type="button"
                    aria-pressed={selectedId === report.reportId}
                    className={selectedId === report.reportId ? "is-selected" : ""}
                    onClick={() => void selectReport(report.reportId)}
                  >
                    <strong>{problemTypeLabel(report.problemType)}</strong>
                    <FreshnessPill freshness={report.freshness} />
                    <span>
                      {report.photos.length} photo(s) ·{" "}
                      {report.photos.filter((photo) => photo.redacted).length} redacted
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          <h4 className="portal-subhead">All Visible Reports ({allReports.length})</h4>
          {allReports.length === 0 ? (
            <p className="portal-hint">No incident reports exist yet.</p>
          ) : (
            <ul className="incident-select-list compact">
              {allReports.map((report) => (
                <li key={report.reportId}>
                  <button
                    type="button"
                    aria-pressed={selectedId === report.reportId}
                    className={selectedId === report.reportId ? "is-selected" : ""}
                    onClick={() => void selectReport(report.reportId)}
                  >
                    <strong>{report.reportId.slice(0, 14)}…</strong>
                    <StatusBadge status={report.review.status} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="portal-card">
          <h3>Report Detail</h3>
          {!detail ? (
            <p className="portal-hint">
              Select a report to review its timestamps, history, photos, and dedup status.
            </p>
          ) : (
            <div className="incident-detail">
              <div className="incident-card-head">
                <strong>{detail.reportId}</strong>
                <FreshnessPill freshness={detail.freshness} />
                <StatusBadge status={detail.review.status} />
              </div>

              <dl className="incident-facts">
                <div>
                  <dt>Problem</dt>
                  <dd>{problemTypeLabel(detail.problemType)}</dd>
                </div>
                <div>
                  <dt>Captured (client claim)</dt>
                  <dd>{formatTimestamp(detail.capturedAt)}</dd>
                </div>
                <div>
                  <dt>Submitted</dt>
                  <dd>{formatTimestamp(detail.submittedAt)}</dd>
                </div>
                <div>
                  <dt>Reviewed</dt>
                  <dd>{formatTimestamp(detail.review.reviewedAt)}</dd>
                </div>
                <div>
                  <dt>Location</dt>
                  <dd>
                    {detail.location.lat.toFixed(5)}, {detail.location.lon.toFixed(5)} (±
                    {detail.location.accuracyMeters} m)
                  </dd>
                </div>
                <div>
                  <dt>Facility</dt>
                  <dd>{detail.facilityId ?? "Not linked"}</dd>
                </div>
              </dl>

              <p className="incident-description">{detail.description}</p>

              {detail.review.canonicalReportId && (
                <p className="incident-dedup" role="note">
                  Deduplicated · canonical report{" "}
                  <button
                    type="button"
                    className="incident-link"
                    onClick={() => void selectReport(detail.review.canonicalReportId!)}
                  >
                    {detail.review.canonicalReportId}
                  </button>
                </p>
              )}
              {detail.review.reason && (
                <p className="portal-hint">Review reason: {detail.review.reason}</p>
              )}

              <h4 className="portal-subhead">History Timeline ({detail.history.length})</h4>
              <ol className="incident-timeline">
                {detail.history.map((entry, index) => (
                  <li key={`${entry.at}-${index}`}>
                    <strong>{entry.event}</strong>
                    <span>{formatTimestamp(entry.at)} · {entry.actorRole}</span>
                    {Object.keys(entry.detail ?? {}).length > 0 && (
                      <code>
                        {Object.entries(entry.detail)
                          .map(([key, value]) => `${key}=${String(value)}`)
                          .join(" · ")}
                      </code>
                    )}
                  </li>
                ))}
              </ol>

              <h4 className="portal-subhead">Private Evidence ({detail.photos.length})</h4>
              {detail.photos.map((photo) => (
                <div key={photo.photoId} className="incident-photo-block">
                  <div className="incident-list-row">
                    <strong>{photo.photoId}</strong>
                    <span className="portal-badge">{photo.redacted ? "REDACTED" : "UNREDACTED"}</span>
                    <span className="portal-hint">
                      {photo.width}×{photo.height} · {(photo.bytes / 1024).toFixed(0)} KB
                    </span>
                  </div>
                  {detail.review.status === "pending" ? (
                    <RedactionEditor
                      token={token}
                      reportId={detail.reportId}
                      photo={photo}
                      refreshKey={detail.updatedAt}
                      onSaved={(updated) => {
                        setDetail(updated);
                        setStatus(`Redaction saved for ${photo.photoId}.`);
                        void loadLists(token);
                      }}
                    />
                  ) : (
                    <IncidentPhoto
                      token={token}
                      reportId={detail.reportId}
                      photoId={photo.photoId}
                      variant={photo.redacted ? "redacted" : "original"}
                      refreshKey={detail.updatedAt}
                      alt={`Evidence photo ${photo.photoId}`}
                    />
                  )}
                </div>
              ))}

              {detail.review.status === "pending" && (
                <div className="incident-review-actions">
                  <label className="portal-reason">
                    <span>Review reason (required to reject)</span>
                    <input
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder="e.g. Plate region redacted; obstruction visible [TEST]"
                    />
                  </label>
                  <div className="incident-actions">
                    <button
                      type="button"
                      className="portal-submit"
                      onClick={() => void review("approved")}
                      disabled={busy || !detail.photos.every((photo) => photo.redacted)}
                    >
                      Approve Reviewed Report
                    </button>
                    <button
                      type="button"
                      className="incident-secondary"
                      onClick={() => void review("rejected")}
                      disabled={busy}
                    >
                      Reject With Reason
                    </button>
                  </div>
                  {!detail.photos.every((photo) => photo.redacted) && (
                    <p className="portal-hint">
                      Approval stays disabled until every photo has a saved redacted derivative.
                    </p>
                  )}
                </div>
              )}

              <div className="incident-export">
                <h4 className="portal-subhead">Draft Export</h4>
                <p className="portal-hint">
                  Unreviewed draft - not sent; external map link is not evidence. No email or
                  contact control exists in this app.
                </p>
                {detail.review.status === "approved" &&
                !detail.review.canonicalReportId &&
                detail.photos.every((photo) => photo.redacted) ? (
                  <>
                    <label className="incident-checkbox">
                      <input
                        type="checkbox"
                        checked={includeExternalMapLink}
                        onChange={(e) => setIncludeExternalMapLink(e.target.checked)}
                      />
                      <span>
                        Include external Google Maps link (clearly labelled &quot;not
                        evidence&quot;)
                      </span>
                    </label>
                    <div className="incident-actions">
                      <button
                        type="button"
                        className="portal-submit"
                        onClick={() => void previewExport()}
                        disabled={busy}
                      >
                        Preview Redacted Draft
                      </button>
                      {downloadUrl && (
                        <a
                          className="incident-download"
                          href={downloadUrl}
                          download={`${detail.reportId}-draft.md`}
                        >
                          Download Markdown draft
                        </a>
                      )}
                    </div>
                    {exportDraft && (
                      <>
                        <pre className="incident-export-preview" aria-label="Draft export Markdown preview">
                          {exportDraft.markdown}
                        </pre>
                        <details>
                          <summary>Structured JSON draft</summary>
                          <pre className="incident-export-preview">
                            {JSON.stringify(exportDraft.json, null, 2)}
                          </pre>
                        </details>
                      </>
                    )}
                  </>
                ) : (
                  <p className="portal-hint">
                    Export is unavailable until this report is approved, fully redacted, and not a
                    duplicate.
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="portal-card incident-clusters">
        <div className="incident-card-head">
          <h3>Reviewed-only Clusters</h3>
          <button type="button" onClick={() => void loadClusters()} disabled={busy || !token.trim()}>
            Load Approved Clusters
          </button>
        </div>
        <p className="portal-hint">
          Aggregated geohash-7 cells from approved, non-duplicate reports only. No reporter
          identity, photos, or individual records are returned.
          {clusterMinimum !== null ? ` Threshold: at least ${clusterMinimum} approved reports per cell.` : ""}
          {clusterWindow !== null ? ` Freshness window: ${clusterWindow} min.` : ""}
        </p>
        {clusters === null ? (
          <p className="portal-hint">Clusters not loaded yet.</p>
        ) : clusters.length === 0 ? (
          <p className="portal-hint">
            No geohash cell has reached the approved-report threshold. Nothing is shown.
          </p>
        ) : (
          <ul className="cluster-grid">
            {clusters.map((cluster) => (
              <li key={cluster.cell} className="cluster-card">
                <strong>{cluster.cell}</strong>
                <span className={`cluster-state is-${cluster.state}`}>
                  {CLUSTER_ACTIVITY_LABELS[cluster.state]}
                </span>
                <span>
                  {cluster.reportCount} approved reports · fresh {cluster.freshReports} ·
                  historical {cluster.historicalReports} · unknown {cluster.unknownCaptureTime}
                </span>
                <ul>
                  {Object.entries(cluster.countsByProblemType).map(([type, count]) => (
                    <li key={type}>
                      {problemTypeLabel(type)}: {count}
                    </li>
                  ))}
                </ul>
                <span className="portal-hint">
                  Centroid{" "}
                  {cluster.centroid
                    ? `${cluster.centroid.latitude.toFixed(4)}, ${cluster.centroid.longitude.toFixed(4)}`
                    : "unavailable"}{" "}
                  · last reviewed {formatTimestamp(cluster.lastReviewedAt)}
                </span>
                <span className="portal-hint">
                  Latest capture:{" "}
                  {cluster.latestCapturedAt
                    ? `${formatTimestamp(cluster.latestCapturedAt)} (${formatCaptureAge(cluster.latestCaptureAgeMinutes)})`
                    : "unknown capture time"}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
