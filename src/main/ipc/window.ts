import { BrowserWindow } from "electron";
import type BetterSqlite3 from "better-sqlite3";
import { z } from "zod";
import type { WindowMode } from "@shared/ipc/settings";
import { getSavedWindowMode, saveWindowMode } from "../domain/windowMode";
import { handle, type HandlerContext } from "./handle";

export const windowModeSchema = z.object({
  mode: z.enum(["windowed", "bordered", "borderless"]),
});

export function applyWindowMode(win: BrowserWindow, mode: WindowMode): void {
  if (win.isDestroyed()) return;

  if (mode === "borderless") {
    win.setAutoHideMenuBar(true);
    win.setMenuBarVisibility(false);
    win.setFullScreen(true);
    return;
  }

  if (win.isFullScreen()) {
    win.setFullScreen(false);
  }

  if (mode === "bordered") {
    win.setAutoHideMenuBar(true);
    win.setMenuBarVisibility(true);
    if (!win.isMaximized()) {
      win.maximize();
    }
    return;
  }

  // "windowed": standard resizable OS window
  win.setAutoHideMenuBar(true);
  win.setMenuBarVisibility(true);
  if (win.isMaximized()) {
    win.unmaximize();
  }
}

export interface WindowHandlerDeps {
  applyMode?: (mode: WindowMode) => void;
}

function defaultApplyMode(mode: WindowMode): void {
  for (const win of BrowserWindow.getAllWindows()) {
    applyWindowMode(win, mode);
  }
}

export function buildWindowHandlers(deps?: WindowHandlerDeps) {
  const applyMode = deps?.applyMode ?? defaultApplyMode;

  return {
    getMode: (_input: void, ctx: HandlerContext) => {
      return { mode: getSavedWindowMode(ctx.db) };
    },

    setMode: (input: z.infer<typeof windowModeSchema>, ctx: HandlerContext) => {
      const saved = saveWindowMode(ctx.db, input.mode);
      applyMode(saved);
      return { mode: saved };
    },
  };
}

export function register(_db: BetterSqlite3.Database): void {
  const handlers = buildWindowHandlers();
  handle("window:getMode", z.void(), { auth: true }, handlers.getMode);
  handle("window:setMode", windowModeSchema, { auth: true }, handlers.setMode);
}
