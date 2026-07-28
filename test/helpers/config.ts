import path from "node:path";

import type { RadarConfig } from "../../src/config.js";

export function testConfig(
  overrides: Partial<RadarConfig> = {},
): RadarConfig {
  return {
    databasePath: ":memory:",
    exportRoot: path.resolve("test-output"),
    allowPrivateNetwork: true,
    verbose: false,
    requestTimeoutMs: 1_000,
    maxResponseBytes: 2_000_000,
    maxRedirects: 5,
    requestsPerMinute: 1_000,
    cacheTtlSeconds: 86_400,
    userAgent: "AgencyOpportunityRadarTest/0.1",
    ...overrides,
  };
}
