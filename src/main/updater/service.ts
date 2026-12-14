import type BetterSqlite3 from "better-sqlite3";
import { app, shell } from "electron";
import { spawn } from "node:child_process";
import { chmodSync, createWriteStream, mkdirSync } from "node:fs";
import { basename, join } from "node:path";
import type {
  UpdaterConfigDto,
  UpdateStateDto,
  UpdateStatus,
} from "@shared/ipc/updater";
import { getAutoBackupConfig, runDatabaseBackup } from "../backup/service";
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

interface GithubReleaseAsset {
  name?: string;
  browser_download_url?: string;
  size?: number;
}

interface GithubLatestRelease {
  tag_name?: string;
  name?: string;
  body?: string;
  published_at?: string;
  html_url?: string;
  assets?: GithubReleaseAsset[];
}

export type ElectronAutoUpdater = typeof import("electron-updater").autoUpdater;

export interface UpdaterDeps {
  fetchFn?: typeof fetch;
  getCurrentVersion?: () => string;
  isPackaged?: () => boolean;
  platform?: NodeJS.Platform;
  appImagePath?: string | undefined;
  tempDir?: string;
  createAutoUpdater?: () => Promise<ElectronAutoUpdater> | ElectronAutoUpdater;
  spawnInstaller?: (filePath: string, platform: NodeJS.Platform) => Promise<void> | void;
  quitApp?: () => void;
}

interface RuntimeUpdateState {
  latestVersion: string | null;
  releaseName: string | null;
  releaseDate: string | null;
  releaseNotes: string | null;
  releaseUrl: string | null;
  downloadUrl: string | null;
  autoInstallNote: string | null;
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
  downloadUrl: null,
  autoInstallNote: null,
  downloadProgress: null,
  status: "IDLE",
  error: null,
  lastCheckedAt: null,
};

let autoUpdaterWired = false;
let cachedAutoUpdater: ElectronAutoUpdater | null = null;
let wiredUpdaterInstance: ElectronAutoUpdater | null = null;
let lastFeedKey: string | null = null;
let hasNativeUpdateCandidate = false;
let fallbackInstallerPath: string | null = null;
let activeDownloadPromise: Promise<void> | null = null;
let updaterQuitting = false;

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

function resolvePlatform(deps?: UpdaterDeps): NodeJS.Platform {
  return deps?.platform ?? process.platform;
}

function resolveAppImagePath(deps?: UpdaterDeps): string | undefined {
  if (deps && "appImagePath" in deps) return deps.appImagePath;
  return process.env.APPIMAGE;
}

function resolveTempDir(deps?: UpdaterDeps): string {
  if (deps?.tempDir) return deps.tempDir;
  try {
    if (typeof app?.getPath === "function") {
      return app.getPath("temp");
    }
  } catch {
    // Fallback in test environments
  }
  return process.env.TMPDIR ?? process.env.TEMP ?? "/tmp";
}

function isNativeAutoUpdaterActive(deps?: UpdaterDeps): boolean {
  const plat = resolvePlatform(deps);
  if (plat === "win32") return true;
  if (plat === "linux") return Boolean(resolveAppImagePath(deps));
  // Unsigned macOS builds (identity: null) cannot replace bundles via Squirrel.Mac;
  // use direct .dmg download + open fallback instead.
  return false;
}

function computeAutoInstallNote(deps?: UpdaterDeps): string | null {
  if (!resolveIsPackaged(deps)) {
    return "In-app installer replacement runs inside packaged desktop builds. Use the GitHub Release link during development.";
  }
  const plat = resolvePlatform(deps);
  if (plat === "win32") {
    return "Updates install automatically in your user AppData folder without Administrator permissions. If an older version was installed in Program Files, uninstall it once so future updates never ask for Admin rights.";
  }
  if (plat === "darwin") {
    return "macOS builds are unsigned: downloading fetches the .dmg installer and opens it for you to drag StockBill to Applications.";
  }
  if (plat === "linux" && !resolveAppImagePath(deps)) {
    return "Running outside an AppImage bundle: downloading fetches the newest .AppImage into a temporary folder and launches it.";
  }
  return null;
}

