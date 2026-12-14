import Database from "better-sqlite3";
import type BetterSqlite3 from "better-sqlite3";
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import type {
  AutoBackupConfigDto,
  AutoBackupFileDto,
  AutoBackupSchedule,
  AutoBackupStateDto,
} from "@shared/ipc/settings";
import { openDatabase } from "../db/connection";
import { get as getSetting, set as setSetting } from "../db/repositories/settings";
import {
  buildBackupFilename,
  DEFAULT_RETENTION_COUNT,
  formatBackupTimestamp,
  isAutoBackupFilename,
  MAX_RETENTION_COUNT,
  MIN_RETENTION_COUNT,
  selectBackupsToPrune,
  shouldRunDailyBackup,
} from "../domain/backup";
import { DomainError } from "../domain/errors";

const KEY_ENABLED = "auto_backup_enabled";
const KEY_DIR = "auto_backup_dir";
const KEY_SCHEDULE = "auto_backup_schedule";
const KEY_RETENTION = "auto_backup_retention";
const KEY_LAST_AT = "auto_backup_last_at";
const KEY_LAST_FILE = "auto_backup_last_file";
const KEY_LAST_STATUS = "auto_backup_last_status";
const KEY_LAST_ERROR = "auto_backup_last_error";

function parseSchedule(raw: string | null): AutoBackupSchedule {
  if (raw === "daily" || raw === "on_close" || raw === "both") {
    return raw;
  }
  return "both";
}

function parseRetention(raw: string | null): number {
  const num = Number(raw);
  if (!Number.isInteger(num) || num < MIN_RETENTION_COUNT || num > MAX_RETENTION_COUNT) {
    return DEFAULT_RETENTION_COUNT;
  }
  return num;
}

export function getAutoBackupConfig(
  db: BetterSqlite3.Database,
  defaultDir = "",
): AutoBackupConfigDto {
  const enabledRaw = getSetting(db, KEY_ENABLED);
  const dirRaw = getSetting(db, KEY_DIR);
  const scheduleRaw = getSetting(db, KEY_SCHEDULE);
  const retentionRaw = getSetting(db, KEY_RETENTION);

  return {
    enabled: enabledRaw === "1",
    directory: dirRaw !== null ? dirRaw : defaultDir,
    schedule: parseSchedule(scheduleRaw),
    retentionCount: parseRetention(retentionRaw),
  };
}

export function saveAutoBackupConfig(
  db: BetterSqlite3.Database,
  input: AutoBackupConfigDto,
): AutoBackupConfigDto {
  const directory = input.directory.trim();
  const retentionCount = Math.max(
    MIN_RETENTION_COUNT,
    Math.min(MAX_RETENTION_COUNT, Math.floor(input.retentionCount)),
  );

  if (input.enabled && !directory) {
    throw new DomainError("VALIDATION", "Choose a backup directory to enable automated backups.", {
      directory: "Choose a backup directory.",
    });
  }

  setSetting(db, KEY_ENABLED, input.enabled ? "1" : "0");
  setSetting(db, KEY_DIR, directory);
  setSetting(db, KEY_SCHEDULE, input.schedule);
  setSetting(db, KEY_RETENTION, String(retentionCount));

  return {
    enabled: input.enabled,
    directory,
    schedule: input.schedule,
    retentionCount,
  };
}

export function listBackupFiles(directory: string): AutoBackupFileDto[] {
  if (!directory.trim()) return [];
  try {
    const entries = readdirSync(directory);
    const files: AutoBackupFileDto[] = [];
    for (const name of entries) {
      if (!isAutoBackupFilename(name)) continue;
      try {
        const st = statSync(join(directory, name));
        if (st.isFile()) {
          files.push({
            filename: name,
            sizeBytes: st.size,
            createdAt: formatBackupTimestamp(st.mtime),
          });
        }
      } catch {
        // Ignore unreadable entries
      }
    }
    return files.sort((a, b) => b.filename.localeCompare(a.filename));
  } catch {
    return [];
  }
}

