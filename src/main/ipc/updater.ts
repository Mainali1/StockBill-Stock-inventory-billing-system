import type BetterSqlite3 from "better-sqlite3";
import { z } from "zod";
import {
  checkForUpdates,
  downloadUpdate,
  getUpdateState,
  installUpdate,
  saveUpdaterConfig,
  type UpdaterDeps,
} from "../updater/service";
import { handle, type HandlerContext } from "./handle";

export const updaterConfigSchema = z.object({
  autoCheckOnLaunch: z.boolean(),
  repoOwner: z.string().min(1).max(100),
  repoName: z.string().min(1).max(100),
});

export function buildUpdaterHandlers(deps?: UpdaterDeps) {
  return {
    getState: (_input: void, ctx: HandlerContext) => {
      return getUpdateState(ctx.db, deps);
    },

    saveConfig: (input: z.infer<typeof updaterConfigSchema>, ctx: HandlerContext) => {
      saveUpdaterConfig(ctx.db, input);
      return getUpdateState(ctx.db, deps);
    },

    check: async (_input: void, ctx: HandlerContext) => {
      return checkForUpdates(ctx.db, deps);
    },

    download: async (_input: void, ctx: HandlerContext) => {
      return downloadUpdate(ctx.db, deps);
    },

    install: async (_input: void, ctx: HandlerContext) => {
      return installUpdate(ctx.db, deps);
    },
  };
}

/** Registers GitHub Releases updater IPC handlers. */
export function register(_db: BetterSqlite3.Database): void {
  const handlers = buildUpdaterHandlers();

  handle("updater:getState", z.void(), { auth: true }, handlers.getState);
  handle(
    "updater:saveConfig",
    updaterConfigSchema,
    { auth: true, roles: ["owner"] },
    handlers.saveConfig,
  );
  handle("updater:check", z.void(), { auth: true }, handlers.check);
  handle("updater:download", z.void(), { auth: true, roles: ["owner"] }, handlers.download);
  handle("updater:install", z.void(), { auth: true, roles: ["owner"] }, handlers.install);
}
