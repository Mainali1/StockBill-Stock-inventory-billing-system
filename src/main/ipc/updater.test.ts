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

  it("UPD-5: falls back to GitHub API when native channel metadata is missing and downloads via stream", async () => {
    const db = createFakeSettingsDb(new Map());
    const os = await import("node:os");
    const fs = await import("node:fs");
    const path = await import("node:path");
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "stockbill-upd-test-"));

    const events = new Map<string, (...args: unknown[]) => void>();
    const fakeUpdater = {
      autoDownload: true,
      autoInstallOnAppQuit: true,
      setFeedURL: vi.fn(),
      on: vi.fn((ev: string, cb: (...args: unknown[]) => void) => {
        events.set(ev, cb);
      }),
      checkForUpdates: vi.fn(async () => {
        throw new Error("ERR_UPDATER_CHANNEL_FILE_NOT_FOUND: Cannot find latest.yml");
      }),
      downloadUpdate: vi.fn(async () => undefined),
      quitAndInstall: vi.fn(),
    };

    const apiAndAssetFetch = vi.fn(async (url: string) => {
      if (url.includes("/releases/latest")) {
        return new Response(
          JSON.stringify({
            tag_name: "v1.4.0",
            name: "StockBill v1.4.0",
            body: "Updater & inventory fixes",
            published_at: "2026-06-01T10:00:00Z",
            html_url: "https://github.com/Mainali1/StockBill-Stock-inventory-billing-system/releases/tag/v1.4.0",
            assets: [
              {
                name: "StockBill-1.4.0-win-x64.exe",
                browser_download_url: "https://github.com/Mainali1/StockBill-Stock-inventory-billing-system/releases/download/v1.4.0/StockBill-1.4.0-win-x64.exe",
              },
              {
                name: "StockBill-1.4.0-win-x64.exe.blockmap",
                browser_download_url: "https://github.com/Mainali1/StockBill-Stock-inventory-billing-system/releases/download/v1.4.0/StockBill-1.4.0-win-x64.exe.blockmap",
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response("EXE-PAYLOAD", { status: 200, headers: { "content-length": "11" } });
    }) as unknown as typeof fetch;

    const spawned: Array<{ filePath: string; platform: NodeJS.Platform }> = [];
    let didQuit = false;
    const deps = {
      fetchFn: apiAndAssetFetch,
      getCurrentVersion: () => "1.2.0",
      isPackaged: () => true,
      platform: "win32" as NodeJS.Platform,
      tempDir: tmpBase,
      createAutoUpdater: () => fakeUpdater as unknown as ReturnType<NonNullable<import("../updater/service").UpdaterDeps["createAutoUpdater"]>>,
      spawnInstaller: (filePath: string, platform: NodeJS.Platform) => {
        spawned.push({ filePath, platform });
      },
      quitApp: () => {
        didQuit = true;
      },
    };

    const { checkForUpdates, downloadUpdate, getUpdateState, installUpdate, isUpdaterQuitting } =
      await import("../updater/service");

    const checked = await checkForUpdates(db, deps);
    expect(checked.status).toBe("AVAILABLE");
    expect(checked.latestVersion).toBe("1.4.0");
    expect(checked.downloadUrl).toContain("StockBill-1.4.0-win-x64.exe");
    expect(checked.downloadUrl).not.toContain(".blockmap");
    expect(checked.autoInstallNote).toMatch(/without Administrator/i);

    const started = await downloadUpdate(db, deps);
    expect(started.status).toBe("DOWNLOADING");

    // Wait for background stream download to finish
    let finalState = getUpdateState(db, deps);
    for (let i = 0; i < 30 && finalState.status === "DOWNLOADING"; i++) {
      await new Promise((r) => setTimeout(r, 10));
      finalState = getUpdateState(db, deps);
    }
    expect(finalState.status).toBe("DOWNLOADED");
    expect(finalState.downloadProgress).toBe(100);

    const installRes = await installUpdate(db, deps);
    expect(installRes).toEqual({ installing: true });
    expect(isUpdaterQuitting()).toBe(true);
    expect(spawned).toHaveLength(1);
    expect(spawned[0]?.filePath).toContain("StockBill-1.4.0-win-x64.exe");
    expect(spawned[0]?.platform).toBe("win32");

    await new Promise((r) => setTimeout(r, 20));
    expect(didQuit).toBe(true);

    fs.rmSync(tmpBase, { recursive: true, force: true });
  });

  it("UPD-6: disables Windows code-signature rejection for unsigned releases and calls silent non-admin quitAndInstall", async () => {
    const db = createFakeSettingsDb(new Map());
    const listeners = new Map<string, (...args: unknown[]) => void>();
    const fakeUpdater = {
      autoDownload: true,
      autoInstallOnAppQuit: true,
      disableWebInstaller: false,
      allowDowngrade: true,
      verifyUpdateCodeSignature: vi.fn(async () => "Invalid signature") as unknown as () => Promise<string | null>,
      setFeedURL: vi.fn(),
      on: vi.fn((ev: string, cb: (...args: unknown[]) => void) => {
        listeners.set(ev, cb);
      }),
      checkForUpdates: vi.fn(async () => ({
        updateInfo: {
          version: "1.5.0",
          releaseName: "v1.5.0",
          releaseDate: "2026-06-05",
          releaseNotes: "Signed-free release",
        },
      })),
      downloadUpdate: vi.fn(async () => {
        listeners.get("download-progress")?.({ percent: 55 });
        listeners.get("update-downloaded")?.({ version: "1.5.0" });
      }),
      quitAndInstall: vi.fn(),
    };

    const deps = {
      fetchFn: vi.fn(async () => new Response("{}", { status: 404 })) as unknown as typeof fetch,
      getCurrentVersion: () => "1.4.0",
      isPackaged: () => true,
      platform: "win32" as NodeJS.Platform,
      createAutoUpdater: () => fakeUpdater as unknown as ReturnType<NonNullable<import("../updater/service").UpdaterDeps["createAutoUpdater"]>>,
    };

    const { checkForUpdates, downloadUpdate, getUpdateState, installUpdate, isUpdaterQuitting } =
      await import("../updater/service");

    const checked = await checkForUpdates(db, deps);
    expect(checked.status).toBe("AVAILABLE");
    expect(await fakeUpdater.verifyUpdateCodeSignature()).toBeNull();
    expect(fakeUpdater.autoDownload).toBe(false);
    expect(fakeUpdater.autoInstallOnAppQuit).toBe(false);

    await downloadUpdate(db, deps);
    let state = getUpdateState(db, deps);
    for (let i = 0; i < 20 && state.status === "DOWNLOADING"; i++) {
      await new Promise((r) => setTimeout(r, 10));
      state = getUpdateState(db, deps);
    }
    expect(state.status).toBe("DOWNLOADED");

    await installUpdate(db, deps);
    expect(isUpdaterQuitting()).toBe(true);
    await new Promise((r) => setTimeout(r, 20));
    expect(fakeUpdater.quitAndInstall).toHaveBeenCalledWith(true, true);
  });
});

