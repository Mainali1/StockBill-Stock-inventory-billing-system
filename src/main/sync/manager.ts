import type BetterSqlite3 from "better-sqlite3";
import type { SyncEventDto, SyncStatusDto } from "@shared/ipc/sync";
import {
  ensureSyncPairingKey,
  getLanUrls,
  getSyncConfig,
} from "../domain/sync";
import {
  setMutationObserver,
  setRemoteDispatcher,
} from "../ipc/handle";
import { clearSession } from "../session";
import { SyncTerminalClient } from "./client";
import { SyncHostServer } from "./server";

class SyncManager {
  private hostServer: SyncHostServer | null = null;
  private hostError: string | null = null;
  private terminalClient: SyncTerminalClient | null = null;
  private emitToWindow: ((event: SyncEventDto) => void) | null = null;
  private activeDb: BetterSqlite3.Database | null = null;
  private revision = 1;
  private lastSyncAt: string | null = null;

  updateDatabase(db: BetterSqlite3.Database): void {
    this.activeDb = db;
    this.hostServer?.setDatabase(db);
  }

  async start(
    db: BetterSqlite3.Database,
    options?: { emitToWindow?: (event: SyncEventDto) => void },
  ): Promise<void> {
    if (options?.emitToWindow) {
      this.emitToWindow = options.emitToWindow;
    }
    await this.reconfigure(db);
  }

  async reconfigure(db: BetterSqlite3.Database): Promise<void> {
    this.activeDb = db;
    await this.stopActiveTransports();
    this.hostError = null;

    const config = getSyncConfig(db);

    if (config.mode === "host") {
      ensureSyncPairingKey(db);
      const server = new SyncHostServer({
        db,
        port: config.hostPort,
        getPairingKey: () => getSyncConfig(this.activeDb ?? db).pairingKey,
        onSyncEvent: (event) => {
          this.revision = event.revision;
          this.lastSyncAt = event.at;
          this.emitToWindow?.(event);
        },
      });
      this.hostServer = server;
      setRemoteDispatcher(null);
      setMutationObserver((notification) => {
        server.broadcastMutation(notification);
      });

      try {
        await server.start();
        this.lastSyncAt = new Date().toISOString();
      } catch (err) {
        this.hostError =
          err instanceof Error
            ? err.message
            : `Failed to listen on port ${config.hostPort}.`;
        this.hostServer = null;
      }
      return;
    }

    if (config.mode === "terminal") {
      setMutationObserver(null);
      const client = new SyncTerminalClient({
        hostUrl: config.hostUrl,
        pairingKey: config.pairingKey,
        terminalName: config.terminalName,
        onSyncEvent: (event) => {
          this.revision = event.revision;
          this.lastSyncAt = event.at;
          this.emitToWindow?.(event);
        },
      });
      this.terminalClient = client;
      client.start();
      setRemoteDispatcher((channel, rawInput) => client.invokeRemote(channel, rawInput));
      clearSession();
      return;
    }

    // Standalone mode: emit local mutation updates to the app window with no LAN socket
    setRemoteDispatcher(null);
    setMutationObserver((notification) => {
      this.revision += 1;
      const event: SyncEventDto = {
        revision: this.revision,
        domains: notification.domains,
        channel: notification.channel,
        actor: notification.actor,
        terminalName: notification.terminalName,
        at: new Date().toISOString(),
      };
      this.lastSyncAt = event.at;
      this.emitToWindow?.(event);
    });
  }

  getStatus(db: BetterSqlite3.Database, includeTerminals: boolean): SyncStatusDto {
    const config = getSyncConfig(db);
    if (config.mode === "host") {
      if (this.hostError || !this.hostServer) {
        return {
          mode: "host",
          state: "HOST_ERROR",
          revision: this.revision,
          listenUrls: getLanUrls(config.hostPort),
          error: this.hostError ?? "Host server is not running.",
          lastSyncAt: this.lastSyncAt,
          connectedTerminals: [],
          hostShopName: null,
        };
      }
      const activePort = this.hostServer.getPort();
      return {
        mode: "host",
        state: "HOST_RUNNING",
        revision: this.hostServer.getRevision(),
        listenUrls: getLanUrls(activePort),
        error: null,
        lastSyncAt: this.lastSyncAt,
        connectedTerminals: includeTerminals ? this.hostServer.getConnectedTerminals() : [],
        hostShopName: null,
      };
    }

    if (config.mode === "terminal" && this.terminalClient) {
      return {
        mode: "terminal",
        state: this.terminalClient.getState(),
        revision: this.terminalClient.getRevision(),
        listenUrls: config.hostUrl ? [config.hostUrl] : [],
        error: this.terminalClient.getLastError(),
        lastSyncAt: this.terminalClient.getLastSyncAt(),
        connectedTerminals: [],
        hostShopName: this.terminalClient.getHostShopName(),
      };
    }

    return {
      mode: "standalone",
      state: "STANDALONE",
      revision: this.revision,
      listenUrls: [],
      error: null,
      lastSyncAt: this.lastSyncAt,
      connectedTerminals: [],
      hostShopName: null,
    };
  }

  triggerSync(db: BetterSqlite3.Database, includeTerminals: boolean): SyncStatusDto {
    if (this.terminalClient) {
      this.terminalClient.reconnectNow();
    }
    this.emitToWindow?.({
      revision: this.revision + 1,
      domains: ["all"],
      channel: "sync:triggerSync",
      actor: null,
      terminalName: getSyncConfig(db).terminalName,
      at: new Date().toISOString(),
    });
    return this.getStatus(db, includeTerminals);
  }

  async stop(): Promise<void> {
    setRemoteDispatcher(null);
    setMutationObserver(null);
    await this.stopActiveTransports();
  }

  private async stopActiveTransports(): Promise<void> {
    if (this.terminalClient) {
      this.terminalClient.stop();
      this.terminalClient = null;
    }
    if (this.hostServer) {
      const server = this.hostServer;
      this.hostServer = null;
      await server.stop();
    }
  }
}

export const syncManager = new SyncManager();
