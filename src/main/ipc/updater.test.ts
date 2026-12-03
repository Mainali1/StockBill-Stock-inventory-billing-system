import type BetterSqlite3 from "better-sqlite3";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { Session } from "../session";
import { resetUpdaterRuntimeState } from "../updater/service";

vi.mock("electron", () => ({
  app: { getVersion: () => "1.0.0", isPackaged: false },
  ipcMain: { handle: vi.fn() },
}));

import { buildUpdaterHandlers, updaterConfigSchema } from "./updater";
import { createHandler } from "./handle";

function createFakeSettingsDb(store: Map<string, string>): BetterSqlite3.Database {
  return {
    prepare: vi.fn((sql: string) => ({
      get: vi.fn((key: string) => {
        if (sql.includes("FROM settings")) {
          const val = store.get(key);
          return val !== undefined ? { value: val } : undefined;
        }
        return undefined;
      }),
      run: vi.fn((key: string, value: string) => {
        if (sql.includes("INTO settings")) {
          store.set(key, value);
        }
        return { changes: 1, lastInsertRowid: 1 };
      }),
    })),
  } as unknown as BetterSqlite3.Database;
}

const ownerSession: Session = { userId: 1, username: "owner", role: "owner" };
const cashierSession: Session = { userId: 2, username: "clerk", role: "cashier" };

describe("ipc/updater", () => {
  beforeEach(() => {
    resetUpdaterRuntimeState();
  });

  it("UPD-4: enforces authentication and owner role for updater config/download/install", async () => {
    const db = createFakeSettingsDb(new Map());
    const handlers = buildUpdaterHandlers({
      getCurrentVersion: () => "1.0.0",
      isPackaged: () => false,
    });

    const getFn = createHandler(z.void(), { auth: true }, handlers.getState);
    const saveFn = createHandler(updaterConfigSchema, { auth: true, roles: ["owner"] }, handlers.saveConfig);
    const downloadFn = createHandler(z.void(), { auth: true, roles: ["owner"] }, handlers.download);
    const installFn = createHandler(z.void(), { auth: true, roles: ["owner"] }, handlers.install);

    const unauth = await getFn(undefined, { db, session: null });
    expect(unauth).toEqual({
      ok: false,
      error: { code: "UNAUTHENTICATED", message: "Please sign in." },
    });

    const cashierSave = await saveFn(
      { autoCheckOnLaunch: true, repoOwner: "Mainali1", repoName: "StockBill" },
      { db, session: cashierSession },
    );
    expect(cashierSave).toEqual({
      ok: false,
      error: { code: "FORBIDDEN", message: "Owner permission is required for this action." },
    });

    const cashierDownload = await downloadFn(undefined, { db, session: cashierSession });
    expect(cashierDownload.ok).toBe(false);
    if (!cashierDownload.ok) expect(cashierDownload.error.code).toBe("FORBIDDEN");

    const cashierInstall = await installFn(undefined, { db, session: cashierSession });
    expect(cashierInstall.ok).toBe(false);
    if (!cashierInstall.ok) expect(cashierInstall.error.code).toBe("FORBIDDEN");

    const ownerSave = await saveFn(
      { autoCheckOnLaunch: false, repoOwner: "AcmeOrg", repoName: "StockBill" },
      { db, session: ownerSession },
    );
    expect(ownerSave.ok).toBe(true);
    if (ownerSave.ok) {
      expect(ownerSave.data.config).toEqual({
        autoCheckOnLaunch: false,
        repoOwner: "AcmeOrg",
        repoName: "StockBill",
      });
    }
  });

  it("UPD-5: detects newer GitHub releases, handles up-to-date, and handles 404 or network failures", async () => {
    const db = createFakeSettingsDb(new Map());

    const newerFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          tag_name: "v1.3.0",
          name: "StockBill v1.3.0",
          body: "Added commercial multi-user RBAC",
          published_at: "2026-05-01T10:00:00Z",
          html_url: "https://github.com/Mainali1/StockBill-Stock-inventory-billing-system/releases/tag/v1.3.0",
        }),
        { status: 200 },
      ),
    ) as unknown as typeof fetch;

    const handlers1 = buildUpdaterHandlers({
      fetchFn: newerFetch,
      getCurrentVersion: () => "1.2.0",
      isPackaged: () => false,
    });
    const check1 = createHandler(z.void(), { auth: true }, handlers1.check);
    const res1 = await check1(undefined, { db, session: ownerSession });
    expect(res1.ok).toBe(true);
    if (res1.ok) {
      expect(res1.data.status).toBe("AVAILABLE");
      expect(res1.data.latestVersion).toBe("1.3.0");
      expect(res1.data.releaseNotes).toContain("RBAC");
    }

    const sameFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          tag_name: "v1.3.0",
          name: "StockBill v1.3.0",
          published_at: "2026-05-01T10:00:00Z",
        }),
        { status: 200 },
      ),
    ) as unknown as typeof fetch;

    const handlers2 = buildUpdaterHandlers({
      fetchFn: sameFetch,
      getCurrentVersion: () => "1.3.0",
      isPackaged: () => false,
    });
    const check2 = createHandler(z.void(), { auth: true }, handlers2.check);
    const res2 = await check2(undefined, { db, session: ownerSession });
    expect(res2.ok).toBe(true);
    if (res2.ok) {
      expect(res2.data.status).toBe("UP_TO_DATE");
    }

    const notFoundFetch = vi.fn(async () => new Response("{}", { status: 404 })) as unknown as typeof fetch;
    const handlers3 = buildUpdaterHandlers({
      fetchFn: notFoundFetch,
      getCurrentVersion: () => "1.3.0",
      isPackaged: () => false,
    });
    const check3 = createHandler(z.void(), { auth: true }, handlers3.check);
    const res3 = await check3(undefined, { db, session: ownerSession });
    expect(res3.ok).toBe(true);
    if (res3.ok) {
      expect(res3.data.status).toBe("UP_TO_DATE");
      expect(res3.data.releaseNotes).toContain("No releases published yet");
    }

    const errorFetch = vi.fn(async () => {
      throw new Error("Offline");
    }) as unknown as typeof fetch;
    const handlers4 = buildUpdaterHandlers({
      fetchFn: errorFetch,
      getCurrentVersion: () => "1.3.0",
      isPackaged: () => false,
    });
    const check4 = createHandler(z.void(), { auth: true }, handlers4.check);
    const res4 = await check4(undefined, { db, session: ownerSession });
    expect(res4.ok).toBe(true);
    if (res4.ok) {
      expect(res4.data.status).toBe("ERROR");
      expect(res4.data.error).toBe("Offline");
    }
  });
});
