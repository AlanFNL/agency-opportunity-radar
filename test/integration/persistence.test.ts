import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { createRuntime } from "../../src/runtime.js";
import { SafeHttpClient } from "../../src/shared/http.js";
import { testConfig } from "../helpers/config.js";
import { startFixtureServer } from "../helpers/fixture-server.js";

describe("durable SQLite history", () => {
  it("survives a server restart with snapshots and outcomes intact", async () => {
    const temporaryDirectory = await fs.mkdtemp(
      path.join(os.tmpdir(), "agency-radar-persistence-"),
    );
    const site = await startFixtureServer();
    const config = testConfig({
      databasePath: path.join(temporaryDirectory, "radar.db"),
      exportRoot: path.join(temporaryDirectory, "exports"),
    });
    let opportunityId: string;
    const first = createRuntime({
      config,
      httpClient: new SafeHttpClient(config),
    });
    try {
      first.service.setAgencyProfile({
        name: "Persistent Agency",
        services: [
          {
            id: "web",
            name: "Web engineering",
            description: "Web performance and technical SEO",
            capabilities: ["development", "performance", "SEO"],
          },
        ],
      });
      const report = await first.service.audit({
        url: `${site.origin}/noindex/`,
        depth: "quick",
        refresh: true,
      });
      opportunityId = report.id;
      first.service.recordOutcome({
        opportunityId,
        status: "reviewing",
      });
    } finally {
      first.close();
    }

    const second = createRuntime({
      config,
      httpClient: new SafeHttpClient(config),
    });
    try {
      expect(second.service.getAgencyProfile()?.name).toBe("Persistent Agency");
      const history = second.service.history({ limit: 10 });
      expect(history.opportunities.map((item) => item.id)).toContain(
        opportunityId!,
      );
      expect(history.outcomes).toEqual([
        expect.objectContaining({
          opportunityId: opportunityId!,
          status: "reviewing",
        }),
      ]);
      const migrations = second.database.connection
        .prepare("SELECT version FROM schema_migrations ORDER BY version")
        .all() as Array<{ version: number }>;
      expect(migrations.map((row) => row.version)).toEqual([1, 2]);
    } finally {
      second.close();
      await site.close();
      await fs.rm(temporaryDirectory, { recursive: true, force: true });
    }
  });
});