export function isUpdaterQuitting(): boolean {
  return updaterQuitting;
}

export function resetUpdaterRuntimeState(): void {
  runtimeState.latestVersion = null;
  runtimeState.releaseName = null;
  runtimeState.releaseDate = null;
  runtimeState.releaseNotes = null;
  runtimeState.releaseUrl = null;
  runtimeState.downloadUrl = null;
  runtimeState.autoInstallNote = null;
  runtimeState.downloadProgress = null;
  runtimeState.status = "IDLE";
  runtimeState.error = null;
  runtimeState.lastCheckedAt = null;
  autoUpdaterWired = false;
  cachedAutoUpdater = null;
  wiredUpdaterInstance = null;
  lastFeedKey = null;
  hasNativeUpdateCandidate = false;
  fallbackInstallerPath = null;
  activeDownloadPromise = null;
  updaterQuitting = false;
}

export function getUpdaterConfig(db: BetterSqlite3.Database): UpdaterConfigDto {
  const autoRaw = getSetting(db, KEY_AUTO_CHECK);
  const ownerRaw = getSetting(db, KEY_REPO_OWNER);
  const repoRaw = getSetting(db, KEY_REPO_NAME);

  return {
    autoCheckOnLaunch: autoRaw === "1",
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
    downloadUrl: runtimeState.downloadUrl,
    autoInstallNote: runtimeState.autoInstallNote ?? computeAutoInstallNote(deps),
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

export function matchReleaseAssetUrl(
  assets: GithubReleaseAsset[] | undefined,
  platform: NodeJS.Platform,
): string | null {
  if (!Array.isArray(assets) || assets.length === 0) return null;
  const usable = assets.filter(
    (a): a is Required<Pick<GithubReleaseAsset, "name" | "browser_download_url">> & GithubReleaseAsset =>
      typeof a.name === "string" &&
      typeof a.browser_download_url === "string" &&
      !a.name.endsWith(".blockmap") &&
      !a.name.endsWith(".yml"),
  );
  if (platform === "win32") {
    return usable.find((a) => a.name.toLowerCase().endsWith(".exe"))?.browser_download_url ?? null;
  }
  if (platform === "linux") {
    return usable.find((a) => a.name.endsWith(".AppImage"))?.browser_download_url ?? null;
  }
  if (platform === "darwin") {
    return (
      usable.find((a) => a.name.toLowerCase().endsWith(".dmg"))?.browser_download_url ??
      usable.find((a) => a.name.toLowerCase().endsWith(".zip"))?.browser_download_url ??
      null
    );
  }
  return null;
}

async function ensureAutoUpdater(
  config: UpdaterConfigDto,
  deps?: UpdaterDeps,
): Promise<ElectronAutoUpdater> {
  if (deps?.createAutoUpdater) {
    const provided = await deps.createAutoUpdater();
    if (wiredUpdaterInstance !== provided) {
      cachedAutoUpdater = provided;
      autoUpdaterWired = false;
      lastFeedKey = null;
    }
  } else if (!cachedAutoUpdater) {
    const mod = await import("electron-updater");
    cachedAutoUpdater = mod.autoUpdater;
  }

  const updater = cachedAutoUpdater!;
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = false;

  const extra = updater as unknown as {
    disableWebInstaller?: boolean;
    allowDowngrade?: boolean;
    verifyUpdateCodeSignature?: () => Promise<string | null>;
  };
  extra.disableWebInstaller = true;
  extra.allowDowngrade = false;
  // StockBill releases are unsigned (CSC_IDENTITY_AUTO_DISCOVERY: false),
  // so Windows Authenticode verification must not reject valid GitHub Release assets.
  extra.verifyUpdateCodeSignature = async () => null;

  const feedKey = `${config.repoOwner}/${config.repoName}`;
  if (lastFeedKey !== feedKey) {
    lastFeedKey = feedKey;
    updater.setFeedURL({
      provider: "github",
      owner: config.repoOwner,
      repo: config.repoName,
    });
  }

  if (!autoUpdaterWired) {
    autoUpdaterWired = true;
    wiredUpdaterInstance = updater;
    updater.on("checking-for-update", () => {
      if (runtimeState.status !== "DOWNLOADING") {
        runtimeState.status = "CHECKING";
        runtimeState.error = null;
      }
    });
    updater.on("update-available", (info) => {
      hasNativeUpdateCandidate = true;
      runtimeState.status = "AVAILABLE";
      runtimeState.latestVersion = normalizeVersion(info.version);
      runtimeState.releaseName = info.releaseName ?? `v${normalizeVersion(info.version)}`;
      runtimeState.releaseDate = info.releaseDate ?? null;
      runtimeState.releaseNotes = stripHtmlNotes(info.releaseNotes);
      runtimeState.downloadProgress = null;
      runtimeState.error = null;
    });
    updater.on("update-not-available", (info) => {
      hasNativeUpdateCandidate = false;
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
      fallbackInstallerPath = null;
      runtimeState.status = "DOWNLOADED";
      runtimeState.latestVersion = normalizeVersion(info.version);
      runtimeState.downloadProgress = 100;
      runtimeState.error = null;
    });
    updater.on("error", (err) => {
      // Errors during checkForUpdates or download fallback are handled explicitly
      // by their callers; avoid clobbering fallback recovery if active.
      if (runtimeState.status === "DOWNLOADING") {
        const msg = err?.message || "Update download failed.";
        runtimeState.error =
          /EACCES|Program Files|permission|elevation/i.test(msg)
            ? "Windows blocked writing to the existing install folder. Uninstall any old Program Files copy once and reinstall so updates run without Administrator rights."
            : msg;
      }
    });
  }

  return updater;
}

async function queryGithubReleaseApi(
  config: UpdaterConfigDto,
  currentVersion: string,
  deps?: UpdaterDeps,
): Promise<{
  found: boolean;
  latestVersion: string;
  releaseName: string | null;
  releaseDate: string | null;
  releaseNotes: string | null;
  releaseUrl: string;
  downloadUrl: string | null;
}> {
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
      return {
        found: false,
        latestVersion: currentVersion,
        releaseName: null,
        releaseDate: null,
        releaseNotes: `No releases published yet on ${config.repoOwner}/${config.repoName}.`,
        releaseUrl: `https://github.com/${config.repoOwner}/${config.repoName}/releases`,
        downloadUrl: null,
      };
    }

    if (!response.ok) {
      throw new Error(`GitHub Releases responded with HTTP ${response.status}.`);
    }

    const release = (await response.json()) as GithubLatestRelease;
    const latestVersion = release.tag_name ? normalizeVersion(release.tag_name) : currentVersion;
    return {
      found: true,
      latestVersion,
      releaseName: release.name ?? release.tag_name ?? `v${latestVersion}`,
      releaseDate: release.published_at ? release.published_at.slice(0, 10) : null,
      releaseNotes: release.body?.trim() || null,
      releaseUrl:
        release.html_url ??
        `https://github.com/${config.repoOwner}/${config.repoName}/releases/latest`,
      downloadUrl: matchReleaseAssetUrl(release.assets, resolvePlatform(deps)),
    };
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error("Timed out connecting to GitHub Releases.");
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }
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
  runtimeState.autoInstallNote = computeAutoInstallNote(deps);
  fallbackInstallerPath = null;

  const packaged = resolveIsPackaged(deps);
  const useNative = packaged && isNativeAutoUpdaterActive(deps);

  if (useNative) {
    try {
      const updater = await ensureAutoUpdater(config, deps);
      const result = await updater.checkForUpdates();
      const candidate = result?.updateInfo?.version
        ? normalizeVersion(result.updateInfo.version)
        : null;

      if (candidate) {
        hasNativeUpdateCandidate = isNewerVersion(candidate, currentVersion);
        runtimeState.latestVersion = candidate;
        runtimeState.releaseUrl = `https://github.com/${config.repoOwner}/${config.repoName}/releases/tag/v${candidate}`;
        runtimeState.status = hasNativeUpdateCandidate ? "AVAILABLE" : "UP_TO_DATE";
        // Best-effort enrichment from GitHub Releases REST API for asset link + clean notes
        try {
          const meta = await queryGithubReleaseApi(config, currentVersion, deps);
          if (meta.found) {
            runtimeState.downloadUrl = meta.downloadUrl;
            if (!runtimeState.releaseNotes) runtimeState.releaseNotes = meta.releaseNotes;
            if (!runtimeState.releaseName) runtimeState.releaseName = meta.releaseName;
            if (!runtimeState.releaseDate) runtimeState.releaseDate = meta.releaseDate;
            runtimeState.releaseUrl = meta.releaseUrl;
          }
        } catch {
          // Ignore enrichment errors when native check succeeded
        }
        return getUpdateState(db, deps);
      }
      // If checkForUpdates returned null (e.g. non-AppImage Linux or disabled updater),
      // fall through cleanly to the GitHub Releases REST API check below.
    } catch {
      // Fall back cleanly to GitHub Releases REST API if latest*.yml metadata is missing/unreachable
      hasNativeUpdateCandidate = false;
    }
  }

  hasNativeUpdateCandidate = false;
  try {
    const meta = await queryGithubReleaseApi(config, currentVersion, deps);
    runtimeState.latestVersion = meta.latestVersion;
    runtimeState.releaseName = meta.releaseName;
    runtimeState.releaseDate = meta.releaseDate;
    runtimeState.releaseNotes = meta.releaseNotes;
    runtimeState.releaseUrl = meta.releaseUrl;
    runtimeState.downloadUrl = meta.downloadUrl;
    runtimeState.downloadProgress = null;
    runtimeState.status =
      meta.found && isNewerVersion(meta.latestVersion, currentVersion)
        ? "AVAILABLE"
        : "UP_TO_DATE";
  } catch (err) {
    runtimeState.status = "ERROR";
    runtimeState.error =
      err instanceof Error ? err.message : "Could not reach GitHub Releases.";
  }

  return getUpdateState(db, deps);
}

