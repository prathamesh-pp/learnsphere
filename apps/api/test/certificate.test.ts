import assert from "node:assert/strict";
import test from "node:test";
import { generateCertificatePdf } from "../src/services/certificate-pdf.service.js";
import { certificateRevocationSchema, completionPolicySchema } from "../src/validators/certificate.validators.js";

const policy = { requiredLessonPercentage: 85, requiredSectionIds: [], requiredAssessmentIds: [], minimumAssessmentPercentage: 70, instructorApprovalRequired: false, certificateIssuance: "automatic" as const, certificateExpiryDays: null };

test("completion policy validates thresholds, unique references, and expiry bounds", () => {
  assert.equal(completionPolicySchema.safeParse(policy).success, true);
  assert.equal(completionPolicySchema.safeParse({ ...policy, requiredLessonPercentage: 101 }).success, false);
  const id = "a".repeat(24);
  assert.equal(completionPolicySchema.safeParse({ ...policy, requiredSectionIds: [id, id] }).success, false);
  assert.equal(completionPolicySchema.safeParse({ ...policy, certificateExpiryDays: 0 }).success, false);
  assert.equal(completionPolicySchema.safeParse({ ...policy, unknown: true }).success, false);
});

test("certificate revocation requires a nontrivial reason", () => {
  assert.equal(certificateRevocationSchema.safeParse({ reason: "Fraud confirmed" }).success, true);
  assert.equal(certificateRevocationSchema.safeParse({ reason: "no" }).success, false);
});

test("certificate PDF is a printable landscape A4 PDF with verification content", () => {
  const pdf = generateCertificatePdf({ certificateId: "LS-1234567890ABCDEF", studentName: "Ada Learner", courseTitle: "Secure Systems", organizationName: "Example Institute", issuerName: "Course Instructor", completedAt: new Date("2025-01-02T00:00:00Z"), issuedAt: new Date("2025-01-03T00:00:00Z"), verificationUrl: "https://learn.example/verify/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" });
  const text = pdf.toString("ascii");
  assert.match(text, /^%PDF-1\.4/);
  assert.match(text, /\/MediaBox \[0 0 842 595\]/);
  assert.match(text, /Ada Learner/);
  assert.match(text, /Secure Systems/);
  assert.match(text, /SCAN TO VERIFY/);
  assert.match(text, /%%EOF$/);
  assert.throws(() => generateCertificatePdf({ certificateId: "x", studentName: "A", courseTitle: "B", organizationName: "C", issuerName: "D", completedAt: new Date(), issuedAt: new Date(), verificationUrl: `https://example.test/verify/${"a".repeat(100)}` }), /QR capacity/);
});
