import type BetterSqlite3 from "better-sqlite3";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  restoreDatabaseBackup,
  runDailyBackupIfDue,
  runDatabaseBackup,
} from "../backup/service";
import { openDatabase } from "../db/connection";
import type { Session } from "../session";

vi.mock("electron", () => ({
  app: { getVersion: () => "0.0.0" },
  ipcMain: { handle: vi.fn() },
}));

import { buildBackupHandlers, restoreAutoBackupSchema, saveAutoBackupSchema } from "./backup";
import { createHandler } from "./handle";

function createFakeSettingsDb(store: Map<string, string>): BetterSqlite3.Database {
  return {
    prepare: vi.fn((sql: string) => ({
      get: vi.fn((key: string) => {
        if (sql.includes("FROM settings")) {
          const val = store.get(key);
          return val !== undefined ? { value: val } : undefined;
        }
        return undefined;
      }),
      run: vi.fn((key: string, value: string) => {
        if (sql.includes("INTO settings")) {
          store.set(key, value);
        }
        return { changes: 1, lastInsertRowid: 1 };
      }),
    })),
    backup: vi.fn(async (destination: string) => {
      writeFileSync(destination, Buffer.from("SQLite format 3\0test-snapshot"));
      return { totalPages: 1, remainingPages: 0 };
    }),
  } as unknown as BetterSqlite3.Database;
}

const session: Session = { userId: 1, username: "owner", role: "owner" };

