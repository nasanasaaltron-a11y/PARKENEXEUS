// Pre-ingestion validation for facility snapshots and operator submissions.
// This module never publishes records. It classifies rows for a later, protected
// human-review workflow and returns metadata only (never the submitted payload).

const FACILITY_TYPES = new Set(["surface", "garage", "street", "other"]);
const VERIFICATION_STATES = new Set(["verified", "unverified", "demo"]);
const SOURCE_EVIDENCE_TYPES = new Set(["source_right", "source_license", "licence", "license", "terms"]);
const OPERATOR_EVIDENCE_TYPES = new Set(["operator_authorization", "operator_authorisation", "operator_permission"]);
const CONDITIONS_EVIDENCE_TYPES = new Set(["conditions", "operating_conditions", "restrictions"]);

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function nonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function isTimestamp(value) {
  return nonEmptyString(value) &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(value) &&
    Number.isFinite(Date.parse(value));
}

function hasEvidenceType(evidence, acceptedTypes) {
  return evidence.some((item) =>
    isObject(item) &&
    typeof item.type === "string" &&
    acceptedTypes.has(item.type.trim().toLowerCase()) &&
    nonEmptyString(item.reference)
  );
}

function validateStructure(record) {
  const errors = [];
  if (!isObject(record)) return ["RECORD_NOT_OBJECT"];

  if (!nonEmptyString(record.id)) errors.push("ID_REQUIRED");
  if (!nonEmptyString(record.name)) errors.push("NAME_REQUIRED");

  if (!Number.isFinite(record.latitude) || record.latitude < -90 || record.latitude > 90) {
    errors.push("INVALID_LATITUDE");
  }
  if (!Number.isFinite(record.longitude) || record.longitude < -180 || record.longitude > 180) {
    errors.push("INVALID_LONGITUDE");
  }
  if (!FACILITY_TYPES.has(record.facilityType)) errors.push("INVALID_FACILITY_TYPE");
  if (typeof record.isDemo !== "boolean") errors.push("IS_DEMO_REQUIRED");

  if (!isObject(record.source)) {
    errors.push("SOURCE_METADATA_REQUIRED");
  } else {
    if (!nonEmptyString(record.source.name)) errors.push("SOURCE_NAME_REQUIRED");
    if (!nonEmptyString(record.source.license)) errors.push("SOURCE_LICENSE_REQUIRED");
    if (!nonEmptyString(record.source.attribution)) errors.push("SOURCE_ATTRIBUTION_REQUIRED");
    if (!isTimestamp(record.source.retrievedAt)) errors.push("SOURCE_RETRIEVED_AT_INVALID");
    if (nonEmptyString(record.source.url)) {
      try {
        const url = new URL(record.source.url);
        if (url.protocol !== "https:" && url.protocol !== "http:") errors.push("SOURCE_URL_INVALID");
      } catch {
        errors.push("SOURCE_URL_INVALID");
      }
    }
  }

  if (!isObject(record.operator) || !nonEmptyString(record.operator.name)) {
    errors.push("OPERATOR_NAME_REQUIRED");
  } else if (typeof record.operator.authorizationVerified !== "boolean") {
    errors.push("OPERATOR_AUTHORIZATION_FLAG_REQUIRED");
  }

  if (!isObject(record.verification)) {
    errors.push("VERIFICATION_METADATA_REQUIRED");
  } else {
    if (!VERIFICATION_STATES.has(record.verification.state)) errors.push("INVALID_VERIFICATION_STATE");
    if (typeof record.verification.sourceRight !== "boolean") errors.push("SOURCE_RIGHT_FLAG_REQUIRED");
    if (typeof record.verification.operatorAuthorization !== "boolean") errors.push("OPERATOR_AUTHORIZATION_FLAG_REQUIRED");
    if (typeof record.verification.conditionsVerified !== "boolean") errors.push("CONDITIONS_VERIFIED_FLAG_REQUIRED");
    if (!Array.isArray(record.verification.evidence)) errors.push("EVIDENCE_ARRAY_REQUIRED");
    else if (record.verification.evidence.some((item) =>
      !isObject(item) || !nonEmptyString(item.type) || !nonEmptyString(item.reference)
    )) errors.push("EVIDENCE_ITEM_INVALID");
    if (record.verification.verifiedAt !== null &&
      record.verification.verifiedAt !== undefined &&
      !isTimestamp(record.verification.verifiedAt)
    ) errors.push("VERIFICATION_TIMESTAMP_INVALID");
  }

  if (record.isDemo === true && record.verification?.state !== "demo") {
    errors.push("DEMO_STATE_MISMATCH");
  }
  if (record.isDemo === false && record.verification?.state === "demo") {
    errors.push("DEMO_STATE_MISMATCH");
  }

  return errors;
}

