import type Database from "better-sqlite3";

const migrations = [
  `
    CREATE TABLE IF NOT EXISTS agency_profiles (
      id TEXT PRIMARY KEY,
      document TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    ) STRICT;

    CREATE TABLE IF NOT EXISTS services (
      id TEXT NOT NULL,
      agency_profile_id TEXT NOT NULL,
      document TEXT NOT NULL,
      PRIMARY KEY (id, agency_profile_id),
      FOREIGN KEY (agency_profile_id) REFERENCES agency_profiles(id) ON DELETE CASCADE
    ) STRICT;

    CREATE TABLE IF NOT EXISTS searches (
      id TEXT PRIMARY KEY,
      query TEXT NOT NULL,
      location TEXT,
      provider TEXT NOT NULL,
      request_json TEXT NOT NULL,
      limitations_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    ) STRICT;

    CREATE TABLE IF NOT EXISTS candidates (
      id TEXT PRIMARY KEY,
      canonical_url TEXT NOT NULL UNIQUE,
      provider TEXT NOT NULL,
      provider_id TEXT,
      document TEXT NOT NULL,
      discovered_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    ) STRICT;

    CREATE TABLE IF NOT EXISTS search_candidates (
      search_id TEXT NOT NULL,
      candidate_id TEXT NOT NULL,
      PRIMARY KEY (search_id, candidate_id),
      FOREIGN KEY (search_id) REFERENCES searches(id) ON DELETE CASCADE,
      FOREIGN KEY (candidate_id) REFERENCES candidates(id) ON DELETE CASCADE
    ) STRICT;

    CREATE TABLE IF NOT EXISTS audits (
      id TEXT PRIMARY KEY,
      candidate_id TEXT NOT NULL,
      agency_profile_id TEXT NOT NULL,
      depth TEXT NOT NULL,
      service_ids_json TEXT NOT NULL,
      report_json TEXT NOT NULL,
      audited_at TEXT NOT NULL,
      FOREIGN KEY (candidate_id) REFERENCES candidates(id),
      FOREIGN KEY (agency_profile_id) REFERENCES agency_profiles(id)
    ) STRICT;

    CREATE INDEX IF NOT EXISTS audits_candidate_time
      ON audits(candidate_id, audited_at DESC);

    CREATE TABLE IF NOT EXISTS evidence (
      id TEXT PRIMARY KEY,
      audit_id TEXT NOT NULL,
      document TEXT NOT NULL,
      observed_at TEXT NOT NULL,
      FOREIGN KEY (audit_id) REFERENCES audits(id) ON DELETE CASCADE
    ) STRICT;

    CREATE TABLE IF NOT EXISTS signals (
      id TEXT PRIMARY KEY,
      audit_id TEXT NOT NULL,
      category TEXT NOT NULL,
      severity INTEGER NOT NULL,
      document TEXT NOT NULL,
      FOREIGN KEY (audit_id) REFERENCES audits(id) ON DELETE CASCADE
    ) STRICT;

    CREATE TABLE IF NOT EXISTS score_snapshots (
      audit_id TEXT PRIMARY KEY,
      score_json TEXT NOT NULL,
      config_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (audit_id) REFERENCES audits(id) ON DELETE CASCADE
    ) STRICT;

    CREATE TABLE IF NOT EXISTS outcomes (
      id TEXT PRIMARY KEY,
      opportunity_id TEXT NOT NULL,
      status TEXT NOT NULL,
      document TEXT NOT NULL,
      recorded_at TEXT NOT NULL,
      FOREIGN KEY (opportunity_id) REFERENCES audits(id) ON DELETE CASCADE
    ) STRICT;

    CREATE INDEX IF NOT EXISTS outcomes_opportunity_time
      ON outcomes(opportunity_id, recorded_at DESC);

    CREATE TABLE IF NOT EXISTS provider_cache (
      cache_key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    ) STRICT;
  `,
  `
    ALTER TABLE evidence RENAME TO evidence_v1;

    CREATE TABLE evidence (
      id TEXT NOT NULL,
      audit_id TEXT NOT NULL,
      document TEXT NOT NULL,
      observed_at TEXT NOT NULL,
      PRIMARY KEY (id, audit_id),
      FOREIGN KEY (audit_id) REFERENCES audits(id) ON DELETE CASCADE
    ) STRICT;

    INSERT INTO evidence (id, audit_id, document, observed_at)
      SELECT id, audit_id, document, observed_at FROM evidence_v1;

    DROP TABLE evidence_v1;
  `,
] as const;

export function runMigrations(database: Database.Database): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    ) STRICT;
  `);

  const appliedRows = database
    .prepare("SELECT version FROM schema_migrations ORDER BY version")
    .all() as Array<{ version: number }>;
  const applied = new Set(appliedRows.map((row) => Number(row.version)));

  migrations.forEach((migration, index) => {
    const version = index + 1;
    if (applied.has(version)) return;
    database.exec("BEGIN IMMEDIATE");
    try {
      database.exec(migration);
      database
        .prepare(
          "INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)",
        )
        .run(version, new Date().toISOString());
      database.exec("COMMIT");
    } catch (error) {
      database.exec("ROLLBACK");
      throw error;
    }
  });
}
