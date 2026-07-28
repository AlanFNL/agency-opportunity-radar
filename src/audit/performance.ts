import type { AgencyProfile } from "../domain/agency.js";
import type { Evidence } from "../domain/evidence.js";
import type { CheckFailure, Signal } from "../domain/opportunity.js";
import { createId } from "../shared/id.js";
import { matchingServiceIds } from "./detectors.js";

type LighthouseAudit = {
  numericValue?: number;
  displayValue?: string;
};

type PageSpeedResponse = {
  lighthouseResult?: {
    audits?: Record<string, LighthouseAudit>;
  };
};

export type PerformanceResult = {
  evidence: Evidence[];
  signals: Signal[];
  failures: CheckFailure[];
  limitations: string[];
};

const metrics = [
  {
    key: "largest-contentful-paint",
    title: "Largest Contentful Paint",
    unit: "milliseconds",
    moderate: 2_500,
    poor: 4_000,
    impact: "The main content may appear slowly on mobile.",
  },
  {
    key: "interaction-to-next-paint",
    title: "Interaction to Next Paint",
    unit: "milliseconds",
    moderate: 200,
    poor: 500,
    impact: "User interactions may respond slowly on mobile.",
  },
  {
    key: "cumulative-layout-shift",
    title: "Cumulative Layout Shift",
    unit: "score",
    moderate: 0.1,
    poor: 0.25,
    impact: "Visible content may shift unexpectedly while the page loads.",
  },
] as const;

export class PageSpeedPerformanceProvider {
  constructor(
    private readonly apiKey: string | undefined,
    private readonly timeoutMs: number,
  ) {}

  async inspect(
    url: string,
    profile: AgencyProfile,
    serviceIds: string[],
    signal?: AbortSignal,
  ): Promise<PerformanceResult> {
    if (!this.apiKey) {
      return {
        evidence: [],
        signals: [],
        failures: [],
        limitations: [
          "PageSpeed field/lab metrics were not requested because PAGESPEED_API_KEY is not configured; static performance checks still ran.",
        ],
      };
    }
    const endpoint = new URL(
      "https://www.googleapis.com/pagespeedonline/v5/runPagespeed",
    );
    endpoint.searchParams.set("url", url);
    endpoint.searchParams.set("strategy", "mobile");
    endpoint.searchParams.set("category", "performance");
    endpoint.searchParams.set("key", this.apiKey);
    let response: Response;
    try {
      response = await fetch(endpoint, {
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)])
          : AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      return {
        evidence: [],
        signals: [],
        failures: [
          {
            code: "PROVIDER_FAILED",
            message: "PageSpeed Insights could not be reached.",
            retryable: true,
            url,
          },
        ],
        limitations: ["Mobile performance metrics are unavailable."],
      };
    }
    if (!response.ok) {
      return {
        evidence: [],
        signals: [],
        failures: [
          {
            code: "PROVIDER_FAILED",
            message: `PageSpeed Insights returned HTTP ${response.status}.`,
            retryable: response.status === 429 || response.status >= 500,
            url,
          },
        ],
        limitations: ["Mobile performance metrics are unavailable."],
      };
    }
    const payload = (await response.json()) as PageSpeedResponse;
    const audits = payload.lighthouseResult?.audits ?? {};
    const observedAt = new Date().toISOString();
    const evidence: Evidence[] = [];
    const signals: Signal[] = [];
    for (const metric of metrics) {
      const value = audits[metric.key]?.numericValue;
      if (typeof value !== "number") continue;
      const evidenceId = createId("evidence");
      evidence.push({
        id: evidenceId,
        kind: "performance",
        sourceUrl: url,
        observedAt,
        summary: `Mobile ${metric.title}: ${Math.round(value * 100) / 100} ${metric.unit}.`,
        value,
        unit: metric.unit,
        status: "observed",
      });
      if (value <= metric.moderate) continue;
      signals.push({
        id: createId("signal"),
        category: "performance",
        title: `Slow mobile ${metric.title}`,
        description: metric.impact,
        severity: value > metric.poor ? 5 : 3,
        confidence: 0.92,
        serviceIds: matchingServiceIds(
          "performance",
          profile,
          serviceIds,
        ),
        evidenceIds: [evidenceId],
        remediationHint:
          "Confirm with repeat measurements, then investigate the contributing audit diagnostics.",
      });
    }
    return {
      evidence,
      signals,
      failures: [],
      limitations:
        evidence.length === 0
          ? ["PageSpeed returned no supported Core Web Vital measurements."]
          : [],
    };
  }
}
