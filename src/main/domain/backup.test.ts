import { describe, expect, it } from "vitest";
import {
  buildBackupFilename,
  formatBackupTimestamp,
  isAutoBackupFilename,
  selectBackupsToPrune,
  shouldRunDailyBackup,
} from "./backup";

describe("domain/backup", () => {
  it("BKP-1: builds timestamped stockbill-auto filenames", () => {
    const dt = new Date(2026, 3, 5, 9, 4, 7); // 2026-04-05 09:04:07 local
    const filename = buildBackupFilename(dt);
    expect(filename).toBe("stockbill-auto-2026-04-05-090407.db");
    expect(isAutoBackupFilename(filename)).toBe(true);
    expect(formatBackupTimestamp(dt)).toBe("2026-04-05 09:04");
  });

  it("BKP-1: ignores non-matching filenames when identifying auto backups", () => {
    expect(isAutoBackupFilename("stockbill-auto-2026-04-05-090407.db")).toBe(true);
    expect(isAutoBackupFilename("manual-backup.db")).toBe(false);
    expect(isAutoBackupFilename("stockbill-auto-2026-04-05.json")).toBe(false);
    expect(isAutoBackupFilename("notes.txt")).toBe(false);
  });

  it("BKP-2: determines whether a daily backup is due", () => {
    const todayNoon = new Date(2026, 3, 5, 12, 0, 0);
    expect(shouldRunDailyBackup(null, todayNoon)).toBe(true);
    expect(shouldRunDailyBackup("", todayNoon)).toBe(true);
    expect(shouldRunDailyBackup("2026-04-04 22:15", todayNoon)).toBe(true);
    expect(shouldRunDailyBackup("2026-04-05 08:00", todayNoon)).toBe(false);
  });

  it("BKP-3: prunes oldest auto backups beyond retention while keeping newest and unrelated files", () => {
    const files = [
      "notes.txt",
      "stockbill-auto-2026-04-01-080000.db",
      "stockbill-auto-2026-04-03-080000.db",
      "stockbill-auto-2026-04-02-080000.db",
      "stockbill-auto-2026-04-04-080000.db",
      "manual.db",
    ];
    expect(selectBackupsToPrune(files, 2)).toEqual([
      "stockbill-auto-2026-04-02-080000.db",
      "stockbill-auto-2026-04-01-080000.db",
    ]);
    expect(selectBackupsToPrune(files, 10)).toEqual([]);
  });
});
