import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { opportunityReportSchema } from "../../src/domain/opportunity.js";
import { validateSignalEvidence } from "../../src/scoring/score.js";

describe("documented example response", () => {
  it("stays complete and schema-valid", () => {
    const raw = fs.readFileSync(
      path.resolve("examples/example-audit-response.json"),
      "utf8",
    );
    const report = opportunityReportSchema.parse(JSON.parse(raw));
    expect(() =>
      validateSignalEvidence(report.signals, report.evidence),
    ).not.toThrow();
    const contributionTotal = report.score.reasons.reduce(
      (total, reason) => total + reason.contribution,
      0,
    );
    expect(contributionTotal).toBe(report.score.overall);
  });
});
