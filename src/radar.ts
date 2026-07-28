import { createHash } from "node:crypto";

import type { RadarConfig } from "./config.js";
import type { AgencyProfile, AgencyProfileInput } from "./domain/agency.js";
import {
  agencyProfileInputSchema,
} from "./domain/agency.js";
import type {
  Candidate,
  DiscoverInput,
  DiscoveryResult,
} from "./domain/candidate.js";
import {
  discoverInputSchema,
  discoveryResultSchema,
} from "./domain/candidate.js";
import type {
  AuditInput,
  OpportunityReport,
  Outcome,
  OutcomeInput,
} from "./domain/opportunity.js";
import {
  auditInputSchema,
  opportunityReportSchema,
  outcomeInputSchema,
} from "./domain/opportunity.js";
import type { DiscoveryProvider } from "./discovery/provider.js";
import { detectSignals } from "./audit/detectors.js";
import type { CrawlResult } from "./audit/crawler.js";
import { BoundedCrawler } from "./audit/crawler.js";
import { PageSpeedPerformanceProvider } from "./audit/performance.js";
import {
  calculateScore,
  DEFAULT_SCORE_WEIGHTS,
  SCORE_VERSION,
} from "./scoring/score.js";
import { RadarError } from "./shared/errors.js";
import { createId } from "./shared/id.js";
import { Logger } from "./shared/logger.js";
import { canonicalWebsiteUrl, normalizeUrl, redactUrl } from "./shared/urls.js";
import type {
  HistoryFilters,
  HistoryResult,
  RadarRepository,
} from "./storage/repositories.js";
import { exportOpportunities } from "./tools/export.js";

export type OpportunityComparison = {
  comparedAt: string;
  requestedServiceIds: string[];
  candidates: Array<{
    opportunityId: string;
    candidateId: string;
    name: string;
    website: string;
    auditedAt: string;
    pagesInspected: number;
    score: OpportunityReport["score"];
    relevantSignalCount: number;
    topSignals: Array<{
      id: string;
      title: string;
      category: string;
      severity: number;
      confidence: number;
      evidenceIds: string[];
    }>;
    limitations: string[];
    failedChecks: number;
  }>;
  missingOpportunityIds: string[];
};

const defaultPages = {
  quick: 1,
  standard: 3,
  deep: 8,
} as const;

function cacheKey(input: DiscoverInput): string {
  return `places:${createHash("sha256")
    .update(
      JSON.stringify({
        query: input.query,
        location: input.location,
        limit: input.limit,
      }),
    )
    .digest("hex")}`;
}

function requireProfile(
  repository: RadarRepository,
): AgencyProfile {
  const profile = repository.getAgencyProfile();
  if (!profile) {
    throw new RadarError(
      "AGENCY_PROFILE_REQUIRED",
      "Configure the agency before discovering or auditing opportunities.",
      { suggestions: ["Call agency_profile_set first"] },
    );
  }
  return profile;
}

function validateServiceIds(
  profile: AgencyProfile,
  requested?: string[],
): string[] {
  const available = new Set(profile.services.map((service) => service.id));
  const selected = requested?.length
    ? [...new Set(requested)]
    : [...available];
  const unknown = selected.filter((serviceId) => !available.has(serviceId));
  if (unknown.length) {
    throw new RadarError(
      "INVALID_INPUT",
      `Unknown service id(s): ${unknown.join(", ")}.`,
      {
        suggestions: [
          `Use one of: ${[...available].join(", ")}`,
          "Call agency_profile_get",
        ],
      },
    );
  }
  return selected;
}

function directCandidate(url: string, now: string): Candidate {
  const website = normalizeUrl(url);
  const canonicalUrl = canonicalWebsiteUrl(url);
  const hostname = new URL(website).hostname.replace(/^www\./, "");
  return {
    id: createId("candidate"),
    name: hostname,
    website: redactUrl(website),
    canonicalUrl: redactUrl(canonicalUrl),
    provider: "manual",
    query: "Direct website audit",
    discoveredAt: now,
    evidence: [
      {
        id: createId("evidence"),
        kind: "search",
        sourceUrl: redactUrl(website),
        observedAt: now,
        summary: "Website supplied directly for an audit.",
        value: true,
        status: "observed",
      },
    ],
  };
}

