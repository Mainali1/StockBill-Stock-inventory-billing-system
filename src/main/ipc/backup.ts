import type BetterSqlite3 from "better-sqlite3";
import { app } from "electron";
import { join } from "node:path";
import { z } from "zod";
import {
  getAutoBackupConfig,
  getAutoBackupState,
  restoreDatabaseBackup,
  runDatabaseBackup,
  saveAutoBackupConfig,
} from "../backup/service";
import { recordAuditSafe } from "../db/repositories/audit";
import { MAX_RETENTION_COUNT, MIN_RETENTION_COUNT } from "../domain/backup";
import { handle, setDatabase, type HandlerContext } from "./handle";

export const saveAutoBackupSchema = z.object({
  enabled: z.boolean(),
  directory: z.string().max(500),
  schedule: z.enum(["daily", "on_close", "both"]),
  retentionCount: z.number().int().min(MIN_RETENTION_COUNT).max(MAX_RETENTION_COUNT),
});

export const restoreAutoBackupSchema = z.object({
  filename: z.string().min(1).max(200),
});

export interface DirectoryPickResult {
  canceled: boolean;
  directory: string | null;
}

export interface BackupHandlerDeps {
  getDefaultDir?: () => string;
  pickDirectory?: () => Promise<DirectoryPickResult>;
  onRestoredDb?: (newDb: BetterSqlite3.Database) => void;
}

export function getDefaultBackupDirectory(): string {
  try {
    if (typeof app?.getPath === "function") {
      return join(app.getPath("documents"), "StockBill Backups");
    }
  } catch {
    // Fallback when running in minimal test/mock environments
  }
  return "";
}

async function defaultPickDirectory(): Promise<DirectoryPickResult> {
  const { BrowserWindow, dialog } = await import("electron");
  const focused = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  const options = {
    title: "Choose SQLite backup directory",
    properties: ["openDirectory", "createDirectory"] as Array<"openDirectory" | "createDirectory">,
  };
  const result = focused
    ? await dialog.showOpenDialog(focused, options)
    : await dialog.showOpenDialog(options);
  return {
    canceled: result.canceled,
    directory: result.filePaths[0] ?? null,
  };
}

export function buildBackupHandlers(deps: BackupHandlerDeps = {}) {
  const resolveDefaultDir = deps.getDefaultDir ?? getDefaultBackupDirectory;
  const pickDirectory = deps.pickDirectory ?? defaultPickDirectory;
  const onRestoredDb = deps.onRestoredDb ?? setDatabase;

  return {
    getAutoConfig: (_input: void, ctx: HandlerContext) => {
      return getAutoBackupState(ctx.db, resolveDefaultDir());
    },

    saveAutoConfig: (
      input: z.infer<typeof saveAutoBackupSchema>,
      ctx: HandlerContext,
    ) => {
      saveAutoBackupConfig(ctx.db, input);
      recordAuditSafe(ctx.db, ctx.session, {
        action: "BACKUP_CONFIG_SAVED",
        entityType: "backup",
        summary: `Updated backup schedule (${input.enabled ? input.schedule : "disabled"})`,
      });
      return getAutoBackupState(ctx.db, resolveDefaultDir());
    },

    chooseDirectory: async () => {
      return pickDirectory();
    },

    runNow: async (_input: void, ctx: HandlerContext) => {
      const current = getAutoBackupConfig(ctx.db, resolveDefaultDir());
      await runDatabaseBackup(ctx.db, {
        directory: current.directory,
        retentionCount: current.retentionCount,
      });
      recordAuditSafe(ctx.db, ctx.session, {
        action: "BACKUP_CREATED",
        entityType: "backup",
        summary: `Created manual SQLite backup in ${current.directory}`,
      });
      return getAutoBackupState(ctx.db, resolveDefaultDir());
    },

    restoreAuto: async (
      input: z.infer<typeof restoreAutoBackupSchema>,
      ctx: HandlerContext,
    ) => {
      const current = getAutoBackupConfig(ctx.db, resolveDefaultDir());
      const { state, activeDb } = await restoreDatabaseBackup(ctx.db, {
        directory: current.directory,
        filename: input.filename,
        onRestoredDb,
      });
      recordAuditSafe(activeDb, ctx.session, {
        action: "BACKUP_RESTORED",
        entityType: "backup",
        entityId: input.filename,
        summary: `Restored SQLite database from ${input.filename}`,
      });
      return state;
    },
  };
}

/** Registers automated SQLite backup IPC handlers. */
export function register(_db: BetterSqlite3.Database): void {
  const handlers = buildBackupHandlers();

  handle("backup:getAutoConfig", z.void(), { auth: true, roles: ["owner"] }, handlers.getAutoConfig);
  handle(
    "backup:saveAutoConfig",
    saveAutoBackupSchema,
    { auth: true, roles: ["owner"] },
    handlers.saveAutoConfig,
  );
  handle(
    "backup:chooseDirectory",
    z.void(),
    { auth: true, roles: ["owner"] },
    handlers.chooseDirectory,
  );
  handle("backup:runNow", z.void(), { auth: true, roles: ["owner"] }, handlers.runNow);
  handle(
    "backup:restoreAuto",
    restoreAutoBackupSchema,
    { auth: true, roles: ["owner"] },
    handlers.restoreAuto,
  );
}
