import type BetterSqlite3 from "better-sqlite3";
import { z } from "zod";
import { recordAuditSafe } from "../db/repositories/audit";
import { getSavedLanguage, saveLanguage } from "../domain/language";
import { handle, type HandlerContext } from "./handle";

export const setLanguageSchema = z.object({
  language: z.enum(["en", "ne"]),
});

export function buildLanguageHandlers() {
  return {
    getLanguage: (_input: void, ctx: HandlerContext) => {
      return { language: getSavedLanguage(ctx.db) };
    },

    setLanguage: (input: z.infer<typeof setLanguageSchema>, ctx: HandlerContext) => {
      const saved = saveLanguage(ctx.db, input.language);
      if (ctx.session) {
        recordAuditSafe(ctx.db, ctx.session, {
          action: "LANGUAGE_CHANGED",
          entityType: "settings",
          summary: `Changed interface language to ${saved === "ne" ? "Nepali (ne)" : "English (en)"}`,
        });
      }
      return { language: saved };
    },
  };
}

/**
 * Registers unauthenticated startup language preference handlers so Setup and Login
 * screens can pick and remember English or Nepali prior to sign-in.
 */
export function register(_db: BetterSqlite3.Database): void {
  const handlers = buildLanguageHandlers();
  handle("language:get", z.void(), { auth: false }, handlers.getLanguage);
  handle("language:set", setLanguageSchema, { auth: false }, handlers.setLanguage);
}
