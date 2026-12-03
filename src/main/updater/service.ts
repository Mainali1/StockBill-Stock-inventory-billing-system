import type BetterSqlite3 from "better-sqlite3";
import { app } from "electron";
import type {
  UpdaterConfigDto,
  UpdateStateDto,
  UpdateStatus,
} from "@shared/ipc/updater";
import { get as getSetting, set as setSetting } from "../db/repositories/settings";
import { formatBackupTimestamp } from "../domain/backup";
import { DomainError } from "../domain/errors";
import {
  DEFAULT_GITHUB_OWNER,
  DEFAULT_GITHUB_REPO,
  isNewerVersion,
  isValidGithubSegment,
  normalizeVersion,
} from "../domain/updater";

const KEY_AUTO_CHECK = "updater_auto_check";
const KEY_REPO_OWNER = "updater_repo_owner";
const KEY_REPO_NAME = "updater_repo_name";

interface GithubLatestRelease {
  tag_name?: string;
  name?: string;
  body?: string;
  published_at?: string;
  html_url?: string;
}

export interface UpdaterDeps {
  fetchFn?: typeof fetch;
  getCurrentVersion?: () => string;
  isPackaged?: () => boolean;
}

interface RuntimeUpdateState {
  latestVersion: string | null;
  releaseName: string | null;
  releaseDate: string | null;
  releaseNotes: string | null;
  releaseUrl: string | null;
  downloadProgress: number | null;
  status: UpdateStatus;
  error: string | null;
  lastCheckedAt: string | null;
}

const runtimeState: RuntimeUpdateState = {
  latestVersion: null,
  releaseName: null,
  releaseDate: null,
  releaseNotes: null,
  releaseUrl: null,
  downloadProgress: null,
  status: "IDLE",
  error: null,
  lastCheckedAt: null,
};

let autoUpdaterWired = false;
type ElectronAutoUpdater = typeof import("electron-updater").autoUpdater;
let cachedAutoUpdater: ElectronAutoUpdater | null = null;

function resolveCurrentVersion(deps?: UpdaterDeps): string {
  if (deps?.getCurrentVersion) {
    return normalizeVersion(deps.getCurrentVersion());
  }
  try {
    if (typeof app?.getVersion === "function") {
      return normalizeVersion(app.getVersion());
    }
  } catch {
    // Fallback in non-Electron test environments
  }
  return "0.0.0";
}

function resolveIsPackaged(deps?: UpdaterDeps): boolean {
  if (deps?.isPackaged) return deps.isPackaged();
  try {
    return Boolean(app?.isPackaged);
  } catch {
    return false;
  }
}

export function resetUpdaterRuntimeState(): void {
  runtimeState.latestVersion = null;
  runtimeState.releaseName = null;
  runtimeState.releaseDate = null;
  runtimeState.releaseNotes = null;
  runtimeState.releaseUrl = null;
  runtimeState.downloadProgress = null;
  runtimeState.status = "IDLE";
  runtimeState.error = null;
  runtimeState.lastCheckedAt = null;
}

export function getUpdaterConfig(db: BetterSqlite3.Database): UpdaterConfigDto {
  const autoRaw = getSetting(db, KEY_AUTO_CHECK);
  const ownerRaw = getSetting(db, KEY_REPO_OWNER);
  const repoRaw = getSetting(db, KEY_REPO_NAME);

  return {
    autoCheckOnLaunch: autoRaw !== "0",
    repoOwner: ownerRaw && isValidGithubSegment(ownerRaw) ? ownerRaw : DEFAULT_GITHUB_OWNER,
    repoName: repoRaw && isValidGithubSegment(repoRaw) ? repoRaw : DEFAULT_GITHUB_REPO,
  };
}

export function saveUpdaterConfig(
  db: BetterSqlite3.Database,
  input: UpdaterConfigDto,
): UpdaterConfigDto {
  const repoOwner = input.repoOwner.trim();
  const repoName = input.repoName.trim();

  if (!isValidGithubSegment(repoOwner)) {
    throw new DomainError("VALIDATION", "Enter a valid GitHub repository owner.", {
      repoOwner: "Enter a valid GitHub username or organization.",
    });
  }
  if (!isValidGithubSegment(repoName)) {
    throw new DomainError("VALIDATION", "Enter a valid GitHub repository name.", {
      repoName: "Enter a valid GitHub repository name.",
    });
  }

  setSetting(db, KEY_AUTO_CHECK, input.autoCheckOnLaunch ? "1" : "0");
  setSetting(db, KEY_REPO_OWNER, repoOwner);
  setSetting(db, KEY_REPO_NAME, repoName);

  return {
    autoCheckOnLaunch: Boolean(input.autoCheckOnLaunch),
    repoOwner,
    repoName,
  };
}

