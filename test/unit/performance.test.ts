import { afterEach, describe, expect, it, vi } from "vitest";

import type { AgencyProfile } from "../../src/domain/agency.js";
import { PageSpeedPerformanceProvider } from "../../src/audit/performance.js";

const profile: AgencyProfile = {
  id: "agency_performance",
  name: "Performance Agency",
  services: [
    {
      id: "performance",
      name: "Web performance",
      description: "Frontend performance engineering",
      capabilities: ["Core Web Vitals", "web development"],
    },
  ],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("PageSpeed performance provider", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("turns measured poor metrics into evidence-linked signals", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            lighthouseResult: {
              audits: {
                "largest-contentful-paint": { numericValue: 4_500 },
                "interaction-to-next-paint": { numericValue: 150 },
                "cumulative-layout-shift": { numericValue: 0.3 },
              },
            },
          }),
          { status: 200 },
        ),
      ),
    );
    const provider = new PageSpeedPerformanceProvider("key", 1_000);
    const result = await provider.inspect(
      "https://example.com/",
      profile,
      ["performance"],
    );
    expect(result.evidence).toHaveLength(3);
    expect(result.signals.map((signal) => signal.title)).toEqual(
      expect.arrayContaining([
        "Slow mobile Largest Contentful Paint",
        "Slow mobile Cumulative Layout Shift",
      ]),
    );
    const evidenceIds = new Set(result.evidence.map((item) => item.id));
    expect(
      result.signals.every((signal) =>
        signal.evidenceIds.every((id) => evidenceIds.has(id)),
      ),
    ).toBe(true);
  });

  it("returns a partial failure instead of throwing when the provider fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );
    const provider = new PageSpeedPerformanceProvider("key", 1_000);
    const result = await provider.inspect(
      "https://example.com/",
      profile,
      ["performance"],
    );
    expect(result.failures).toEqual([
      expect.objectContaining({ code: "PROVIDER_FAILED", retryable: true }),
    ]);
    expect(result.limitations).toContain(
      "Mobile performance metrics are unavailable.",
    );
  });
});
