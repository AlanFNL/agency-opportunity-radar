import { describe, expect, it } from "vitest";

import type { DiscoverInput } from "../../src/domain/candidate.js";
import type {
  DiscoveryProvider,
  ProviderDiscoveryResult,
} from "../../src/discovery/provider.js";
import { createRuntime } from "../../src/runtime.js";
import { createId } from "../../src/shared/id.js";
import { testConfig } from "../helpers/config.js";

class CountingPlacesProvider implements DiscoveryProvider {
  readonly name = "places" as const;
  calls = 0;

  async discover(input: DiscoverInput): Promise<ProviderDiscoveryResult> {
    this.calls += 1;
    const observedAt = "2026-07-27T00:00:00.000Z";
    return {
      candidates: [
        {
          id: createId("candidate"),
          name: "Cached Business",
          website: "https://example.com/",
          canonicalUrl: "https://example.com/",
          provider: "places",
          providerId: "place_cached",
          query: input.query,
          discoveredAt: observedAt,
          evidence: [
            {
              id: createId("evidence"),
              kind: "business_directory",
              sourceUrl: "https://maps.google.com/",
              observedAt,
              summary: "Fixture provider result.",
              status: "observed",
            },
          ],
        },
      ],
      limitations: [],
    };
  }
}

describe("provider cache", () => {
  it("reuses Places results while saving each search to history", async () => {
    const provider = new CountingPlacesProvider();
    const runtime = createRuntime({
      config: testConfig(),
      providers: new Map([["places", provider]]),
    });
    try {
      runtime.service.setAgencyProfile({
        name: "Cache Agency",
        services: [
          {
            id: "seo",
            name: "SEO",
            description: "Technical SEO",
            capabilities: ["search"],
          },
        ],
      });
      const input = {
        query: "fintech",
        location: "Argentina",
        provider: "places" as const,
        limit: 5,
      };
      const first = await runtime.service.discover(input);
      const second = await runtime.service.discover(input);
      expect(provider.calls).toBe(1);
      expect(second.limitations.join(" ")).toContain("local cache");
      expect(first.searchId).not.toBe(second.searchId);
      expect(runtime.service.history({ limit: 10 }).searches).toHaveLength(2);
    } finally {
      runtime.close();
    }
  });
});
