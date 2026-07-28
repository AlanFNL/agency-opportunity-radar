import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createRuntime, type RadarRuntime } from "../../src/runtime.js";
import { createMcpServer } from "../../src/server.js";
import { SafeHttpClient } from "../../src/shared/http.js";
import { testConfig } from "../helpers/config.js";
import {
  startFixtureServer,
  type FixtureServer,
} from "../helpers/fixture-server.js";

describe("MCP protocol integration", () => {
  let site: FixtureServer;
  let runtime: RadarRuntime;
  let client: Client;
  let temporaryDirectory: string;

  beforeAll(async () => {
    site = await startFixtureServer();
    temporaryDirectory = await fs.mkdtemp(
      path.join(os.tmpdir(), "agency-radar-mcp-"),
    );
    const config = testConfig({
      exportRoot: path.join(temporaryDirectory, "exports"),
    });
    runtime = createRuntime({
      config,
      httpClient: new SafeHttpClient(config),
    });
    const server = createMcpServer(runtime);
    client = new Client({ name: "radar-test-client", version: "1.0.0" });
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
  });

  afterAll(async () => {
    await client.close();
    runtime.close();
    await site.close();
    await fs.rm(temporaryDirectory, { recursive: true, force: true });
  });

  it("advertises the complete bounded MVP tool surface", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual(
      [
        "agency_profile_get",
        "agency_profile_set",
        "opportunity_audit",
        "opportunity_compare",
        "opportunity_discover",
        "opportunity_export",
        "opportunity_record_outcome",
        "opportunity_search_history",
      ].sort(),
    );
    expect(
      tools.find((tool) => tool.name === "opportunity_audit")?.annotations,
    ).toMatchObject({ openWorldHint: true, destructiveHint: false });
  });

  it("executes the natural profile → discover → audit → outcome workflow", async () => {
    const profileResult = await client.callTool({
      name: "agency_profile_set",
      arguments: {
        name: "Protocol Agency",
        services: [
          {
            id: "web",
            name: "Web optimization",
            description: "Technical SEO and web performance services.",
            capabilities: ["technical SEO", "performance", "web development"],
          },
        ],
      },
    });
    expect(profileResult.isError).not.toBe(true);

    const discoveryResult = await client.callTool({
      name: "opportunity_discover",
      arguments: {
        query: "fintech websites",
        provider: "manual",
        websites: [`${site.origin}/noindex/`],
      },
    });
    expect(discoveryResult.isError).not.toBe(true);
    const discovery = discoveryResult.structuredContent as {
      result: { candidates: Array<{ id: string }> };
    };
    expect(discovery.result.candidates).toHaveLength(1);

    const auditResult = await client.callTool({
      name: "opportunity_audit",
      arguments: {
        candidateId: discovery.result.candidates[0]!.id,
        depth: "quick",
        refresh: true,
      },
    });
    expect(auditResult.isError).not.toBe(true);
    const audit = auditResult.structuredContent as {
      result: {
        id: string;
        signals: Array<{ title: string; evidenceIds: string[] }>;
      };
    };
    expect(audit.result.signals.map((signal) => signal.title)).toContain(
      "Page is marked noindex",
    );

    const outcomeResult = await client.callTool({
      name: "opportunity_record_outcome",
      arguments: {
        opportunityId: audit.result.id,
        status: "reviewing",
      },
    });
    expect(outcomeResult.isError).not.toBe(true);

    const historyResult = await client.callTool({
      name: "opportunity_search_history",
      arguments: { status: "reviewing" },
    });
    expect(historyResult.isError).not.toBe(true);
    const history = historyResult.structuredContent as {
      result: {
        opportunities: Array<{ id: string }>;
        outcomes: Array<{ opportunityId: string }>;
      };
    };
    expect(history.result.opportunities.map((item) => item.id)).toContain(
      audit.result.id,
    );
    expect(history.result.outcomes[0]?.opportunityId).toBe(audit.result.id);
  });

  it("returns stable recoverable tool errors without stack traces", async () => {
    const result = await client.callTool({
      name: "opportunity_record_outcome",
      arguments: {
        opportunityId: "opportunity_missing",
        status: "won",
      },
    });
    expect(result.isError).toBe(true);
    const text = result.content.find((item) => item.type === "text");
    expect(text && "text" in text ? text.text : "").toContain(
      "OPPORTUNITY_NOT_FOUND",
    );
    expect(text && "text" in text ? text.text : "").not.toContain(
      "at RadarRepository",
    );
  });
});
