import path from "node:path";

import { z } from "zod/v4";

const booleanEnvironmentValue = z
  .enum(["0", "1", "true", "false"])
  .default("0")
  .transform((value) => value === "1" || value === "true");

const positiveInteger = (fallback: number) =>
  z.coerce.number().int().positive().default(fallback);

const environmentSchema = z.object({
  GOOGLE_PLACES_API_KEY: z.string().min(1).optional(),
  PAGESPEED_API_KEY: z.string().min(1).optional(),
  RADAR_DATABASE_PATH: z.string().min(1).optional(),
  RADAR_EXPORT_ROOT: z.string().min(1).optional(),
  RADAR_ALLOW_PRIVATE_NETWORK: booleanEnvironmentValue,
  RADAR_VERBOSE: booleanEnvironmentValue,
  RADAR_REQUEST_TIMEOUT_MS: positiveInteger(10_000),
  RADAR_MAX_RESPONSE_BYTES: positiveInteger(2_000_000),
  RADAR_MAX_REDIRECTS: positiveInteger(5),
  RADAR_REQUESTS_PER_MINUTE: positiveInteger(12),
  RADAR_CACHE_TTL_SECONDS: positiveInteger(86_400),
});

export type RadarConfig = {
  databasePath: string;
  exportRoot: string;
  googlePlacesApiKey?: string;
  pageSpeedApiKey?: string;
  allowPrivateNetwork: boolean;
  verbose: boolean;
  requestTimeoutMs: number;
  maxResponseBytes: number;
  maxRedirects: number;
  requestsPerMinute: number;
  cacheTtlSeconds: number;
  userAgent: string;
};

export function loadConfig(
  environment: NodeJS.ProcessEnv = process.env,
  workingDirectory = process.cwd(),
): RadarConfig {
  const parsed = environmentSchema.parse(environment);
  return {
    databasePath: path.resolve(
      workingDirectory,
      parsed.RADAR_DATABASE_PATH ?? "agency-opportunity-radar.db",
    ),
    exportRoot: path.resolve(
      workingDirectory,
      parsed.RADAR_EXPORT_ROOT ?? "exports",
    ),
    ...(parsed.GOOGLE_PLACES_API_KEY
      ? { googlePlacesApiKey: parsed.GOOGLE_PLACES_API_KEY }
      : {}),
    ...(parsed.PAGESPEED_API_KEY
      ? { pageSpeedApiKey: parsed.PAGESPEED_API_KEY }
      : {}),
    allowPrivateNetwork: parsed.RADAR_ALLOW_PRIVATE_NETWORK,
    verbose: parsed.RADAR_VERBOSE,
    requestTimeoutMs: parsed.RADAR_REQUEST_TIMEOUT_MS,
    maxResponseBytes: parsed.RADAR_MAX_RESPONSE_BYTES,
    maxRedirects: parsed.RADAR_MAX_REDIRECTS,
    requestsPerMinute: parsed.RADAR_REQUESTS_PER_MINUTE,
    cacheTtlSeconds: parsed.RADAR_CACHE_TTL_SECONDS,
    userAgent:
      "AgencyOpportunityRadar/0.1 (+https://github.com/example/agency-opportunity-radar; research-only)",
  };
}
