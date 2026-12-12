import type { IpcChannels } from "@shared/ipc";
import { call } from "./api";

export interface SavePdfOptions {
  bodyClass: string;
  documentTitle: string;
  defaultFilename: string;
  pageSize?: "A4" | "A5";
  landscape?: boolean;
}

function waitAnimationFrame(): Promise<void> {
  if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
    return new Promise((resolve) => {
      window.requestAnimationFrame(() => resolve());
    });
  }
  return Promise.resolve();
}

/**
 * Applies `@media print` scoping class on `document.body`, waits for paint,
 * invokes `pdf:saveCurrent` in Electron main (or browser fallback), and restores state.
 */
export async function saveElementAsPdf(
  options: SavePdfOptions,
): Promise<IpcChannels["pdf:saveCurrent"]["out"]> {
  const prevTitle = document.title;
  document.title = options.documentTitle;
  document.body.classList.add(options.bodyClass);
  try {
    await waitAnimationFrame();
    await waitAnimationFrame();
    return await call("pdf:saveCurrent", {
      defaultFilename: options.defaultFilename,
      pageSize: options.pageSize,
      landscape: options.landscape,
    });
  } finally {
    document.body.classList.remove(options.bodyClass);
    document.title = prevTitle;
  }
}