function nextInvestigations(report: {
  signals: OpportunityReport["signals"];
  failedChecks: OpportunityReport["failedChecks"];
}): string[] {
  const categories = new Set(report.signals.map((signal) => signal.category));
  const next: string[] = [];
  if (categories.has("performance")) {
    next.push(
      "Repeat mobile performance measurements and inspect the diagnostics behind the slow metric or resource signal.",
    );
  }
  if (categories.has("technical_seo") || categories.has("content")) {
    next.push(
      "Confirm indexation intent and review the affected templates beyond the bounded crawl.",
    );
  }
  if (categories.has("conversion")) {
    next.push(
      "Have a human verify the primary conversion path on desktop and mobile without submitting a real lead.",
    );
  }
  if (categories.has("maintenance")) {
    next.push(
      "Check whether the observed maintenance issue repeats across shared templates.",
    );
  }
  if (report.failedChecks.length) {
    next.push(
      "Retry failed checks only if access policy and site behavior permit it.",
    );
  }
  if (!next.length) {
    next.push(
      "Review additional high-value pages before concluding that no opportunity exists.",
    );
  }
  return next;
}

export class RadarService {
  private readonly logger: Logger;
  private readonly performanceProvider: PageSpeedPerformanceProvider;

  constructor(
    private readonly config: RadarConfig,
    private readonly repository: RadarRepository,
    private readonly crawler: BoundedCrawler,
    private readonly providers: Map<"manual" | "places", DiscoveryProvider>,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.logger = new Logger(config.verbose);
    this.performanceProvider = new PageSpeedPerformanceProvider(
      config.pageSpeedApiKey,
      config.requestTimeoutMs,
    );
  }

  setAgencyProfile(input: unknown): AgencyProfile {
    const parsed = agencyProfileInputSchema.parse(input);
    return this.repository.setAgencyProfile(parsed, this.now().toISOString());
  }

  getAgencyProfile(): AgencyProfile | null {
    return this.repository.getAgencyProfile();
  }

  async discover(
    input: unknown,
    signal?: AbortSignal,
  ): Promise<DiscoveryResult> {
    const started = globalThis.performance.now();
    const parsed = discoverInputSchema.parse(input);
    const profile = requireProfile(this.repository);
    validateServiceIds(profile, parsed.serviceIds);
    const provider = this.providers.get(parsed.provider);
    if (!provider) {
      throw new RadarError(
        "PROVIDER_NOT_CONFIGURED",
        `Discovery provider ${parsed.provider} is unavailable.`,
      );
    }

    const now = this.now();
    let cacheHit = false;
    let providerResult:
      | Awaited<ReturnType<DiscoveryProvider["discover"]>>
      | null = null;
    const key = parsed.provider === "places" ? cacheKey(parsed) : null;
    if (key) {
      providerResult = this.repository.getCache(key, now.toISOString());
      cacheHit = Boolean(providerResult);
    }
    providerResult ??= await provider.discover(parsed, signal);
    if (key && !cacheHit) {
      const expiresAt = new Date(
        now.getTime() + this.config.cacheTtlSeconds * 1_000,
      ).toISOString();
      this.repository.setCache(
        key,
        providerResult,
        now.toISOString(),
        expiresAt,
      );
    }
    const result = discoveryResultSchema.parse({
      searchId: createId("search"),
      query: parsed.query,
      ...(parsed.location ? { location: parsed.location } : {}),
      provider: parsed.provider,
      candidates: providerResult.candidates,
      limitations: [
        ...providerResult.limitations,
        ...(cacheHit
          ? ["Provider results came from the local cache; evidence timestamps show their age."]
          : []),
      ],
      observedAt: now.toISOString(),
    });
    const saved = this.repository.saveDiscovery(parsed, result);
    this.logger.log({
      event: "opportunity_discover",
      durationMs: Math.round(globalThis.performance.now() - started),
      provider: parsed.provider,
      cacheHit,
      resultBytes: JSON.stringify(saved).length,
    });
    return saved;
  }

