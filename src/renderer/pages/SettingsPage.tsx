import React, { useCallback, useEffect, useState } from "react";
import type { UserRole } from "@shared/ipc/auth";
import type {
  AuditLogDto,
  AutoBackupSchedule,
  AutoBackupStateDto,
  ShopSettingsDto,
  StaffUserDto,
  WindowMode,
} from "@shared/ipc/settings";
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

export function SettingsPage(): React.JSX.Element {
  const { success, error: toastError } = useToast();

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
  });
  const [savingSettings, setSavingSettings] = useState(false);

  const [staff, setStaff] = useState<StaffUserDto[]>([]);
  const [newUsername, setNewUsername] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newRole, setNewRole] = useState<UserRole>("cashier");
  const [staffError, setStaffError] = useState<string | null>(null);
  const [resetPasswordUserId, setResetPasswordUserId] = useState<number | null>(null);
  const [resetPasswordValue, setResetPasswordValue] = useState("");
  const [savingPasswordReset, setSavingPasswordReset] = useState(false);

  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);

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
      autoCheckOnLaunch: true,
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

  const loadAll = useCallback(async () => {
    try {
      setLoading(true);
      const [status, s, users, backupState, updater, logs, winMode] = await Promise.all([
        call("auth:status", undefined),
        call("settings:get", undefined),
        call("staff:list", undefined),
        call("backup:getAutoConfig", undefined).catch(() => null),
        call("updater:getState", undefined).catch(() => null),
        call("audit:list", { limit: 150 }).catch(() => []),
        call("window:getMode", undefined).catch(() => null),
      ]);
      if (status?.role) setRole(status.role);
      if (status?.username) setCurrentUsername(status.username);
      setSettings(s);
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
    } catch (err) {
      toastError(err instanceof Error ? err.message : "Failed to load settings.");
    } finally {
      setLoading(false);
    }
  }, [toastError]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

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
    setSavingSettings(true);
    try {
      const saved = await call("settings:save", settings);
      setSettings(saved);
      success("Shop profile and tax settings saved.");
    } catch (err) {
      toastError(err instanceof Error ? err.message : "Failed to save settings.");
    } finally {
      setSavingSettings(false);
    }
  };

  const handleCreateStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    setStaffError(null);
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
    }
  };

  const handleToggleStaff = async (id: number) => {
    try {
      const updated = await call("staff:toggleActive", { id });
      setStaff((prev) => prev.map((u) => (u.id === id ? updated : u)));
      success(`Updated ${updated.username}.`);
    } catch (err) {
      toastError(err instanceof Error ? err.message : "Could not update account.");
    }
  };

  const handleChangeStaffRole = async (id: number, nextRole: UserRole) => {
    try {
      const updated = await call("staff:updateRole", { id, role: nextRole });
      setStaff((prev) => prev.map((u) => (u.id === id ? updated : u)));
      success(
        `${updated.username} role set to ${updated.role === "cashier" ? "Desk Clerk" : "Owner"}.`,
      );
    } catch (err) {
      toastError(err instanceof Error ? err.message : "Could not change role.");
    }
  };

  const handleResetStaffPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (resetPasswordUserId === null) return;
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
    }
  };

  const handleImportBackup = (file: File) => {
    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result !== "string") return;
      try {
        await call("backup:import", { content: reader.result });
        success("Backup restored successfully.");
        await loadAll();
      } catch (err) {
        toastError(err instanceof Error ? err.message : "Failed to restore backup.");
      }
    };
    reader.readAsText(file);
  };

  const handleResetDemo = async () => {
    try {
      await call("backup:resetDemo", undefined);
      setResetConfirmOpen(false);
      success("Demo data reset.");
      await loadAll();
    } catch (err) {
      toastError(err instanceof Error ? err.message : "Failed to reset demo data.");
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
          ? "Borderless screen"
          : applied === "bordered"
            ? "Bordered maximized window"
            : "Windowed screen";
      success(`Display mode set to ${label}.`);
    } catch (err) {
      toastError(err instanceof Error ? err.message : "Could not change window mode.");
    } finally {
      setSavingWindowMode(false);
    }
  };

  return (
    <>
      <NavBar />
      <PageFrame>
        <PageHeader
          title="Settings & Backup"
          subtitle="Shop profile, tax configuration, staff roles, and data backup"
        />

        {loading ? (
          <Loading />
        ) : role === "cashier" ? (
          <Panel title="Restricted">
            <p style={{ margin: 0, color: "var(--ink-soft)" }}>
              Owner permission is required to edit shop tax settings, manage staff accounts, or restore backups.
            </p>
          </Panel>
        ) : (
          <>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(360px, 1fr))",
              gap: "var(--space-6)",
              alignItems: "start",
            }}
          >
            {/* Shop Profile & Tax */}
            <Panel title="Shop profile, PAN/VAT & receipt">
              <form
                onSubmit={handleSaveSettings}
                style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}
              >
                <Field label="Shop name">
                  <TextInput
                    value={settings.shopName}
                    onChange={(e) => setSettings((s) => ({ ...s, shopName: e.target.value }))}
                    required
                  />
                </Field>
                <Field label="Address">
                  <TextInput
                    value={settings.address}
                    onChange={(e) => setSettings((s) => ({ ...s, address: e.target.value }))}
                  />
                </Field>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "var(--space-3)" }}>
                  <Field label="Phone">
                    <TextInput
                      mono
                      value={settings.phone}
                      onChange={(e) => setSettings((s) => ({ ...s, phone: e.target.value }))}
                    />
                  </Field>
                  <Field label="PAN / VAT No.">
                    <TextInput
                      mono
                      value={settings.panVatNo}
                      onChange={(e) => setSettings((s) => ({ ...s, panVatNo: e.target.value }))}
                    />
                  </Field>
                </div>
                <Field label="Default VAT rate (%)">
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
                <Field label="Receipt footer note">
                  <TextInput
                    value={settings.receiptFooter}
                    onChange={(e) => setSettings((s) => ({ ...s, receiptFooter: e.target.value }))}
                  />
                </Field>
                <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "var(--space-2)" }}>
                  <Button type="submit" variant="primary" disabled={savingSettings}>
                    Save settings
                  </Button>
                </div>
              </form>
            </Panel>

            {/* Staff Roles & Backup */}
            <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-6)" }}>
              <Panel title="Staff accounts & roles">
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
                        Owner
                      </div>
                      <div style={{ color: "var(--ink-soft)" }}>
                        Full access: profit margins, supplier ledger, inventory edits, staff accounts, backups &amp; updates.
                      </div>
                    </div>
                    <div>
                      <div style={{ fontWeight: 700, textTransform: "uppercase", marginBottom: "2px" }}>
                        Desk Clerk (Cashier)
                      </div>
                      <div style={{ color: "var(--ink-soft)" }}>
                        Counter billing, receipts, customer Khata, read-only stock lookup &amp; sales-only reports. Cost/profit &amp; suppliers hidden.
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
                                  (Current)
                                </span>
                              )}
                              <Stamp kind={u.active ? "paid" : "due"}>
                                {u.active ? "ACTIVE" : "DISABLED"}
                              </Stamp>
                            </div>
                            <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", flexWrap: "wrap" }}>
                              <Select
                                aria-label={`Role for ${u.username}`}
                                value={u.role}
                                onChange={(e) =>
                                  void handleChangeStaffRole(u.id, e.target.value as UserRole)
                                }
                                style={{ minHeight: "32px", fontSize: "var(--text-xs)" }}
                              >
                                <option value="owner">Owner</option>
                                <option value="cashier">Desk Clerk</option>
                              </Select>
                              <Button
                                type="button"
                                variant="secondary"
                                onClick={() => {
                                  setResetPasswordUserId(isResetting ? null : u.id);
                                  setResetPasswordValue("");
                                }}
                                style={{ minHeight: "32px", padding: "0 10px", fontSize: "var(--text-xs)" }}
                              >
                                {isResetting ? "Cancel" : "Reset password"}
                              </Button>
                              <Button
                                type="button"
                                variant="secondary"
                                onClick={() => void handleToggleStaff(u.id)}
                                style={{ minHeight: "32px", padding: "0 10px", fontSize: "var(--text-xs)" }}
                              >
                                {u.active ? "Disable" : "Enable"}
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
                                placeholder="New password (min 8 chars)"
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
                                {savingPasswordReset ? "Saving..." : "Save password"}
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
                      Add staff account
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
                        placeholder="Username"
                        value={newUsername}
                        onChange={(e) => setNewUsername(e.target.value)}
                      />
                      <TextInput
                        type="password"
                        placeholder="Password (min 8)"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                      />
                      <Select
                        aria-label="New staff role"
                        value={newRole}
                        onChange={(e) => setNewRole(e.target.value as UserRole)}
                      >
                        <option value="cashier">Desk Clerk</option>
                        <option value="owner">Owner</option>
                      </Select>
                    </div>
                    <div style={{ display: "flex", justifyContent: "flex-end" }}>
                      <Button type="submit" variant="secondary">
                        Create account
                      </Button>
                    </div>
                  </form>
                </div>
              </Panel>

              <Panel title="Backup & recovery">
                <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
                  <div style={{ fontSize: "var(--text-sm)", color: "var(--ink-soft)" }}>
                    Export your complete ledger (products, bills, suppliers, customers, and settings) as a JSON backup or restore from a saved file.
                  </div>

                  <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap", alignItems: "center" }}>
                    <Button type="button" variant="primary" onClick={() => void handleDownloadBackup()}>
                      Download backup (.json)
                    </Button>
                    <label
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        minHeight: "36px",
                        padding: "0 var(--space-4)",
                        border: "var(--border-thin) solid var(--ink)",
                        background: "transparent",
                        cursor: "pointer",
                        fontSize: "var(--text-sm)",
                        fontWeight: 500,
                      }}
                    >
                      Restore from file
                      <input
                        type="file"
                        accept=".json,application/json"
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
                      onClick={() => setResetConfirmOpen(true)}
                    >
                      Reset demo data
                    </Button>
                  </div>
                </div>
              </Panel>
            </div>
          </div>

          <div style={{ marginTop: "var(--space-6)" }}>
            <Panel title="Automated SQLite database backup">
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
                      Durable SQLite snapshots
                    </div>
                    <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                      Automatically copies <span style={{ fontFamily: "var(--font-mono)" }}>stockbill.db</span>{" "}
                      into your chosen directory daily and/or when closing the app, pruning older copies automatically.
                    </div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: "var(--space-3)" }}>
                    <div style={{ textAlign: "right", fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                      <div>
                        Last run:{" "}
                        <span style={{ fontFamily: "var(--font-mono)", color: "var(--ink)" }}>
                          {autoBackup.lastBackupAt ?? "Never"}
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
                        ? "VERIFIED"
                        : autoBackup.lastStatus === "ERROR"
                          ? "ERROR"
                          : "NOT RUN"}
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
                    Enable automated SQLite backups
                  </label>

                  <Field
                    label="Backup destination directory"
                    hint="Use a dedicated local folder, external drive, or synced cloud folder (e.g. OneDrive/Dropbox)."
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
                        {choosingDirectory ? "Choosing..." : "Browse folder"}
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
                    <Field label="Backup schedule">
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
                        <option value="both">Daily &amp; on application close</option>
                        <option value="daily">Daily (once per day)</option>
                        <option value="on_close">On application close</option>
                      </Select>
                    </Field>

                    <Field label="Keep recent copies (1–90)">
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
                      {runningBackupNow ? "Backing up..." : "Back up now"}
                    </Button>
                    <Button type="submit" variant="primary" disabled={savingAutoBackup}>
                      {savingAutoBackup ? "Saving..." : "Save backup schedule"}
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
                    Stored backup copies ({autoBackup.files.length})
                  </div>

                  {autoBackup.files.length === 0 ? (
                    <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                      No automated SQLite backups created yet. Save a directory and click &ldquo;Back up now&rdquo; to create your first snapshot.
                    </div>
                  ) : (
                    <div style={{ overflowX: "auto" }}>
                      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "var(--text-xs)" }}>
                        <thead>
                          <tr style={{ borderBottom: "var(--border-thin) solid var(--ink)", textAlign: "left" }}>
                            <th style={{ padding: "var(--space-2)" }}>Filename</th>
                            <th style={{ padding: "var(--space-2)" }}>Created</th>
                            <th style={{ padding: "var(--space-2)", textAlign: "right" }}>Size</th>
                            <th style={{ padding: "var(--space-2)", textAlign: "right" }}>Action</th>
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
                                  Restore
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
            <Panel title="Window & display mode">
              <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
                <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                  Choose how StockBill opens and fills the screen. You can also toggle Borderless mode anytime with{" "}
                  <span style={{ fontFamily: "var(--font-mono)", fontWeight: 700 }}>F11</span> or the top bar switcher.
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
                        title: "Windowed screen",
                        desc: "Standard resizable desktop window (1280 × 900) with window controls.",
                      },
                      {
                        mode: "bordered",
                        title: "Bordered screen",
                        desc: "Maximized window keeping the OS title bar, borders, and taskbar visible.",
                      },
                      {
                        mode: "borderless",
                        title: "Borderless screen",
                        desc: "Full-screen POS view without window chrome or top menu bar.",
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
                          {active && <Stamp kind="paid">ACTIVE</Stamp>}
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
            <Panel title="Application updates (GitHub Releases)">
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
                      Installed version:{" "}
                      <span style={{ fontFamily: "var(--font-mono)" }}>
                        v{updateState.currentVersion}
                      </span>
                    </div>
                    <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                      Checks GitHub Releases for newer builds and updates packaged desktop installs in place.
                    </div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: "var(--space-3)" }}>
                    <div style={{ textAlign: "right", fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                      <div>
                        Last checked:{" "}
                        <span style={{ fontFamily: "var(--font-mono)", color: "var(--ink)" }}>
                          {updateState.lastCheckedAt ?? "Never"}
                        </span>
                      </div>
                      {updateState.latestVersion && (
                        <div style={{ fontFamily: "var(--font-mono)" }}>
                          Latest: v{updateState.latestVersion}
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
                        ? "UP TO DATE"
                        : updateState.status === "AVAILABLE"
                          ? "UPDATE AVAILABLE"
                          : updateState.status === "DOWNLOADED"
                            ? "READY TO INSTALL"
                            : updateState.status === "DOWNLOADING"
                              ? "DOWNLOADING"
                              : updateState.status === "CHECKING"
                                ? "CHECKING"
                                : updateState.status === "ERROR"
                                  ? "ERROR"
                                  : "IDLE"}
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
                            View release on GitHub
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
                            Direct installer download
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
                    Check GitHub Releases automatically on startup
                  </label>

                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                      gap: "var(--space-3)",
                    }}
                  >
                    <Field label="GitHub owner / organization">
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
                    <Field label="GitHub repository">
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
                      {checkingUpdates ? "Checking..." : "Check for updates"}
                    </Button>
                    {updateState.status === "AVAILABLE" && updateState.canAutoInstall && (
                      <Button
                        type="button"
                        variant="primary"
                        disabled={downloadingUpdate}
                        onClick={() => void handleDownloadUpdate()}
                      >
                        {downloadingUpdate
                          ? "Starting download..."
                          : `Download v${updateState.latestVersion}`}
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
                          ? "Restarting..."
                          : `Restart & install v${updateState.latestVersion}`}
                      </Button>
                    )}
                    <Button type="submit" variant="primary" disabled={savingUpdaterConfig}>
                      {savingUpdaterConfig ? "Saving..." : "Save update settings"}
                    </Button>
                  </div>
                </form>
              </div>
            </Panel>
          </div>
          <div style={{ marginTop: "var(--space-6)" }}>
            <Panel title="Activity & audit log">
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
                    <option value="">All activity</option>
                    <option value="sale">Sales</option>
                    <option value="return">Returns</option>
                    <option value="product">Inventory</option>
                    <option value="customer">Customers</option>
                    <option value="supplier">Suppliers</option>
                    <option value="expense">Expenses</option>
                    <option value="shift">Cash Shifts</option>
                    <option value="staff">Staff &amp; Settings</option>
                    <option value="backup">Backups</option>
                  </Select>
                  <TextInput
                    placeholder="Filter by username..."
                    value={auditActorFilter}
                    onChange={(e) => setAuditActorFilter(e.target.value)}
                    style={{ width: "220px" }}
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => void loadAuditLogsFiltered(auditEntityFilter, auditActorFilter)}
                  >
                    Refresh log
                  </Button>
                </div>

                {auditLogs.length === 0 ? (
                  <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                    No audit activity recorded yet.
                  </div>
                ) : (
                  <div style={{ overflowX: "auto", maxHeight: "320px", overflowY: "auto" }}>
                    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "var(--text-xs)" }}>
                      <thead>
                        <tr style={{ borderBottom: "var(--border-thin) solid var(--ink)", textAlign: "left" }}>
                          <th style={{ padding: "var(--space-2)" }}>When</th>
                          <th style={{ padding: "var(--space-2)" }}>User</th>
                          <th style={{ padding: "var(--space-2)" }}>Action</th>
                          <th style={{ padding: "var(--space-2)" }}>Details</th>
                        </tr>
                      </thead>
                      <tbody>
                        {auditLogs.map((log) => (
                          <tr key={log.id} style={{ borderBottom: "var(--border-thin) solid var(--rule)" }}>
                            <td style={{ padding: "var(--space-2)", fontFamily: "var(--font-mono)", whiteSpace: "nowrap" }}>
                              {log.createdAt}
                            </td>
                            <td style={{ padding: "var(--space-2)", fontFamily: "var(--font-mono)" }}>
                              {log.actorUsername} ({log.actorRole === "cashier" ? "Clerk" : "Owner"})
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
          title="Restore SQLite snapshot"
          message={`Restore database from ${restoringBackupFile ?? ""}? A pre-restore safety backup will be created before switching.`}
          confirmLabel={restoringInFlight ? "Restoring..." : "Restore backup"}
          destructive
          onConfirm={() => void handleConfirmRestoreAutoBackup()}
          onCancel={() => {
            if (!restoringInFlight) setRestoringBackupFile(null);
          }}
        />

        <ConfirmDialog
          open={resetConfirmOpen}
          title="Reset demo data"
          message="This will replace all current records with the clean sample dataset. Are you sure?"
          confirmLabel="Reset data"
          destructive
          onConfirm={handleResetDemo}
          onCancel={() => setResetConfirmOpen(false)}
        />
      </PageFrame>
    </>
  );
}