export function getUpdateState(
  db: BetterSqlite3.Database,
  deps?: UpdaterDeps,
): UpdateStateDto {
  const config = getUpdaterConfig(db);
  return {
    currentVersion: resolveCurrentVersion(deps),
    latestVersion: runtimeState.latestVersion,
    releaseName: runtimeState.releaseName,
    releaseDate: runtimeState.releaseDate,
    releaseNotes: runtimeState.releaseNotes,
    releaseUrl: runtimeState.releaseUrl,
    downloadProgress: runtimeState.downloadProgress,
    status: runtimeState.status,
    error: runtimeState.error,
    lastCheckedAt: runtimeState.lastCheckedAt,
    canAutoInstall: resolveIsPackaged(deps),
    config,
  };
}

function stripHtmlNotes(notes: unknown): string | null {
  if (typeof notes === "string") {
    return notes.replace(/<[^>]+>/g, "").trim() || null;
  }
  return null;
}

async function ensureAutoUpdater(config: UpdaterConfigDto): Promise<ElectronAutoUpdater> {
  if (!cachedAutoUpdater) {
    const mod = await import("electron-updater");
    cachedAutoUpdater = mod.autoUpdater;
  }
  const updater = cachedAutoUpdater;
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = true;
  updater.setFeedURL({
    provider: "github",
    owner: config.repoOwner,
    repo: config.repoName,
  });

  if (!autoUpdaterWired) {
    autoUpdaterWired = true;
    updater.on("checking-for-update", () => {
      runtimeState.status = "CHECKING";
      runtimeState.error = null;
    });
    updater.on("update-available", (info) => {
      runtimeState.status = "AVAILABLE";
      runtimeState.latestVersion = normalizeVersion(info.version);
      runtimeState.releaseName = info.releaseName ?? `v${normalizeVersion(info.version)}`;
      runtimeState.releaseDate = info.releaseDate ?? null;
      runtimeState.releaseNotes = stripHtmlNotes(info.releaseNotes);
      runtimeState.downloadProgress = null;
      runtimeState.error = null;
    });
    updater.on("update-not-available", (info) => {
      runtimeState.status = "UP_TO_DATE";
      runtimeState.latestVersion = info?.version ? normalizeVersion(info.version) : null;
      runtimeState.downloadProgress = null;
      runtimeState.error = null;
    });
    updater.on("download-progress", (progress) => {
      runtimeState.status = "DOWNLOADING";
      runtimeState.downloadProgress = Math.max(0, Math.min(100, Math.round(progress.percent)));
    });
    updater.on("update-downloaded", (info) => {
      runtimeState.status = "DOWNLOADED";
      runtimeState.latestVersion = normalizeVersion(info.version);
      runtimeState.downloadProgress = 100;
      runtimeState.error = null;
    });
    updater.on("error", (err) => {
      runtimeState.status = "ERROR";
      runtimeState.error = err?.message || "Update check failed.";
    });
  }

  return updater;
}