  async audit(
    input: unknown,
    signal?: AbortSignal,
  ): Promise<OpportunityReport> {
    const started = globalThis.performance.now();
    const parsed: AuditInput = auditInputSchema.parse(input);
    const profile = requireProfile(this.repository);
    const serviceIds = validateServiceIds(profile, parsed.serviceIds);
    const now = this.now();
    let candidate: Candidate;
    if (parsed.candidateId) {
      const stored = this.repository.getCandidate(parsed.candidateId);
      if (!stored) {
        throw new RadarError(
          "CANDIDATE_NOT_FOUND",
          `Candidate ${parsed.candidateId} was not found.`,
          { suggestions: ["Call opportunity_discover first"] },
        );
      }
      candidate = stored;
    } else {
      const proposed = directCandidate(parsed.url!, now.toISOString());
      candidate =
        this.repository.getCandidateByCanonicalUrl(proposed.canonicalUrl) ??
        this.repository.upsertCandidate(proposed);
    }

    if (!parsed.refresh) {
      const freshAfter = new Date(
        now.getTime() - this.config.cacheTtlSeconds * 1_000,
      ).toISOString();
      const recent = this.repository.getRecentAudit(
        candidate.id,
        parsed.depth,
        serviceIds,
        freshAfter,
      );
      if (recent) {
        this.logger.log({
          event: "opportunity_audit",
          durationMs: Math.round(globalThis.performance.now() - started),
          cacheHit: true,
          pagesInspected: recent.pagesInspected.length,
        });
        return recent;
      }
    }

    const maxPages = Math.min(
      parsed.maxPages ?? defaultPages[parsed.depth],
      parsed.depth === "quick"
        ? 3
        : parsed.depth === "standard"
          ? 8
          : 20,
    );
    let crawl: CrawlResult;
    try {
      crawl = await this.crawler.crawl(candidate.website, {
        maxPages,
        maxDepth:
          parsed.depth === "quick" ? 0 : parsed.depth === "standard" ? 2 : 3,
        ...(signal ? { signal } : {}),
      });
    } catch (error) {
      if (
        error instanceof RadarError &&
        (error.code === "PRIVATE_NETWORK_BLOCKED" ||
          error.code === "INVALID_URL")
      ) {
        throw error;
      }
      const radarError =
        error instanceof RadarError
          ? error
          : new RadarError("PAGE_BLOCKED", "The website could not be crawled.");
      crawl = {
        pages: [],
        evidence: [],
        failures: [
          {
            code: radarError.code,
            message: radarError.message,
            retryable: radarError.retryable,
            url: candidate.website,
          },
        ],
        limitations: ["The crawl produced no inspectable pages."],
      };
    }

    const detection = detectSignals({
      crawl,
      profile,
      requestedServiceIds: serviceIds,
      now: now.toISOString(),
    });
    const performanceResult = crawl.pages[0]
      ? await this.performanceProvider.inspect(
          crawl.pages[0].observation.url,
          profile,
          serviceIds,
          signal,
        )
      : {
          evidence: [],
          signals: [],
          failures: [],
          limitations: ["Performance metrics require an inspectable homepage."],
        };
    const evidence = [
      ...candidate.evidence,
      ...crawl.evidence,
      ...detection.evidence,
      ...performanceResult.evidence,
    ];
    const signals = [...detection.signals, ...performanceResult.signals];
    const failedChecks = [...crawl.failures, ...performanceResult.failures];
    const score = calculateScore({
      signals,
      evidence,
      profile,
      serviceIds,
      pagesInspected: crawl.pages.length,
      failedChecks,
    });
    const report = opportunityReportSchema.parse({
      id: createId("opportunity"),
      candidate,
      agencyProfileId: profile.id,
      serviceIds,
      auditDepth: parsed.depth,
      auditedAt: now.toISOString(),
      pagesInspected: crawl.pages.map((page) => page.observation),
      evidence,
      signals,
      score,
      scoringConfig: {
        version: SCORE_VERSION,
        weights: DEFAULT_SCORE_WEIGHTS,
      },
      nextInvestigations: nextInvestigations({ signals, failedChecks }),
      limitations: [
        ...new Set([
          ...crawl.limitations,
          ...performanceResult.limitations,
          "This audit observes public website behavior only; it does not infer budget, traffic, revenue, or intent to buy.",
          "No form was submitted and no external system was changed.",
        ]),
      ],
      failedChecks,
    });
    const saved = this.repository.saveAudit(report);
    this.logger.log({
      event: "opportunity_audit",
      durationMs: Math.round(globalThis.performance.now() - started),
      cacheHit: false,
      pagesInspected: saved.pagesInspected.length,
      resultBytes: JSON.stringify(saved).length,
    });
    return saved;
  }

