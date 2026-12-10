import type BetterSqlite3 from "better-sqlite3";
import type { AppLanguage } from "@shared/ipc/settings";
import * as settingsRepo from "../db/repositories/settings";

export const KEY_APP_LANGUAGE = "app_language";
export const DEFAULT_APP_LANGUAGE: AppLanguage = "en";

export function parseAppLanguage(raw: string | null | undefined): AppLanguage {
  if (raw === "ne" || raw === "en") {
    return raw;
  }
  return DEFAULT_APP_LANGUAGE;
}

export function getSavedLanguage(db: BetterSqlite3.Database): AppLanguage {
  return parseAppLanguage(settingsRepo.get(db, KEY_APP_LANGUAGE));
}

export function saveLanguage(db: BetterSqlite3.Database, language: AppLanguage): AppLanguage {
  const parsed = parseAppLanguage(language);
  settingsRepo.set(db, KEY_APP_LANGUAGE, parsed);
  return parsed;
}
