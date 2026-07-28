import fs from "node:fs";
import path from "node:path";

import Database from "better-sqlite3";

import { RadarError } from "../shared/errors.js";
import { runMigrations } from "./migrations.js";

export class RadarDatabase {
  readonly connection: Database.Database;

  constructor(databasePath: string) {
    try {
      if (databasePath !== ":memory:") {
        fs.mkdirSync(path.dirname(databasePath), { recursive: true });
      }
      this.connection = new Database(databasePath, {
        timeout: 5_000,
      });
      this.connection.pragma("foreign_keys = ON");
      this.connection.pragma("journal_mode = WAL");
      this.connection.pragma("synchronous = NORMAL");
      runMigrations(this.connection);
    } catch (error) {
      throw new RadarError("DATABASE_ERROR", "Could not initialize SQLite storage.", {
        cause: error,
        suggestions: [
          "Check that the database directory is writable",
          "Set RADAR_DATABASE_PATH to a writable path",
        ],
      });
    }
  }

  transaction<T>(operation: () => T): T {
    this.connection.exec("BEGIN IMMEDIATE");
    try {
      const result = operation();
      this.connection.exec("COMMIT");
      return result;
    } catch (error) {
      this.connection.exec("ROLLBACK");
      throw error;
    }
  }

  close(): void {
    if (this.connection.open) this.connection.close();
  }
}
