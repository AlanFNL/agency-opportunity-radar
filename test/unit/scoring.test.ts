import { describe, expect, it } from "vitest";

import type { AgencyProfile } from "../../src/domain/agency.js";
import type { Evidence } from "../../src/domain/evidence.js";
import type { Signal } from "../../src/domain/opportunity.js";
import {
  calculateScore,
  validateSignalEvidence,
} from "../../src/scoring/score.js";

const profile: AgencyProfile = {
  id: "agency_test",
  name: "Test Agency",
  services: [
    {
      id: "seo",
      name: "Technical SEO",
      description: "Technical search optimization",
      capabilities: ["SEO", "metadata"],
    },
  ],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const evidence: Evidence[] = [
  {
    id: "evidence_1",
    kind: "html",
    sourceUrl: "https://example.com/",
    observedAt: "2026-01-01T00:00:00.000Z",
    summary: "No title found.",
    value: false,
    status: "observed",
  },
];

const signal: Signal = {
  id: "signal_1",
  category: "technical_seo",
  title: "Missing title",
  description: "No title was found.",
  severity: 4,
  confidence: 1,
  serviceIds: ["seo"],
  evidenceIds: ["evidence_1"],
};

describe("deterministic scoring", () => {
  it("keeps dimensions separate and exposes weighted contributions", () => {
    const score = calculateScore({
      signals: [signal],
      evidence,
      profile,
      serviceIds: ["seo"],
      pagesInspected: 2,
      failedChecks: [],
    });
    expect(score.agencyFit).toBe(100);
    expect(score.need).toBeGreaterThan(0);
    expect(score.overall).toBeGreaterThan(0);
    expect(score.reasons).toHaveLength(5);
    expect(
      score.reasons.reduce((total, reason) => total + reason.contribution, 0),
    ).toBeCloseTo(score.overall, 0);
  });

  it("reduces confidence for thin coverage and failed checks", () => {
    const complete = calculateScore({
      signals: [signal],
      evidence,
      profile,
      serviceIds: ["seo"],
      pagesInspected: 3,
      failedChecks: [],
    });
    const partial = calculateScore({
      signals: [signal],
      evidence,
      profile,
      serviceIds: ["seo"],
      pagesInspected: 1,
      failedChecks: [
        { code: "PAGE_BLOCKED", message: "Blocked", retryable: false },
      ],
    });
    expect(partial.confidence).toBeLessThan(complete.confidence);
  });

  it("rejects dangling evidence references", () => {
    expect(() =>
      validateSignalEvidence(
        [{ ...signal, evidenceIds: ["missing"] }],
        evidence,
      ),
    ).toThrow(/missing evidence/);
  });
});
