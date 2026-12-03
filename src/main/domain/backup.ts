import { todayDb } from "./dates";

export const BACKUP_FILENAME_PREFIX = "stockbill-auto-";
export const BACKUP_FILENAME_SUFFIX = ".db";
export const DEFAULT_RETENTION_COUNT = 14;
export const MIN_RETENTION_COUNT = 1;
export const MAX_RETENTION_COUNT = 90;

const AUTO_BACKUP_FILE_RE = /^stockbill-auto-\d{4}-\d{2}-\d{2}-\d{6}\.db$/;

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** Builds a timestamped SQLite backup filename: stockbill-auto-YYYY-MM-DD-HHMMSS.db */
export function buildBackupFilename(now: Date = new Date()): string {
  const datePart = todayDb(now);
  const hh = pad2(now.getHours());
  const mm = pad2(now.getMinutes());
  const ss = pad2(now.getSeconds());
  return `${BACKUP_FILENAME_PREFIX}${datePart}-${hh}${mm}${ss}${BACKUP_FILENAME_SUFFIX}`;
}

/** Formats local timestamp as YYYY-MM-DD HH:MM. */
export function formatBackupTimestamp(now: Date = new Date()): string {
  return `${todayDb(now)} ${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
}

/** Checks whether a filename matches the automated SQLite backup naming convention. */
export function isAutoBackupFilename(name: string): boolean {
  return AUTO_BACKUP_FILE_RE.test(name);
}

/**
 * Returns true when a daily backup has not yet been taken today
 * (or when no backup has ever run).
 */
export function shouldRunDailyBackup(lastBackupAt: string | null, now: Date = new Date()): boolean {
  if (!lastBackupAt || lastBackupAt.trim().length < 10) {
    return true;
  }
  const lastDate = lastBackupAt.slice(0, 10);
  const today = todayDb(now);
  return lastDate < today;
}

/**
 * Given all filenames in a backup directory, returns the automated backup filenames
 * that exceed `retentionCount`, keeping the newest copies intact.
 */
export function selectBackupsToPrune(filenames: readonly string[], retentionCount: number): string[] {
  const keep = Math.max(MIN_RETENTION_COUNT, Math.floor(retentionCount));
  const autoFiles = filenames.filter(isAutoBackupFilename).sort((a, b) => b.localeCompare(a));
  return autoFiles.slice(keep);
}