export async function checkForUpdates(
  db: BetterSqlite3.Database,
  deps?: UpdaterDeps,
): Promise<UpdateStateDto> {
  const config = getUpdaterConfig(db);
  const currentVersion = resolveCurrentVersion(deps);
  const nowStr = formatBackupTimestamp(new Date());

  runtimeState.status = "CHECKING";
  runtimeState.error = null;
  runtimeState.lastCheckedAt = nowStr;

  if (resolveIsPackaged(deps)) {
    try {
      const updater = await ensureAutoUpdater(config);
      const result = await updater.checkForUpdates();
      const candidate = result?.updateInfo?.version
        ? normalizeVersion(result.updateInfo.version)
        : null;
      if (candidate) {
        runtimeState.latestVersion = candidate;
        runtimeState.releaseUrl = `https://github.com/${config.repoOwner}/${config.repoName}/releases/tag/v${candidate}`;
        if (!isNewerVersion(candidate, currentVersion)) {
          runtimeState.status = "UP_TO_DATE";
        } else if (runtimeState.status === "CHECKING") {
          runtimeState.status = "AVAILABLE";
        }
      } else if (runtimeState.status === "CHECKING") {
        runtimeState.status = "UP_TO_DATE";
      }
      return getUpdateState(db, deps);
    } catch (err) {
      runtimeState.status = "ERROR";
      runtimeState.error = err instanceof Error ? err.message : "Could not check GitHub updates.";
      return getUpdateState(db, deps);
    }
  }

  // Unpackaged / development / browser fallback: check GitHub Releases REST API directly
  const fetchImpl = deps?.fetchFn ?? fetch;
  const apiUrl = `https://api.github.com/repos/${config.repoOwner}/${config.repoName}/releases/latest`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);

  try {
    const response = await fetchImpl(apiUrl, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": `StockBill/${currentVersion}`,
      },
      signal: controller.signal,
    });

    if (response.status === 404) {
      runtimeState.status = "UP_TO_DATE";
      runtimeState.latestVersion = currentVersion;
      runtimeState.releaseName = null;
      runtimeState.releaseDate = null;
      runtimeState.releaseNotes = `No releases published yet on ${config.repoOwner}/${config.repoName}.`;
      runtimeState.releaseUrl = `https://github.com/${config.repoOwner}/${config.repoName}/releases`;
      return getUpdateState(db, deps);
    }

    if (!response.ok) {
      throw new Error(`GitHub Releases responded with HTTP ${response.status}.`);
    }

    const release = (await response.json()) as GithubLatestRelease;
    const latestVersion = release.tag_name ? normalizeVersion(release.tag_name) : currentVersion;
    runtimeState.latestVersion = latestVersion;
    runtimeState.releaseName = release.name ?? release.tag_name ?? `v${latestVersion}`;
    runtimeState.releaseDate = release.published_at ? release.published_at.slice(0, 10) : null;
    runtimeState.releaseNotes = release.body?.trim() || null;
    runtimeState.releaseUrl =
      release.html_url ??
      `https://github.com/${config.repoOwner}/${config.repoName}/releases/latest`;
    runtimeState.downloadProgress = null;
    runtimeState.status = isNewerVersion(latestVersion, currentVersion)
      ? "AVAILABLE"
      : "UP_TO_DATE";
  } catch (err) {
    runtimeState.status = "ERROR";
    runtimeState.error =
      err instanceof Error
        ? err.name === "AbortError"
          ? "Timed out connecting to GitHub Releases."
          : err.message
        : "Could not reach GitHub Releases.";
  } finally {
    clearTimeout(timeout);
  }

  return getUpdateState(db, deps);
}

export async function downloadUpdate(
  db: BetterSqlite3.Database,
  deps?: UpdaterDeps,
): Promise<UpdateStateDto> {
  const config = getUpdaterConfig(db);
  if (!resolveIsPackaged(deps)) {
    throw new DomainError(
      "RULE",
      "Automatic in-app installation runs in packaged desktop builds. Use the GitHub Release link to download installers during development.",
    );
  }

  const updater = await ensureAutoUpdater(config);
  runtimeState.status = "DOWNLOADING";
  runtimeState.downloadProgress = 0;
  runtimeState.error = null;
  await updater.downloadUpdate();
  return getUpdateState(db, deps);
}

export async function installUpdate(
  db: BetterSqlite3.Database,
  deps?: UpdaterDeps,
): Promise<{ installing: boolean }> {
  const config = getUpdaterConfig(db);
  if (!resolveIsPackaged(deps)) {
    throw new DomainError(
      "RULE",
      "Restart & install is available in packaged desktop builds only.",
    );
  }
  if (runtimeState.status !== "DOWNLOADED") {
    throw new DomainError("RULE", "Download an update before installing.");
  }

  const updater = await ensureAutoUpdater(config);
  setImmediate(() => {
    updater.quitAndInstall(false, true);
  });
  return { installing: true };
}

export function startStartupUpdateCheck(db: BetterSqlite3.Database): () => void {
  const config = getUpdaterConfig(db);
  if (!config.autoCheckOnLaunch) {
    return () => undefined;
  }

  const timer = setTimeout(() => {
    void checkForUpdates(db).catch(() => {
      // Offline startup checks must fail silently
    });
  }, 8_000);
  if (typeof timer.unref === "function") timer.unref();

  return () => {
    clearTimeout(timer);
  };
}
