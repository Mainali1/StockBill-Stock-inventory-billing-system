import { describe, expect, it, vi } from "vitest";
import type { BrowserWindow } from "electron";
import { z } from "zod";
import type { WindowMode } from "@shared/ipc/settings";

vi.mock("electron", () => ({
  BrowserWindow: { getAllWindows: () => [] },
  app: { getVersion: () => "0.0.0" },
  ipcMain: { handle: vi.fn() },
}));

import { openDatabase } from "../db/connection";
import { createHandler } from "./handle";
import { buildWindowHandlers, applyWindowMode, windowModeSchema } from "./window";
import { getSavedWindowMode } from "../domain/windowMode";
import type { Session } from "../session";

const ownerSession: Session = { userId: 1, username: "admin", role: "owner" };
const clerkSession: Session = { userId: 2, username: "clerk", role: "cashier" };

describe("WIN-1 requirement tests", () => {
  it("WIN-1: validates, applies, and persists windowed, bordered, and borderless display modes", async () => {
    const db = openDatabase(":memory:");
    const appliedModes: WindowMode[] = [];
    const handlers = buildWindowHandlers({
      applyMode: (mode: WindowMode) => {
        appliedModes.push(mode);
      },
    });
    const getModeHandler = createHandler(z.void(), { auth: true }, handlers.getMode);
    const setModeHandler = createHandler(windowModeSchema, { auth: true }, handlers.setMode);

    const unauth = await getModeHandler(undefined, { db, session: null });
    expect(unauth).toEqual({
      ok: false,
      error: { code: "UNAUTHENTICATED", message: "Please sign in." },
    });

    const initial = await getModeHandler(undefined, { db, session: clerkSession });
    expect(initial).toEqual({ ok: true, data: { mode: "windowed" } });

    const setBordered = await setModeHandler({ mode: "bordered" }, { db, session: ownerSession });
    expect(setBordered).toEqual({ ok: true, data: { mode: "bordered" } });
    expect(getSavedWindowMode(db)).toBe("bordered");

    const setBorderless = await setModeHandler(
      { mode: "borderless" },
      { db, session: clerkSession },
    );
    expect(setBorderless).toEqual({ ok: true, data: { mode: "borderless" } });
    expect(getSavedWindowMode(db)).toBe("borderless");

    expect(appliedModes).toEqual(["bordered", "borderless"]);
  });

  it("WIN-1: applyWindowMode configures Electron BrowserWindow chrome and fullscreen flags", () => {
    const calls: string[] = [];
    const mockWin = {
      isDestroyed: () => false,
      isFullScreen: () => false,
      isMaximized: () => false,
      setFullScreen: (flag: boolean) => calls.push(`setFullScreen(${flag})`),
      setMenuBarVisibility: (flag: boolean) => calls.push(`setMenuBarVisibility(${flag})`),
      setAutoHideMenuBar: (flag: boolean) => calls.push(`setAutoHideMenuBar(${flag})`),
      maximize: () => calls.push("maximize()"),
      unmaximize: () => calls.push("unmaximize()"),
    } as unknown as BrowserWindow;

    applyWindowMode(mockWin, "borderless");
    expect(calls).toContain("setFullScreen(true)");
    expect(calls).toContain("setMenuBarVisibility(false)");

    calls.length = 0;
    const fsWin = {
      ...mockWin,
      isFullScreen: () => true,
    } as unknown as BrowserWindow;
    applyWindowMode(fsWin, "bordered");
    expect(calls).toContain("setFullScreen(false)");
    expect(calls).toContain("maximize()");
    expect(calls).toContain("setMenuBarVisibility(true)");

    calls.length = 0;
    const maxWin = {
      ...mockWin,
      isFullScreen: () => false,
      isMaximized: () => true,
    } as unknown as BrowserWindow;
    applyWindowMode(maxWin, "windowed");
    expect(calls).toContain("unmaximize()");
    expect(calls).toContain("setMenuBarVisibility(true)");
  });
});
