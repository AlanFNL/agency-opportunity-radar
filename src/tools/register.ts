import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod/v4";

import {
  agencyProfileInputSchema,
  agencyProfileSchema,
} from "../domain/agency.js";
import {
  discoverInputSchema,
  discoveryResultSchema,
} from "../domain/candidate.js";
import {
  auditInputSchema,
  opportunityReportSchema,
  outcomeInputSchema,
  outcomeSchema,
  outcomeStatusSchema,
} from "../domain/opportunity.js";
import type { RadarService } from "../radar.js";
import { RadarError, toRadarError } from "../shared/errors.js";

function success(result: object | null): CallToolResult {
  const structuredContent = { result };
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(structuredContent, null, 2),
      },
    ],
    structuredContent,
  };
}

async function execute(
  operation: () => object | null | Promise<object | null>,
): Promise<CallToolResult> {
  try {
    return success(await operation());
  } catch (error) {
    const radarError =
      error instanceof z.ZodError
        ? new RadarError(
            "INVALID_INPUT",
            `Input validation failed: ${z.prettifyError(error)}`,
            {
              suggestions: [
                "Inspect the tool input schema and correct the invalid fields",
              ],
            },
          )
        : toRadarError(error);
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({ error: radarError.toJSON() }, null, 2),
        },
      ],
      isError: true,
    };
  }
}

const comparisonInputSchema = z.object({
  opportunityIds: z.array(z.string().trim().min(1)).min(2).max(20),
  serviceIds: z.array(z.string().trim().min(1)).max(30).optional(),
});

const historyInputSchema = z.object({
  query: z.string().trim().min(1).max(500).optional(),
  provider: z.enum(["manual", "places"]).optional(),
  serviceId: z.string().trim().min(1).optional(),
  status: outcomeStatusSchema.optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  limit: z.number().int().min(1).max(100).default(20),
});

const exportInputSchema = z.object({
  opportunityIds: z.array(z.string().trim().min(1)).min(1).max(100),
  format: z.enum(["json", "csv"]),
  filename: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/^[^/\\]+$/, "Use a plain filename, not a path")
    .optional(),
});

export function registerRadarTools(
  server: McpServer,
  service: RadarService,
): void {
  server.registerTool(
    "agency_profile_set",
    {
      title: "Set agency profile",
      description:
        "Creates or replaces the local agency profile used for fit and doability scoring.",
      inputSchema: agencyProfileInputSchema,
      outputSchema: z.object({ result: agencyProfileSchema }),
      annotations: {
        destructiveHint: true,
        idempotentHint: false,
        readOnlyHint: false,
        openWorldHint: false,
      },
    },
    async (input) => execute(() => service.setAgencyProfile(input)),
  );

  server.registerTool(
    "agency_profile_get",
    {
      title: "Get agency profile",
      description:
        "Returns the current local agency profile so assumptions can be checked before research.",
      inputSchema: z.object({}),
      outputSchema: z.object({ result: agencyProfileSchema.nullable() }),
      annotations: {
        destructiveHint: false,
        idempotentHint: true,
        readOnlyHint: true,
        openWorldHint: false,
      },
    },
    async () => execute(() => service.getAgencyProfile()),
  );

  server.registerTool(
    "opportunity_discover",
    {
      title: "Discover opportunity candidates",
      description:
        "Finds and normalizes public business websites using explicit URLs or the optional Google Places provider. It does not deeply audit them.",
      inputSchema: discoverInputSchema,
      outputSchema: z.object({ result: discoveryResultSchema }),
      annotations: {
        destructiveHint: false,
        idempotentHint: false,
        readOnlyHint: false,
        openWorldHint: true,
      },
    },
    async (input, extra) =>
      execute(() => service.discover(input, extra.signal)),
  );

  server.registerTool(
    "opportunity_audit",
    {
      title: "Audit a public website opportunity",
      description:
        "Runs a bounded, robots-aware public website audit and returns observations, evidence-linked signals, explicit failures, and deterministic score reasons. It never submits forms.",
      inputSchema: auditInputSchema,
      outputSchema: z.object({ result: opportunityReportSchema }),
      annotations: {
        destructiveHint: false,
        idempotentHint: false,
        readOnlyHint: false,
        openWorldHint: true,
      },
    },
    async (input, extra) => execute(() => service.audit(input, extra.signal)),
  );

  server.registerTool(
    "opportunity_compare",
    {
      title: "Compare audited opportunities",
      description:
        "Returns a compact, consistently shaped comparison of saved audit snapshots without generating sales copy.",
      inputSchema: comparisonInputSchema,
      outputSchema: z.object({ result: z.record(z.string(), z.unknown()) }),
      annotations: {
        destructiveHint: false,
        idempotentHint: true,
        readOnlyHint: true,
        openWorldHint: false,
      },
    },
    async (input) => execute(() => service.compare(input)),
  );

  server.registerTool(
    "opportunity_search_history",
    {
      title: "Search opportunity history",
      description:
        "Retrieves persisted searches, audit snapshots, and outcomes using transparent filters.",
      inputSchema: historyInputSchema,
      outputSchema: z.object({ result: z.record(z.string(), z.unknown()) }),
      annotations: {
        destructiveHint: false,
        idempotentHint: true,
        readOnlyHint: true,
        openWorldHint: false,
      },
    },
    async (input) => execute(() => service.history(input)),
  );

  server.registerTool(
    "opportunity_record_outcome",
    {
      title: "Record opportunity outcome",
      description:
        "Appends a human-reported outcome to an audited opportunity. It does not contact the business or change any external system.",
      inputSchema: outcomeInputSchema,
      outputSchema: z.object({ result: outcomeSchema }),
      annotations: {
        destructiveHint: false,
        idempotentHint: false,
        readOnlyHint: false,
        openWorldHint: false,
      },
    },
    async (input) => execute(() => service.recordOutcome(input)),
  );

  server.registerTool(
    "opportunity_export",
    {
      title: "Export opportunities",
      description:
        "Writes selected saved opportunities as JSON or CSV inside the configured export directory. Existing files are never overwritten.",
      inputSchema: exportInputSchema,
      outputSchema: z.object({
        result: z.object({
          path: z.string(),
          format: z.enum(["json", "csv"]),
          records: z.number().int().nonnegative(),
        }),
      }),
      annotations: {
        destructiveHint: false,
        idempotentHint: false,
        readOnlyHint: false,
        openWorldHint: false,
      },
    },
    async (input) => execute(() => service.export(input)),
  );
}
