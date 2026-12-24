"use client";

import { useState } from "react";

type Submission = {
  submissionId: string;
  orgId: string;
  facilityId: string;
  sourceRevision: string;
  revisionNumber: number;
  status: string;
  updatedAt: string;
  record: {
    name: string;
    locality: string;
    address: string;
    latitude: number;
    longitude: number;
    facilityType: string;
    conditions: string[];
  };
};

type EvidenceItem = {
  evidenceId: string;
  submissionId: string;
  facilityId: string;
  type: string;
  reference: string;
  publicCitation: string | null;
};

type AuditEntry = {
  seq: number;
  timestamp: string;
  eventType: string;
  actorId: string;
  actorRole: string;
  targetId: string;
};

export function makeNonce() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `nonce_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export async function readApiJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    throw new Error(`Unexpected non-JSON response (HTTP ${res.status})`);
  }
  if (!res.ok) {
    const msg = (parsed as { error?: { message?: string } } | null)?.error?.message;
    throw new Error(msg || `HTTP ${res.status}`);
  }
  return parsed as T;
}

export function OperatorDashboard({
  workflowDbConfigured = true,
  workflowDbReason = "",
  onVerifiedChange,
}: {
  workflowDbConfigured?: boolean;
  workflowDbReason?: string;
  onVerifiedChange: () => void;
}) {
  const [token, setToken] = useState("");
  const [actorLabel, setActorLabel] = useState("");
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [evidence, setEvidence] = useState<EvidenceItem[]>([]);
  const [statusMsg, setStatusMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [busy, setBusy] = useState(false);

  const [facilityId, setFacilityId] = useState("");
  const [name, setName] = useState("");
  const [locality, setLocality] = useState("Nagpur");
  const [address, setAddress] = useState("");
  const [latitude, setLatitude] = useState("21.1498");
  const [longitude, setLongitude] = useState("79.0806");
  const [facilityType, setFacilityType] = useState("garage");
  const [spacesTotal, setSpacesTotal] = useState("60");
  const [hourlyInr, setHourlyInr] = useState("");
  const [conditionsText, setConditionsText] = useState("");
  const [sourceRevision, setSourceRevision] = useState("rev-1");
  const [evidenceType, setEvidenceType] = useState("operator_auth");
  const [evidenceRef, setEvidenceRef] = useState("");

  const [occFacilityId, setOccFacilityId] = useState("");
  const [occFree, setOccFree] = useState("");
  const [occTotal, setOccTotal] = useState("");
  const [occSource, setOccSource] = useState("");

  const loadMine = async () => {
    setBusy(true);
    setErrorMsg("");
    setStatusMsg("");
    try {
      const res = await fetch("/api/workflow/operator/submissions", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const data = await readApiJson<{
        actor: { orgName: string; userId: string; role: string };
        submissions: Submission[];
        evidence: EvidenceItem[];
      }>(res);
      setActorLabel(`${data.actor.orgName} (${data.actor.userId} · ${data.actor.role})`);
      setSubmissions(data.submissions);
      setEvidence(data.evidence);
      setStatusMsg(`Loaded ${data.submissions.length} organization submission(s).`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to load submissions");
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitFacility = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg("");
    setStatusMsg("");
    try {
      const parsedTotal = spacesTotal.trim() ? Number.parseInt(spacesTotal.trim(), 10) : null;
      const parsedPrice = hourlyInr.trim() ? Number(hourlyInr.trim()) : null;
      const res = await fetch("/api/workflow/operator/submissions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "Idempotency-Key": makeNonce(),
        },
        body: JSON.stringify({
          facilityId,
          name,
          locality,
          address,
          latitude: Number(latitude),
          longitude: Number(longitude),
          facilityType,
          spacesTotal: Number.isInteger(parsedTotal) ? parsedTotal : null,
          ...(parsedPrice !== null && Number.isFinite(parsedPrice)
            ? { pricing: { verified: true, hourlyInr: parsedPrice } }
            : {}),
          conditions: conditionsText
            .split("\n")
            .map((s) => s.trim())
            .filter(Boolean),
          sourceRevision,
          evidence: evidenceRef.trim() ? [{ type: evidenceType, reference: evidenceRef.trim() }] : [],
          status: "pending_review",
        }),
      });
      const data = await readApiJson<{ submission: Submission }>(res);
      setStatusMsg(
        `Submitted ${data.submission.facilityId} (rev ${data.submission.revisionNumber}, status: ${data.submission.status}).`,
      );
      await loadMine();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Submission failed");
    } finally {
      setBusy(false);
    }
  };

  const handleRecordOccupancy = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg("");
    setStatusMsg("");
    try {
      const res = await fetch("/api/workflow/operator/occupancy", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "Idempotency-Key": makeNonce(),
        },
        body: JSON.stringify({
          facilityId: occFacilityId,
          spacesFree: Number.parseInt(occFree, 10),
          spacesTotal: occTotal.trim() ? Number.parseInt(occTotal, 10) : null,
          source: occSource,
          observedAt: new Date().toISOString(),
        }),
      });
      const data = await readApiJson<{ observation: { obsId: string; spacesFree: number } }>(res);
      setStatusMsg(
        `Recorded aggregate occupancy ${data.observation.obsId} (${data.observation.spacesFree} free).`,
      );
      onVerifiedChange();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Occupancy update failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="portal-shell" aria-label="Operator onboarding portal">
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
          <span>Operator Bearer Token (memory only)</span>
          <input
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="Enter provisioned operator token"
            autoComplete="off"
          />
        </label>
        <button type="button" onClick={() => void loadMine()} disabled={busy || !token.trim()}>
          Authenticate &amp; Load Org
        </button>
      </div>

      {actorLabel && <div className="portal-actor">Signed in as: {actorLabel}</div>}
      {errorMsg && (
        <div className="error-panel portal-msg" role="alert">
          <strong>Operator action blocked</strong>
          <span>{errorMsg}</span>
        </div>
      )}
      {statusMsg && (
        <div className="portal-status" role="status">
          {statusMsg}
        </div>
      )}

      <div className="portal-grid">
        <form className="portal-card" onSubmit={handleSubmitFacility}>
          <h3>Create / Revise Facility Submission</h3>
          <p className="portal-hint">
            Submissions initialize as pending review and never self-promote. Curator authorization is
            required before public listing.
          </p>
          <div className="portal-fields">
            <label>
              <span>Facility ID</span>
              <input value={facilityId} onChange={(e) => setFacilityId(e.target.value)} required placeholder="fac_ngp_001" />
            </label>
            <label>
              <span>Facility Name</span>
              <input value={name} onChange={(e) => setName(e.target.value)} required placeholder="Sitabuldi Municipal Lot" />
            </label>
            <label>
              <span>Locality</span>
              <input value={locality} onChange={(e) => setLocality(e.target.value)} required />
            </label>
            <label>
              <span>Street Address</span>
              <input value={address} onChange={(e) => setAddress(e.target.value)} required placeholder="Central Bazaar Rd" />
            </label>
            <label>
              <span>Latitude</span>
              <input value={latitude} onChange={(e) => setLatitude(e.target.value)} required />
            </label>
            <label>
              <span>Longitude</span>
              <input value={longitude} onChange={(e) => setLongitude(e.target.value)} required />
            </label>
            <label>
              <span>Type</span>
              <select value={facilityType} onChange={(e) => setFacilityType(e.target.value)}>
                <option value="garage">garage</option>
                <option value="surface">surface</option>
                <option value="street">street</option>
                <option value="other">other</option>
              </select>
            </label>
            <label>
              <span>Total Spaces</span>
              <input value={spacesTotal} onChange={(e) => setSpacesTotal(e.target.value)} />
            </label>
            <label>
              <span>Verified Hourly Rate INR (optional)</span>
              <input value={hourlyInr} onChange={(e) => setHourlyInr(e.target.value)} placeholder="Leave blank if unverified" />
            </label>
            <label>
              <span>Source Revision</span>
              <input value={sourceRevision} onChange={(e) => setSourceRevision(e.target.value)} required />
            </label>
            <label>
              <span>Evidence Type</span>
              <input value={evidenceType} onChange={(e) => setEvidenceType(e.target.value)} required />
            </label>
            <label>
              <span>Private Evidence Reference</span>
              <input value={evidenceRef} onChange={(e) => setEvidenceRef(e.target.value)} required placeholder="Permit / contract ID (never published)" />
            </label>
            <label className="portal-full">
              <span>Access &amp; Conditions (one per line)</span>
              <textarea value={conditionsText} onChange={(e) => setConditionsText(e.target.value)} rows={2} placeholder="08:00-22:00 public paid parking" />
            </label>
          </div>
          <button type="submit" className="portal-submit" disabled={busy || !token.trim()}>
            Submit for Curator Review
          </button>
        </form>

        <form className="portal-card" onSubmit={handleRecordOccupancy}>
          <h3>Publish Aggregate Occupancy</h3>
          <p className="portal-hint">
            Accepted only for your organization&apos;s curator-approved facilities. Aggregate counts
            only; zero PII.
          </p>
          <div className="portal-fields">
            <label>
              <span>Approved Facility ID</span>
              <input value={occFacilityId} onChange={(e) => setOccFacilityId(e.target.value)} required placeholder="fac_ngp_001" />
            </label>
            <label>
              <span>Spaces Free (integer ≥ 0)</span>
              <input value={occFree} onChange={(e) => setOccFree(e.target.value)} required placeholder="14" />
            </label>
            <label>
              <span>Spaces Total</span>
              <input value={occTotal} onChange={(e) => setOccTotal(e.target.value)} placeholder="60" />
            </label>
            <label>
              <span>Feed Source</span>
              <input value={occSource} onChange={(e) => setOccSource(e.target.value)} required placeholder="Operator Gate Counter" />
            </label>
          </div>
          <button type="submit" className="portal-submit" disabled={busy || !token.trim()}>
            Record Aggregate Observation
          </button>

          <h4 className="portal-subhead">Your Organization Submissions ({submissions.length})</h4>
          {submissions.length === 0 ? (
            <p className="portal-hint">No submissions loaded yet.</p>
          ) : (
            <ul className="portal-list">
              {submissions.map((s) => (
                <li key={s.submissionId}>
                  <strong>{s.record.name}</strong> ({s.facilityId}) · rev {s.revisionNumber} ·{" "}
                  <span className="portal-badge">{s.status}</span> ·{" "}
                  {evidence.filter((e) => e.submissionId === s.submissionId).length} evidence item(s)
                </li>
              ))}
            </ul>
          )}
        </form>
      </div>
    </section>
  );
}

export function CuratorDashboard({
  signingConfigured,
  workflowDbConfigured = true,
  workflowDbReason = "",
  onVerifiedChange,
}: {
  signingConfigured: boolean;
  workflowDbConfigured?: boolean;
  workflowDbReason?: string;
  onVerifiedChange: () => void;
}) {
  const [token, setToken] = useState("");
  const [actorLabel, setActorLabel] = useState("");
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [evidence, setEvidence] = useState<EvidenceItem[]>([]);
  const [auditLog, setAuditLog] = useState<AuditEntry[]>([]);
  const [reason, setReason] = useState("");
  const [statusMsg, setStatusMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [busy, setBusy] = useState(false);

  const loadQueue = async () => {
    setBusy(true);
    setErrorMsg("");
    setStatusMsg("");
    try {
      const res = await fetch("/api/workflow/curator/reviews", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const data = await readApiJson<{
        actor: { orgName: string; userId: string; role: string };
        submissions: Submission[];
        evidence: EvidenceItem[];
        auditLog: AuditEntry[];
      }>(res);
      setActorLabel(`${data.actor.orgName} (${data.actor.userId} · ${data.actor.role})`);
      setSubmissions(data.submissions);
      setEvidence(data.evidence);
      setAuditLog(data.auditLog);
      setStatusMsg(`Loaded ${data.submissions.length} submission(s) for curator review.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to load review queue");
    } finally {
      setBusy(false);
    }
  };

  const decide = async (sub: Submission, decision: "approved" | "rejected" | "revoked") => {
    setBusy(true);
    setErrorMsg("");
    setStatusMsg("");
    try {
      const res = await fetch("/api/workflow/curator/reviews", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "Idempotency-Key": makeNonce(),
        },
        body: JSON.stringify({
          submissionId: sub.submissionId,
          expectedRevision: sub.revisionNumber,
          decision,
          sourceRight: decision === "approved",
          operatorAuthorization: decision === "approved",
          conditionsVerified: decision === "approved",
          reason: reason.trim() || `Curator ${decision}`,
        }),
      });
      await readApiJson(res);
      setStatusMsg(`Recorded ${decision} for ${sub.facilityId}.`);
      onVerifiedChange();
      await loadQueue();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Curator decision failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="portal-shell" aria-label="Curator authorization dashboard">
      {!workflowDbConfigured && (
        <div className="error-panel portal-msg" role="alert">
          <strong>Production Database Not Configured</strong>
          <span>
            {workflowDbReason ||
              "DATABASE_URL is missing. Single-process file/memory repositories fail closed in production."}
          </span>
        </div>
      )}

      {!signingConfigured && (
        <div className="error-panel portal-msg" role="alert">
          <strong>Server Signing Secret Not Configured</strong>
          <span>
            CURATOR_SIGNING_SECRET is absent in the server environment. Curator approvals are
            disabled fail-closed; no fallback secret is used.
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
        <button type="button" onClick={() => void loadQueue()} disabled={busy || !token.trim()}>
          Authenticate &amp; Load Queue
        </button>
      </div>

      {actorLabel && <div className="portal-actor">Curator session: {actorLabel}</div>}
      {errorMsg && (
        <div className="error-panel portal-msg" role="alert">
          <strong>Curator action blocked</strong>
          <span>{errorMsg}</span>
        </div>
      )}
      {statusMsg && (
        <div className="portal-status" role="status">
          {statusMsg}
        </div>
      )}

      <div className="portal-card">
        <h3>Submission Review Queue ({submissions.length})</h3>
        <label className="portal-reason">
          <span>Decision / Revocation Reason</span>
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Verified NMC permit and on-site signage"
          />
        </label>

        {submissions.length === 0 ? (
          <p className="portal-hint">No submissions in queue.</p>
        ) : (
          <ul className="portal-list">
            {submissions.map((s) => {
              const evs = evidence.filter((e) => e.submissionId === s.submissionId);
              return (
                <li key={s.submissionId} className="curator-row">
                  <div>
                    <strong>{s.record.name}</strong> ({s.facilityId} · org: {s.orgId} · rev{" "}
                    {s.revisionNumber}) <span className="portal-badge">{s.status}</span>
                    <div className="portal-hint">
                      {s.record.locality} · {s.record.address} · Evidence:{" "}
                      {evs.map((e) => `${e.type}:${e.reference}`).join(", ") || "none"}
                    </div>
                  </div>
                  <div className="curator-actions">
                    <button
                      type="button"
                      disabled={busy || !signingConfigured}
                      onClick={() => void decide(s, "approved")}
                    >
                      Approve &amp; Sign
                    </button>
                    <button type="button" disabled={busy} onClick={() => void decide(s, "rejected")}>
                      Reject
                    </button>
                    <button type="button" disabled={busy} onClick={() => void decide(s, "revoked")}>
                      Revoke
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        <h4 className="portal-subhead">Immutable Audit Trail ({auditLog.length})</h4>
        <ul className="portal-list">
          {auditLog.slice(-8).map((entry) => (
            <li key={entry.seq}>
              #{entry.seq} · {entry.eventType} · actor {entry.actorId} ({entry.actorRole}) →{" "}
              {entry.targetId}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