export function getAutoBackupState(
  db: BetterSqlite3.Database,
  defaultDir = "",
): AutoBackupStateDto {
  const config = getAutoBackupConfig(db, defaultDir);
  const lastBackupAt = getSetting(db, KEY_LAST_AT);
  const lastBackupFile = getSetting(db, KEY_LAST_FILE);
  const statusRaw = getSetting(db, KEY_LAST_STATUS);
  const lastError = getSetting(db, KEY_LAST_ERROR);

  const lastStatus: AutoBackupStateDto["lastStatus"] =
    statusRaw === "OK" || statusRaw === "ERROR" ? statusRaw : "NEVER";

  return {
    config,
    lastBackupAt,
    lastBackupFile,
    lastStatus,
    lastError: lastError && lastError.length > 0 ? lastError : null,
    files: listBackupFiles(config.directory),
  };
}

export async function runDatabaseBackup(
  db: BetterSqlite3.Database,
  options: { directory?: string; retentionCount?: number; now?: Date } = {},
): Promise<AutoBackupStateDto> {
  const currentConfig = getAutoBackupConfig(db);
  const directory = (options.directory ?? currentConfig.directory).trim();
  const retentionCount = options.retentionCount ?? currentConfig.retentionCount;
  const now = options.now ?? new Date();

  if (!directory) {
    throw new DomainError("RULE", "Choose a backup directory before running a backup.");
  }

  const filename = buildBackupFilename(now);
  const destination = join(directory, filename);

  try {
    mkdirSync(directory, { recursive: true });
    try {
      db.pragma("wal_checkpoint(TRUNCATE)");
    } catch {
      // Ignore if WAL is not enabled or mock DB does not implement pragma
    }
    await db.backup(destination);

    const isRealDb = typeof db.name === "string" && db.name.length > 0 && db.name !== ":memory:";
    if (isRealDb) {
      let verifyProbe: BetterSqlite3.Database | null = null;
      try {
        verifyProbe = new Database(destination, { readonly: true });
        const check = verifyProbe.pragma("integrity_check", { simple: true }) as string;
        if (check !== "ok") {
          throw new DomainError("RULE", "Created backup failed SQLite integrity verification.");
        }
      } finally {
        try {
          verifyProbe?.close();
        } catch {
          // Ignore probe close error
        }
      }
    }

    // Prune older automated backups beyond retentionCount
    const existing = readdirSync(directory);
    const toRemove = selectBackupsToPrune(existing, retentionCount);
    for (const oldFile of toRemove) {
      try {
        unlinkSync(join(directory, oldFile));
      } catch {
        // Best-effort pruning
      }
    }

    const timestamp = formatBackupTimestamp(now);
    setSetting(db, KEY_LAST_AT, timestamp);
    setSetting(db, KEY_LAST_FILE, filename);
    setSetting(db, KEY_LAST_STATUS, "OK");
    setSetting(db, KEY_LAST_ERROR, "");
  } catch (err) {
    if (existsSync(destination)) {
      try {
        unlinkSync(destination);
      } catch {
        // Best-effort cleanup of failed backup file
      }
    }
    const message = err instanceof Error ? err.message : "Database backup failed.";
    setSetting(db, KEY_LAST_STATUS, "ERROR");
    setSetting(db, KEY_LAST_ERROR, message);
    throw err;
  }

  return getAutoBackupState(db);
}

/**
 * Runs a backup if enabled and scheduled for daily execution and today's backup hasn't run yet.
 */
export async function runDailyBackupIfDue(
  db: BetterSqlite3.Database,
  defaultDir = "",
  now: Date = new Date(),
): Promise<boolean> {
  const state = getAutoBackupState(db, defaultDir);
  if (!state.config.enabled) return false;
  if (state.config.schedule !== "daily" && state.config.schedule !== "both") return false;
  if (!state.config.directory) return false;
  if (!shouldRunDailyBackup(state.lastBackupAt, now)) return false;

  await runDatabaseBackup(db, {
    directory: state.config.directory,
    retentionCount: state.config.retentionCount,
    now,
  });
  return true;
}

/**
 * Starts a periodic background timer (every 15 minutes + initial check) to ensure
 * daily SQLite backups run automatically even if the app stays open across midnight.
 */
export function startDailyBackupScheduler(
  db: BetterSqlite3.Database,
  defaultDir = "",
): () => void {
  const runSafe = () => {
    void runDailyBackupIfDue(db, defaultDir).catch((err) => {
      console.error("Automated daily backup failed:", err);
    });
  };

  const initialTimer = setTimeout(runSafe, 5_000);
  if (typeof initialTimer.unref === "function") initialTimer.unref();

  const interval = setInterval(runSafe, 15 * 60 * 1000);
  if (typeof interval.unref === "function") interval.unref();

  return () => {
    clearTimeout(initialTimer);
    clearInterval(interval);
  };
}

