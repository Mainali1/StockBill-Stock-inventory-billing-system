import type { UserRole } from "@shared/ipc/auth";
import type {
  ConnectedTerminalDto,
  SaveSyncConfigInput,
  SyncDomain,
  SyncEventDto,
  SyncStatusDto,
} from "@shared/ipc/sync";
import type { MockModule } from "../mockApi";
import { getMockSessionRole, getMockSessionUsername, requireOwnerRole } from "./auth";
import { getStore, saveStore } from "./store";

const TAB_ID =
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `tab-${Math.random().toString(36).slice(2, 10)}`;

const syncListeners = new Set<(event: SyncEventDto) => void>();
const peerTabs = new Map<string, ConnectedTerminalDto>();
let channel: BroadcastChannel | null = null;
let lastSyncAt: string | null = null;

function randomPairingKey(): string {
  const part = () => Math.random().toString(16).slice(2, 6).toUpperCase().padEnd(4, "0");
  return `SB-${part()}-${part()}-${part()}`;
}

export const MOCK_MUTATION_DOMAINS: Record<string, SyncDomain[]> = {
  "auth:setup": ["settings", "staff"],
  "inventory:save": ["inventory", "audit"],
  "inventory:delete": ["inventory", "audit"],
  "inventory:adjustStock": ["inventory", "audit"],
  "inventory:importCsv": ["inventory", "suppliers", "audit"],
  "suppliers:save": ["suppliers", "audit"],
  "suppliers:delete": ["suppliers", "audit"],
  "suppliers:setProducts": ["suppliers", "inventory", "audit"],
  "invoices:create": ["suppliers", "inventory", "audit"],
  "payments:record": ["suppliers", "audit"],
  "customers:save": ["customers", "audit"],
  "customers:delete": ["customers", "audit"],
  "customers:recordPayment": ["customers", "audit"],
  "sales:save": ["sales", "inventory", "customers", "shifts", "audit"],
  "sales:update": ["sales", "inventory", "customers", "shifts", "audit"],
  "sales:delete": ["sales", "inventory", "customers", "shifts", "audit"],
  "sales:createReturn": ["sales", "inventory", "customers", "shifts", "audit"],
  "sales:voidBill": ["sales", "inventory", "customers", "shifts", "audit"],
  "settings:save": ["settings", "audit"],
  "staff:create": ["staff", "audit"],
  "staff:toggleActive": ["staff", "audit"],
  "staff:updateRole": ["staff", "audit"],
  "staff:resetPassword": ["staff", "audit"],
  "backup:import": ["all"],
  "backup:resetDemo": ["all"],
  "backup:restoreAuto": ["all"],
  "expenses:save": ["expenses", "shifts", "audit"],
  "expenses:delete": ["expenses", "shifts", "audit"],
  "shifts:open": ["shifts", "audit"],
  "shifts:close": ["shifts", "audit"],
};

type BusMessage =
  | { type: "sync-event"; senderTabId: string; event: SyncEventDto }
  | { type: "presence"; terminal: ConnectedTerminalDto }
  | { type: "bye"; terminalId: string };

function buildSelfPresence(): ConnectedTerminalDto {
  const store = getStore();
  const username = getMockSessionUsername();
  return {
    terminalId: TAB_ID,
    terminalName: store.syncConfig.terminalName || "Browser Tab",
    username,
    role: username ? getMockSessionRole() : null,
    connectedAt: new Date().toISOString().slice(0, 16).replace("T", " "),
    lastSeenAt: new Date().toISOString().slice(0, 16).replace("T", " "),
    ip: "127.0.0.1 (Browser Tab)",
  };
}

function ensureChannel(): void {
  if (typeof window === "undefined" || channel !== null || typeof BroadcastChannel === "undefined") {
    return;
  }
  channel = new BroadcastChannel("stockbill-sync");
  channel.addEventListener("message", (msg: MessageEvent<BusMessage>) => {
    const data = msg.data;
    if (!data || typeof data !== "object") {
      return;
    }
    if (data.type === "presence" && data.terminal.terminalId !== TAB_ID) {
      peerTabs.set(data.terminal.terminalId, data.terminal);
      return;
    }
    if (data.type === "bye") {
      peerTabs.delete(data.terminalId);
      return;
    }
    if (data.type === "sync-event" && data.senderTabId !== TAB_ID) {
      lastSyncAt = data.event.at;
      for (const listener of syncListeners) {
        listener(data.event);
      }
    }
  });
  channel.postMessage({ type: "presence", terminal: buildSelfPresence() } satisfies BusMessage);
  window.addEventListener("beforeunload", () => {
    channel?.postMessage({ type: "bye", terminalId: TAB_ID } satisfies BusMessage);
  });
}

