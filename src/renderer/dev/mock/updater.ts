import type { UpdaterConfigDto, UpdateStateDto } from "@shared/ipc/updater";
import { formatBackupTimestamp } from "../../../main/domain/backup";
import {
  isNewerVersion,
  isValidGithubSegment,
  normalizeVersion,
} from "../../../main/domain/updater";
import type { MockModule } from "../mockApi";
import { requireOwnerRole } from "./auth";
import { createDefaultUpdaterConfig, getStore, saveStore } from "./store";

const CURRENT_WEB_VERSION = "1.0.0";

const runtime: Omit<UpdateStateDto, "config" | "currentVersion" | "canAutoInstall"> = {
  latestVersion: null,
  releaseName: null,
  releaseDate: null,
  releaseNotes: null,
  releaseUrl: null,
  downloadUrl: null,
  autoInstallNote:
    "In-app installer replacement runs inside packaged desktop builds. Use the GitHub Release link during development.",
  downloadProgress: null,
  status: "IDLE",
  error: null,
  lastCheckedAt: null,
};

function ensureConfig(): UpdaterConfigDto {
  const store = getStore();
  if (!store.updaterConfig) {
    store.updaterConfig = createDefaultUpdaterConfig();
  }
  return store.updaterConfig;
}

function getSnapshot(): UpdateStateDto {
  const config = ensureConfig();
  return {
    currentVersion: CURRENT_WEB_VERSION,
    latestVersion: runtime.latestVersion,
    releaseName: runtime.releaseName,
    releaseDate: runtime.releaseDate,
    releaseNotes: runtime.releaseNotes,
    releaseUrl: runtime.releaseUrl,
    downloadUrl: runtime.downloadUrl,
    autoInstallNote: runtime.autoInstallNote,
    downloadProgress: runtime.downloadProgress,
    status: runtime.status,
    error: runtime.error,
    lastCheckedAt: runtime.lastCheckedAt,
    canAutoInstall: false,
    config: { ...config },
  };
}

const updaterMock: MockModule = {
  "updater:getState": () => getSnapshot(),

  "updater:saveConfig": (payload: unknown) => {
    requireOwnerRole();
    const input = payload as UpdaterConfigDto;
    const repoOwner = input.repoOwner?.trim() ?? "";
    const repoName = input.repoName?.trim() ?? "";
    if (!isValidGithubSegment(repoOwner)) {
      throw { code: "VALIDATION", message: "Enter a valid GitHub repository owner." };
    }
    if (!isValidGithubSegment(repoName)) {
      throw { code: "VALIDATION", message: "Enter a valid GitHub repository name." };
    }
    const store = getStore();
    store.updaterConfig = {
      autoCheckOnLaunch: Boolean(input.autoCheckOnLaunch),
      repoOwner,
      repoName,
    };
    saveStore();
    return getSnapshot();
  },

  "updater:check": async () => {
    const config = ensureConfig();
    runtime.status = "CHECKING";
    runtime.error = null;
    runtime.lastCheckedAt = formatBackupTimestamp(new Date());

    try {
      const response = await fetch(
        `https://api.github.com/repos/${config.repoOwner}/${config.repoName}/releases/latest`,
        { headers: { Accept: "application/vnd.github+json" } },
      );

      if (response.status === 404) {
        runtime.status = "UP_TO_DATE";
        runtime.latestVersion = CURRENT_WEB_VERSION;
        runtime.releaseName = null;
        runtime.releaseDate = null;
        runtime.releaseNotes = `No releases published yet on ${config.repoOwner}/${config.repoName}.`;
        runtime.releaseUrl = `https://github.com/${config.repoOwner}/${config.repoName}/releases`;
        runtime.downloadUrl = null;
        return getSnapshot();
      }

      if (!response.ok) {
        throw new Error(`GitHub Releases responded with HTTP ${response.status}.`);
      }

      const data = (await response.json()) as {
        tag_name?: string;
        name?: string;
        published_at?: string;
        body?: string;
        html_url?: string;
        assets?: { name?: string; browser_download_url?: string }[];
      };
      const latestVersion = data.tag_name ? normalizeVersion(data.tag_name) : CURRENT_WEB_VERSION;
      runtime.latestVersion = latestVersion;
      runtime.releaseName = data.name ?? data.tag_name ?? `v${latestVersion}`;
      runtime.releaseDate = data.published_at ? data.published_at.slice(0, 10) : null;
      runtime.releaseNotes = data.body?.trim() || null;
      runtime.releaseUrl =
        data.html_url ??
        `https://github.com/${config.repoOwner}/${config.repoName}/releases/latest`;
      runtime.downloadUrl =
        data.assets?.find((a) => a.name && (a.name.endsWith(".exe") || a.name.endsWith(".AppImage") || a.name.endsWith(".dmg")))
          ?.browser_download_url ?? null;
      runtime.status = isNewerVersion(latestVersion, CURRENT_WEB_VERSION)
        ? "AVAILABLE"
        : "UP_TO_DATE";
    } catch (err) {
      runtime.status = "ERROR";
      runtime.error =
        err instanceof Error ? err.message : "Could not check GitHub Releases.";
    }
    return getSnapshot();
  },

  "updater:download": () => {
    requireOwnerRole();
    throw {
      code: "RULE",
      message:
        "In-app installer updates run inside the packaged desktop app. Use the GitHub Release link to download the installer.",
    };
  },

  "updater:install": () => {
    requireOwnerRole();
    throw {
      code: "RULE",
      message: "Restart & install runs inside the packaged desktop app.",
    };
  },
};

export default updaterMock;
