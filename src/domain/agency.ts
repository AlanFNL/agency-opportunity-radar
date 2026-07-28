import { z } from "zod/v4";

export const serviceSchema = z.object({
  id: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[a-z0-9][a-z0-9_-]*$/, "Use a stable lowercase service id"),
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().min(1).max(1_000),
  capabilities: z.array(z.string().trim().min(1).max(160)).min(1).max(50),
  exclusions: z.array(z.string().trim().min(1).max(160)).max(50).optional(),
});

export const agencyProfileInputSchema = z
  .object({
    name: z.string().trim().min(1).max(160),
    services: z.array(serviceSchema).min(1).max(30),
    targetMarkets: z
      .array(z.string().trim().min(1).max(120))
      .max(50)
      .optional(),
    targetLocations: z
      .array(z.string().trim().min(1).max(120))
      .max(50)
      .optional(),
    preferredCompanySizes: z
      .array(z.string().trim().min(1).max(120))
      .max(20)
      .optional(),
    minimumOpportunityScore: z.number().min(0).max(100).optional(),
    notes: z.string().trim().max(4_000).optional(),
  })
  .superRefine((profile, context) => {
    const seen = new Set<string>();
    profile.services.forEach((service, index) => {
      if (seen.has(service.id)) {
        context.addIssue({
          code: "custom",
          path: ["services", index, "id"],
          message: `Duplicate service id: ${service.id}`,
        });
      }
      seen.add(service.id);
    });
  });

export const agencyProfileSchema = agencyProfileInputSchema.safeExtend({
  id: z.string(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export type AgencyService = z.infer<typeof serviceSchema>;
export type AgencyProfileInput = z.infer<typeof agencyProfileInputSchema>;
export type AgencyProfile = z.infer<typeof agencyProfileSchema>;