export function announceTabPresence(): void {
  ensureChannel();
  channel?.postMessage({ type: "presence", terminal: buildSelfPresence() } satisfies BusMessage);
}

export function subscribeMockSyncEvents(listener: (event: SyncEventDto) => void): () => void {
  ensureChannel();
  syncListeners.add(listener);
  return () => {
    syncListeners.delete(listener);
  };
}

export function emitMockMutation(channelName: string, domains: SyncDomain[]): void {
  ensureChannel();
  const store = getStore();
  store.syncRevision = (store.syncRevision ?? 1) + 1;
  saveStore();

  const event: SyncEventDto = {
    revision: store.syncRevision,
    domains,
    channel: channelName,
    actor: getMockSessionUsername(),
    terminalName: store.syncConfig.terminalName || "Host Browser",
    at: new Date().toISOString(),
  };
  lastSyncAt = event.at;
  channel?.postMessage({
    type: "sync-event",
    senderTabId: TAB_ID,
    event,
  } satisfies BusMessage);
  for (const listener of syncListeners) {
    listener(event);
  }
}

function buildStatus(role: UserRole): SyncStatusDto {
  ensureChannel();
  const store = getStore();
  const cfg = store.syncConfig;
  const peers = [...peerTabs.values()];
  if (cfg.mode === "host") {
    return {
      mode: "host",
      state: "HOST_RUNNING",
      revision: store.syncRevision ?? 1,
      listenUrls: [
        typeof window !== "undefined" ? window.location.origin : `http://127.0.0.1:${cfg.hostPort}`,
      ],
      error: null,
      lastSyncAt,
      connectedTerminals: role === "owner" ? peers : [],
      hostShopName: store.settings.shopName,
    };
  }
  if (cfg.mode === "terminal") {
    return {
      mode: "terminal",
      state: "CONNECTED",
      revision: store.syncRevision ?? 1,
      listenUrls: cfg.hostUrl ? [cfg.hostUrl] : [],
      error: null,
      lastSyncAt,
      connectedTerminals: [],
      hostShopName: store.settings.shopName,
    };
  }
  return {
    mode: "standalone",
    state: "STANDALONE",
    revision: store.syncRevision ?? 1,
    listenUrls: [],
    error: null,
    lastSyncAt,
    connectedTerminals: [],
    hostShopName: null,
  };
}

const syncMock: MockModule = {
  "sync:getConfig": () => {
    const store = getStore();
    if (!store.syncConfig.pairingKey) {
      store.syncConfig.pairingKey = randomPairingKey();
      saveStore();
    }
    const role = getMockSessionRole();
    if (role !== "owner") {
      return { ...store.syncConfig, pairingKey: "" };
    }
    return { ...store.syncConfig };
  },

  "sync:saveConfig": (rawInput: unknown) => {
    const store = getStore();
    const role = getMockSessionRole();
    if (getMockSessionUsername() && role !== "owner") {
      throw { code: "FORBIDDEN", message: "Owner permission is required to change sync configuration." };
    }
    const input = rawInput as SaveSyncConfigInput;
    store.syncConfig = {
      mode: input.mode,
      hostPort: input.hostPort ?? store.syncConfig.hostPort,
      hostUrl: input.hostUrl !== undefined ? input.hostUrl.trim() : store.syncConfig.hostUrl,
      pairingKey:
        input.pairingKey !== undefined
          ? input.pairingKey.trim().toUpperCase()
          : store.syncConfig.pairingKey || randomPairingKey(),
      terminalName:
        input.terminalName !== undefined
          ? input.terminalName.trim() || "Counter Terminal"
          : store.syncConfig.terminalName,
    };
    saveStore();
    announceTabPresence();
    return { ...store.syncConfig };
  },

  "sync:regenerateKey": () => {
    requireOwnerRole();
    const store = getStore();
    store.syncConfig.pairingKey = randomPairingKey();
    saveStore();
    return { ...store.syncConfig };
  },

  "sync:testConnection": (rawInput: unknown) => {
    const store = getStore();
    const input = rawInput as { hostUrl: string; pairingKey: string };
    if (!input.hostUrl?.trim() || !input.pairingKey?.trim()) {
      throw { code: "VALIDATION", message: "Host URL and Pairing Key are required." };
    }
    return {
      reachable: true,
      shopName: store.settings.shopName,
      hasUser: store.hasUser,
      revision: store.syncRevision ?? 1,
    };
  },

  "sync:getStatus": () => buildStatus(getMockSessionRole()),

  "sync:triggerSync": () => {
    announceTabPresence();
    emitMockMutation("sync:triggerSync", ["all"]);
    return buildStatus(getMockSessionRole());
  },
};

export default syncMock;
