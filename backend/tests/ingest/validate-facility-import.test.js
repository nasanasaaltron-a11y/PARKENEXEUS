import test from "node:test";
import assert from "node:assert/strict";
import { validateFacilityImport } from "../../src/ingest/validate-facility-import.js";

const timestamp = "2026-12-19T14:00:00.000Z";

function verifiedFacility(overrides = {}) {
  return {
    id: "fac_nagpur_001",
    name: "Example authorised parking facility",
    locality: "Nagpur",
    latitude: 21.1458,
    longitude: 79.0882,
    facilityType: "surface",
    isDemo: false,
    operator: { name: "Example Operator", authorizationVerified: true },
    source: {
      name: "Operator submission",
      url: "https://example.org/parking",
      license: "Written permission",
      attribution: "Provided by Example Operator",
      retrievedAt: timestamp,
    },
    verification: {
      state: "verified",
      sourceRight: true,
      operatorAuthorization: true,
      conditionsVerified: true,
      evidence: [
        { type: "source_license", reference: "evidence/source-right-001" },
        { type: "operator_authorization", reference: "evidence/operator-001" },
        { type: "operating_conditions", reference: "evidence/conditions-001" },
      ],
      verifiedAt: timestamp,
    },
    ...overrides,
  };
}

test("fully evidenced records are eligible for human review, never auto-published", () => {
  const result = validateFacilityImport([verifiedFacility()]);
  assert.equal(result.ok, true);
  assert.equal(result.eligibleForHumanReview, 1);
  assert.equal(result.stagedUnverified, 0);
  assert.equal(result.results[0].status, "eligible_for_human_review");
  assert.equal(result.results[0].id, "fac_nagpur_001");
  assert.deepEqual(result.results[0].errors, []);
});

test("missing source, operator or conditions evidence keeps a record staged", () => {
  const record = verifiedFacility();
  record.verification.evidence = [
    { type: "source_license", reference: "evidence/source-right-001" },
  ];
  const result = validateFacilityImport([record]);
  assert.equal(result.ok, true);
  assert.equal(result.eligibleForHumanReview, 0);
  assert.equal(result.stagedUnverified, 1);
  assert.equal(result.results[0].status, "staged_unverified");
  assert.ok(result.results[0].reasons.includes("OPERATOR_EVIDENCE_MISSING"));
  assert.ok(result.results[0].reasons.includes("CONDITIONS_EVIDENCE_MISSING"));
});

test("unverified records remain staged even when structurally valid", () => {
  const record = verifiedFacility();
  record.verification.state = "unverified";
  record.verification.sourceRight = false;
  record.verification.verifiedAt = null;
  const result = validateFacilityImport([record]);
  assert.equal(result.results[0].status, "staged_unverified");
  assert.ok(result.results[0].reasons.includes("VERIFICATION_NOT_APPROVED"));
  assert.ok(result.results[0].reasons.includes("SOURCE_RIGHT_NOT_VERIFIED"));
});

test("malformed coordinates, source metadata and evidence are rejected", () => {
  const record = verifiedFacility();
  record.latitude = 91;
  record.source.url = "javascript:alert(1)";
  record.verification.evidence[0].reference = " ";
  const result = validateFacilityImport([record]);
  assert.equal(result.ok, false);
  assert.equal(result.rejected, 1);
  assert.equal(result.results[0].status, "rejected");
  assert.ok(result.results[0].errors.includes("INVALID_LATITUDE"));
  assert.ok(result.results[0].errors.includes("SOURCE_URL_INVALID"));
  assert.ok(result.results[0].errors.includes("EVIDENCE_ITEM_INVALID"));
});

test("duplicate IDs reject every duplicate row in the batch", () => {
  const result = validateFacilityImport([
    verifiedFacility(),
    verifiedFacility({ name: "Second duplicate" }),
  ]);
  assert.equal(result.ok, false);
  assert.equal(result.rejected, 2);
  assert.ok(result.results.every((item) => item.errors.includes("DUPLICATE_ID")));
});

test("demo fixtures are classified separately and can never be eligible", () => {
  const demo = verifiedFacility({
    id: "fac_demo_001",
    isDemo: true,
    verification: {
      state: "demo",
      sourceRight: false,
      operatorAuthorization: false,
      conditionsVerified: false,
      evidence: [],
      verifiedAt: null,
    },
  });
  const result = validateFacilityImport([demo]);
  assert.equal(result.demo, 1);
  assert.equal(result.eligibleForHumanReview, 0);
  assert.equal(result.results[0].status, "demo");
  assert.deepEqual(result.results[0].reasons, ["SYNTHETIC_RECORD"]);
});

test("demo state mismatch is rejected instead of silently downgraded", () => {
  const record = verifiedFacility();
  record.isDemo = true;
  const result = validateFacilityImport([record]);
  assert.equal(result.results[0].status, "rejected");
  assert.ok(result.results[0].errors.includes("DEMO_STATE_MISMATCH"));
});

test("non-array input fails with a clear type error", () => {
  assert.throws(() => validateFacilityImport({}), {
    name: "TypeError",
    message: "validateFacilityImport expects an array",
  });
});

test("results contain only row identifiers and validation metadata", () => {
  const result = validateFacilityImport([verifiedFacility()]);
  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes("Example Operator"), false);
  assert.equal(serialized.includes("https://example.org/parking"), false);
  assert.deepEqual(Object.keys(result.results[0]).sort(), [
    "errors", "id", "index", "reasons", "status",
  ]);
});
