import type { UserRole } from "@shared/ipc/auth";
import type {
  AppLanguage,
  AutoBackupConfigDto,
  AutoBackupStateDto,
  ShopSettingsDto,
  WindowMode,
} from "@shared/ipc/settings";
import {
  buildBackupFilename,
  formatBackupTimestamp,
  isAutoBackupFilename,
  MAX_RETENTION_COUNT,
  MIN_RETENTION_COUNT,
  shouldRunDailyBackup,
} from "../../../main/domain/backup";
import { todayDb } from "../../../main/domain/dates";
import type { MockModule } from "../mockApi";
import { getMockSessionRole, getMockSessionUsername, requireOwnerRole } from "./auth";
import {
  appendAuditLog,
  createDefaultAutoBackupState,
  getStore,
  replaceStore,
  resetDemoStore,
  saveStore,
  type StoreState,
} from "./store";

function ensureAutoBackup(store: StoreState): AutoBackupStateDto {
  if (!store.autoBackup) {
    store.autoBackup = createDefaultAutoBackupState();
  }
  return store.autoBackup;
}

function cloneAutoBackup(state: AutoBackupStateDto): AutoBackupStateDto {
  return {
    ...state,
    config: { ...state.config },
    files: state.files.map((f) => ({ ...f })),
  };
}

function runMockBackupSnapshot(store: StoreState, now: Date = new Date()): AutoBackupStateDto {
  const auto = ensureAutoBackup(store);
  const directory = auto.config.directory.trim();
  if (!directory) {
    auto.lastStatus = "ERROR";
    auto.lastError = "Choose a backup directory before running a backup.";
    saveStore();
    throw { code: "RULE", message: auto.lastError };
  }

  const filename = buildBackupFilename(now);
  const timestamp = formatBackupTimestamp(now);
  const snapshotCopy: StoreState = {
    ...store,
    backupSnapshots: {},
  };
  const serialized = JSON.stringify(snapshotCopy);
  const sizeBytes = typeof Blob !== "undefined" ? new Blob([serialized]).size : serialized.length;

  store.backupSnapshots[filename] = serialized;
  auto.files = [
    { filename, sizeBytes, createdAt: timestamp },
    ...auto.files.filter((f) => f.filename !== filename),
  ].slice(0, auto.config.retentionCount);
  auto.lastBackupAt = timestamp;
  auto.lastBackupFile = filename;
  auto.lastStatus = "OK";
  auto.lastError = null;
  saveStore();
  return cloneAutoBackup(auto);
}

let unloadHookRegistered = false;
function registerBrowserAutoBackupHook(): void {
  if (unloadHookRegistered || typeof window === "undefined") return;
  unloadHookRegistered = true;
  window.addEventListener("beforeunload", () => {
    const store = getStore();
    const auto = ensureAutoBackup(store);
    if (
      auto.config.enabled &&
      auto.config.directory.trim() &&
      (auto.config.schedule === "on_close" || auto.config.schedule === "both")
    ) {
      try {
        runMockBackupSnapshot(store);
      } catch {
        // Ignore unload snapshot errors
      }
    }
  });
}

registerBrowserAutoBackupHook();