describe("ipc/backup and service", () => {
  const tempDirs: string[] = [];
  const openDbs: BetterSqlite3.Database[] = [];

  afterEach(() => {
    while (openDbs.length > 0) {
      const handle = openDbs.pop();
      try {
        if (handle && handle.open) handle.close();
      } catch {
        // Ignore close cleanup errors
      }
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir && existsSync(dir)) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  function makeTempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "stockbill-bkp-"));
    tempDirs.push(dir);
    return dir;
  }

  it("BKP-4: rejects unauthenticated calls to backup handlers", async () => {
    const store = new Map<string, string>();
    const db = createFakeSettingsDb(store);
    const handlers = buildBackupHandlers({ getDefaultDir: () => "/tmp/stockbill-default" });

    const getFn = createHandler(z.void(), { auth: true }, handlers.getAutoConfig);
    const saveFn = createHandler(saveAutoBackupSchema, { auth: true }, handlers.saveAutoConfig);
    const runFn = createHandler(z.void(), { auth: true }, handlers.runNow);

    const res1 = await getFn(undefined, { db, session: null });
    const res2 = await saveFn(
      { enabled: true, directory: "/tmp/x", schedule: "daily", retentionCount: 7 },
      { db, session: null },
    );
    const res3 = await runFn(undefined, { db, session: null });

    expect(res1).toEqual({
      ok: false,
      error: { code: "UNAUTHENTICATED", message: "Please sign in." },
    });
    expect(res2.ok).toBe(false);
    expect(res3.ok).toBe(false);
  });

  it("BKP-5: validates config and persists automated backup settings", async () => {
    const dir = makeTempDir();
    const store = new Map<string, string>();
    const db = createFakeSettingsDb(store);
    const handlers = buildBackupHandlers({
      getDefaultDir: () => dir,
      pickDirectory: async () => ({ canceled: false, directory: dir }),
    });

    const saveFn = createHandler(saveAutoBackupSchema, { auth: true }, handlers.saveAutoConfig);
    const chooseFn = createHandler(z.void(), { auth: true }, handlers.chooseDirectory);

    const badSave = await saveFn(
      { enabled: true, directory: "   ", schedule: "both", retentionCount: 14 },
      { db, session },
    );
    expect(badSave.ok).toBe(false);
    if (!badSave.ok) {
      expect(badSave.error.code).toBe("VALIDATION");
    }

    const picked = await chooseFn(undefined, { db, session });
    expect(picked).toEqual({ ok: true, data: { canceled: false, directory: dir } });

    const saved = await saveFn(
      { enabled: true, directory: dir, schedule: "on_close", retentionCount: 5 },
      { db, session },
    );
    expect(saved.ok).toBe(true);
    if (saved.ok) {
      expect(saved.data.config).toEqual({
        enabled: true,
        directory: dir,
        schedule: "on_close",
        retentionCount: 5,
      });
    }
  });

  it("BKP-6: creates SQLite backups, prunes beyond retention, and enforces daily schedule", async () => {
    const dir = makeTempDir();
    // Pre-populate two older backup files and one unrelated file
    writeFileSync(join(dir, "stockbill-auto-2026-01-01-080000.db"), "old1");
    writeFileSync(join(dir, "stockbill-auto-2026-01-02-080000.db"), "old2");
    writeFileSync(join(dir, "keep-me.txt"), "important");

    const store = new Map<string, string>();
    const db = createFakeSettingsDb(store);
    const handlers = buildBackupHandlers({ getDefaultDir: () => dir });
    const saveFn = createHandler(saveAutoBackupSchema, { auth: true }, handlers.saveAutoConfig);

    await saveFn(
      { enabled: true, directory: dir, schedule: "daily", retentionCount: 2 },
      { db, session },
    );

    const ran = await runDailyBackupIfDue(db, dir, new Date(2026, 3, 5, 10, 0, 0));
    expect(ran).toBe(true);

    // Same day should skip
    const ranAgain = await runDailyBackupIfDue(db, dir, new Date(2026, 3, 5, 18, 0, 0));
    expect(ranAgain).toBe(false);

    // Next day should run
    const ranNextDay = await runDailyBackupIfDue(db, dir, new Date(2026, 3, 6, 9, 0, 0));
    expect(ranNextDay).toBe(true);

    const remaining = readdirSync(dir).sort();
    expect(remaining).toEqual([
      "keep-me.txt",
      "stockbill-auto-2026-04-05-100000.db",
      "stockbill-auto-2026-04-06-090000.db",
    ]);

    const manual = await runDatabaseBackup(db, {
      directory: dir,
      retentionCount: 2,
      now: new Date(2026, 3, 6, 15, 30, 0),
    });
    expect(manual.lastStatus).toBe("OK");
    expect(manual.lastBackupFile).toBe("stockbill-auto-2026-04-06-153000.db");
    expect(manual.files.map((f) => f.filename)).toEqual([
      "stockbill-auto-2026-04-06-153000.db",
      "stockbill-auto-2026-04-06-090000.db",
    ]);
  });

  it("BKP-8: verifies snapshot integrity, blocks path traversal, saves safety snapshot, and restores SQLite file", async () => {
    const dbDir = makeTempDir();
    const backupDir = makeTempDir();
    const dbPath = join(dbDir, "live.db");
    const db = openDatabase(dbPath);
    openDbs.push(db);

    db.prepare(
      "INSERT INTO suppliers (id, name) VALUES (1, 'Restored Supplier')",
    ).run();

    const snapTime = new Date(2026, 5, 1, 9, 0, 0);
    const snapState = await runDatabaseBackup(db, {
      directory: backupDir,
      retentionCount: 5,
      now: snapTime,
    });
    const backupFile = snapState.lastBackupFile!;
    expect(backupFile).toBe("stockbill-auto-2026-06-01-090000.db");

    // Mutate live database after snapshot
    db.prepare("DELETE FROM suppliers WHERE id = 1").run();
    expect(
      (db.prepare("SELECT COUNT(*) AS cnt FROM suppliers").get() as { cnt: number }).cnt,
    ).toBe(0);

    // Reject path traversal
    await expect(
      restoreDatabaseBackup(db, {
        directory: backupDir,
        filename: "../evil.db",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });

    // Reject corrupted non-SQLite snapshot
    const corruptName = "stockbill-auto-2026-06-01-080000.db";
    writeFileSync(join(backupDir, corruptName), "not a real sqlite file");
    await expect(
      restoreDatabaseBackup(db, {
        directory: backupDir,
        filename: corruptName,
      }),
    ).rejects.toMatchObject({ code: "RULE" });

    // Restore via handler (reopens live DB handle and writes audit log)
    let reopenedHandle: BetterSqlite3.Database | null = null;
    const handlers = buildBackupHandlers({
      getDefaultDir: () => backupDir,
      onRestoredDb: (next) => {
        reopenedHandle = next;
        openDbs.push(next);
      },
    });
    const restoreFn = createHandler(
      restoreAutoBackupSchema,
      { auth: true, roles: ["owner"] },
      handlers.restoreAuto,
    );

    const res = await restoreFn({ filename: backupFile }, { db, session });
    expect(res.ok).toBe(true);
    expect(reopenedHandle).not.toBeNull();

    const restoredSupplier = reopenedHandle!
      .prepare<[], { name: string }>("SELECT name FROM suppliers WHERE id = 1")
      .get();
    expect(restoredSupplier?.name).toBe("Restored Supplier");

    // Audit log recorded BACKUP_RESTORED on the restored database
    const audit = reopenedHandle!
      .prepare<[], { action: string }>("SELECT action FROM audit_logs ORDER BY id DESC LIMIT 1")
      .get();
    expect(audit?.action).toBe("BACKUP_RESTORED");

    // Pre-restore safety snapshot created in backupDir
    const backupFiles = readdirSync(backupDir);
    expect(backupFiles.filter((f) => f.startsWith("stockbill-auto-")).length).toBeGreaterThanOrEqual(
      3,
    );
  });
});