async function downloadFallbackInstaller(
  downloadUrl: string,
  version: string | null,
  deps?: UpdaterDeps,
): Promise<string> {
  const fetchImpl = deps?.fetchFn ?? fetch;
  const response = await fetchImpl(downloadUrl, {
    headers: {
      Accept: "application/octet-stream",
      "User-Agent": `StockBill/${version ?? "0.0.0"}`,
    },
  });

  if (!response.ok) {
    throw new Error(`Installer download failed with HTTP ${response.status}.`);
  }

  const updatesDir = join(resolveTempDir(deps), "stockbill-updates");
  mkdirSync(updatesDir, { recursive: true });
  const rawName = basename(new URL(downloadUrl).pathname) || `StockBill-update-${version ?? "latest"}`;
  const destPath = join(updatesDir, rawName);

  const totalBytesHeader = Number(response.headers.get("content-length") ?? "0");
  const totalBytes = Number.isFinite(totalBytesHeader) && totalBytesHeader > 0 ? totalBytesHeader : 0;

  if (response.body && typeof response.body.getReader === "function") {
    const reader = response.body.getReader();
    const out = createWriteStream(destPath);
    let received = 0;

    await new Promise<void>((resolve, reject) => {
      out.on("error", reject);
      const pump = async () => {
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) {
              out.end(() => resolve());
              return;
            }
            if (value) {
              received += value.byteLength;
              if (totalBytes > 0) {
                runtimeState.downloadProgress = Math.max(
                  1,
                  Math.min(99, Math.round((received / totalBytes) * 100)),
                );
              }
              if (!out.write(Buffer.from(value))) {
                await new Promise<void>((r) => out.once("drain", r));
              }
            }
          }
        } catch (err) {
          out.destroy();
          reject(err);
        }
      };
      void pump();
    });
  } else {
    const buf = Buffer.from(await response.arrayBuffer());
    await new Promise<void>((resolve, reject) => {
      const out = createWriteStream(destPath);
      out.on("error", reject);
      out.end(buf, () => resolve());
    });
  }

  return destPath;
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

  if (runtimeState.status === "DOWNLOADED" || runtimeState.status === "DOWNLOADING") {
    return getUpdateState(db, deps);
  }

  if (!runtimeState.latestVersion || runtimeState.status === "IDLE" || runtimeState.status === "ERROR") {
    await checkForUpdates(db, deps);
  }

  if (runtimeState.status === "UP_TO_DATE") {
    return getUpdateState(db, deps);
  }

  const useNative = isNativeAutoUpdaterActive(deps) && hasNativeUpdateCandidate;
  const fallbackUrl = runtimeState.downloadUrl;
  if (!useNative && !fallbackUrl) {
    throw new DomainError(
      "RULE",
      "No compatible installer asset was found on this GitHub Release. Use the release link to download manually.",
    );
  }

  runtimeState.status = "DOWNLOADING";
  runtimeState.downloadProgress = 0;
  runtimeState.error = null;
  fallbackInstallerPath = null;

  const task = (async () => {
    try {
      if (useNative) {
        try {
          const updater = await ensureAutoUpdater(config, deps);
          await updater.downloadUpdate();
          runtimeState.downloadProgress = 100;
          runtimeState.status = "DOWNLOADED";
          runtimeState.error = null;
          return;
        } catch (nativeErr) {
          if (!fallbackUrl) {
            throw nativeErr;
          }
          // Automatic fallback to direct GitHub asset download if blockmap / latest.yml fails
        }
      }

      if (!fallbackUrl) {
        throw new Error("Installer download URL is missing.");
      }

      const downloadedPath = await downloadFallbackInstaller(
        fallbackUrl,
        runtimeState.latestVersion,
        deps,
      );
      fallbackInstallerPath = downloadedPath;
      runtimeState.downloadProgress = 100;
      runtimeState.status = "DOWNLOADED";
      runtimeState.error = null;
    } catch (err) {
      runtimeState.status = "ERROR";
      runtimeState.error = err instanceof Error ? err.message : "Update download failed.";
    } finally {
      activeDownloadPromise = null;
    }
  })();

  activeDownloadPromise = task;
  // Kick off background download immediately without blocking the IPC response
  // so SettingsPage polling renders live progress bar updates.
  void task;

  return getUpdateState(db, deps);
}

