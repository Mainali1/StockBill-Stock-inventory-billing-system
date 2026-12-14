import { app, BrowserWindow, shell } from "electron";
import type BetterSqlite3 from "better-sqlite3";
import { join } from "node:path";
import {
  getAutoBackupConfig,
  runDatabaseBackup,
  startDailyBackupScheduler,
} from "./backup/service";
import { openDatabase } from "./db/connection";
import { getSavedWindowMode } from "./domain/windowMode";
import { registerAllHandlers } from "./ipc";
import { getDatabase } from "./ipc/handle";
import { applyWindowMode } from "./ipc/window";
import { syncManager } from "./sync/manager";
import { isUpdaterQuitting, startStartupUpdateCheck } from "./updater/service";
import type { WindowMode } from "@shared/ipc/settings";

let activeDb: BetterSqlite3.Database | null = null;
let stopBackupScheduler: (() => void) | null = null;
let stopUpdateTimer: (() => void) | null = null;
let quitBackupDone = false;
let quitBackupInFlight = false;

function getDefaultBackupDir(): string {
  try {
    return join(app.getPath("documents"), "StockBill Backups");
  } catch {
    return "";
  }
}

function isAllowedNavigation(url: string): boolean {
  const devServer = process.env.ELECTRON_RENDERER_URL;
  if (devServer) {
    return url.startsWith(devServer);
  }
  return url.startsWith("file://");
}

function createWindow(initialMode: WindowMode = "windowed"): BrowserWindow {
  const window = new BrowserWindow({
    width: 1280,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  window.once("ready-to-show", () => {
    applyWindowMode(window, initialMode);
    window.show();
  });

  // Block navigation away from the app and open external links in the browser.
  window.webContents.on("will-navigate", (event, url) => {
    if (!isAllowedNavigation(url)) {
      event.preventDefault();
    }
  });

  window.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: "deny" };
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    void window.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void window.loadFile(join(__dirname, "../renderer/index.html"));
  }

  return window;
}

const hasSingleInstanceLock =
  !app.isPackaged || Boolean(process.env.STOCKBILL_DB) || app.requestSingleInstanceLock();

if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const existing = BrowserWindow.getAllWindows()[0];
    if (existing) {
      if (existing.isMinimized()) existing.restore();
      existing.focus();
    }
  });

  app.whenReady()
    .then(() => {
      const databasePath =
        process.env.STOCKBILL_DB ?? join(app.getPath("userData"), "stockbill.db");
      const db = openDatabase(databasePath);
  activeDb = db;
  registerAllHandlers(db);
  void syncManager.start(db, {
    emitToWindow: (event) => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send("sync:event", event);
        }
      }
    },
  });
  stopBackupScheduler = startDailyBackupScheduler(db, getDefaultBackupDir());
  stopUpdateTimer = startStartupUpdateCheck(db);

  const initialWindowMode = getSavedWindowMode(db);
  createWindow(initialWindowMode);

      app.on("activate", () => {
        if (BrowserWindow.getAllWindows().length === 0) {
          createWindow(getSavedWindowMode(getDatabase() ?? db));
        }
      });
    })
    .catch((err) => {
      console.error("StockBill failed during startup:", err);
      app.quit();
    });
}

function cleanupShutdownHandles(db: BetterSqlite3.Database): void {
  void syncManager.stop();
  stopBackupScheduler?.();
  stopBackupScheduler = null;
  stopUpdateTimer?.();
  stopUpdateTimer = null;
  try {
    db.pragma("wal_checkpoint(TRUNCATE)");
  } catch {
    // Ignore WAL checkpoint errors on shutdown
  }
  try {
    db.close();
  } catch {
    // Ignore close errors during shutdown
  }
  activeDb = null;
  quitBackupDone = true;
}

app.on("before-quit", (event) => {
  const currentDb = getDatabase() ?? activeDb;
  if (quitBackupDone || !currentDb) {
    return;
  }

  const db = currentDb;
  if (isUpdaterQuitting()) {
    // Any due on_close backup was already run before quitAndInstall;
    // exit synchronously so the installer never hits locked files.
    cleanupShutdownHandles(db);
    return;
  }

  let shouldBackupOnClose = false;
  let backupDirectory = "";
  let retentionCount = 14;

  try {
    const config = getAutoBackupConfig(db, getDefaultBackupDir());
    backupDirectory = config.directory.trim();
    retentionCount = config.retentionCount;
    shouldBackupOnClose =
      config.enabled &&
      backupDirectory.length > 0 &&
      (config.schedule === "on_close" || config.schedule === "both");
  } catch {
    shouldBackupOnClose = false;
  }

  if (!shouldBackupOnClose) {
    cleanupShutdownHandles(db);
    return;
  }

  event.preventDefault();
  if (quitBackupInFlight) {
    return;
  }
  quitBackupInFlight = true;

  void (async () => {
    try {
      await runDatabaseBackup(db, {
        directory: backupDirectory,
        retentionCount,
      });
    } catch (err) {
      console.error("On-close SQLite backup failed:", err);
    } finally {
      cleanupShutdownHandles(db);
      app.quit();
    }
  })();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
