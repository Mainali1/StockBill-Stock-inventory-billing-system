import type { UserRole } from "@shared/ipc/auth";
import type {
  AutoBackupConfigDto,
  AutoBackupStateDto,
  ShopSettingsDto,
} from "@shared/ipc/settings";
import {
  buildBackupFilename,
  formatBackupTimestamp,
  MAX_RETENTION_COUNT,
  MIN_RETENTION_COUNT,
  shouldRunDailyBackup,
} from "../../../main/domain/backup";
import { todayDb } from "../../../main/domain/dates";
import type { MockModule } from "../mockApi";
import { getMockSessionUsername, requireOwnerRole } from "./auth";
import {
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
  const serialized = JSON.stringify(store);
  const sizeBytes = typeof Blob !== "undefined" ? new Blob([serialized]).size : serialized.length;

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
    store.settings = {
      shopName,
      address: input.address?.trim() ?? "",
      phone: input.phone?.trim() ?? "",
      panVatNo: input.panVatNo?.trim() ?? "",
      defaultTaxRate: taxRate,
      receiptFooter: input.receiptFooter?.trim() ?? "",
    };
    saveStore();
    return { ...store.settings };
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
    return runMockBackupSnapshot(store);
  },
};

export default settingsMock;
