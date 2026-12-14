import React, { useCallback, useEffect, useState } from "react";
import type { UserRole } from "@shared/ipc/auth";
import type {
  AppLanguage,
  AuditLogDto,
  AutoBackupSchedule,
  AutoBackupStateDto,
  NumberLocale,
  ShopSettingsDto,
  StaffUserDto,
  WindowMode,
} from "@shared/ipc/settings";
import type {
  SyncConfigDto,
  SyncMode,
  SyncStatusDto,
} from "@shared/ipc/sync";
import type { UpdateStateDto } from "@shared/ipc/updater";
import { call } from "../api";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Button, Field, Select, TextInput } from "../components/Controls";
import { Loading } from "../components/EmptyState";
import { NavBar } from "../components/NavBar";
import { PageFrame } from "../components/PageFrame";
import { PageHeader } from "../components/PageHeader";
import { Panel } from "../components/Panel";
import { Stamp } from "../components/Stamp";
import { useToast } from "../components/Toast";
import { useTranslation } from "../i18n";
import { setMoneyFormatConfig } from "../money";
import { useSyncRefresh } from "../sync/events";

export function SettingsPage(): React.JSX.Element {
  const { success, error: toastError } = useToast();
  const { language, setLanguage, t } = useTranslation();

  const [role, setRole] = useState<UserRole>("owner");
  const [currentUsername, setCurrentUsername] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<ShopSettingsDto>({
    shopName: "",
    address: "",
    phone: "",
    panVatNo: "",
    defaultTaxRate: 13,
    receiptFooter: "",
    paymentQrLabel: "",
    paymentQrDataUrl: null,
    currencySymbol: "Rs.",
    numberLocale: "en-IN",
    taxLabel: "VAT",
    taxIdLabel: "PAN / VAT No.",
  });
  const [savingSettings, setSavingSettings] = useState(false);

  const [staff, setStaff] = useState<StaffUserDto[]>([]);
  const [newUsername, setNewUsername] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newRole, setNewRole] = useState<UserRole>("cashier");
  const [staffError, setStaffError] = useState<string | null>(null);
  const [creatingStaff, setCreatingStaff] = useState(false);
  const [busyStaffId, setBusyStaffId] = useState<number | null>(null);
  const [resetPasswordUserId, setResetPasswordUserId] = useState<number | null>(null);
  const [resetPasswordValue, setResetPasswordValue] = useState("");
  const [savingPasswordReset, setSavingPasswordReset] = useState(false);

  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [exportingBackup, setExportingBackup] = useState(false);
  const [restoringJson, setRestoringJson] = useState(false);
  const [resettingDemo, setResettingDemo] = useState(false);

  const [autoBackup, setAutoBackup] = useState<AutoBackupStateDto>({
    config: {
      enabled: false,
      directory: "",
      schedule: "both",
      retentionCount: 14,
    },
    lastBackupAt: null,
    lastBackupFile: null,
    lastStatus: "NEVER",
    lastError: null,
    files: [],
  });
  const [savingAutoBackup, setSavingAutoBackup] = useState(false);
  const [runningBackupNow, setRunningBackupNow] = useState(false);
  const [restoringBackupFile, setRestoringBackupFile] = useState<string | null>(null);
  const [restoringInFlight, setRestoringInFlight] = useState(false);
  const [choosingDirectory, setChoosingDirectory] = useState(false);
  const [autoBackupError, setAutoBackupError] = useState<string | null>(null);

  const [auditLogs, setAuditLogs] = useState<AuditLogDto[]>([]);
  const [auditEntityFilter, setAuditEntityFilter] = useState("");
  const [auditActorFilter, setAuditActorFilter] = useState("");

  const [updateState, setUpdateState] = useState<UpdateStateDto>({
    currentVersion: "0.0.0",
    latestVersion: null,
    releaseName: null,
    releaseDate: null,
    releaseNotes: null,
    releaseUrl: null,
    downloadProgress: null,
    status: "IDLE",
    error: null,
    lastCheckedAt: null,
    canAutoInstall: false,
    config: {
      autoCheckOnLaunch: false,
      repoOwner: "Mainali1",
      repoName: "StockBill-Stock-inventory-billing-system",
    },
  });
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [savingUpdaterConfig, setSavingUpdaterConfig] = useState(false);
  const [downloadingUpdate, setDownloadingUpdate] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [updaterError, setUpdaterError] = useState<string | null>(null);
  const [windowMode, setWindowMode] = useState<WindowMode>("windowed");
  const [savingWindowMode, setSavingWindowMode] = useState(false);

  const [syncConfig, setSyncConfig] = useState<SyncConfigDto>({
    mode: "standalone",
    hostPort: 38450,
    pairingKey: "",
    hostUrl: "",
    terminalName: "Main Counter",
  });
  const [syncStatus, setSyncStatus] = useState<SyncStatusDto>({
    mode: "standalone",
    state: "STANDALONE",
    revision: 1,
    listenUrls: [],
    error: null,
    lastSyncAt: null,
    connectedTerminals: [],
    hostShopName: null,
  });
  const [savingSync, setSavingSync] = useState(false);
  const [testingSync, setTestingSync] = useState(false);
  const [regeneratingKey, setRegeneratingKey] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [copiedText, setCopiedText] = useState<string | null>(null);

  const refreshSyncInfo = useCallback(async () => {
    try {
      const [cfg, st] = await Promise.all([
        call("sync:getConfig", undefined).catch(() => null),
        call("sync:getStatus", undefined).catch(() => null),
      ]);
      if (cfg && typeof cfg === "object" && "mode" in cfg) {
        setSyncConfig(cfg);
      }
      if (st && typeof st === "object" && "mode" in st) {
        setSyncStatus(st);
      }
    } catch {
      // ignore partial mocks
    }
  }, []);

  const loadAll = useCallback(async () => {
    try {
      setLoading(true);
      const [status, s, users, backupState, updater, logs, winMode, syncCfg, syncSt] =
        await Promise.all([
          call("auth:status", undefined),
          call("settings:get", undefined),
          call("staff:list", undefined),
          call("backup:getAutoConfig", undefined).catch(() => null),
          call("updater:getState", undefined).catch(() => null),
          call("audit:list", { limit: 150 }).catch(() => []),
          call("window:getMode", undefined).catch(() => null),
          call("sync:getConfig", undefined).catch(() => null),
          call("sync:getStatus", undefined).catch(() => null),
        ]);
      if (status?.role) setRole(status.role);
      if (status?.username) setCurrentUsername(status.username);
      setSettings((prev) => ({
        ...prev,
        ...s,
        currencySymbol: s.currencySymbol ?? prev.currencySymbol ?? "Rs.",
        numberLocale: s.numberLocale ?? prev.numberLocale ?? "en-IN",
        taxLabel: s.taxLabel ?? prev.taxLabel ?? "VAT",
        taxIdLabel: s.taxIdLabel ?? prev.taxIdLabel ?? "PAN / VAT No.",
      }));
      setMoneyFormatConfig({
        currencySymbol: s.currencySymbol,
        numberLocale: s.numberLocale,
        taxLabel: s.taxLabel,
        taxIdLabel: s.taxIdLabel,
      });
      window.dispatchEvent(new CustomEvent("stockbill:settings-updated"));
      setStaff(users);
      if (backupState) {
        setAutoBackup(backupState);
      }
      if (updater) {
        setUpdateState(updater);
      }
      if (Array.isArray(logs)) {
        setAuditLogs(logs);
      }
      if (
        winMode &&
        (winMode.mode === "windowed" ||
          winMode.mode === "bordered" ||
          winMode.mode === "borderless")
      ) {
        setWindowMode(winMode.mode);
      }
      if (syncCfg && typeof syncCfg === "object" && "mode" in syncCfg) {
        setSyncConfig(syncCfg);
      }
      if (syncSt && typeof syncSt === "object" && "mode" in syncSt) {
        setSyncStatus(syncSt);
      }
    } catch (err) {
      toastError(err instanceof Error ? err.message : "Failed to load settings.");
    } finally {
      setLoading(false);
    }
  }, [toastError]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useSyncRefresh(["all", "settings", "staff", "audit", "sales", "inventory"], () => {
    void refreshSyncInfo();
  });

  useEffect(() => {
    const onWindowModeEvent = (evt: Event) => {
      const detail = (evt as CustomEvent<WindowMode>).detail;
      if (detail === "windowed" || detail === "bordered" || detail === "borderless") {
        setWindowMode(detail);
      }
    };
    window.addEventListener("stockbill:window-mode", onWindowModeEvent);
    return () => window.removeEventListener("stockbill:window-mode", onWindowModeEvent);
  }, []);

  useEffect(() => {
    if (updateState.status !== "DOWNLOADING" && updateState.status !== "CHECKING") return;
    const timer = setInterval(() => {
      call("updater:getState", undefined)
        .then((next) => {
          if (next) {
            setUpdateState(next);
            if (next.status === "DOWNLOADED") {
              success(`Update v${next.latestVersion} is ready to install.`);
            } else if (next.status === "ERROR" && next.error) {
              setUpdaterError(next.error);
            }
          }
        })
        .catch(() => {});
    }, 400);
    return () => clearInterval(timer);
  }, [updateState.status, success]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingSettings) return;
    setSavingSettings(true);
    try {
      const saved = await call("settings:save", settings);
      setSettings((prev) => ({
        ...prev,
        ...saved,
        currencySymbol: saved.currencySymbol ?? prev.currencySymbol ?? "Rs.",
        numberLocale: saved.numberLocale ?? prev.numberLocale ?? "en-IN",
        taxLabel: saved.taxLabel ?? prev.taxLabel ?? "VAT",
        taxIdLabel: saved.taxIdLabel ?? prev.taxIdLabel ?? "PAN / VAT No.",
      }));
      setMoneyFormatConfig({
        currencySymbol: saved.currencySymbol ?? settings.currencySymbol,
        numberLocale: saved.numberLocale ?? settings.numberLocale,
        taxLabel: saved.taxLabel ?? settings.taxLabel,
        taxIdLabel: saved.taxIdLabel ?? settings.taxIdLabel,
      });
      window.dispatchEvent(new CustomEvent("stockbill:settings-updated"));
      window.dispatchEvent(
        new CustomEvent("stockbill:sync-event", {
          detail: { revision: Date.now(), domains: ["settings"], channel: "settings:save" },
        }),
      );
      success("Shop profile and tax settings saved.");
    } catch (err) {
      toastError(err instanceof Error ? err.message : "Failed to save settings.");
    } finally {
      setSavingSettings(false);
    }
  };

  const handlePaymentQrFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!/^image\/(png|jpeg|jpg|webp)$/i.test(file.type)) {
      toastError(t("set.paymentQrInvalid"));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const rawDataUrl = typeof reader.result === "string" ? reader.result : "";
      if (!rawDataUrl) {
        toastError(t("set.paymentQrInvalid"));
        return;
      }
      const applyDataUrl = (url: string) => {
        if (url.length > 700_000) {
          toastError(t("set.paymentQrInvalid"));
          return;
        }
        setSettings((s) => ({ ...s, paymentQrDataUrl: url }));
      };
      if (typeof Image === "undefined" || typeof document === "undefined") {
        applyDataUrl(rawDataUrl);
        return;
      }
      const img = new Image();
      img.onload = () => {
        const maxSide = 480;
        const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
        const targetW = Math.max(1, Math.round(img.width * scale));
        const targetH = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx2d = canvas.getContext("2d");
        if (!ctx2d) {
          applyDataUrl(rawDataUrl);
          return;
        }
        ctx2d.drawImage(img, 0, 0, targetW, targetH);
        const compressed = canvas.toDataURL("image/png");
        applyDataUrl(compressed.length <= rawDataUrl.length ? compressed : rawDataUrl);
      };
      img.onerror = () => applyDataUrl(rawDataUrl);
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
  };

  const handleCreateStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creatingStaff) return;
    setStaffError(null);
    setCreatingStaff(true);
    try {
      const created = await call("staff:create", {
        username: newUsername,
        password: newPassword,
        role: newRole,
      });
      setStaff((prev) => [...prev, created]);
      setNewUsername("");
      setNewPassword("");
      success(`Account ${created.username} created.`);
    } catch (err) {
      setStaffError(err instanceof Error ? err.message : "Failed to create account.");
    } finally {
      setCreatingStaff(false);
    }
  };

  const handleToggleStaff = async (id: number) => {
    if (busyStaffId !== null) return;
    setBusyStaffId(id);
    try {
      const updated = await call("staff:toggleActive", { id });
      setStaff((prev) => prev.map((u) => (u.id === id ? updated : u)));
      success(`Updated ${updated.username}.`);
    } catch (err) {
      toastError(err instanceof Error ? err.message : "Could not update account.");
    } finally {
      setBusyStaffId(null);
    }
  };

  const handleChangeStaffRole = async (id: number, nextRole: UserRole) => {
    if (busyStaffId !== null) return;
    setBusyStaffId(id);
    try {
      const updated = await call("staff:updateRole", { id, role: nextRole });
      setStaff((prev) => prev.map((u) => (u.id === id ? updated : u)));
      success(
        `${updated.username} role set to ${updated.role === "cashier" ? "Desk Clerk" : "Owner"}.`,
      );
    } catch (err) {
      toastError(err instanceof Error ? err.message : "Could not change role.");
    } finally {
      setBusyStaffId(null);
    }
  };

  const handleResetStaffPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (resetPasswordUserId === null || savingPasswordReset) return;
    if (resetPasswordValue.length < 8) {
      toastError("Password must be at least 8 characters.");
      return;
    }
    setSavingPasswordReset(true);
    try {
      await call("staff:resetPassword", {
        id: resetPasswordUserId,
        password: resetPasswordValue,
      });
      setResetPasswordUserId(null);
      setResetPasswordValue("");
      success("Staff password updated.");
    } catch (err) {
      toastError(err instanceof Error ? err.message : "Failed to reset password.");
    } finally {
      setSavingPasswordReset(false);
    }
  };

  const handleDownloadBackup = async () => {
    if (exportingBackup) return;
    setExportingBackup(true);
    try {
      const res = await call("backup:export", undefined);
      const blob = new Blob([res.content], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = res.filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      success(`Downloaded ${res.filename}`);
    } catch (err) {
      toastError(err instanceof Error ? err.message : "Backup export failed.");
    } finally {
      setExportingBackup(false);
    }
  };

  const handleImportBackup = (file: File) => {
    if (restoringJson) return;
    setRestoringJson(true);
    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result !== "string") {
        setRestoringJson(false);
        return;
      }
      try {
        await call("backup:import", { content: reader.result });
        success("Backup restored successfully.");
        await loadAll();
      } catch (err) {
        toastError(err instanceof Error ? err.message : "Failed to restore backup.");
      } finally {
        setRestoringJson(false);
      }
    };
    reader.onerror = () => {
      setRestoringJson(false);
      toastError("Failed to read backup file.");
    };
    reader.readAsText(file);
  };

  const handleResetDemo = async () => {
    if (resettingDemo) return;
    setResettingDemo(true);
    try {
      await call("backup:resetDemo", undefined);
      setResetConfirmOpen(false);
      success("Demo data reset.");
      await loadAll();
    } catch (err) {
      toastError(err instanceof Error ? err.message : "Failed to reset demo data.");
    } finally {
      setResettingDemo(false);
    }
  };

  const handleChooseBackupDirectory = async () => {
    setChoosingDirectory(true);
    setAutoBackupError(null);
    try {
      const res = await call("backup:chooseDirectory", undefined);
      if (!res.canceled && res.directory) {
        setAutoBackup((prev) => ({
          ...prev,
          config: { ...prev.config, directory: res.directory ?? prev.config.directory },
        }));
      }
    } catch (err) {
      setAutoBackupError(err instanceof Error ? err.message : "Could not select directory.");
    } finally {
      setChoosingDirectory(false);
    }
  };

  const handleSaveAutoBackup = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingAutoBackup(true);
    setAutoBackupError(null);
    try {
      const updated = await call("backup:saveAutoConfig", autoBackup.config);
      setAutoBackup(updated);
      success(
        updated.config.enabled
          ? "Automated SQLite backup schedule saved."
          : "Automated SQLite backups paused.",
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to save backup schedule.";
      setAutoBackupError(msg);
      toastError(msg);
    } finally {
      setSavingAutoBackup(false);
    }
  };

  const handleRunBackupNow = async () => {
    setRunningBackupNow(true);
    setAutoBackupError(null);
    try {
      await call("backup:saveAutoConfig", autoBackup.config);
      const updated = await call("backup:runNow", undefined);
      setAutoBackup(updated);
      success(
        updated.lastBackupFile
          ? `Backup created: ${updated.lastBackupFile}`
          : "Database backup completed.",
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Database backup failed.";
      setAutoBackupError(msg);
      toastError(msg);
    } finally {
      setRunningBackupNow(false);
    }
  };

  const handleConfirmRestoreAutoBackup = async () => {
    if (!restoringBackupFile) return;
    setRestoringInFlight(true);
    setAutoBackupError(null);
    try {
      const updated = await call("backup:restoreAuto", { filename: restoringBackupFile });
      setAutoBackup(updated);
      success(`Restored database from ${restoringBackupFile}`);
      setRestoringBackupFile(null);
      await loadAll();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not restore backup.";
      setAutoBackupError(msg);
      toastError(msg);
    } finally {
      setRestoringInFlight(false);
    }
  };

  const loadAuditLogsFiltered = async (entityType: string, actor: string) => {
    try {
      const rows = await call("audit:list", {
        limit: 150,
        entityType: entityType || undefined,
        actor: actor.trim() || undefined,
      });
      setAuditLogs(rows);
    } catch (err) {
      toastError(err instanceof Error ? err.message : "Could not load audit log.");
    }
  };

  const handleSaveUpdaterConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingUpdaterConfig(true);
    setUpdaterError(null);
    try {
      const updated = await call("updater:saveConfig", updateState.config);
      setUpdateState(updated);
      success("GitHub update settings saved.");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to save update settings.";
      setUpdaterError(msg);
      toastError(msg);
    } finally {
      setSavingUpdaterConfig(false);
    }
  };

  const handleCheckUpdates = async () => {
    setCheckingUpdates(true);
    setUpdaterError(null);
    try {
      await call("updater:saveConfig", updateState.config).catch(() => null);
      const next = await call("updater:check", undefined);
      setUpdateState(next);
      if (next.status === "AVAILABLE") {
        success(`Update v${next.latestVersion} is available on GitHub.`);
      } else if (next.status === "UP_TO_DATE") {
        success(`StockBill v${next.currentVersion} is up to date.`);
      } else if (next.status === "ERROR" && next.error) {
        setUpdaterError(next.error);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Update check failed.";
      setUpdaterError(msg);
      toastError(msg);
    } finally {
      setCheckingUpdates(false);
    }
  };

  const handleDownloadUpdate = async () => {
    setDownloadingUpdate(true);
    setUpdaterError(null);
    try {
      const next = await call("updater:download", undefined);
      setUpdateState(next);
      if (next.status === "DOWNLOADED") {
        success(`Update v${next.latestVersion} is ready to install.`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Download failed.";
      setUpdaterError(msg);
      toastError(msg);
    } finally {
      setDownloadingUpdate(false);
    }
  };

  const handleInstallUpdate = async () => {
    setInstallingUpdate(true);
    setUpdaterError(null);
    try {
      await call("updater:install", undefined);
      success("Restarting to apply update...");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not start installer.";
      setUpdaterError(msg);
      toastError(msg);
      setInstallingUpdate(false);
    }
  };

  const formatBytes = (bytes: number): string => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  const handleSelectWindowMode = async (mode: WindowMode) => {
    setSavingWindowMode(true);
    try {
      const res = await call("window:setMode", { mode });
      const applied: WindowMode =
        res && (res.mode === "windowed" || res.mode === "bordered" || res.mode === "borderless")
          ? res.mode
          : mode;
      setWindowMode(applied);
      window.dispatchEvent(new CustomEvent("stockbill:window-mode", { detail: applied }));
      const label =
        applied === "borderless"
          ? t("set.winBorderlessTitle")
          : applied === "bordered"
            ? t("set.winBorderedTitle")
            : t("set.winWindowedTitle");
      success(`Display mode set to ${label}.`);
    } catch (err) {
      toastError(err instanceof Error ? err.message : "Could not change window mode.");
    } finally {
      setSavingWindowMode(false);
    }
  };

  const [savingLanguage, setSavingLanguage] = useState(false);

  const handleSelectLanguage = async (nextLang: AppLanguage) => {
    setSavingLanguage(true);
    try {
      const applied = await setLanguage(nextLang);
      const label = applied === "ne" ? t("common.nepali") : t("common.english");
      success(t("set.languageSaved", { lang: label }));
    } finally {
      setSavingLanguage(false);
    }
  };

  const handleCopyText = async (val: string) => {
    try {
      await navigator.clipboard?.writeText(val);
      setCopiedText(val);
      setTimeout(() => setCopiedText(null), 1500);
    } catch {
      // Clipboard may be unavailable in headless tests
    }
  };

  const handleTestSyncConnection = async () => {
    setTestingSync(true);
    setSyncError(null);
    try {
      const res = await call("sync:testConnection", {
        hostUrl: syncConfig.hostUrl,
        pairingKey: syncConfig.pairingKey,
        terminalName: syncConfig.terminalName,
      });
      success(
        t("sync.connectionSuccess", {
          shopName: res.shopName || settings.shopName || "StockBill Host",
          rev: res.revision,
        }),
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to connect to Host.";
      setSyncError(msg);
      toastError(msg);
    } finally {
      setTestingSync(false);
    }
  };

  const handleSaveSyncConfig = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setSavingSync(true);
    setSyncError(null);
    try {
      const saved = await call("sync:saveConfig", {
        mode: syncConfig.mode,
        hostPort: syncConfig.hostPort,
        hostUrl: syncConfig.hostUrl,
        pairingKey: syncConfig.mode === "terminal" ? syncConfig.pairingKey : undefined,
        terminalName: syncConfig.terminalName,
      });
      setSyncConfig(saved);
      const nextStatus = await call("sync:getStatus", undefined).catch(() => null);
      if (nextStatus && typeof nextStatus === "object" && "mode" in nextStatus) {
        setSyncStatus(nextStatus);
      }
      window.dispatchEvent(
        new CustomEvent("stockbill:sync-event", {
          detail: {
            revision: nextStatus?.revision ?? Date.now(),
            domains: ["all"],
            channel: "sync:saveConfig",
            actor: currentUsername,
            terminalName: saved.terminalName,
            at: new Date().toISOString(),
          },
        }),
      );
      success(t("sync.savedSuccess"));
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not save sync settings.";
      setSyncError(msg);
      toastError(msg);
    } finally {
      setSavingSync(false);
    }
  };

  const handleRegeneratePairingKey = async () => {
    setRegeneratingKey(true);
    setSyncError(null);
    try {
      const updated = await call("sync:regenerateKey", undefined);
      setSyncConfig(updated);
      success(t("sync.keyRegenerated"));
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to regenerate pairing key.";
      setSyncError(msg);
      toastError(msg);
    } finally {
      setRegeneratingKey(false);
    }
  };

  return (
    <>
      <NavBar />
      <PageFrame>
        <PageHeader
          title={t("set.title")}
          subtitle={t("set.subtitle")}
        />

        {loading ? (
          <Loading />
        ) : role === "cashier" ? (
          <Panel title={t("set.restricted")}>
            <p style={{ margin: 0, color: "var(--ink-soft)" }}>
              {t("set.restrictedDesc")}
            </p>
          </Panel>
        ) : (
          <>
          <div style={{ marginBottom: "var(--space-6)" }}>
            <Panel title={t("set.languagePanel")}>
              <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
                <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                  {t("set.languageHint")}
                </div>
                <div
                  role="group"
                  aria-label={t("common.chooseLanguage")}
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                    gap: "var(--space-3)",
                  }}
                >
                  {(
                    [
                      {
                        lang: "en" as const,
                        title: t("set.langEnTitle"),
                        desc: t("set.langEnDesc"),
                      },
                      {
                        lang: "ne" as const,
                        title: t("set.langNeTitle"),
                        desc: t("set.langNeDesc"),
                      },
                    ] as const
                  ).map((opt) => {
                    const active = language === opt.lang;
                    return (
                      <button
                        key={opt.lang}
                        type="button"
                        disabled={savingLanguage}
                        aria-pressed={active}
                        onClick={() => void handleSelectLanguage(opt.lang)}
                        style={{
                          textAlign: "left",
                          padding: "var(--space-3)",
                          border: active
                            ? "var(--border-thick) solid var(--ink)"
                            : "var(--border-thin) solid var(--rule)",
                          background: active ? "var(--paper-hi)" : "var(--paper)",
                          color: "var(--ink)",
                          cursor: savingLanguage ? "wait" : "pointer",
                          display: "flex",
                          flexDirection: "column",
                          gap: "var(--space-1)",
                          minHeight: "72px",
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            gap: "var(--space-2)",
                          }}
                        >
                          <span style={{ fontWeight: 700, fontSize: "var(--text-sm)" }}>
                            {opt.title}
                          </span>
                          {active && <Stamp kind="paid">{t("common.active")}</Stamp>}
                        </div>
                        <span style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                          {opt.desc}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </Panel>
          </div>

          <div style={{ marginBottom: "var(--space-6)" }}>
            <Panel title={t("sync.panelTitle")}>
              <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
                <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                  {t("sync.panelDesc")}
                </div>

                <div
                  role="group"
                  aria-label={t("sync.panelTitle")}
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                    gap: "var(--space-3)",
                  }}
                >
                  {(
                    [
                      {
                        mode: "standalone" as SyncMode,
                        title: t("sync.modeStandaloneTitle"),
                        desc: t("sync.modeStandaloneDesc"),
                      },
                      {
                        mode: "host" as SyncMode,
                        title: t("sync.modeHostTitle"),
                        desc: t("sync.modeHostDesc"),
                      },
                      {
                        mode: "terminal" as SyncMode,
                        title: t("sync.modeTerminalTitle"),
                        desc: t("sync.modeTerminalDesc"),
                      },
                    ] as const
                  ).map((opt) => {
                    const active = syncConfig.mode === opt.mode;
                    return (
                      <button
                        key={opt.mode}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          setSyncError(null);
                          setSyncConfig((prev) => ({ ...prev, mode: opt.mode }));
                        }}
                        style={{
                          textAlign: "left",
                          padding: "var(--space-3)",
                          border: active
                            ? "var(--border-thick) solid var(--ink)"
                            : "var(--border-thin) solid var(--rule)",
                          background: active ? "var(--paper-hi)" : "var(--paper)",
                          color: "var(--ink)",
                          cursor: "pointer",
                          display: "flex",
                          flexDirection: "column",
                          gap: "var(--space-1)",
                          minHeight: "76px",
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            gap: "var(--space-2)",
                          }}
                        >
                          <span style={{ fontWeight: 700, fontSize: "var(--text-sm)" }}>
                            {opt.title}
                          </span>
                          {active && <Stamp kind="paid">{t("common.active")}</Stamp>}
                        </div>
                        <span style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                          {opt.desc}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {(syncError || syncStatus.error) && (
                  <div
                    role="alert"
                    style={{
                      padding: "var(--space-2) var(--space-3)",
                      border: "var(--border-thin) solid var(--red)",
                      color: "var(--red)",
                      fontSize: "var(--text-xs)",
                    }}
                  >
                    {syncError ?? syncStatus.error}
                  </div>
                )}

                <form
                  onSubmit={handleSaveSyncConfig}
                  style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}
                >
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                      gap: "var(--space-3)",
                    }}
                  >
                    <Field label={t("sync.terminalNameLabel")}>
                      <TextInput
                        value={syncConfig.terminalName}
                        onChange={(e) =>
                          setSyncConfig((prev) => ({ ...prev, terminalName: e.target.value }))
                        }
                        placeholder={t("sync.terminalNamePlaceholder")}
                      />
                    </Field>

                    {syncConfig.mode === "host" && (
                      <Field label={t("sync.hostPortLabel")}>
                        <TextInput
                          mono
                          type="number"
                          min={1024}
                          max={65535}
                          value={syncConfig.hostPort}
                          onChange={(e) =>
                            setSyncConfig((prev) => ({
                              ...prev,
                              hostPort: Number(e.target.value) || 38450,
                            }))
                          }
                        />
                      </Field>
                    )}

                    {syncConfig.mode === "terminal" && (
                      <>
                        <Field label={t("sync.hostUrlLabel")}>
                          <TextInput
                            mono
                            value={syncConfig.hostUrl}
                            onChange={(e) =>
                              setSyncConfig((prev) => ({ ...prev, hostUrl: e.target.value }))
                            }
                            placeholder={t("sync.hostUrlPlaceholder")}
                          />
                        </Field>
                        <Field label={t("sync.pairingKeyLabel")}>
                          <TextInput
                            mono
                            value={syncConfig.pairingKey}
                            onChange={(e) =>
                              setSyncConfig((prev) => ({ ...prev, pairingKey: e.target.value }))
                            }
                            placeholder={t("sync.pairingKeyPlaceholder")}
                          />
                        </Field>
                      </>
                    )}
                  </div>

                  {syncConfig.mode === "host" && (
                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: "var(--space-3)",
                        padding: "var(--space-3)",
                        border: "var(--border-thin) solid var(--rule)",
                        background: "var(--paper)",
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: "var(--space-3)",
                          flexWrap: "wrap",
                        }}
                      >
                        <div>
                          <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                            {t("sync.pairingKeyLabel")}
                          </div>
                          <div
                            style={{
                              fontFamily: "var(--font-mono)",
                              fontSize: "var(--text-base)",
                              fontWeight: 700,
                              color: "var(--ink)",
                            }}
                          >
                            {syncConfig.pairingKey || "—"}
                          </div>
                        </div>
                        <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap" }}>
                          {syncConfig.pairingKey && (
                            <Button
                              type="button"
                              variant="secondary"
                              onClick={() => void handleCopyText(syncConfig.pairingKey)}
                            >
                              {copiedText === syncConfig.pairingKey ? t("sync.copied") : t("sync.copy")}
                            </Button>
                          )}
                          <Button
                            type="button"
                            variant="secondary"
                            disabled={regeneratingKey}
                            onClick={() => void handleRegeneratePairingKey()}
                          >
                            {t("sync.regenerateKey")}
                          </Button>
                        </div>
                      </div>

                      {syncStatus.mode === "host" && syncStatus.listenUrls.length > 0 && (
                        <div style={{ borderTop: "var(--border-thin) dashed var(--rule)", paddingTop: "var(--space-2)" }}>
                          <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)", marginBottom: "4px" }}>
                            {t("sync.lanUrlsLabel")}
                          </div>
                          <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap" }}>
                            {syncStatus.listenUrls.map((url) => (
                              <div
                                key={url}
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: "var(--space-2)",
                                  padding: "4px 8px",
                                  border: "var(--border-thin) solid var(--ink)",
                                  background: "var(--paper-hi)",
                                  fontFamily: "var(--font-mono)",
                                  fontSize: "var(--text-xs)",
                                }}
                              >
                                <span>{url}</span>
                                <button
                                  type="button"
                                  onClick={() => void handleCopyText(url)}
                                  style={{
                                    border: "none",
                                    background: "transparent",
                                    color: "var(--red)",
                                    fontWeight: 700,
                                    cursor: "pointer",
                                    padding: "0 4px",
                                    minHeight: "24px",
                                  }}
                                >
                                  {copiedText === url ? t("sync.copied") : t("sync.copy")}
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      <div style={{ borderTop: "var(--border-thin) dashed var(--rule)", paddingTop: "var(--space-2)" }}>
                        <div
                          style={{
                            fontSize: "var(--text-xs)",
                            fontWeight: 700,
                            textTransform: "uppercase",
                            marginBottom: "var(--space-2)",
                          }}
                        >
                          {t("sync.connectedTerminalsTitle", {
                            count: syncStatus.connectedTerminals.length,
                          })}
                        </div>
                        {syncStatus.connectedTerminals.length === 0 ? (
                          <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                            {t("sync.noTerminalsConnected")}
                          </div>
                        ) : (
                          <div style={{ overflowX: "auto" }}>
                            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "var(--text-xs)" }}>
                              <thead>
                                <tr style={{ borderBottom: "var(--border-thin) solid var(--ink)", textAlign: "left" }}>
                                  <th style={{ padding: "var(--space-1)" }}>{t("sync.colTerminal")}</th>
                                  <th style={{ padding: "var(--space-1)" }}>{t("sync.colUser")}</th>
                                  <th style={{ padding: "var(--space-1)" }}>{t("sync.colRole")}</th>
                                  <th style={{ padding: "var(--space-1)" }}>{t("sync.colIp")}</th>
                                  <th style={{ padding: "var(--space-1)" }}>{t("sync.colLastSeen")}</th>
                                </tr>
                              </thead>
                              <tbody>
                                {syncStatus.connectedTerminals.map((term) => (
                                  <tr
                                    key={term.terminalId}
                                    style={{ borderBottom: "var(--border-thin) solid var(--rule)" }}
                                  >
                                    <td style={{ padding: "var(--space-1)", fontWeight: 600 }}>
                                      {term.terminalName}
                                    </td>
                                    <td style={{ padding: "var(--space-1)", fontFamily: "var(--font-mono)" }}>
                                      {term.username ?? "—"}
                                    </td>
                                    <td style={{ padding: "var(--space-1)" }}>
                                      {term.role === "cashier"
                                        ? t("nav.deskClerk")
                                        : term.role === "owner"
                                          ? t("nav.owner")
                                          : "—"}
                                    </td>
                                    <td style={{ padding: "var(--space-1)", fontFamily: "var(--font-mono)" }}>
                                      {term.ip}
                                    </td>
                                    <td style={{ padding: "var(--space-1)", fontFamily: "var(--font-mono)" }}>
                                      {term.lastSeenAt}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  <div style={{ display: "flex", gap: "var(--space-2)", justifyContent: "flex-end", flexWrap: "wrap" }}>
                    {syncConfig.mode === "terminal" && (
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={testingSync}
                        onClick={() => void handleTestSyncConnection()}
                      >
                        {testingSync ? t("sync.testingConnection") : t("sync.testConnection")}
                      </Button>
                    )}
                    <Button type="submit" variant="primary" disabled={savingSync}>
                      {savingSync ? t("sync.saving") : t("sync.saveSyncConfig")}
                    </Button>
                  </div>
                </form>
              </div>
            </Panel>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(360px, 1fr))",
              gap: "var(--space-6)",
              alignItems: "start",
            }}
          >
            {/* Shop Profile & Tax */}
            <Panel title={t("set.shopProfilePanel")}>
              <form
                onSubmit={handleSaveSettings}
                style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}
              >
                <Field label={t("set.shopName")}>
                  <TextInput
                    value={settings.shopName}
                    onChange={(e) => setSettings((s) => ({ ...s, shopName: e.target.value }))}
                    required
                  />
                </Field>
                <Field label={t("common.address")}>
                  <TextInput
                    value={settings.address}
                    onChange={(e) => setSettings((s) => ({ ...s, address: e.target.value }))}
                  />
                </Field>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "var(--space-3)" }}>
                  <Field label={t("common.phone")}>
                    <TextInput
                      mono
                      value={settings.phone}
                      onChange={(e) => setSettings((s) => ({ ...s, phone: e.target.value }))}
                    />
                  </Field>
                  <Field label={settings.taxIdLabel || "GSTIN / Tax ID"}>
                    <TextInput
                      mono
                      value={settings.panVatNo}
                      onChange={(e) => setSettings((s) => ({ ...s, panVatNo: e.target.value }))}
                    />
                  </Field>
                </div>

                {/* Regional Currency, Grouping & Tax Preset */}
                <div
                  style={{
                    border: "var(--border-thin) solid var(--rule)",
                    background: "var(--paper)",
                    padding: "var(--space-3)",
                    display: "flex",
                    flexDirection: "column",
                    gap: "var(--space-3)",
                  }}
                >
                  <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                    <span
                      style={{
                        fontSize: "var(--text-xs)",
                        textTransform: "uppercase",
                        letterSpacing: "0.06em",
                        fontWeight: 600,
                        color: "var(--ink-soft)",
                      }}
                    >
                      {t("set.presetLabel")}
                    </span>
                    <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap" }}>
                      <Button
                        type="button"
                        variant="secondary"
                        style={{ minHeight: "32px", padding: "0 var(--space-2)", fontSize: "var(--text-xs)" }}
                        onClick={() =>
                          setSettings((s) => ({
                            ...s,
                            currencySymbol: "₹",
                            numberLocale: "en-IN",
                            taxLabel: "GST",
                            taxIdLabel: "GSTIN",
                            defaultTaxRate: 18,
                          }))
                        }
                      >
                        {t("set.presetIndiaGst")}
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        style={{ minHeight: "32px", padding: "0 var(--space-2)", fontSize: "var(--text-xs)" }}
                        onClick={() =>
                          setSettings((s) => ({
                            ...s,
                            currencySymbol: "Rs.",
                            numberLocale: "en-IN",
                            taxLabel: "VAT",
                            taxIdLabel: "PAN / VAT No.",
                            defaultTaxRate: 13,
                          }))
                        }
                      >
                        {t("set.presetNepalVat")}
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        style={{ minHeight: "32px", padding: "0 var(--space-2)", fontSize: "var(--text-xs)" }}
                        onClick={() =>
                          setSettings((s) => ({
                            ...s,
                            currencySymbol: "$",
                            numberLocale: "en-US",
                            taxLabel: "Tax",
                            taxIdLabel: "Tax ID",
                            defaultTaxRate: 10,
                          }))
                        }
                      >
                        {t("set.presetGlobalUsd")}
                      </Button>
                    </div>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "var(--space-3)" }}>
                    <Field label={t("set.currencySymbol")}>
                      <TextInput
                        mono
                        value={settings.currencySymbol ?? "₹"}
                        onChange={(e) =>
                          setSettings((s) => ({ ...s, currencySymbol: e.target.value }))
                        }
                        maxLength={10}
                        required
                      />
                    </Field>
                    <Field label={t("set.numberLocale")}>
                      <Select
                        value={settings.numberLocale ?? "en-IN"}
                        onChange={(e) =>
                          setSettings((s) => ({
                            ...s,
                            numberLocale: (e.target.value === "en-US" ? "en-US" : "en-IN") as NumberLocale,
                          }))
                        }
                      >
                        <option value="en-IN">{t("set.numberLocaleIn")}</option>
                        <option value="en-US">{t("set.numberLocaleUs")}</option>
                      </Select>
                    </Field>
                    <Field label={t("set.taxLabel")}>
                      <TextInput
                        value={settings.taxLabel ?? "GST"}
                        onChange={(e) => setSettings((s) => ({ ...s, taxLabel: e.target.value }))}
                        maxLength={20}
                        required
                      />
                    </Field>
                    <Field label={t("set.taxIdLabel")}>
                      <TextInput
                        value={settings.taxIdLabel ?? "GSTIN"}
                        onChange={(e) => setSettings((s) => ({ ...s, taxIdLabel: e.target.value }))}
                        maxLength={30}
                        required
                      />
                    </Field>
                  </div>
                </div>

                <Field label={t("set.defaultVat", { taxLabel: settings.taxLabel || "GST" })}>
                  <TextInput
                    mono
                    type="number"
                    min="0"
                    max="100"
                    step="0.5"
                    value={settings.defaultTaxRate}
                    onChange={(e) =>
                      setSettings((s) => ({ ...s, defaultTaxRate: Number(e.target.value) || 0 }))
                    }
                  />
                </Field>
                <Field label={t("set.receiptFooter")}>
                  <TextInput
                    value={settings.receiptFooter}
                    onChange={(e) => setSettings((s) => ({ ...s, receiptFooter: e.target.value }))}
                  />
                </Field>
                <div
                  style={{
                    borderTop: "var(--border-thin) dashed var(--rule)",
                    paddingTop: "var(--space-3)",
                    marginTop: "var(--space-1)",
                    display: "flex",
                    flexDirection: "column",
                    gap: "var(--space-2)",
                  }}
                >
                  <Field label={t("set.paymentQrLabel")}>
                    <TextInput
                      placeholder={t("set.paymentQrLabelPlaceholder")}
                      value={settings.paymentQrLabel ?? ""}
                      onChange={(e) =>
                        setSettings((s) => ({ ...s, paymentQrLabel: e.target.value }))
                      }
                    />
                  </Field>
                  <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
                    <span
                      style={{
                        fontSize: "var(--text-xs)",
                        textTransform: "uppercase",
                        letterSpacing: "0.06em",
                        fontWeight: 600,
                        color: "var(--ink-soft)",
                      }}
                    >
                      {t("set.paymentQrImage")}
                    </span>
                    <span style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                      {t("set.paymentQrHint")}
                    </span>
                    <div style={{ display: "flex", alignItems: "center", gap: "var(--space-3)", flexWrap: "wrap" }}>
                      <label
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center",
                          minHeight: "34px",
                          padding: "0 var(--space-3)",
                          border: "var(--border-thin) solid var(--ink)",
                          background: "var(--paper)",
                          fontSize: "var(--text-xs)",
                          fontWeight: 600,
                          cursor: "pointer",
                        }}
                      >
                        {t("set.paymentQrUpload")}
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={handlePaymentQrFileChange}
                          style={{ display: "none" }}
                        />
                      </label>
                      {settings.paymentQrDataUrl && (
                        <>
                          <img
                            src={settings.paymentQrDataUrl}
                            alt={t("set.paymentQrAlt")}
                            style={{
                              width: "68px",
                              height: "68px",
                              objectFit: "contain",
                              border: "var(--border-thin) solid var(--ink)",
                              background: "#fff",
                              padding: "4px",
                            }}
                          />
                          <Button
                            type="button"
                            variant="secondary"
                            onClick={() =>
                              setSettings((s) => ({ ...s, paymentQrDataUrl: null }))
                            }
                            style={{ minHeight: "34px", fontSize: "var(--text-xs)", color: "var(--red)" }}
                          >
                            {t("set.paymentQrRemove")}
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
                <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "var(--space-2)" }}>
                  <Button type="submit" variant="primary" disabled={savingSettings}>
                    {t("set.saveSettings")}
                  </Button>
                </div>
              </form>
            </Panel>

            {/* Staff Roles & Backup */}
            <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-6)" }}>
              <Panel title={t("set.staffPanel")}>
                <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "1fr 1fr",
                      gap: "var(--space-2)",
                      padding: "var(--space-3)",
                      border: "var(--border-thin) solid var(--rule)",
                      background: "var(--paper)",
                      fontSize: "var(--text-xs)",
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 700, textTransform: "uppercase", marginBottom: "2px" }}>
                        {t("set.roleOwner")}
                      </div>
                      <div style={{ color: "var(--ink-soft)" }}>
                        {t("set.roleOwnerDesc")}
                      </div>
                    </div>
                    <div>
                      <div style={{ fontWeight: 700, textTransform: "uppercase", marginBottom: "2px" }}>
                        {t("set.roleClerk")}
                      </div>
                      <div style={{ color: "var(--ink-soft)" }}>
                        {t("set.roleClerkDesc")}
                      </div>
                    </div>
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
                    {staff.map((u) => {
                      const isSelf = currentUsername !== null && u.username.toLowerCase() === currentUsername.toLowerCase();
                      const isResetting = resetPasswordUserId === u.id;
                      return (
                        <div
                          key={u.id}
                          style={{
                            display: "flex",
                            flexDirection: "column",
                            gap: "var(--space-2)",
                            padding: "var(--space-2) var(--space-3)",
                            border: "var(--border-thin) solid var(--rule)",
                            background: "var(--paper)",
                          }}
                        >
                          <div
                            style={{
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              gap: "var(--space-2)",
                              flexWrap: "wrap",
                            }}
                          >
                            <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
                              <span style={{ fontFamily: "var(--font-mono)", fontWeight: 700 }}>
                                {u.username}
                              </span>
                              {isSelf && (
                                <span style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                                  {t("set.currentUser")}
                                </span>
                              )}
                              <Stamp kind={u.active ? "paid" : "due"}>
                                {u.active ? t("common.active") : t("common.disabled")}
                              </Stamp>
                            </div>
                            <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", flexWrap: "wrap" }}>
                              <Select
                                aria-label={`Role for ${u.username}`}
                                value={u.role}
                                disabled={busyStaffId === u.id}
                                onChange={(e) =>
                                  void handleChangeStaffRole(u.id, e.target.value as UserRole)
                                }
                                style={{ minHeight: "32px", fontSize: "var(--text-xs)" }}
                              >
                                <option value="owner">{t("nav.owner")}</option>
                                <option value="cashier">{t("nav.deskClerk")}</option>
                              </Select>
                              <Button
                                type="button"
                                variant="secondary"
                                disabled={busyStaffId === u.id}
                                onClick={() => {
                                  setResetPasswordUserId(isResetting ? null : u.id);
                                  setResetPasswordValue("");
                                }}
                                style={{ minHeight: "32px", padding: "0 10px", fontSize: "var(--text-xs)" }}
                              >
                                {isResetting ? t("common.cancel") : t("set.resetPassword")}
                              </Button>
                              <Button
                                type="button"
                                variant="secondary"
                                disabled={busyStaffId === u.id}
                                onClick={() => void handleToggleStaff(u.id)}
                                style={{ minHeight: "32px", padding: "0 10px", fontSize: "var(--text-xs)" }}
                              >
                                {u.active ? t("common.disable") : t("common.enable")}
                              </Button>
                            </div>
                          </div>

                          {isResetting && (
                            <form
                              onSubmit={handleResetStaffPassword}
                              style={{
                                display: "flex",
                                gap: "var(--space-2)",
                                alignItems: "center",
                                paddingTop: "var(--space-2)",
                                borderTop: "var(--border-thin) dashed var(--rule)",
                              }}
                            >
                              <TextInput
                                type="password"
                                aria-label={`New password for ${u.username}`}
                                placeholder={t("set.newPassPlaceholder")}
                                value={resetPasswordValue}
                                onChange={(e) => setResetPasswordValue(e.target.value)}
                                style={{ flex: 1, minHeight: "32px" }}
                              />
                              <Button
                                type="submit"
                                variant="primary"
                                disabled={savingPasswordReset}
                                style={{ minHeight: "32px", padding: "0 12px", fontSize: "var(--text-xs)" }}
                              >
                                {savingPasswordReset ? t("set.saving") : t("set.savePassword")}
                              </Button>
                            </form>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <form
                    onSubmit={handleCreateStaff}
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: "var(--space-3)",
                      paddingTop: "var(--space-3)",
                      borderTop: "var(--border-thin) dashed var(--rule)",
                    }}
                  >
                    <div
                      style={{
                        fontSize: "var(--text-xs)",
                        textTransform: "uppercase",
                        fontWeight: 600,
                        color: "var(--ink-soft)",
                      }}
                    >
                      {t("set.addStaff")}
                    </div>
                    {staffError && (
                      <div
                        role="alert"
                        style={{
                          padding: "var(--space-2)",
                          border: "var(--border-thin) solid var(--red)",
                          color: "var(--red)",
                          fontSize: "var(--text-xs)",
                        }}
                      >
                        {staffError}
                      </div>
                    )}
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 140px", gap: "var(--space-2)" }}>
                      <TextInput
                        placeholder={t("set.usernamePlaceholder")}
                        value={newUsername}
                        onChange={(e) => setNewUsername(e.target.value)}
                      />
                      <TextInput
                        type="password"
                        placeholder={t("set.passwordPlaceholder")}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                      />
                      <Select
                        aria-label="New staff role"
                        value={newRole}
                        onChange={(e) => setNewRole(e.target.value as UserRole)}
                      >
                        <option value="cashier">{t("nav.deskClerk")}</option>
                        <option value="owner">{t("nav.owner")}</option>
                      </Select>
                    </div>
                    <div style={{ display: "flex", justifyContent: "flex-end" }}>
                      <Button type="submit" variant="secondary" disabled={creatingStaff}>
                        {creatingStaff ? t("set.saving") : t("set.createAccount")}
                      </Button>
                    </div>
                  </form>
                </div>
              </Panel>

              <Panel title={t("set.backupPanel")}>
                <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
                  <div style={{ fontSize: "var(--text-sm)", color: "var(--ink-soft)" }}>
                    {t("set.backupDesc")}
                  </div>

                  <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap", alignItems: "center" }}>
                    <Button
                      type="button"
                      variant="primary"
                      disabled={exportingBackup || restoringJson}
                      onClick={() => void handleDownloadBackup()}
                    >
                      {t("set.downloadBackup")}
                    </Button>
                    <label
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        minHeight: "36px",
                        padding: "0 var(--space-4)",
                        border: "var(--border-thin) solid var(--ink)",
                        background: "transparent",
                        cursor: restoringJson ? "not-allowed" : "pointer",
                        opacity: restoringJson ? 0.6 : 1,
                        fontSize: "var(--text-sm)",
                        fontWeight: 500,
                      }}
                    >
                      {t("set.restoreFile")}
                      <input
                        type="file"
                        accept=".json,application/json"
                        disabled={restoringJson}
                        style={{ display: "none" }}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) handleImportBackup(file);
                          e.target.value = "";
                        }}
                      />
                    </label>
                    <Button
                      type="button"
                      variant="danger"
                      disabled={resettingDemo || restoringJson}
                      onClick={() => setResetConfirmOpen(true)}
                    >
                      {t("set.resetDemo")}
                    </Button>
                  </div>
                </div>
              </Panel>
            </div>
          </div>

          <div style={{ marginTop: "var(--space-6)" }}>
            <Panel title={t("set.autoBackupPanel")}>
              <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: "var(--space-3)",
                    padding: "var(--space-3)",
                    border: "var(--border-thin) solid var(--rule)",
                    background: "var(--paper)",
                  }}
                >
                  <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
                    <div style={{ fontSize: "var(--text-sm)", fontWeight: 600 }}>
                      {t("set.autoBackupTitle")}
                    </div>
                    <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                      {t("set.autoBackupDesc")}
                    </div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: "var(--space-3)" }}>
                    <div style={{ textAlign: "right", fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                      <div>
                        {t("set.lastRun")}{" "}
                        <span style={{ fontFamily: "var(--font-mono)", color: "var(--ink)" }}>
                          {autoBackup.lastBackupAt ?? t("set.never")}
                        </span>
                      </div>
                      {autoBackup.lastBackupFile && (
                        <div style={{ fontFamily: "var(--font-mono)" }}>{autoBackup.lastBackupFile}</div>
                      )}
                    </div>
                    <Stamp
                      kind={
                        autoBackup.lastStatus === "OK"
                          ? "paid"
                          : autoBackup.lastStatus === "ERROR"
                            ? "due"
                            : "neutral"
                      }
                    >
                      {autoBackup.lastStatus === "OK"
                        ? t("set.verified")
                        : autoBackup.lastStatus === "ERROR"
                          ? t("set.error")
                          : t("set.notRun")}
                    </Stamp>
                  </div>
                </div>

                {(autoBackupError || autoBackup.lastError) && (
                  <div
                    role="alert"
                    style={{
                      padding: "var(--space-2) var(--space-3)",
                      border: "var(--border-thin) solid var(--red)",
                      color: "var(--red)",
                      fontSize: "var(--text-xs)",
                    }}
                  >
                    {autoBackupError ?? autoBackup.lastError}
                  </div>
                )}

                <form
                  onSubmit={handleSaveAutoBackup}
                  style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}
                >
                  <label
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "var(--space-2)",
                      minHeight: "32px",
                      cursor: "pointer",
                      fontSize: "var(--text-sm)",
                      fontWeight: 600,
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={autoBackup.config.enabled}
                      onChange={(e) =>
                        setAutoBackup((prev) => ({
                          ...prev,
                          config: { ...prev.config, enabled: e.target.checked },
                        }))
                      }
                      style={{ width: "16px", height: "16px", accentColor: "var(--red)" }}
                    />
                    {t("set.enableAutoBackup")}
                  </label>

                  <Field
                    label={t("set.backupDirectory")}
                    hint={t("set.backupDirectoryHint")}
                  >
                    <div style={{ display: "flex", gap: "var(--space-2)", alignItems: "stretch" }}>
                      <TextInput
                        mono
                        value={autoBackup.config.directory}
                        onChange={(e) =>
                          setAutoBackup((prev) => ({
                            ...prev,
                            config: { ...prev.config, directory: e.target.value },
                          }))
                        }
                        placeholder="Documents/StockBill Backups"
                        style={{ flex: 1 }}
                      />
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={choosingDirectory}
                        onClick={() => void handleChooseBackupDirectory()}
                      >
                        {choosingDirectory ? t("set.choosing") : t("set.browseFolder")}
                      </Button>
                    </div>
                  </Field>

                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
                      gap: "var(--space-3)",
                    }}
                  >
                    <Field label={t("set.backupSchedule")}>
                      <Select
                        value={autoBackup.config.schedule}
                        onChange={(e) =>
                          setAutoBackup((prev) => ({
                            ...prev,
                            config: {
                              ...prev.config,
                              schedule: e.target.value as AutoBackupSchedule,
                            },
                          }))
                        }
                      >
                        <option value="both">{t("set.schedBoth")}</option>
                        <option value="daily">{t("set.schedDaily")}</option>
                        <option value="on_close">{t("set.schedOnClose")}</option>
                      </Select>
                    </Field>

                    <Field label={t("set.keepCopies")}>
                      <TextInput
                        mono
                        type="number"
                        min={1}
                        max={90}
                        value={autoBackup.config.retentionCount}
                        onChange={(e) =>
                          setAutoBackup((prev) => ({
                            ...prev,
                            config: {
                              ...prev.config,
                              retentionCount: Math.max(
                                1,
                                Math.min(90, Math.floor(Number(e.target.value) || 1)),
                              ),
                            },
                          }))
                        }
                      />
                    </Field>
                  </div>

                  <div style={{ display: "flex", gap: "var(--space-2)", justifyContent: "flex-end", flexWrap: "wrap" }}>
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={runningBackupNow}
                      onClick={() => void handleRunBackupNow()}
                    >
                      {runningBackupNow ? t("set.backingUp") : t("set.backupNow")}
                    </Button>
                    <Button type="submit" variant="primary" disabled={savingAutoBackup}>
                      {savingAutoBackup ? t("set.saving") : t("set.saveSchedule")}
                    </Button>
                  </div>
                </form>

                <div style={{ borderTop: "var(--border-thin) dashed var(--rule)", paddingTop: "var(--space-3)" }}>
                  <div
                    style={{
                      fontSize: "var(--text-xs)",
                      textTransform: "uppercase",
                      letterSpacing: "0.06em",
                      fontWeight: 600,
                      color: "var(--ink-soft)",
                      marginBottom: "var(--space-2)",
                    }}
                  >
                    {t("set.storedCopies", { count: autoBackup.files.length })}
                  </div>

                  {autoBackup.files.length === 0 ? (
                    <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                      {t("set.noAutoBackups")}
                    </div>
                  ) : (
                    <div style={{ overflowX: "auto" }}>
                      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "var(--text-xs)" }}>
                        <thead>
                          <tr style={{ borderBottom: "var(--border-thin) solid var(--ink)", textAlign: "left" }}>
                            <th style={{ padding: "var(--space-2)" }}>{t("set.colFilename")}</th>
                            <th style={{ padding: "var(--space-2)" }}>{t("set.colCreated")}</th>
                            <th style={{ padding: "var(--space-2)", textAlign: "right" }}>{t("set.colSize")}</th>
                            <th style={{ padding: "var(--space-2)", textAlign: "right" }}>{t("set.colAction")}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {autoBackup.files.map((file) => (
                            <tr
                              key={file.filename}
                              style={{ borderBottom: "var(--border-thin) solid var(--rule)" }}
                            >
                              <td style={{ padding: "var(--space-2)", fontFamily: "var(--font-mono)" }}>
                                {file.filename}
                              </td>
                              <td style={{ padding: "var(--space-2)", fontFamily: "var(--font-mono)" }}>
                                {file.createdAt}
                              </td>
                              <td
                                style={{
                                  padding: "var(--space-2)",
                                  fontFamily: "var(--font-mono)",
                                  textAlign: "right",
                                }}
                              >
                                {formatBytes(file.sizeBytes)}
                              </td>
                              <td style={{ padding: "var(--space-2)", textAlign: "right" }}>
                                <Button
                                  type="button"
                                  variant="secondary"
                                  disabled={restoringInFlight}
                                  onClick={() => setRestoringBackupFile(file.filename)}
                                  style={{ minHeight: "32px", padding: "0 10px", fontSize: "var(--text-xs)" }}
                                >
                                  {t("set.restore")}
                                </Button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            </Panel>
          </div>
          <div style={{ marginTop: "var(--space-6)" }}>
            <Panel title={t("set.windowPanel")}>
              <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
                <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                  {t("set.windowHint")}
                </div>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                    gap: "var(--space-3)",
                  }}
                >
                  {(
                    [
                      {
                        mode: "windowed",
                        title: t("set.winWindowedTitle"),
                        desc: t("set.winWindowedDesc"),
                      },
                      {
                        mode: "bordered",
                        title: t("set.winBorderedTitle"),
                        desc: t("set.winBorderedDesc"),
                      },
                      {
                        mode: "borderless",
                        title: t("set.winBorderlessTitle"),
                        desc: t("set.winBorderlessDesc"),
                      },
                    ] as const
                  ).map((opt) => {
                    const active = windowMode === opt.mode;
                    return (
                      <button
                        key={opt.mode}
                        type="button"
                        disabled={savingWindowMode}
                        aria-pressed={active}
                        onClick={() => void handleSelectWindowMode(opt.mode)}
                        style={{
                          textAlign: "left",
                          padding: "var(--space-3)",
                          border: active
                            ? "var(--border-thick) solid var(--ink)"
                            : "var(--border-thin) solid var(--rule)",
                          background: active ? "var(--paper-hi)" : "var(--paper)",
                          color: "var(--ink)",
                          cursor: savingWindowMode ? "wait" : "pointer",
                          display: "flex",
                          flexDirection: "column",
                          gap: "var(--space-1)",
                          minHeight: "76px",
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            gap: "var(--space-2)",
                          }}
                        >
                          <span style={{ fontWeight: 700, fontSize: "var(--text-sm)" }}>
                            {opt.title}
                          </span>
                          {active && <Stamp kind="paid">{t("common.active")}</Stamp>}
                        </div>
                        <span style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                          {opt.desc}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </Panel>
          </div>
          <div style={{ marginTop: "var(--space-6)" }}>
            <Panel title={t("set.updatesPanel")}>
              <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: "var(--space-3)",
                    padding: "var(--space-3)",
                    border: "var(--border-thin) solid var(--rule)",
                    background: "var(--paper)",
                  }}
                >
                  <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
                    <div style={{ fontSize: "var(--text-sm)", fontWeight: 600 }}>
                      {t("set.installedVersion")}{" "}
                      <span style={{ fontFamily: "var(--font-mono)" }}>
                        v{updateState.currentVersion}
                      </span>
                    </div>
                    <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                      {t("set.updatesDesc")}
                    </div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: "var(--space-3)" }}>
                    <div style={{ textAlign: "right", fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                      <div>
                        {t("set.lastChecked")}{" "}
                        <span style={{ fontFamily: "var(--font-mono)", color: "var(--ink)" }}>
                          {updateState.lastCheckedAt ?? t("set.never")}
                        </span>
                      </div>
                      {updateState.latestVersion && (
                        <div style={{ fontFamily: "var(--font-mono)" }}>
                          {t("set.latest", { version: updateState.latestVersion })}
                        </div>
                      )}
                    </div>
                    <Stamp
                      kind={
                        updateState.status === "UP_TO_DATE" || updateState.status === "DOWNLOADED"
                          ? "paid"
                          : updateState.status === "AVAILABLE"
                            ? "low"
                            : updateState.status === "ERROR"
                              ? "due"
                              : "neutral"
                      }
                    >
                      {updateState.status === "UP_TO_DATE"
                        ? t("set.updUpToDate")
                        : updateState.status === "AVAILABLE"
                          ? t("set.updAvailable")
                          : updateState.status === "DOWNLOADED"
                            ? t("set.updReady")
                            : updateState.status === "DOWNLOADING"
                              ? t("set.updDownloading")
                              : updateState.status === "CHECKING"
                                ? t("set.updChecking")
                                : updateState.status === "ERROR"
                                  ? t("set.error")
                                  : t("set.updIdle")}
                    </Stamp>
                  </div>
                </div>

                {(updaterError || updateState.error) && (
                  <div
                    role="alert"
                    style={{
                      padding: "var(--space-2) var(--space-3)",
                      border: "var(--border-thin) solid var(--red)",
                      color: "var(--red)",
                      fontSize: "var(--text-xs)",
                    }}
                  >
                    {updaterError ?? updateState.error}
                  </div>
                )}

                {updateState.status === "DOWNLOADING" && (
                  <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-1)" }}>
                    <div style={{ fontSize: "var(--text-xs)", fontFamily: "var(--font-mono)" }}>
                      Downloading v{updateState.latestVersion}... {updateState.downloadProgress ?? 0}%
                    </div>
                    <div
                      style={{
                        height: "10px",
                        border: "var(--border-thin) solid var(--ink)",
                        background: "var(--paper)",
                      }}
                    >
                      <div
                        style={{
                          height: "100%",
                          width: `${Math.max(0, Math.min(100, updateState.downloadProgress ?? 0))}%`,
                          background: "var(--red)",
                        }}
                      />
                    </div>
                  </div>
                )}

                {updateState.latestVersion &&
                  (updateState.status === "AVAILABLE" || updateState.status === "DOWNLOADED") && (
                    <div
                      style={{
                        padding: "var(--space-3)",
                        border: "var(--border-thin) solid var(--ink)",
                        background: "var(--paper-hi)",
                        display: "flex",
                        flexDirection: "column",
                        gap: "var(--space-2)",
                      }}
                    >
                      <div style={{ fontSize: "var(--text-sm)", fontWeight: 600 }}>
                        {updateState.releaseName ?? `StockBill v${updateState.latestVersion}`}
                      </div>
                      {updateState.releaseNotes && (
                        <div
                          style={{
                            fontSize: "var(--text-xs)",
                            color: "var(--ink-soft)",
                            whiteSpace: "pre-wrap",
                          }}
                        >
                          {updateState.releaseNotes.slice(0, 400)}
                        </div>
                      )}
                      <div style={{ display: "flex", gap: "var(--space-3)", alignItems: "center", flexWrap: "wrap" }}>
                        {updateState.releaseUrl && (
                          <a
                            href={updateState.releaseUrl}
                            target="_blank"
                            rel="noreferrer"
                            style={{
                              fontSize: "var(--text-xs)",
                              color: "var(--red)",
                              fontWeight: 600,
                              textDecoration: "underline",
                            }}
                          >
                            {t("set.viewOnGithub")}
                          </a>
                        )}
                        {updateState.downloadUrl && (
                          <a
                            href={updateState.downloadUrl}
                            target="_blank"
                            rel="noreferrer"
                            style={{
                              fontSize: "var(--text-xs)",
                              color: "var(--ink)",
                              fontWeight: 600,
                              textDecoration: "underline",
                            }}
                          >
                            {t("set.directDownload")}
                          </a>
                        )}
                        {updateState.autoInstallNote && (
                          <span style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                            {updateState.autoInstallNote}
                          </span>
                        )}
                      </div>
                    </div>
                  )}

                <form
                  onSubmit={handleSaveUpdaterConfig}
                  style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}
                >
                  <label
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "var(--space-2)",
                      minHeight: "32px",
                      cursor: "pointer",
                      fontSize: "var(--text-sm)",
                      fontWeight: 600,
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={updateState.config.autoCheckOnLaunch}
                      onChange={(e) =>
                        setUpdateState((prev) => ({
                          ...prev,
                          config: { ...prev.config, autoCheckOnLaunch: e.target.checked },
                        }))
                      }
                      style={{ width: "16px", height: "16px", accentColor: "var(--red)" }}
                    />
                    {t("set.autoCheckStartup")}
                  </label>

                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                      gap: "var(--space-3)",
                    }}
                  >
                    <Field label={t("set.ghOwner")}>
                      <TextInput
                        mono
                        value={updateState.config.repoOwner}
                        onChange={(e) =>
                          setUpdateState((prev) => ({
                            ...prev,
                            config: { ...prev.config, repoOwner: e.target.value },
                          }))
                        }
                        required
                      />
                    </Field>
                    <Field label={t("set.ghRepo")}>
                      <TextInput
                        mono
                        value={updateState.config.repoName}
                        onChange={(e) =>
                          setUpdateState((prev) => ({
                            ...prev,
                            config: { ...prev.config, repoName: e.target.value },
                          }))
                        }
                        required
                      />
                    </Field>
                  </div>

                  <div style={{ display: "flex", gap: "var(--space-2)", justifyContent: "flex-end", flexWrap: "wrap" }}>
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={checkingUpdates || updateState.status === "CHECKING"}
                      onClick={() => void handleCheckUpdates()}
                    >
                      {checkingUpdates ? t("set.checking") : t("set.checkUpdates")}
                    </Button>
                    {updateState.status === "AVAILABLE" && updateState.canAutoInstall && (
                      <Button
                        type="button"
                        variant="primary"
                        disabled={downloadingUpdate}
                        onClick={() => void handleDownloadUpdate()}
                      >
                        {downloadingUpdate
                          ? t("set.startingDownload")
                          : t("set.downloadVer", { version: updateState.latestVersion ?? "" })}
                      </Button>
                    )}
                    {updateState.status === "DOWNLOADED" && (
                      <Button
                        type="button"
                        variant="primary"
                        disabled={installingUpdate}
                        onClick={() => void handleInstallUpdate()}
                      >
                        {installingUpdate
                          ? t("set.restarting")
                          : t("set.restartInstallVer", { version: updateState.latestVersion ?? "" })}
                      </Button>
                    )}
                    <Button type="submit" variant="primary" disabled={savingUpdaterConfig}>
                      {savingUpdaterConfig ? t("set.saving") : t("set.saveUpdateSettings")}
                    </Button>
                  </div>
                </form>
              </div>
            </Panel>
          </div>
          <div style={{ marginTop: "var(--space-6)" }}>
            <Panel title={t("set.auditPanel")}>
              <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
                <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap", alignItems: "center" }}>
                  <Select
                    aria-label="Filter audit entity"
                    value={auditEntityFilter}
                    onChange={(e) => {
                      const val = e.target.value;
                      setAuditEntityFilter(val);
                      void loadAuditLogsFiltered(val, auditActorFilter);
                    }}
                    style={{ width: "180px" }}
                  >
                    <option value="">{t("set.allActivity")}</option>
                    <option value="sale">{t("nav.sales")}</option>
                    <option value="return">{t("sales.returnBtn")}</option>
                    <option value="product">{t("nav.inventory")}</option>
                    <option value="customer">{t("cus.title")}</option>
                    <option value="supplier">{t("nav.suppliers")}</option>
                    <option value="expense">{t("rep.tabExpenses")}</option>
                    <option value="shift">{t("sales.shiftBtn")}</option>
                    <option value="staff">{t("set.staffPanel")}</option>
                    <option value="backup">{t("set.backupPanel")}</option>
                  </Select>
                  <TextInput
                    placeholder={t("set.filterUsername")}
                    value={auditActorFilter}
                    onChange={(e) => setAuditActorFilter(e.target.value)}
                    style={{ width: "220px" }}
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => void loadAuditLogsFiltered(auditEntityFilter, auditActorFilter)}
                  >
                    {t("set.refreshLog")}
                  </Button>
                </div>

                {auditLogs.length === 0 ? (
                  <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                    {t("set.noAuditLogs")}
                  </div>
                ) : (
                  <div style={{ overflowX: "auto", maxHeight: "320px", overflowY: "auto" }}>
                    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "var(--text-xs)" }}>
                      <thead>
                        <tr style={{ borderBottom: "var(--border-thin) solid var(--ink)", textAlign: "left" }}>
                          <th style={{ padding: "var(--space-2)" }}>{t("set.colWhen")}</th>
                          <th style={{ padding: "var(--space-2)" }}>{t("set.colUser")}</th>
                          <th style={{ padding: "var(--space-2)" }}>{t("set.colActionHeader")}</th>
                          <th style={{ padding: "var(--space-2)" }}>{t("set.colDetails")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {auditLogs.map((log) => (
                          <tr key={log.id} style={{ borderBottom: "var(--border-thin) solid var(--rule)" }}>
                            <td style={{ padding: "var(--space-2)", fontFamily: "var(--font-mono)", whiteSpace: "nowrap" }}>
                              {log.createdAt}
                            </td>
                            <td style={{ padding: "var(--space-2)", fontFamily: "var(--font-mono)" }}>
                              {log.actorUsername} ({log.actorRole === "cashier" ? t("nav.deskClerk") : t("nav.owner")})
                            </td>
                            <td style={{ padding: "var(--space-2)", fontFamily: "var(--font-mono)", fontWeight: 600 }}>
                              {log.action}
                            </td>
                            <td style={{ padding: "var(--space-2)" }}>{log.summary}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </Panel>
          </div>
          </>
        )}

        <ConfirmDialog
          open={restoringBackupFile !== null}
          title={t("set.restoreTitle")}
          message={t("set.restoreMsg", { file: restoringBackupFile ?? "" })}
          confirmLabel={restoringInFlight ? t("set.restoring") : t("set.restoreBtn")}
          busy={restoringInFlight}
          destructive
          onConfirm={() => void handleConfirmRestoreAutoBackup()}
          onCancel={() => {
            if (!restoringInFlight) setRestoringBackupFile(null);
          }}
        />

        <ConfirmDialog
          open={resetConfirmOpen}
          title={t("set.resetDemoTitle")}
          message={t("set.resetDemoMsg")}
          confirmLabel={resettingDemo ? t("set.saving") : t("set.resetDemoConfirm")}
          busy={resettingDemo}
          destructive
          onConfirm={() => void handleResetDemo()}
          onCancel={() => {
            if (!resettingDemo) setResetConfirmOpen(false);
          }}
        />
      </PageFrame>
    </>
  );
}