const settingsMock: MockModule = {
  "settings:get": () => {
    return { ...getStore().settings };
  },

  "settings:save": (payload: unknown) => {
    requireOwnerRole();
    const store = getStore();
    const input = payload as ShopSettingsDto;
    const shopName = input.shopName?.trim() ?? "";
    if (!shopName) {
      throw { code: "VALIDATION", message: "Shop name is required." };
    }
    const taxRate = Number(input.defaultTaxRate);
    if (Number.isNaN(taxRate) || taxRate < 0 || taxRate > 100) {
      throw { code: "VALIDATION", message: "Tax rate must be between 0% and 100%." };
    }
    const rawQr = input.paymentQrDataUrl === undefined ? store.settings.paymentQrDataUrl ?? null : input.paymentQrDataUrl;
    if (
      rawQr &&
      rawQr !== "" &&
      !/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(rawQr)
    ) {
      throw { code: "VALIDATION", message: "Upload a valid PNG, JPEG, or WebP QR image." };
    }
    const currencySymbol = input.currencySymbol?.trim() || store.settings.currencySymbol || "₹";
    const numberLocale =
      input.numberLocale === "en-US" || input.numberLocale === "en-IN"
        ? input.numberLocale
        : store.settings.numberLocale ?? "en-IN";
    const taxLabel = input.taxLabel?.trim() || store.settings.taxLabel || "GST";
    const taxIdLabel = input.taxIdLabel?.trim() || store.settings.taxIdLabel || "GSTIN";
    store.settings = {
      shopName,
      address: input.address?.trim() ?? "",
      phone: input.phone?.trim() ?? "",
      panVatNo: input.panVatNo?.trim() ?? "",
      defaultTaxRate: taxRate,
      receiptFooter: input.receiptFooter?.trim() ?? "",
      paymentQrLabel: input.paymentQrLabel !== undefined ? input.paymentQrLabel.trim() : store.settings.paymentQrLabel ?? "",
      paymentQrDataUrl: rawQr || null,
      currencySymbol,
      numberLocale,
      taxLabel,
      taxIdLabel,
    };
    saveStore();
    return { ...store.settings };
  },

  "language:get": () => {
    return { language: getStore().appLanguage ?? "en" };
  },

  "language:set": (payload: unknown) => {
    const store = getStore();
    const input = (payload ?? {}) as { language?: AppLanguage };
    const language: AppLanguage = input.language === "ne" ? "ne" : "en";
    store.appLanguage = language;
    saveStore();
    return { language };
  },

  "window:getMode": () => {
    return { mode: getStore().windowMode ?? "windowed" };
  },

  "window:setMode": (payload: unknown) => {
    const store = getStore();
    const input = (payload ?? {}) as { mode?: WindowMode };
    const mode: WindowMode =
      input.mode === "windowed" || input.mode === "bordered" || input.mode === "borderless"
        ? input.mode
        : "windowed";
    store.windowMode = mode;
    saveStore();

    if (typeof document !== "undefined") {
      if (mode === "borderless") {
        if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
          void document.documentElement.requestFullscreen().catch(() => {});
        }
      } else if (document.fullscreenElement && document.exitFullscreen) {
        void document.exitFullscreen().catch(() => {});
      }
    }

    return { mode };
  },

  "staff:list": () => {
    requireOwnerRole();
    const store = getStore();
    return store.users.map((u) => ({
      id: u.id,
      username: u.username,
      role: u.role,
      active: u.active,
    }));
  },

  "staff:create": (payload: unknown) => {
    requireOwnerRole();
    const store = getStore();
    const input = payload as { username: string; password: string; role: UserRole };
    const username = input.username?.trim() ?? "";
    if (!username) {
      throw { code: "VALIDATION", message: "Username is required." };
    }
    if (!input.password || input.password.length < 8) {
      throw { code: "VALIDATION", message: "Password must be at least 8 characters." };
    }
    if (store.users.some((u) => u.username.toLowerCase() === username.toLowerCase())) {
      throw { code: "CONFLICT", message: "That username already exists." };
    }
    const created = {
      id: store.nextIds.user++,
      username,
      password: input.password,
      role: input.role,
      active: true,
    };
    store.users.push(created);
    saveStore();
    return {
      id: created.id,
      username: created.username,
      role: created.role,
      active: created.active,
    };
  },

  "staff:toggleActive": (payload: unknown) => {
    requireOwnerRole();
    const store = getStore();
    const input = payload as { id: number };
    const user = store.users.find((u) => u.id === input.id);
    if (!user) {
      throw { code: "NOT_FOUND", message: "Staff account not found." };
    }
    if (
      user.active &&
      getMockSessionUsername()?.toLowerCase() === user.username.toLowerCase()
    ) {
      throw { code: "RULE", message: "You cannot disable your own active session account." };
    }
    if (user.role === "owner" && user.active) {
      const activeOwners = store.users.filter((u) => u.role === "owner" && u.active).length;
      if (activeOwners <= 1) {
        throw { code: "RULE", message: "At least one active owner account is required." };
      }
    }
    user.active = !user.active;
    saveStore();
    return {
      id: user.id,
      username: user.username,
      role: user.role,
      active: user.active,
    };
  },

  "staff:updateRole": (payload: unknown) => {
    requireOwnerRole();
    const store = getStore();
    const input = payload as { id: number; role: UserRole };
    const user = store.users.find((u) => u.id === input.id);
    if (!user) {
      throw { code: "NOT_FOUND", message: "Staff account not found." };
    }
    if (user.role === "owner" && input.role !== "owner" && user.active) {
      const activeOwners = store.users.filter((u) => u.role === "owner" && u.active).length;
      if (activeOwners <= 1) {
        throw { code: "RULE", message: "At least one active owner account is required." };
      }
    }
    user.role = input.role;
    saveStore();
    return {
      id: user.id,
      username: user.username,
      role: user.role,
      active: user.active,
    };
  },

  "staff:resetPassword": (payload: unknown) => {
    requireOwnerRole();
    const store = getStore();
    const input = payload as { id: number; password: string };
    const user = store.users.find((u) => u.id === input.id);
    if (!user) {
      throw { code: "NOT_FOUND", message: "Staff account not found." };
    }
    if (!input.password || input.password.length < 8) {
      throw { code: "VALIDATION", message: "Password must be at least 8 characters." };
    }
    user.password = input.password;
    saveStore();
    return { updated: true };
  },

  "backup:export": () => {
    requireOwnerRole();
    const store = getStore();
    return {
      filename: `stockbill-backup-${todayDb()}.json`,
      content: JSON.stringify(store, null, 2),
    };
  },

  "backup:import": (payload: unknown) => {
    requireOwnerRole();
    const input = payload as { content: string };
    let parsed: StoreState;
    try {
      parsed = JSON.parse(input.content) as StoreState;
    } catch {
      throw { code: "VALIDATION", message: "Invalid JSON backup file." };
    }
    if (
      !parsed ||
      parsed.version !== 1 ||
      !Array.isArray(parsed.products) ||
      !Array.isArray(parsed.suppliers) ||
      !parsed.settings
    ) {
      throw { code: "VALIDATION", message: "This file is not a valid StockBill backup." };
    }
    replaceStore(parsed);
    return { restored: true };
  },

  "backup:resetDemo": () => {
    requireOwnerRole();
    resetDemoStore();
    return { reset: true };
  },

  "backup:getAutoConfig": () => {
    requireOwnerRole();
    const store = getStore();
    const auto = ensureAutoBackup(store);
    if (
      auto.config.enabled &&
      auto.config.directory.trim() &&
      (auto.config.schedule === "daily" || auto.config.schedule === "both") &&
      shouldRunDailyBackup(auto.lastBackupAt)
    ) {
      return runMockBackupSnapshot(store);
    }
    return cloneAutoBackup(auto);
  },

  "backup:saveAutoConfig": (payload: unknown) => {
    requireOwnerRole();
    const store = getStore();
    const auto = ensureAutoBackup(store);
    const input = payload as AutoBackupConfigDto;
    const directory = input.directory?.trim() ?? "";
    const retentionRaw = Number(input.retentionCount);
    if (
      !Number.isInteger(retentionRaw) ||
      retentionRaw < MIN_RETENTION_COUNT ||
      retentionRaw > MAX_RETENTION_COUNT
    ) {
      throw {
        code: "VALIDATION",
        message: `Retention must be between ${MIN_RETENTION_COUNT} and ${MAX_RETENTION_COUNT} backups.`,
      };
    }
    if (input.enabled && !directory) {
      throw {
        code: "VALIDATION",
        message: "Choose a backup directory to enable automated backups.",
        fields: { directory: "Choose a backup directory." },
      };
    }
    auto.config = {
      enabled: Boolean(input.enabled),
      directory,
      schedule:
        input.schedule === "daily" || input.schedule === "on_close" || input.schedule === "both"
          ? input.schedule
          : "both",
      retentionCount: retentionRaw,
    };
    auto.files = auto.files.slice(0, auto.config.retentionCount);
    saveStore();
    return cloneAutoBackup(auto);
  },

  "backup:chooseDirectory": async () => {
    requireOwnerRole();
    const store = getStore();
    const auto = ensureAutoBackup(store);
    if (typeof window !== "undefined") {
      const w = window as Window & {
        showDirectoryPicker?: (opts?: { mode?: string }) => Promise<{ name: string }>;
      };
      if (typeof w.showDirectoryPicker === "function") {
        try {
          const handle = await w.showDirectoryPicker({ mode: "readwrite" });
          return { canceled: false, directory: handle.name };
        } catch (err) {
          if (err instanceof Error && err.name === "AbortError") {
            return { canceled: true, directory: null };
          }
          // Browser iframe sandbox blocks File System Access API; keep editable folder path
        }
      }
    }
    return {
      canceled: false,
      directory: auto.config.directory || "StockBill Backups",
    };
  },

  "backup:runNow": () => {
    requireOwnerRole();
    const store = getStore();
    const result = runMockBackupSnapshot(store);
    appendAuditLog(store, {
      actorUsername: getMockSessionUsername() ?? "owner",
      actorRole: getMockSessionRole() ?? "owner",
      action: "BACKUP_CREATED",
      entityType: "backup",
      summary: `Created SQLite backup snapshot ${result.lastBackupFile ?? ""}`,
    });
    saveStore();
    return result;
  },

  "backup:restoreAuto": (payload: unknown) => {
    requireOwnerRole();
    const store = getStore();
    const { filename } = payload as { filename: string };
    if (!isAutoBackupFilename(filename)) {
      throw { code: "VALIDATION", message: "Invalid automated backup filename." };
    }
    const rawSnapshot = store.backupSnapshots?.[filename];
    if (rawSnapshot) {
      const savedFiles = store.autoBackup.files;
      const savedConfig = store.autoBackup.config;
      const savedSnapshots = { ...store.backupSnapshots };
      const parsed = JSON.parse(rawSnapshot) as StoreState;
      parsed.backupSnapshots = savedSnapshots;
      parsed.autoBackup = {
        ...parsed.autoBackup,
        config: savedConfig,
        files: savedFiles,
      };
      replaceStore(parsed);
    }
    const nextStore = getStore();
    appendAuditLog(nextStore, {
      actorUsername: getMockSessionUsername() ?? "owner",
      actorRole: getMockSessionRole() ?? "owner",
      action: "BACKUP_RESTORED",
      entityType: "backup",
      entityId: filename,
      summary: `Restored SQLite database from ${filename}`,
    });
    saveStore();
    return cloneAutoBackup(ensureAutoBackup(nextStore));
  },

  "audit:list": (payload: unknown) => {
    requireOwnerRole();
    const store = getStore();
    const filter = (payload ?? {}) as { limit?: number; entityType?: string; actor?: string };
    let rows = [...store.auditLogs];
    if (filter.entityType && filter.entityType.trim()) {
      rows = rows.filter((r) => r.entityType === filter.entityType!.trim());
    }
    if (filter.actor && filter.actor.trim()) {
      const q = filter.actor.trim().toLowerCase();
      rows = rows.filter((r) => r.actorUsername.toLowerCase().includes(q));
    }
    const limit = Math.max(1, Math.min(500, filter.limit ?? 150));
    return rows.slice(0, limit);
  },

  "pdf:saveCurrent": () => {
    if (typeof window !== "undefined" && typeof window.print === "function") {
      window.print();
    }
    return { canceled: false, filePath: null, webFallback: true };
  },
};

export default settingsMock;
