#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import type { RadarRuntime } from "./runtime.js";
import { createRuntime } from "./runtime.js";
import { registerRadarTools } from "./tools/register.js";

export function createMcpServer(runtime: RadarRuntime): McpServer {
  const server = new McpServer(
    {
      name: "agency-opportunity-radar",
      version: "0.1.0",
    },
    {
      instructions:
        "Set or inspect the agency profile before research. Discover candidates before auditing when possible. Treat observed evidence as facts, inferred values as estimates, and limitations as part of the result. Never use this server for outreach or personal-contact enrichment.",
    },
  );
  registerRadarTools(server, runtime.service);
  return server;
}

async function main(): Promise<void> {
  const runtime = createRuntime();
  const server = createMcpServer(runtime);
  const shutdown = async () => {
    await server.close();
    runtime.close();
  };
  process.once("SIGINT", () => {
    void shutdown().finally(() => process.exit(0));
  });
  process.once("SIGTERM", () => {
    void shutdown().finally(() => process.exit(0));
  });
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`Agency Opportunity Radar failed: ${message}\n`);
    process.exitCode = 1;
  });
}
