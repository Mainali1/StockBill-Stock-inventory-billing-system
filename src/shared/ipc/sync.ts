import type { UserRole } from "./auth";

export type SyncMode = "standalone" | "host" | "terminal";

export type SyncConnectionState =
  | "STANDALONE"
  | "HOST_RUNNING"
  | "HOST_ERROR"
  | "CONNECTED"
  | "RECONNECTING"
  | "OFFLINE";

export type SyncDomain =
  | "inventory"
  | "sales"
  | "suppliers"
  | "customers"
  | "settings"
  | "staff"
  | "expenses"
  | "shifts"
  | "audit"
  | "all";

export interface SyncConfigDto {
  mode: SyncMode;
  hostPort: number;
  pairingKey: string;
  hostUrl: string;
  terminalName: string;
}

export interface SaveSyncConfigInput {
  mode: SyncMode;
  hostPort?: number;
  hostUrl?: string;
  pairingKey?: string;
  terminalName?: string;
}

export interface ConnectedTerminalDto {
  terminalId: string;
  terminalName: string;
  username: string | null;
  role: UserRole | null;
  connectedAt: string;
  lastSeenAt: string;
  ip: string;
}

export interface SyncStatusDto {
  mode: SyncMode;
  state: SyncConnectionState;
  revision: number;
  listenUrls: string[];
  error: string | null;
  lastSyncAt: string | null;
  connectedTerminals: ConnectedTerminalDto[];
  hostShopName: string | null;
}

export interface SyncEventDto {
  revision: number;
  domains: SyncDomain[];
  channel: string;
  actor: string | null;
  terminalName: string;
  at: string;
}

export interface TestSyncConnectionInput {
  hostUrl: string;
  pairingKey: string;
  terminalName?: string;
}

export interface TestSyncConnectionResult {
  reachable: boolean;
  shopName: string;
  hasUser: boolean;
  revision: number;
}

export interface SyncChannels {
  "sync:getConfig": { in: void; out: SyncConfigDto };
  "sync:saveConfig": { in: SaveSyncConfigInput; out: SyncConfigDto };
  "sync:regenerateKey": { in: void; out: SyncConfigDto };
  "sync:testConnection": {
    in: TestSyncConnectionInput;
    out: TestSyncConnectionResult;
  };
  "sync:getStatus": { in: void; out: SyncStatusDto };
  "sync:triggerSync": { in: void; out: SyncStatusDto };
}
