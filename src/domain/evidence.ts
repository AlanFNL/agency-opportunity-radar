import { z } from "zod/v4";

export const evidenceKindSchema = z.enum([
  "http",
  "html",
  "browser",
  "performance",
  "search",
  "business_directory",
]);

export const evidenceStatusSchema = z.enum([
  "observed",
  "inferred",
  "unavailable",
]);

export const evidenceSchema = z.object({
  id: z.string(),
  kind: evidenceKindSchema,
  sourceUrl: z.url(),
  observedAt: z.string().datetime(),
  summary: z.string().min(1).max(2_000),
  value: z.union([z.string(), z.number(), z.boolean()]).optional(),
  unit: z.string().max(80).optional(),
  selector: z.string().max(500).optional(),
  status: evidenceStatusSchema,
});

export type Evidence = z.infer<typeof evidenceSchema>;
