import { copyFileSync, existsSync, statSync } from "node:fs";
import Database from "better-sqlite3";
import type BetterSqlite3 from "better-sqlite3";
import { applyMigrations, hasPendingMigrations, type MigrationFiles } from "./migrate";

function formatPreMigrationStamp(now: Date): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  const ss = String(now.getSeconds()).padStart(2, "0");
  return `${y}${m}${d}-${hh}${mm}${ss}`;
}

/**
 * Opens a SQLite database at the given path, applies pragmas, creates a
 * timestamped pre-migration backup when upgrading an existing file-backed DB,
 * and runs the provided migrations. Skip WAL for in-memory databases.
 */
export function openDatabaseWith(path: string, files: MigrationFiles): BetterSqlite3.Database {
  const isMemory = path === ":memory:";
  const hadNonEmptyFile = !isMemory && existsSync(path) && statSync(path).size > 0;

  const db = new Database(path);

  db.pragma("foreign_keys = ON");
  if (!isMemory) {
    db.pragma("busy_timeout = 5000");
    db.pragma("journal_mode = WAL");
  }

  if (hadNonEmptyFile && hasPendingMigrations(db, files)) {
    try {
      db.pragma("wal_checkpoint(TRUNCATE)");
    } catch {
      // Ignore checkpoint errors before pre-migration backup
    }
    const backupPath = `${path}.pre-migration-${formatPreMigrationStamp(new Date())}.db`;
    copyFileSync(path, backupPath);
  }

  applyMigrations(db, files);

  return db;
}