  compare(input: {
    opportunityIds: string[];
    serviceIds?: string[] | undefined;
  }): OpportunityComparison {
    const profile = requireProfile(this.repository);
    const validatedServiceIds = input.serviceIds
      ? validateServiceIds(profile, input.serviceIds)
      : [];
    const uniqueIds = [...new Set(input.opportunityIds)];
    const reports = this.repository.getOpportunities(uniqueIds);
    const found = new Set(reports.map((report) => report.id));
    const requested = new Set(validatedServiceIds);
    return {
      comparedAt: this.now().toISOString(),
      requestedServiceIds: [...requested],
      candidates: reports.map((report) => {
        const relevantSignals = requested.size
          ? report.signals.filter((signal) =>
              signal.serviceIds.some((serviceId) => requested.has(serviceId)),
            )
          : report.signals;
        return {
          opportunityId: report.id,
          candidateId: report.candidate.id,
          name: report.candidate.name,
          website: report.candidate.canonicalUrl,
          auditedAt: report.auditedAt,
          pagesInspected: report.pagesInspected.length,
          score: report.score,
          relevantSignalCount: relevantSignals.length,
          topSignals: relevantSignals
            .slice()
            .sort(
              (a, b) =>
                b.severity * b.confidence - a.severity * a.confidence,
            )
            .slice(0, 5)
            .map((signal) => ({
              id: signal.id,
              title: signal.title,
              category: signal.category,
              severity: signal.severity,
              confidence: signal.confidence,
              evidenceIds: signal.evidenceIds,
            })),
          limitations: report.limitations,
          failedChecks: report.failedChecks.length,
        };
      }),
      missingOpportunityIds: uniqueIds.filter((id) => !found.has(id)),
    };
  }

  history(filters: HistoryFilters): HistoryResult {
    return this.repository.searchHistory(filters);
  }

  recordOutcome(input: unknown): Outcome {
    const parsed: OutcomeInput = outcomeInputSchema.parse(input);
    return this.repository.recordOutcome(parsed, this.now().toISOString());
  }

  async export(input: {
    opportunityIds: string[];
    format: "json" | "csv";
    filename?: string | undefined;
  }): Promise<{ path: string; format: "json" | "csv"; records: number }> {
    const reports = this.repository.getOpportunities(input.opportunityIds);
    if (reports.length !== [...new Set(input.opportunityIds)].length) {
      throw new RadarError(
        "OPPORTUNITY_NOT_FOUND",
        "One or more requested opportunity ids were not found.",
        { suggestions: ["Call opportunity_search_history to find valid ids"] },
      );
    }
    return exportOpportunities({
      reports,
      format: input.format,
      exportRoot: this.config.exportRoot,
      ...(input.filename ? { filename: input.filename } : {}),
      now: this.now(),
    });
  }
}