function eligibilityReasons(record) {
  const verification = record.verification;
  const evidence = verification.evidence;
  const reasons = [];

  if (verification.state !== "verified") reasons.push("VERIFICATION_NOT_APPROVED");
  if (verification.sourceRight !== true) reasons.push("SOURCE_RIGHT_NOT_VERIFIED");
  if (verification.operatorAuthorization !== true || record.operator.authorizationVerified !== true) {
    reasons.push("OPERATOR_AUTHORIZATION_NOT_VERIFIED");
  }
  if (verification.conditionsVerified !== true) reasons.push("OPERATING_CONDITIONS_NOT_VERIFIED");
  if (!hasEvidenceType(evidence, SOURCE_EVIDENCE_TYPES)) reasons.push("SOURCE_RIGHT_EVIDENCE_MISSING");
  if (!hasEvidenceType(evidence, OPERATOR_EVIDENCE_TYPES)) reasons.push("OPERATOR_EVIDENCE_MISSING");
  if (!hasEvidenceType(evidence, CONDITIONS_EVIDENCE_TYPES)) reasons.push("CONDITIONS_EVIDENCE_MISSING");
  if (!isTimestamp(verification.verifiedAt)) reasons.push("VERIFICATION_TIMESTAMP_MISSING");

  return reasons;
}

/**
 * Validate a batch before it can enter the governed ingestion pipeline.
 *
 * Rows with malformed structure are rejected. Structurally valid but
 * insufficiently evidenced rows are staged and remain non-public. Only rows
 * satisfying every authorization and evidence gate are marked eligible for
 * human review; this function does not itself approve or publish anything.
 */
export function validateFacilityImport(records) {
  if (!Array.isArray(records)) {
    throw new TypeError("validateFacilityImport expects an array");
  }

  const idCounts = new Map();
  for (const record of records) {
    if (isObject(record) && nonEmptyString(record.id)) {
      idCounts.set(record.id, (idCounts.get(record.id) ?? 0) + 1);
    }
  }

  const results = records.map((record, index) => {
    const errors = validateStructure(record);
    if (isObject(record) && nonEmptyString(record.id) && idCounts.get(record.id) > 1) {
      errors.push("DUPLICATE_ID");
    }

    if (errors.length > 0) {
      return {
        index,
        id: isObject(record) && nonEmptyString(record.id) ? record.id : null,
        status: "rejected",
        errors: [...new Set(errors)],
        reasons: [],
      };
    }

    if (record.isDemo === true) {
      return { index, id: record.id, status: "demo", errors: [], reasons: ["SYNTHETIC_RECORD"] };
    }

    const reasons = eligibilityReasons(record);
    return {
      index,
      id: record.id,
      status: reasons.length === 0 ? "eligible_for_human_review" : "staged_unverified",
      errors: [],
      reasons,
    };
  });

  const rejected = results.filter((item) => item.status === "rejected").length;
  const staged = results.filter((item) => item.status === "staged_unverified").length;
  const eligible = results.filter((item) => item.status === "eligible_for_human_review").length;
  const demo = results.filter((item) => item.status === "demo").length;

  return {
    ok: rejected === 0,
    total: records.length,
    eligibleForHumanReview: eligible,
    stagedUnverified: staged,
    demo,
    rejected,
    results,
  };
}
