import { afterEach, describe, expect, it, vi } from "vitest";
import type BetterSqlite3 from "better-sqlite3";

vi.mock("electron", () => ({
  app: { getVersion: () => "1.0.0", getPath: () => "/tmp" },
  dialog: { showOpenDialog: vi.fn() },
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: {
    handle: vi.fn(),
  },
}));

import { readMigrationsFromDisk } from "../../../scripts/lib/migrations";
import { openDatabaseWith } from "../db/open";
import { hashPassword } from "../auth/password";
import {
  ensureSyncPairingKey,
  normalizeHostUrl,
  regenerateSyncPairingKey,
  verifyPairingKey,
} from "../domain/sync";
import { registerAllHandlers } from "../ipc";
import {
  dispatchRegisteredChannel,
  setMutationObserver,
  setRemoteDispatcher,
} from "../ipc/handle";
import { clearSession, getSession, setSession } from "../session";
import { SyncTerminalClient, testHostPairConnection } from "./client";
import { SyncHostServer } from "./server";
import type { SyncEventDto } from "@shared/ipc/sync";

function createTestDb(): BetterSqlite3.Database {
  const db = openDatabaseWith(":memory:", readMigrationsFromDisk());
  registerAllHandlers(db);
  return db;
}

describe("Multi-user LAN host and terminal sync", () => {
  let db: BetterSqlite3.Database | null = null;
  let server: SyncHostServer | null = null;
  let client: SyncTerminalClient | null = null;

  afterEach(async () => {
    client?.stop();
    client = null;
    if (server) {
      await server.stop();
      server = null;
    }
    setMutationObserver(null);
    setRemoteDispatcher(null);
    clearSession();
    db?.close();
    db = null;
  });

  it("SYNC-1: generates and verifies pairing keys, normalizes Host URLs, and rejects invalid pairing keys", async () => {
    db = createTestDb();
    const initialKey = ensureSyncPairingKey(db);
    expect(initialKey).toMatch(/^SB-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/);
    expect(verifyPairingKey(initialKey.toLowerCase(), initialKey)).toBe(true);
    expect(verifyPairingKey("SB-WRONG-KEY", initialKey)).toBe(false);

    expect(normalizeHostUrl("192.168.1.10")).toBe("http://192.168.1.10:38450");
    expect(normalizeHostUrl("https://shop.local:9000/path")).toBe("https://shop.local:9000");

    const rotatedKey = regenerateSyncPairingKey(db).pairingKey;
    expect(rotatedKey).not.toBe(initialKey);

    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('shop_name', ?)").run(
      "Himalayan Mart",
    );

    server = new SyncHostServer({
      db,
      port: 0,
      host: "127.0.0.1",
      getPairingKey: () => rotatedKey,
    });
    const port = await server.start();
    const hostUrl = `http://127.0.0.1:${port}`;

    const okCheck = await testHostPairConnection({
      hostUrl,
      pairingKey: rotatedKey,
      terminalName: "Counter 1",
    });
    expect(okCheck.reachable).toBe(true);
    expect(okCheck.shopName).toBe("Himalayan Mart");

    await expect(
      testHostPairConnection({
        hostUrl,
        pairingKey: initialKey,
        terminalName: "Counter 1",
      }),
    ).rejects.toThrow(/Invalid pairing key/i);
  });

  it("SYNC-2: isolates Desk Clerk terminal sessions from Admin Host session, enforces RBAC, and syncs sales to Host SQLite", async () => {
    db = createTestDb();
    const pairingKey = ensureSyncPairingKey(db);
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('shop_name', ?)").run(
      "Sync Mart",
    );

    const ownerHash = await hashPassword("owner12345");
    const clerkHash = await hashPassword("clerk12345");
    db.prepare(
      "INSERT INTO users (id, username, password_hash, role, active, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    ).run(1, "admin", ownerHash, "owner", 1, "2026-12-10 08:00");
    db.prepare(
      "INSERT INTO users (id, username, password_hash, role, active, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    ).run(2, "clerk1", clerkHash, "cashier", 1, "2026-12-10 08:01");

    db.prepare(
      "INSERT INTO suppliers (id, name, archived) VALUES (1, 'Koshi Wholesale', 0)",
    ).run();
    db.prepare(
      "INSERT INTO products (id, name, code, category, supplier_id, cost, price, quantity, reorder_level, unit, archived) VALUES (1, 'Basmati Rice', 'RICE5', 'Grocery', 1, 10000, 12000, 10, 2, 'bag', 0)",
    ).run();

    // Admin stays signed in locally on Host PC
    setSession({ userId: 1, username: "admin", role: "owner" });

    server = new SyncHostServer({
      db,
      port: 0,
      host: "127.0.0.1",
      getPairingKey: () => pairingKey,
    });
    const hostServer = server;
    setMutationObserver((notification) => {
      hostServer.broadcastMutation(notification);
    });
    const port = await hostServer.start();

    client = new SyncTerminalClient({
      hostUrl: `http://127.0.0.1:${port}`,
      pairingKey,
      terminalName: "Counter Terminal A",
    });

    const loginRes = await client.invokeRemote("auth:login", {
      username: "clerk1",
      password: "clerk12345",
    });
    expect(loginRes.ok).toBe(true);
    if (loginRes.ok) {
      const data = loginRes.data as { username: string; role: string; shopName: string };
      expect(data.username).toBe("clerk1");
      expect(data.role).toBe("cashier");
      expect(data.shopName).toBe("Sync Mart");
    }

    // Host local session for Admin remains completely untouched
    expect(getSession()).toEqual({ userId: 1, username: "admin", role: "owner" });

    // Desk Clerk commits a sale remotely over HTTP -> Host decrements stock transactionally
    const saleRes = await client.invokeRemote("sales:save", {
      soldAt: "2026-12-10 11:30",
      paymentMethod: "CASH",
      lines: [{ productId: 1, quantity: 3, unitPrice: 12000 }],
    });
    expect(saleRes.ok).toBe(true);

    const prodRow = db
      .prepare("SELECT quantity FROM products WHERE id = 1")
      .get() as { quantity: number };
    expect(prodRow.quantity).toBe(7);

    // Desk Clerk cannot invoke owner-only endpoints over remote sync
    const forbiddenRes = await client.invokeRemote("suppliers:save", {
      name: "Unauthorized Supplier",
      contactName: null,
      phone: null,
      address: null,
      supplies: null,
    });
    expect(forbiddenRes.ok).toBe(false);
    if (!forbiddenRes.ok) {
      expect(forbiddenRes.error.code).toBe("FORBIDDEN");
    }
  });

  it("SYNC-3: broadcasts real-time SSE revision events from Host to connected Desk Terminals on mutations", async () => {
    db = createTestDb();
    const pairingKey = ensureSyncPairingKey(db);
    const ownerHash = await hashPassword("owner12345");
    db.prepare(
      "INSERT INTO users (id, username, password_hash, role, active, created_at) VALUES (1, 'admin', ?, 'owner', 1, '2026-12-10 08:00')",
    ).run(ownerHash);
    db.prepare(
      "INSERT INTO suppliers (id, name, archived) VALUES (1, 'Koshi Wholesale', 0)",
    ).run();
    db.prepare(
      "INSERT INTO products (id, name, code, category, supplier_id, cost, price, quantity, reorder_level, unit, archived) VALUES (1, 'Tea 250g', 'TEA1', 'Grocery', 1, 20000, 25000, 15, 5, 'pack', 0)",
    ).run();

    server = new SyncHostServer({
      db,
      port: 0,
      host: "127.0.0.1",
      getPairingKey: () => pairingKey,
    });
    const hostServer = server;
    setMutationObserver((notification) => {
      hostServer.broadcastMutation(notification);
    });
    const port = await hostServer.start();

    const receivedEvents: SyncEventDto[] = [];
    let markConnected: (() => void) | null = null;
    const connectedPromise = new Promise<void>((resolve) => {
      markConnected = resolve;
    });
    let markEventReceived: (() => void) | null = null;
    const eventPromise = new Promise<void>((resolve) => {
      markEventReceived = resolve;
    });

    client = new SyncTerminalClient({
      hostUrl: `http://127.0.0.1:${port}`,
      pairingKey,
      terminalName: "Counter Live",
      onStateChange: (state) => {
        if (state === "CONNECTED") {
          markConnected?.();
        }
      },
      onSyncEvent: (ev) => {
        receivedEvents.push(ev);
        markEventReceived?.();
      },
    });
    client.start();

    await connectedPromise;

    const adjRes = await dispatchRegisteredChannel(
      "inventory:adjustStock",
      {
        productId: 1,
        delta: 5,
        reason: "COUNT_CORRECTION",
        note: "Restocked from store room",
      },
      {
        db,
        session: { userId: 1, username: "admin", role: "owner" },
        terminalName: "Admin Host PC",
      },
    );
    expect(adjRes.ok).toBe(true);

    await eventPromise;
    expect(receivedEvents.length).toBeGreaterThanOrEqual(1);
    const first = receivedEvents[0]!;
    expect(first.domains).toContain("inventory");
    expect(first.channel).toBe("inventory:adjustStock");
    expect(first.actor).toBe("admin");
  });
});
