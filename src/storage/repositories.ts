import type { AgencyProfile, AgencyProfileInput } from "../domain/agency.js";
import { agencyProfileSchema } from "../domain/agency.js";
import type {
  Candidate,
  DiscoverInput,
  DiscoveryResult,
} from "../domain/candidate.js";
import { candidateSchema } from "../domain/candidate.js";
import type {
  OpportunityReport,
  Outcome,
  OutcomeInput,
} from "../domain/opportunity.js";
import {
  opportunityReportSchema,
  outcomeSchema,
} from "../domain/opportunity.js";
import { RadarError } from "../shared/errors.js";
import { createId } from "../shared/id.js";
import type { RadarDatabase } from "./database.js";

type JsonRow = { document: string };
type ReportRow = { report_json: string };

function parseDocument<T>(
  raw: string,
  parser: { parse(value: unknown): T },
): T {
  return parser.parse(JSON.parse(raw));
}

export type HistoryFilters = {
  query?: string | undefined;
  provider?: "manual" | "places" | undefined;
  serviceId?: string | undefined;
  status?: Outcome["status"] | undefined;
  from?: string | undefined;
  to?: string | undefined;
  limit: number;
};

export type HistoryResult = {
  searches: Array<{
    id: string;
    query: string;
    location?: string;
    provider: string;
    createdAt: string;
  }>;
  opportunities: OpportunityReport[];
  outcomes: Outcome[];
};

export class RadarRepository {
  constructor(private readonly database: RadarDatabase) {}

  setAgencyProfile(input: AgencyProfileInput, now: string): AgencyProfile {
    const existing = this.getAgencyProfile();
    const profile = agencyProfileSchema.parse({
      ...input,
      id: createId("agency"),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    });

    return this.database.transaction(() => {
      this.database.connection
        .prepare("UPDATE agency_profiles SET is_active = 0 WHERE is_active = 1")
        .run();
      this.database.connection
        .prepare(
          `INSERT INTO agency_profiles
             (id, document, is_active, created_at, updated_at)
           VALUES (?, ?, 1, ?, ?)`,
        )
        .run(profile.id, JSON.stringify(profile), profile.createdAt, profile.updatedAt);
      const insertService = this.database.connection.prepare(
        `INSERT INTO services (id, agency_profile_id, document)
         VALUES (?, ?, ?)`,
      );
      for (const service of profile.services) {
        insertService.run(service.id, profile.id, JSON.stringify(service));
      }
      return profile;
    });
  }

  getAgencyProfile(): AgencyProfile | null {
    const row = this.database.connection
      .prepare(
        `SELECT document FROM agency_profiles
         WHERE is_active = 1 ORDER BY updated_at DESC LIMIT 1`,
      )
      .get() as JsonRow | undefined;
    return row ? parseDocument(row.document, agencyProfileSchema) : null;
  }

