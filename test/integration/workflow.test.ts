import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { AgencyProfileInput } from "../../src/domain/agency.js";
import { createRuntime, type RadarRuntime } from "../../src/runtime.js";
import { SafeHttpClient } from "../../src/shared/http.js";
import { testConfig } from "../helpers/config.js";
import {
  startFixtureServer,
  type FixtureServer,
} from "../helpers/fixture-server.js";

const profile: AgencyProfileInput = {
  name: "Workflow Agency",
  services: [
    {
      id: "web",
      name: "Web optimization",
      description: "Technical SEO, conversion UX, and performance engineering.",
      capabilities: [
        "technical SEO",
        "web performance",
        "conversion UX",
        "frontend development",
      ],
    },
  ],
};

describe("persisted MVP workflow", () => {
  let site: FixtureServer;
  let runtime: RadarRuntime;
  let temporaryDirectory: string;

  beforeAll(async () => {
    site = await startFixtureServer();
    temporaryDirectory = await fs.mkdtemp(
      path.join(os.tmpdir(), "agency-radar-test-"),
    );
    const config = testConfig({
      exportRoot: path.join(temporaryDirectory, "exports"),
    });
    runtime = createRuntime({
      config,
      httpClient: new SafeHttpClient(config),
    });
    runtime.service.setAgencyProfile(profile);
  });

  afterAll(async () => {
    runtime.close();
    await site.close();
    await fs.rm(temporaryDirectory, { recursive: true, force: true });
  });

  it("discovers, deduplicates, audits, caches, and snapshots candidates", async () => {
    const discovery = await runtime.service.discover({
      query: "software firms",
      provider: "manual",
      websites: [
        `${site.origin}/missing-metadata/`,
        `${site.origin}/missing-metadata/`,
      ],
    });
    expect(discovery.candidates).toHaveLength(1);
    expect(runtime.repository.getCandidate(discovery.candidates[0]!.id)).not.toBeNull();

    const first = await runtime.service.audit({
      candidateId: discovery.candidates[0]!.id,
      depth: "standard",
      maxPages: 2,
      refresh: true,
    });
    expect(first.pagesInspected).toHaveLength(2);
    expect(first.signals.map((signal) => signal.title)).toContain(
      "Missing page title",
    );
    expect(first.score.reasons).toHaveLength(5);
    expect(runtime.repository.getOpportunity(first.id)?.id).toBe(first.id);

    const cached = await runtime.service.audit({
      candidateId: discovery.candidates[0]!.id,
      depth: "standard",
      maxPages: 2,
    });
    expect(cached.id).toBe(first.id);

    const refreshed = await runtime.service.audit({
      candidateId: discovery.candidates[0]!.id,
      depth: "standard",
      maxPages: 2,
      refresh: true,
    });
    expect(refreshed.id).not.toBe(first.id);
    expect(runtime.repository.getOpportunities([first.id, refreshed.id])).toHaveLength(
      2,
    );
  });

  it("stores blocked audits as explicit partial results", async () => {
    const report = await runtime.service.audit({
      url: `${site.origin}/blocked/`,
      depth: "quick",
      refresh: true,
    });
    expect(report.pagesInspected).toHaveLength(0);
    expect(report.failedChecks).toEqual([
      expect.objectContaining({ code: "ROBOTS_DISALLOWED" }),
    ]);
    expect(report.score.confidence).toBeLessThan(50);
    expect(runtime.repository.getOpportunity(report.id)).not.toBeNull();
  });

  it("records and retrieves transparent outcome history", async () => {
    const report = await runtime.service.audit({
      url: `${site.origin}/conversion-gap/`,
      depth: "quick",
      refresh: true,
    });
    const outcome = runtime.service.recordOutcome({
      opportunityId: report.id,
      status: "reviewing",
      notes: "A strategist will verify the conversion path.",
      reasons: ["Clear static conversion-path gap"],
    });
    expect(outcome.opportunityId).toBe(report.id);
    const history = runtime.service.history({
      status: "reviewing",
      serviceId: "web",
      limit: 20,
    });
    expect(history.opportunities.map((item) => item.id)).toContain(report.id);
    expect(history.outcomes.map((item) => item.id)).toContain(outcome.id);
  });

  it("compares reports and exports without escaping or overwriting", async () => {
    const first = await runtime.service.audit({
      url: `${site.origin}/noindex/`,
      depth: "quick",
      refresh: true,
    });
    const second = await runtime.service.audit({
      url: `${site.origin}/mobile-issues/`,
      depth: "quick",
      refresh: true,
    });
    const comparison = runtime.service.compare({
      opportunityIds: [first.id, second.id, "opportunity_missing"],
      serviceIds: ["web"],
    });
    expect(comparison.candidates).toHaveLength(2);
    expect(comparison.missingOpportunityIds).toEqual(["opportunity_missing"]);

    const exported = await runtime.service.export({
      opportunityIds: [first.id, second.id],
      format: "csv",
      filename: "comparison.csv",
    });
    expect(exported.records).toBe(2);
    const csv = await fs.readFile(exported.path, "utf8");
    expect(csv).toContain("opportunity_id");
    expect(csv).toContain(first.id);

    await expect(
      runtime.service.export({
        opportunityIds: [first.id],
        format: "csv",
        filename: "comparison.csv",
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(
      runtime.service.export({
        opportunityIds: [first.id],
        format: "json",
        filename: "../escape.json",
      }),
    ).rejects.toMatchObject({ code: "EXPORT_PATH_BLOCKED" });
  });
});
