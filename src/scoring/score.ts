import type { AgencyProfile } from "../domain/agency.js";
import type { Evidence } from "../domain/evidence.js";
import type {
  CheckFailure,
  OpportunityScore,
  ScoreWeights,
  Signal,
} from "../domain/opportunity.js";

export const DEFAULT_SCORE_WEIGHTS: ScoreWeights = {
  need: 0.3,
  agencyFit: 0.25,
  doability: 0.2,
  likelyImpact: 0.15,
  confidence: 0.1,
};

export const SCORE_VERSION = "deterministic-v1";

function round(value: number): number {
  return Math.round(Math.max(0, Math.min(100, value)) * 10) / 10;
}

function unique<T>(items: T[]): T[] {
  return [...new Set(items)];
}

export function validateSignalEvidence(
  signals: Signal[],
  evidence: Evidence[],
): void {
  const evidenceIds = new Set(evidence.map((item) => item.id));
  for (const signal of signals) {
    for (const evidenceId of signal.evidenceIds) {
      if (!evidenceIds.has(evidenceId)) {
        throw new Error(
          `Signal ${signal.id} refers to missing evidence ${evidenceId}`,
        );
      }
    }
  }
}

export function calculateScore(input: {
  signals: Signal[];
  evidence: Evidence[];
  profile: AgencyProfile;
  serviceIds: string[];
  pagesInspected: number;
  failedChecks: CheckFailure[];
  weights?: ScoreWeights;
}): OpportunityScore {
  validateSignalEvidence(input.signals, input.evidence);
  const weights = input.weights ?? DEFAULT_SCORE_WEIGHTS;
  const weightTotal = Object.values(weights).reduce(
    (total, weight) => total + weight,
    0,
  );
  if (Math.abs(weightTotal - 1) > 0.0001) {
    throw new Error("Score weights must sum to 1");
  }
  const signalIds = input.signals.map((signal) => signal.id);
  const severityMass = input.signals.reduce(
    (total, signal) => total + signal.severity * signal.confidence,
    0,
  );
  const independentCategories = unique(
    input.signals.map((signal) => signal.category),
  ).length;
  const need = round(
    severityMass * 5.2 + Math.max(0, independentCategories - 1) * 4,
  );

  const requested = new Set(
    input.serviceIds.length
      ? input.serviceIds
      : input.profile.services.map((service) => service.id),
  );
  const totalSeverity = input.signals.reduce(
    (total, signal) => total + signal.severity,
    0,
  );
  const matchedSeverity = input.signals.reduce(
    (total, signal) =>
      total +
      (signal.serviceIds.some((serviceId) => requested.has(serviceId))
        ? signal.severity
        : 0),
    0,
  );
  const agencyFit = round(
    totalSeverity === 0 ? 30 : (matchedSeverity / totalSeverity) * 100,
  );

  const requestedServices = input.profile.services.filter((service) =>
    requested.has(service.id),
  );
  const exclusionText = requestedServices
    .flatMap((service) => service.exclusions ?? [])
    .join(" ")
    .toLowerCase();
  const exclusionMatches = input.signals.filter((signal) =>
    [signal.title, signal.description, signal.category].some((value) =>
      exclusionText.includes(value.toLowerCase()),
    ),
  );
  const complexityPenalty = Math.min(15, Math.max(0, input.pagesInspected - 5));
  const doability = round(
    72 +
      (agencyFit >= 70 ? 12 : agencyFit >= 40 ? 4 : -12) -
      exclusionMatches.length * 18 -
      complexityPenalty,
  );

  const impactMultiplier = {
    conversion: 1.3,
    performance: 1.2,
    technical_seo: 1.2,
    content: 0.9,
    accessibility: 1.05,
    maintenance: 0.85,
  } as const;
  const impactMass = input.signals.reduce(
    (total, signal) =>
      total +
      signal.severity *
        signal.confidence *
        impactMultiplier[signal.category],
    0,
  );
  const likelyImpact = round(impactMass * 5);

  const observedRatio =
    input.evidence.length === 0
      ? 0
      : input.evidence.filter((item) => item.status === "observed").length /
        input.evidence.length;
  const meanSignalConfidence =
    input.signals.length === 0
      ? 0.5
      : input.signals.reduce(
          (total, signal) => total + signal.confidence,
          0,
        ) / input.signals.length;
  const coveragePenalty =
    input.pagesInspected === 0 ? 50 : input.pagesInspected === 1 ? 15 : 0;
  const failurePenalty = Math.min(35, input.failedChecks.length * 7);
  const confidence = round(
    (meanSignalConfidence * 0.65 + observedRatio * 0.35) * 100 -
      coveragePenalty -
      failurePenalty,
  );

  const overall = round(
    need * weights.need +
      agencyFit * weights.agencyFit +
      doability * weights.doability +
      likelyImpact * weights.likelyImpact +
      confidence * weights.confidence,
  );

  return {
    need,
    agencyFit,
    doability,
    likelyImpact,
    confidence,
    overall,
    reasons: [
      {
        dimension: "need",
        contribution: round(need * weights.need),
        explanation: `${input.signals.length} supported signal(s) across ${independentCategories} category or categories.`,
        signalIds,
      },
      {
        dimension: "agencyFit",
        contribution: round(agencyFit * weights.agencyFit),
        explanation:
          totalSeverity === 0
            ? "No observed issues were available to match against agency services."
            : `${Math.round((matchedSeverity / totalSeverity) * 100)}% of signal severity maps to requested agency services.`,
        signalIds: input.signals
          .filter((signal) =>
            signal.serviceIds.some((serviceId) => requested.has(serviceId)),
          )
          .map((signal) => signal.id),
      },
      {
        dimension: "doability",
        contribution: round(doability * weights.doability),
        explanation: `${exclusionMatches.length} declared exclusion match(es); ${input.pagesInspected} page(s) indicate bounded site complexity.`,
        signalIds: exclusionMatches.map((signal) => signal.id),
      },
      {
        dimension: "likelyImpact",
        contribution: round(likelyImpact * weights.likelyImpact),
        explanation:
          "Relative impact prioritizes conversion, performance, and search-critical signals; it does not estimate revenue.",
        signalIds,
      },
      {
        dimension: "confidence",
        contribution: round(confidence * weights.confidence),
        explanation: `${input.pagesInspected} page(s) inspected with ${input.failedChecks.length} failed check(s); uncertainty is penalized explicitly.`,
        signalIds,
      },
    ],
  };
}