function cleanupWalSidecars(dbPath: string): void {
  for (const suffix of ["-wal", "-shm"]) {
    const sidecar = `${dbPath}${suffix}`;
    if (existsSync(sidecar)) {
      try {
        unlinkSync(sidecar);
      } catch {
        // Ignore stale WAL sidecar cleanup error
      }
    }
  }
}

export async function restoreDatabaseBackup(
  db: BetterSqlite3.Database,
  options: {
    directory?: string;
    filename: string;
    now?: Date;
    onRestoredDb?: (newDb: BetterSqlite3.Database) => void;
  },
): Promise<{ state: AutoBackupStateDto; activeDb: BetterSqlite3.Database }> {
  const currentConfig = getAutoBackupConfig(db);
  const directory = (options.directory ?? currentConfig.directory).trim();
  const filename = options.filename.trim();
  const now = options.now ?? new Date();

  if (!isAutoBackupFilename(filename)) {
    throw new DomainError("VALIDATION", "Invalid automated backup filename.");
  }
  if (!directory) {
    throw new DomainError("RULE", "Choose a backup directory before restoring a backup.");
  }

  const sourcePath = join(directory, filename);
  if (!existsSync(sourcePath)) {
    throw new DomainError("NOT_FOUND", "Backup file was not found in the backup directory.");
  }

  // Verify snapshot integrity and ensure core tables exist before altering active DB
  let probe: BetterSqlite3.Database | null = null;
  try {
    probe = new Database(sourcePath, { readonly: true });
    const integrity = probe.pragma("integrity_check", { simple: true }) as string;
    if (integrity !== "ok") {
      throw new DomainError("RULE", "Backup integrity check failed. Restore aborted.");
    }
    const usersTable = probe
      .prepare<[], { name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'users'",
      )
      .get();
    if (!usersTable) {
      throw new DomainError("RULE", "Selected file is not a valid StockBill database.");
    }
  } catch (err) {
    if (err instanceof DomainError) throw err;
    throw new DomainError("RULE", "Selected backup file could not be verified.");
  } finally {
    try {
      probe?.close();
    } catch {
      // Ignore probe close failure
    }
  }

  const dbPath = db.name;
  if (!dbPath || dbPath === ":memory:") {
    throw new DomainError("RULE", "Live restore requires a file-backed SQLite database.");
  }

  // Save a pre-restore safety snapshot before overwriting the active database
  const safetyDate = new Date(now.getTime() + 1000);
  try {
    const safetyFilename = buildBackupFilename(safetyDate);
    if (safetyFilename !== filename) {
      mkdirSync(directory, { recursive: true });
      await db.backup(join(directory, safetyFilename));
    }
  } catch {
    // Proceed even if pre-restore safety snapshot cannot be created
  }

  try {
    db.pragma("wal_checkpoint(TRUNCATE)");
  } catch {
    // Ignore if WAL is not enabled
  }
  db.close();

  const rollbackPath = `${dbPath}.rollback.tmp`;
  let hasRollback = false;
  try {
    copyFileSync(dbPath, rollbackPath);
    hasRollback = true;
  } catch {
    hasRollback = false;
  }

  try {
    copyFileSync(sourcePath, dbPath);
    cleanupWalSidecars(dbPath);
    const reopened = openDatabase(dbPath);
    if (hasRollback && existsSync(rollbackPath)) {
      try {
        unlinkSync(rollbackPath);
      } catch {
        // Best-effort rollback cleanup
      }
    }
    options.onRestoredDb?.(reopened);

    return {
      state: getAutoBackupState(reopened, directory),
      activeDb: reopened,
    };
  } catch (err) {
    if (hasRollback && existsSync(rollbackPath)) {
      try {
        copyFileSync(rollbackPath, dbPath);
        cleanupWalSidecars(dbPath);
        const recovered = openDatabase(dbPath);
        options.onRestoredDb?.(recovered);
        unlinkSync(rollbackPath);
      } catch {
        // Emergency recovery failed; surface clean restore error
      }
    }
    if (err instanceof DomainError) throw err;
    throw new DomainError("RULE", "Could not open restored database; previous database kept.");
  }
}