async function launchFallbackInstaller(
  filePath: string,
  platform: NodeJS.Platform,
  deps?: UpdaterDeps,
): Promise<void> {
  if (deps?.spawnInstaller) {
    await deps.spawnInstaller(filePath, platform);
    return;
  }
  if (platform === "darwin") {
    const errMsg = await shell.openPath(filePath);
    if (errMsg) {
      throw new Error(errMsg);
    }
    return;
  }
  if (platform === "linux") {
    try {
      chmodSync(filePath, 0o755);
    } catch {
      // Ignore chmod failures on read-only filesystems
    }
  }
  const spawnArgs = platform === "win32" ? ["/S", "--force-run"] : [];
  const child = spawn(filePath, spawnArgs, {
    detached: true,
    stdio: "ignore",
  });
  child.unref();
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
  if (activeDownloadPromise) {
    await activeDownloadPromise;
  }
  if (runtimeState.status !== "DOWNLOADED") {
    throw new DomainError("RULE", "Download an update before installing.");
  }

  // Run any due on-close SQLite backup BEFORE spawning the installer so the
  // Windows NSIS setup never races against an async backup delaying app exit.
  try {
    const backupConfig = getAutoBackupConfig(db);
    const shouldBackup =
      backupConfig.enabled &&
      backupConfig.directory.trim().length > 0 &&
      (backupConfig.schedule === "on_close" || backupConfig.schedule === "both");
    if (shouldBackup) {
      await runDatabaseBackup(db, {
        directory: backupConfig.directory,
        retentionCount: backupConfig.retentionCount,
      });
    }
  } catch {
    // Backup errors must never prevent applying an already-downloaded update
  }

  updaterQuitting = true;

  if (fallbackInstallerPath) {
    const targetPath = fallbackInstallerPath;
    await launchFallbackInstaller(targetPath, resolvePlatform(deps), deps);
    setImmediate(() => {
      if (deps?.quitApp) {
        deps.quitApp();
      } else {
        app.quit();
      }
    });
    return { installing: true };
  }

  const updater = await ensureAutoUpdater(config, deps);
  setImmediate(() => {
    // Silent (/S) + forceRunAfter (--force-run) installs cleanly into per-user AppData
    // with zero UAC / Administrator prompts and relaunches automatically.
    updater.quitAndInstall(true, true);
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
