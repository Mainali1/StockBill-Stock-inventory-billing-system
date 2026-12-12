import type BetterSqlite3 from "better-sqlite3";
import { app } from "electron";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { DomainError } from "../domain/errors";
import { handle } from "./handle";

export const saveCurrentPdfSchema = z.object({
  defaultFilename: z.string().trim().min(1, "Filename is required.").max(200),
  landscape: z.boolean().optional(),
  pageSize: z.enum(["A4", "A5"]).optional(),
});

export interface SaveCurrentPdfResult {
  canceled: boolean;
  filePath: string | null;
}

export interface PdfWindowLike {
  webContents: {
    printToPDF(options: {
      printBackground?: boolean;
      landscape?: boolean;
      pageSize?: "A4" | "A5";
      preferCSSPageSize?: boolean;
    }): Promise<Buffer | Uint8Array>;
  };
}

export interface PdfHandlerDeps {
  getDefaultDir?: () => string;
  getWindow?: () => PdfWindowLike | null;
  showSaveDialog?: (
    win: PdfWindowLike,
    options: {
      title: string;
      defaultPath: string;
      filters: Array<{ name: string; extensions: string[] }>;
    },
  ) => Promise<{ canceled: boolean; filePath?: string }>;
  writePdfFile?: (filePath: string, data: Buffer | Uint8Array) => Promise<void>;
}

/** Ensures a safe cross-platform PDF filename ending in `.pdf`. */
export function sanitizePdfFilename(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/\.\.+/g, "-")
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[-.]+|-+$/g, "")
    .slice(0, 120);
  const base = cleaned.length > 0 ? cleaned : "StockBill-Document";
  return base.toLowerCase().endsWith(".pdf") ? base : `${base}.pdf`;
}

function getDefaultDocumentsDir(): string {
  try {
    if (typeof app?.getPath === "function") {
      return app.getPath("documents");
    }
  } catch {
    // Fallback outside full Electron app lifecycle
  }
  return "";
}

async function defaultGetWindow(): Promise<PdfWindowLike | null> {
  const { BrowserWindow } = await import("electron");
  return BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0] ?? null;
}

async function defaultShowSaveDialog(
  win: PdfWindowLike,
  options: {
    title: string;
    defaultPath: string;
    filters: Array<{ name: string; extensions: string[] }>;
  },
): Promise<{ canceled: boolean; filePath?: string }> {
  const { BrowserWindow, dialog } = await import("electron");
  if (win instanceof BrowserWindow) {
    return dialog.showSaveDialog(win, options);
  }
  return dialog.showSaveDialog(options);
}

export function buildPdfHandlers(deps: PdfHandlerDeps = {}) {
  const getDefaultDir = deps.getDefaultDir ?? getDefaultDocumentsDir;
  const writePdfFile = deps.writePdfFile ?? (async (path, data) => writeFile(path, data));

  return {
    saveCurrent: async (
      input: z.infer<typeof saveCurrentPdfSchema>,
    ): Promise<SaveCurrentPdfResult> => {
      const win = deps.getWindow ? deps.getWindow() : await defaultGetWindow();
      if (!win) {
        throw new DomainError("RULE", "No active window available to export PDF.");
      }

      const safeFilename = sanitizePdfFilename(input.defaultFilename);
      const baseDir = getDefaultDir();
      const defaultPath = baseDir ? join(baseDir, safeFilename) : safeFilename;

      const dialogFn = deps.showSaveDialog ?? defaultShowSaveDialog;
      const picked = await dialogFn(win, {
        title: "Save PDF",
        defaultPath,
        filters: [{ name: "PDF Files", extensions: ["pdf"] }],
      });

      if (picked.canceled || !picked.filePath) {
        return { canceled: true, filePath: null };
      }

      const pdfBuffer = await win.webContents.printToPDF({
        printBackground: true,
        landscape: Boolean(input.landscape),
        pageSize: input.pageSize ?? "A4",
        preferCSSPageSize: false,
      });

      await writePdfFile(picked.filePath, pdfBuffer);
      return { canceled: false, filePath: picked.filePath };
    },
  };
}

/** Registers native PDF export IPC handlers. */
export function register(_db: BetterSqlite3.Database): void {
  const handlers = buildPdfHandlers();
  handle("pdf:saveCurrent", saveCurrentPdfSchema, { auth: true }, handlers.saveCurrent);
}
