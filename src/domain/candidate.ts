import { z } from "zod/v4";

import { evidenceSchema } from "./evidence.js";

export const discoveryProviderSchema = z.enum(["manual", "places"]);

export const candidateSchema = z.object({
  id: z.string(),
  name: z.string().min(1).max(200),
  website: z.url(),
  canonicalUrl: z.url(),
  provider: discoveryProviderSchema,
  providerId: z.string().max(300).optional(),
  query: z.string().max(500),
  location: z.string().max(200).optional(),
  discoveredAt: z.string().datetime(),
  evidence: z.array(evidenceSchema),
});

export const discoverInputSchema = z
  .object({
    query: z.string().trim().min(1).max(500),
    location: z.string().trim().min(1).max(200).optional(),
    serviceIds: z.array(z.string().trim().min(1)).max(30).optional(),
    limit: z.number().int().min(1).max(20).default(10),
    provider: discoveryProviderSchema.default("manual"),
    websites: z.array(z.url()).max(50).optional(),
  })
  .superRefine((value, context) => {
    if (value.provider === "manual" && !value.websites?.length) {
      context.addIssue({
        code: "custom",
        path: ["websites"],
        message: "Manual discovery requires at least one website",
      });
    }
  });

export const discoveryResultSchema = z.object({
  searchId: z.string(),
  query: z.string(),
  location: z.string().optional(),
  provider: discoveryProviderSchema,
  candidates: z.array(candidateSchema),
  limitations: z.array(z.string()),
  observedAt: z.string().datetime(),
});

export type DiscoveryProviderName = z.infer<typeof discoveryProviderSchema>;
export type Candidate = z.infer<typeof candidateSchema>;
export type DiscoverInput = z.infer<typeof discoverInputSchema>;
export type DiscoveryResult = z.infer<typeof discoveryResultSchema>;
