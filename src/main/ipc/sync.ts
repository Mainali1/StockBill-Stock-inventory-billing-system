import { z } from "zod";
import * as usersRepo from "../db/repositories/users";
import { DomainError } from "../domain/errors";
import {
  ensureSyncPairingKey,
  getSyncConfig,
  regenerateSyncPairingKey,
  saveSyncConfig,
} from "../domain/sync";
import { getSessionRole } from "../session";
import { testHostPairConnection } from "../sync/client";
import { syncManager } from "../sync/manager";
import { handle } from "./handle";

const saveConfigSchema = z.object({
  mode: z.enum(["standalone", "host", "terminal"]),
  hostPort: z.number().int().min(1024).max(65535).optional(),
  hostUrl: z.string().trim().optional(),
  pairingKey: z.string().trim().optional(),
  terminalName: z.string().trim().max(40).optional(),
});

const testConnectionSchema = z.object({
  hostUrl: z.string().trim().min(1, "Host URL is required."),
  pairingKey: z.string().trim().min(1, "Pairing key is required."),
  terminalName: z.string().trim().max(40).optional(),
});

export function register(): void {
  handle("sync:getConfig", z.void(), { auth: false }, (_input, ctx) => {
    const config = getSyncConfig(ctx.db);
    if (ctx.session === null) {
      const hasUser = usersRepo.count(ctx.db) > 0;
      if (hasUser && config.mode !== "terminal") {
        return { ...config, pairingKey: "" };
      }
      return config;
    }

    if (getSessionRole(ctx.session) !== "owner") {
      return { ...config, pairingKey: "" };
    }

    const pairingKey = ensureSyncPairingKey(ctx.db);
    return { ...config, pairingKey };
  });

  handle("sync:saveConfig", saveConfigSchema, { auth: false }, async (input, ctx) => {
    const current = getSyncConfig(ctx.db);
    if (ctx.session !== null) {
      if (getSessionRole(ctx.session) !== "owner") {
        throw new DomainError(
          "FORBIDDEN",
          "Owner permission is required to change sync configuration.",
        );
      }
    } else {
      const hasUser = usersRepo.count(ctx.db) > 0;
      if (hasUser && current.mode !== "terminal") {
        throw new DomainError(
          "UNAUTHENTICATED",
          "Sign in as Owner to change sync settings.",
        );
      }
    }

    const updated = saveSyncConfig(ctx.db, input);
    await syncManager.reconfigure(ctx.db);
    return updated;
  });

  handle("sync:regenerateKey", z.void(), { auth: true, roles: ["owner"] }, (_input, ctx) => {
    return regenerateSyncPairingKey(ctx.db);
  });

  handle("sync:testConnection", testConnectionSchema, { auth: false }, async (input) => {
    return testHostPairConnection({
      hostUrl: input.hostUrl,
      pairingKey: input.pairingKey,
      terminalName: input.terminalName ?? "Counter Terminal",
    });
  });

  handle("sync:getStatus", z.void(), { auth: false }, (_input, ctx) => {
    const isOwner = ctx.session !== null && getSessionRole(ctx.session) === "owner";
    return syncManager.getStatus(ctx.db, isOwner);
  });

  handle("sync:triggerSync", z.void(), { auth: false }, (_input, ctx) => {
    const isOwner = ctx.session !== null && getSessionRole(ctx.session) === "owner";
    return syncManager.triggerSync(ctx.db, isOwner);
  });
}
