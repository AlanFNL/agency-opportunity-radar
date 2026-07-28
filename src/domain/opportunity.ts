import { z } from "zod/v4";

import { candidateSchema } from "./candidate.js";
import { evidenceSchema } from "./evidence.js";

export const signalCategorySchema = z.enum([
  "performance",
  "technical_seo",
  "content",
  "conversion",
  "accessibility",
  "maintenance",
]);

export const signalSchema = z.object({
  id: z.string(),
  category: signalCategorySchema,
  title: z.string().min(1).max(200),
  description: z.string().min(1).max(2_000),
  severity: z.union([
    z.literal(1),
    z.literal(2),
    z.literal(3),
    z.literal(4),
    z.literal(5),
  ]),
  confidence: z.number().min(0).max(1),
  serviceIds: z.array(z.string()),
  evidenceIds: z.array(z.string()).min(1),
  remediationHint: z.string().max(1_000).optional(),
});

export const scoreWeightsSchema = z.object({
  need: z.number().min(0).max(1),
  agencyFit: z.number().min(0).max(1),
  doability: z.number().min(0).max(1),
  likelyImpact: z.number().min(0).max(1),
  confidence: z.number().min(0).max(1),
});

export const opportunityScoreSchema = z.object({
  need: z.number().min(0).max(100),
  agencyFit: z.number().min(0).max(100),
  doability: z.number().min(0).max(100),
  likelyImpact: z.number().min(0).max(100),
  confidence: z.number().min(0).max(100),
  overall: z.number().min(0).max(100),
  reasons: z.array(
    z.object({
      dimension: z.string(),
      contribution: z.number(),
      explanation: z.string(),
      signalIds: z.array(z.string()),
    }),
  ),
});

export const pageObservationSchema = z.object({
  url: z.url(),
  statusCode: z.number().int(),
  contentType: z.string(),
  title: z.string().optional(),
  fetchedAt: z.string().datetime(),
  byteLength: z.number().int().nonnegative(),
});

export const checkFailureSchema = z.object({
  code: z.string(),
  message: z.string(),
  retryable: z.boolean(),
  url: z.url().optional(),
});

export const opportunityReportSchema = z.object({
  id: z.string(),
  candidate: candidateSchema,
  agencyProfileId: z.string(),
  serviceIds: z.array(z.string()),
  auditDepth: z.enum(["quick", "standard", "deep"]),
  auditedAt: z.string().datetime(),
  pagesInspected: z.array(pageObservationSchema),
  evidence: z.array(evidenceSchema),
  signals: z.array(signalSchema),
  score: opportunityScoreSchema,
  scoringConfig: z.object({
    version: z.string(),
    weights: scoreWeightsSchema,
  }),
  nextInvestigations: z.array(z.string()),
  limitations: z.array(z.string()),
  failedChecks: z.array(checkFailureSchema),
});

export const auditInputSchema = z
  .object({
    candidateId: z.string().trim().min(1).optional(),
    url: z.url().optional(),
    serviceIds: z.array(z.string().trim().min(1)).max(30).optional(),
    depth: z.enum(["quick", "standard", "deep"]).default("standard"),
    maxPages: z.number().int().min(1).max(20).optional(),
    refresh: z.boolean().default(false),
  })
  .refine((value) => Boolean(value.candidateId) !== Boolean(value.url), {
    message: "Provide exactly one of candidateId or url",
  });

export const outcomeStatusSchema = z.enum([
  "irrelevant",
  "reviewing",
  "contacted",
  "meeting_booked",
  "proposal_sent",
  "won",
  "lost",
]);

export const outcomeInputSchema = z.object({
  opportunityId: z.string().trim().min(1),
  status: outcomeStatusSchema,
  notes: z.string().trim().max(4_000).optional(),
  value: z.number().nonnegative().optional(),
  currency: z
    .string()
    .trim()
    .regex(/^[A-Z]{3}$/)
    .optional(),
  reasons: z.array(z.string().trim().min(1).max(300)).max(30).optional(),
});

export const outcomeSchema = outcomeInputSchema.extend({
  id: z.string(),
  recordedAt: z.string().datetime(),
});

export type Signal = z.infer<typeof signalSchema>;
export type SignalCategory = z.infer<typeof signalCategorySchema>;
export type ScoreWeights = z.infer<typeof scoreWeightsSchema>;
export type OpportunityScore = z.infer<typeof opportunityScoreSchema>;
export type PageObservation = z.infer<typeof pageObservationSchema>;
export type CheckFailure = z.infer<typeof checkFailureSchema>;
export type OpportunityReport = z.infer<typeof opportunityReportSchema>;
export type AuditInput = z.infer<typeof auditInputSchema>;
export type OutcomeInput = z.infer<typeof outcomeInputSchema>;
export type Outcome = z.infer<typeof outcomeSchema>;