  saveDiscovery(
    request: DiscoverInput,
    result: DiscoveryResult,
  ): DiscoveryResult {
    return this.database.transaction(() => {
      this.database.connection
        .prepare(
          `INSERT INTO searches
             (id, query, location, provider, request_json, limitations_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          result.searchId,
          result.query,
          result.location ?? null,
          result.provider,
          JSON.stringify(request),
          JSON.stringify(result.limitations),
          result.observedAt,
        );

      const candidates = result.candidates.map((candidate) =>
        this.upsertCandidate(candidate),
      );
      const link = this.database.connection.prepare(
        `INSERT OR IGNORE INTO search_candidates (search_id, candidate_id)
         VALUES (?, ?)`,
      );
      for (const candidate of candidates) {
        link.run(result.searchId, candidate.id);
      }
      return { ...result, candidates };
    });
  }

  upsertCandidate(candidate: Candidate): Candidate {
    const existingRow = this.database.connection
      .prepare("SELECT document FROM candidates WHERE canonical_url = ?")
      .get(candidate.canonicalUrl) as JsonRow | undefined;
    const stored = existingRow
      ? candidateSchema.parse({
          ...candidate,
          id: parseDocument(existingRow.document, candidateSchema).id,
        })
      : candidate;
    this.database.connection
      .prepare(
        `INSERT INTO candidates
           (id, canonical_url, provider, provider_id, document, discovered_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(canonical_url) DO UPDATE SET
           provider = excluded.provider,
           provider_id = excluded.provider_id,
           document = excluded.document,
           updated_at = excluded.updated_at`,
      )
      .run(
        stored.id,
        stored.canonicalUrl,
        stored.provider,
        stored.providerId ?? null,
        JSON.stringify(stored),
        stored.discoveredAt,
        candidate.discoveredAt,
      );
    return stored;
  }

  getCandidate(id: string): Candidate | null {
    const row = this.database.connection
      .prepare("SELECT document FROM candidates WHERE id = ?")
      .get(id) as JsonRow | undefined;
    return row ? parseDocument(row.document, candidateSchema) : null;
  }

  getCandidateByCanonicalUrl(canonicalUrl: string): Candidate | null {
    const row = this.database.connection
      .prepare("SELECT document FROM candidates WHERE canonical_url = ?")
      .get(canonicalUrl) as JsonRow | undefined;
    return row ? parseDocument(row.document, candidateSchema) : null;
  }

  saveAudit(report: OpportunityReport): OpportunityReport {
    opportunityReportSchema.parse(report);
    this.database.transaction(() => {
      this.upsertCandidate(report.candidate);
      this.database.connection
        .prepare(
          `INSERT INTO audits
             (id, candidate_id, agency_profile_id, depth, service_ids_json,
              report_json, audited_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          report.id,
          report.candidate.id,
          report.agencyProfileId,
          report.auditDepth,
          JSON.stringify(report.serviceIds),
          JSON.stringify(report),
          report.auditedAt,
        );

      const evidenceInsert = this.database.connection.prepare(
        `INSERT INTO evidence (id, audit_id, document, observed_at)
         VALUES (?, ?, ?, ?)`,
      );
      for (const evidence of report.evidence) {
        evidenceInsert.run(
          evidence.id,
          report.id,
          JSON.stringify(evidence),
          evidence.observedAt,
        );
      }

      const signalInsert = this.database.connection.prepare(
        `INSERT INTO signals (id, audit_id, category, severity, document)
         VALUES (?, ?, ?, ?, ?)`,
      );
      for (const signal of report.signals) {
        signalInsert.run(
          signal.id,
          report.id,
          signal.category,
          signal.severity,
          JSON.stringify(signal),
        );
      }

      this.database.connection
        .prepare(
          `INSERT INTO score_snapshots
             (audit_id, score_json, config_json, created_at)
           VALUES (?, ?, ?, ?)`,
        )
        .run(
          report.id,
          JSON.stringify(report.score),
          JSON.stringify(report.scoringConfig),
          report.auditedAt,
        );
    });
    return report;
  }

  getOpportunity(id: string): OpportunityReport | null {
    const row = this.database.connection
      .prepare("SELECT report_json FROM audits WHERE id = ?")
      .get(id) as ReportRow | undefined;
    return row
      ? parseDocument(row.report_json, opportunityReportSchema)
      : null;
  }

  getOpportunities(ids: string[]): OpportunityReport[] {
    if (ids.length === 0) return [];
    const unique = [...new Set(ids)];
    const placeholders = unique.map(() => "?").join(",");
    const rows = this.database.connection
      .prepare(`SELECT report_json FROM audits WHERE id IN (${placeholders})`)
      .all(...unique) as ReportRow[];
    const reports = new Map(
      rows.map((row) => {
        const report = parseDocument(row.report_json, opportunityReportSchema);
        return [report.id, report] as const;
      }),
    );
    return unique
      .map((id) => reports.get(id))
      .filter((report): report is OpportunityReport => Boolean(report));
  }

  getRecentAudit(
    candidateId: string,
    depth: OpportunityReport["auditDepth"],
    serviceIds: string[],
    freshAfter: string,
  ): OpportunityReport | null {
    const rows = this.database.connection
      .prepare(
        `SELECT report_json FROM audits
         WHERE candidate_id = ? AND depth = ? AND audited_at >= ?
         ORDER BY audited_at DESC`,
      )
      .all(candidateId, depth, freshAfter) as ReportRow[];
    const target = [...serviceIds].sort().join(",");
    for (const row of rows) {
      const report = parseDocument(row.report_json, opportunityReportSchema);
      if ([...report.serviceIds].sort().join(",") === target) return report;
    }
    return null;
  }

  recordOutcome(input: OutcomeInput, now: string): Outcome {
    if (!this.getOpportunity(input.opportunityId)) {
      throw new RadarError(
        "OPPORTUNITY_NOT_FOUND",
        `Opportunity ${input.opportunityId} was not found.`,
        { suggestions: ["Call opportunity_search_history to find valid ids"] },
      );
    }
    const outcome = outcomeSchema.parse({
      ...input,
      id: createId("outcome"),
      recordedAt: now,
    });
    this.database.connection
      .prepare(
        `INSERT INTO outcomes
           (id, opportunity_id, status, document, recorded_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        outcome.id,
        outcome.opportunityId,
        outcome.status,
        JSON.stringify(outcome),
        outcome.recordedAt,
      );
    return outcome;
  }

  searchHistory(filters: HistoryFilters): HistoryResult {
    const searchClauses: string[] = [];
    const searchValues: Array<string | number> = [];
    if (filters.query) {
      searchClauses.push("query LIKE ?");
      searchValues.push(`%${filters.query}%`);
    }
    if (filters.provider) {
      searchClauses.push("provider = ?");
      searchValues.push(filters.provider);
    }
    if (filters.from) {
      searchClauses.push("created_at >= ?");
      searchValues.push(filters.from);
    }
    if (filters.to) {
      searchClauses.push("created_at <= ?");
      searchValues.push(filters.to);
    }
    const searchWhere = searchClauses.length
      ? `WHERE ${searchClauses.join(" AND ")}`
      : "";
    const searchRows = this.database.connection
      .prepare(
        `SELECT id, query, location, provider, created_at
         FROM searches ${searchWhere}
         ORDER BY created_at DESC LIMIT ?`,
      )
      .all(...searchValues, filters.limit) as Array<{
      id: string;
      query: string;
      location: string | null;
      provider: string;
      created_at: string;
    }>;

    const auditClauses: string[] = [];
    const auditValues: Array<string | number> = [];
    if (filters.serviceId) {
      auditClauses.push(
        "EXISTS (SELECT 1 FROM json_each(a.service_ids_json) WHERE value = ?)",
      );
      auditValues.push(filters.serviceId);
    }
    if (filters.query) {
      auditClauses.push(
        `(json_extract(a.report_json, '$.candidate.name') LIKE ?
          OR json_extract(a.report_json, '$.candidate.query') LIKE ?
          OR json_extract(a.report_json, '$.candidate.canonicalUrl') LIKE ?)`,
      );
      auditValues.push(
        `%${filters.query}%`,
        `%${filters.query}%`,
        `%${filters.query}%`,
      );
    }
    if (filters.provider) {
      auditClauses.push(
        "json_extract(a.report_json, '$.candidate.provider') = ?",
      );
      auditValues.push(filters.provider);
    }
    if (filters.from) {
      auditClauses.push("a.audited_at >= ?");
      auditValues.push(filters.from);
    }
    if (filters.to) {
      auditClauses.push("a.audited_at <= ?");
      auditValues.push(filters.to);
    }
    if (filters.status) {
      auditClauses.push(
        "EXISTS (SELECT 1 FROM outcomes o WHERE o.opportunity_id = a.id AND o.status = ?)",
      );
      auditValues.push(filters.status);
    }
    const auditWhere = auditClauses.length
      ? `WHERE ${auditClauses.join(" AND ")}`
      : "";
    const reportRows = this.database.connection
      .prepare(
        `SELECT a.report_json FROM audits a ${auditWhere}
         ORDER BY a.audited_at DESC LIMIT ?`,
      )
      .all(...auditValues, filters.limit) as ReportRow[];
    const opportunities = reportRows.map((row) =>
      parseDocument(row.report_json, opportunityReportSchema),
    );

    const opportunityIds = opportunities.map((report) => report.id);
    let outcomes: Outcome[] = [];
    if (opportunityIds.length > 0) {
      const placeholders = opportunityIds.map(() => "?").join(",");
      const outcomeRows = this.database.connection
        .prepare(
          `SELECT document FROM outcomes
           WHERE opportunity_id IN (${placeholders})
           ORDER BY recorded_at DESC`,
        )
        .all(...opportunityIds) as JsonRow[];
      outcomes = outcomeRows.map((row) =>
        parseDocument(row.document, outcomeSchema),
      );
    }

    return {
      searches: searchRows.map((row) => ({
        id: row.id,
        query: row.query,
        ...(row.location ? { location: row.location } : {}),
        provider: row.provider,
        createdAt: row.created_at,
      })),
      opportunities,
      outcomes,
    };
  }

  getCache<T>(key: string, now: string): T | null {
    const row = this.database.connection
      .prepare(
        `SELECT value_json FROM provider_cache
         WHERE cache_key = ? AND expires_at > ?`,
      )
      .get(key, now) as { value_json: string } | undefined;
    return row ? (JSON.parse(row.value_json) as T) : null;
  }

  setCache(key: string, value: unknown, now: string, expiresAt: string): void {
    this.database.connection
      .prepare(
        `INSERT INTO provider_cache
           (cache_key, value_json, expires_at, created_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(cache_key) DO UPDATE SET
           value_json = excluded.value_json,
           expires_at = excluded.expires_at,
           created_at = excluded.created_at`,
      )
      .run(key, JSON.stringify(value), expiresAt, now);
  }
}
