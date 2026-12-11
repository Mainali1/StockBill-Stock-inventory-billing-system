import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { hostname, networkInterfaces } from "node:os";
import type BetterSqlite3 from "better-sqlite3";
import type {
  SaveSyncConfigInput,
  SyncConfigDto,
  SyncMode,
} from "@shared/ipc/sync";
import * as settingsRepo from "../db/repositories/settings";
import { DomainError } from "./errors";

export const DEFAULT_SYNC_PORT = 38450;

const KEY_MODE = "sync_mode";
const KEY_PORT = "sync_port";
const KEY_PAIRING = "sync_pairing_key";
const KEY_HOST_URL = "sync_host_url";
const KEY_TERMINAL_NAME = "sync_terminal_name";

export function generatePairingKey(): string {
  const bytes = randomBytes(6).toString("hex").toUpperCase();
  return `SB-${bytes.slice(0, 4)}-${bytes.slice(4, 8)}-${bytes.slice(8, 12)}`;
}

export function verifyPairingKey(supplied: string, expected: string): boolean {
  const cleanSupplied = supplied.trim().toUpperCase();
  const cleanExpected = expected.trim().toUpperCase();
  if (!cleanExpected || !cleanSupplied) {
    return false;
  }
  const left = createHash("sha256").update(cleanSupplied).digest();
  const right = createHash("sha256").update(cleanExpected).digest();
  return timingSafeEqual(left, right);
}

export function normalizeSyncMode(raw: string | null): SyncMode {
  if (raw === "host" || raw === "terminal" || raw === "standalone") {
    return raw;
  }
  return "standalone";
}

export function normalizeSyncPort(raw: string | number | null | undefined): number {
  const num = typeof raw === "number" ? raw : Number.parseInt(String(raw ?? ""), 10);
  if (Number.isInteger(num) && num >= 1024 && num <= 65535) {
    return num;
  }
  return DEFAULT_SYNC_PORT;
}

export function normalizeHostUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    return "";
  }
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new DomainError("VALIDATION", "Enter a valid Host URL (for example http://192.168.1.10:38450).", {
      hostUrl: "Invalid Host URL format.",
    });
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new DomainError("VALIDATION", "Host URL must use http:// or https://.", {
      hostUrl: "Unsupported protocol.",
    });
  }
  if (!parsed.hostname) {
    throw new DomainError("VALIDATION", "Enter a valid host address.", {
      hostUrl: "Missing host address.",
    });
  }
  if (!parsed.port) {
    parsed.port = String(DEFAULT_SYNC_PORT);
  }
  return parsed.origin;
}

export function getDefaultTerminalName(): string {
  const host = hostname().trim();
  return host ? host.slice(0, 40) : "Counter Terminal";
}

export function getSyncModeReadOnly(db: BetterSqlite3.Database): SyncMode {
  return normalizeSyncMode(settingsRepo.get(db, KEY_MODE));
}

export function getSyncConfig(db: BetterSqlite3.Database): SyncConfigDto {
  const mode = normalizeSyncMode(settingsRepo.get(db, KEY_MODE));
  const hostPort = normalizeSyncPort(settingsRepo.get(db, KEY_PORT));
  const pairingKey = settingsRepo.get(db, KEY_PAIRING) ?? "";
  const hostUrl = settingsRepo.get(db, KEY_HOST_URL) ?? "";
  const terminalName =
    settingsRepo.get(db, KEY_TERMINAL_NAME)?.trim() || getDefaultTerminalName();
  return {
    mode,
    hostPort,
    pairingKey,
    hostUrl,
    terminalName,
  };
}

export function ensureSyncPairingKey(db: BetterSqlite3.Database): string {
  const existing = settingsRepo.get(db, KEY_PAIRING)?.trim();
  if (existing) {
    return existing;
  }
  const created = generatePairingKey();
  settingsRepo.set(db, KEY_PAIRING, created);
  return created;
}

export function saveSyncConfig(
  db: BetterSqlite3.Database,
  input: SaveSyncConfigInput,
): SyncConfigDto {
  const prev = getSyncConfig(db);
  const mode = input.mode;
  const hostPort =
    input.hostPort !== undefined ? normalizeSyncPort(input.hostPort) : prev.hostPort;
  const terminalName =
    input.terminalName !== undefined
      ? input.terminalName.trim() || getDefaultTerminalName()
      : prev.terminalName;

  let hostUrl = prev.hostUrl;
  if (input.hostUrl !== undefined) {
    hostUrl = input.hostUrl.trim() ? normalizeHostUrl(input.hostUrl) : "";
  }

  let pairingKey = prev.pairingKey;
  if (mode === "terminal" && input.pairingKey !== undefined) {
    pairingKey = input.pairingKey.trim().toUpperCase();
  }
  if (mode === "host" && !pairingKey) {
    pairingKey = generatePairingKey();
  }

  if (mode === "terminal") {
    if (!hostUrl) {
      throw new DomainError("VALIDATION", "Host URL is required to connect as a terminal.", {
        hostUrl: "Host URL is required.",
      });
    }
    if (!pairingKey) {
      throw new DomainError("VALIDATION", "Pairing key is required to connect as a terminal.", {
        pairingKey: "Pairing key is required.",
      });
    }
  }

  db.transaction(() => {
    settingsRepo.set(db, KEY_MODE, mode);
    settingsRepo.set(db, KEY_PORT, String(hostPort));
    settingsRepo.set(db, KEY_HOST_URL, hostUrl);
    settingsRepo.set(db, KEY_TERMINAL_NAME, terminalName);
    if (pairingKey) {
      settingsRepo.set(db, KEY_PAIRING, pairingKey);
    }
  })();

  return getSyncConfig(db);
}

export function savePairingKeyValue(db: BetterSqlite3.Database, key: string): void {
  settingsRepo.set(db, KEY_PAIRING, key.trim());
}

export function regenerateSyncPairingKey(db: BetterSqlite3.Database): SyncConfigDto {
  const next = generatePairingKey();
  settingsRepo.set(db, KEY_PAIRING, next);
  return getSyncConfig(db);
}

export function getLanUrls(port: number): string[] {
  const urls: string[] = [];
  const interfaces = networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    if (!entries) {
      continue;
    }
    for (const entry of entries) {
      if (entry.family === "IPv4" && !entry.internal && entry.address) {
        urls.push(`http://${entry.address}:${port}`);
      }
    }
  }
  urls.sort();
  const localhostUrl = `http://127.0.0.1:${port}`;
  if (!urls.includes(localhostUrl)) {
    urls.push(localhostUrl);
  }
  return urls;
}
