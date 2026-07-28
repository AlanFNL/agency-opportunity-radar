import { describe, expect, it } from "vitest";

import { agencyProfileInputSchema } from "../../src/domain/agency.js";
import { auditInputSchema } from "../../src/domain/opportunity.js";

describe("input schemas", () => {
  it("requires exactly one audit target", () => {
    expect(
      auditInputSchema.safeParse({
        candidateId: "candidate_1",
        url: "https://example.com",
      }).success,
    ).toBe(false);
    expect(auditInputSchema.safeParse({}).success).toBe(false);
    expect(
      auditInputSchema.safeParse({ url: "https://example.com" }).success,
    ).toBe(true);
  });

  it("requires stable lowercase service identifiers", () => {
    expect(
      agencyProfileInputSchema.safeParse({
        name: "Agency",
        services: [
          {
            id: "Technical SEO",
            name: "SEO",
            description: "Search optimization",
            capabilities: ["metadata"],
          },
        ],
      }).success,
    ).toBe(false);
  });

  it("rejects duplicate service identifiers before storage", () => {
    const service = {
      id: "seo",
      name: "SEO",
      description: "Search optimization",
      capabilities: ["metadata"],
    };
    const parsed = agencyProfileInputSchema.safeParse({
      name: "Agency",
      services: [service, { ...service, name: "Duplicate SEO" }],
    });
    expect(parsed.success).toBe(false);
  });
});
