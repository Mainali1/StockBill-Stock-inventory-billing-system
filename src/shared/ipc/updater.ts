export type UpdateStatus =
  | "IDLE"
  | "CHECKING"
  | "UP_TO_DATE"
  | "AVAILABLE"
  | "DOWNLOADING"
  | "DOWNLOADED"
  | "ERROR";

export interface UpdaterConfigDto {
  autoCheckOnLaunch: boolean;
  repoOwner: string;
  repoName: string;
}

export interface UpdateStateDto {
  currentVersion: string;
  latestVersion: string | null;
  releaseName: string | null;
  releaseDate: string | null;
  releaseNotes: string | null;
  releaseUrl: string | null;
  downloadUrl?: string | null;
  autoInstallNote?: string | null;
  downloadProgress: number | null;
  status: UpdateStatus;
  error: string | null;
  lastCheckedAt: string | null;
  canAutoInstall: boolean;
  config: UpdaterConfigDto;
}

export interface UpdaterChannels {
  "updater:getState": { in: void; out: UpdateStateDto };
  "updater:saveConfig": { in: UpdaterConfigDto; out: UpdateStateDto };
  "updater:check": { in: void; out: UpdateStateDto };
  "updater:download": { in: void; out: UpdateStateDto };
  "updater:install": { in: void; out: { installing: boolean } };
}
