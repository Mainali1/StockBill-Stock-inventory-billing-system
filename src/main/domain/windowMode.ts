import type BetterSqlite3 from "better-sqlite3";
import type { WindowMode } from "@shared/ipc/settings";
import * as settingsRepo from "../db/repositories/settings";

export const KEY_WINDOW_MODE = "window_mode";
export const DEFAULT_WINDOW_MODE: WindowMode = "windowed";

export function parseWindowMode(raw: string | null | undefined): WindowMode {
  if (raw === "windowed" || raw === "bordered" || raw === "borderless") {
    return raw;
  }
  return DEFAULT_WINDOW_MODE;
}

export function getSavedWindowMode(db: BetterSqlite3.Database): WindowMode {
  return parseWindowMode(settingsRepo.get(db, KEY_WINDOW_MODE));
}

export function saveWindowMode(db: BetterSqlite3.Database, mode: WindowMode): WindowMode {
  const parsed = parseWindowMode(mode);
  settingsRepo.set(db, KEY_WINDOW_MODE, parsed);
  return parsed;
}
