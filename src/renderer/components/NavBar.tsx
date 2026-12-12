import { useCallback, useEffect, useRef, useState } from "react";
import { Link, NavLink, useNavigate } from "react-router-dom";
import type { UserRole } from "@shared/ipc/auth";
import type { WindowMode } from "@shared/ipc/settings";
import type { SyncStatusDto } from "@shared/ipc/sync";
import type { UpdateStateDto } from "@shared/ipc/updater";
import { call } from "../api";
import { useTranslation, type TranslationKey } from "../i18n";
import { useSession } from "../session";
import { useSyncRefresh } from "../sync/events";
import {
  OFFLINE_QUEUE_EVENT,
  flushOfflineBillQueue,
  loadOfflineBillQueue,
} from "../sync/offlineQueue";
import type { SaveSalePayload } from "../sync/offlineQueue";

const DESK_CLERK_LINKS: { to: string; key: TranslationKey; end: boolean }[] = [
  { to: "/", key: "nav.dashboard", end: true },
  { to: "/sales", key: "nav.sales", end: false },
  { to: "/inventory", key: "nav.inventory", end: false },
  { to: "/customers", key: "nav.customers", end: false },
  { to: "/reports", key: "nav.reports", end: false },
];

const OWNER_LINKS: { to: string; key: TranslationKey; end: boolean }[] = [
  { to: "/", key: "nav.dashboard", end: true },
  { to: "/sales", key: "nav.sales", end: false },
  { to: "/inventory", key: "nav.inventory", end: false },
  { to: "/customers", key: "nav.customers", end: false },
  { to: "/suppliers", key: "nav.suppliers", end: false },
  { to: "/reports", key: "nav.reports", end: false },
  { to: "/settings", key: "nav.settings", end: false },
];

const WINDOW_MODES: { mode: WindowMode; labelKey: TranslationKey; titleKey: TranslationKey }[] = [
  { mode: "windowed", labelKey: "nav.windowed", titleKey: "nav.windowedTitle" },
  { mode: "bordered", labelKey: "nav.bordered", titleKey: "nav.borderedTitle" },
  { mode: "borderless", labelKey: "nav.borderless", titleKey: "nav.borderlessTitle" },
];

/** Top navigation bar: wordmark, role-scoped section links, alert badge, sync badge, screen mode, username, and Sign out. */
export function NavBar() {
  const navigate = useNavigate();
  const session = useSession();
  const { t } = useTranslation();
  const [username, setUsername] = useState<string | null>(session?.username ?? null);
  const [role, setRole] = useState<UserRole>(session?.role ?? "owner");
  const [updateNotice, setUpdateNotice] = useState<UpdateStateDto | null>(null);
  const [stockAlertCount, setStockAlertCount] = useState<number>(0);
  const [windowMode, setWindowMode] = useState<WindowMode>("windowed");
  const [syncStatus, setSyncStatus] = useState<SyncStatusDto | null>(null);
  const [syncingNow, setSyncingNow] = useState(false);
  const [queuedCount, setQueuedCount] = useState<number>(() => loadOfflineBillQueue().length);
  const lastNonBorderlessRef = useRef<"windowed" | "bordered">("windowed");

  const refreshSyncStatus = useCallback(() => {
    call("sync:getStatus", undefined)
      .then((res) => {
        if (res && typeof res === "object" && "mode" in res) {
          setSyncStatus(res);
        }
      })
      .catch(() => {});
  }, []);

  const handleManualSync = useCallback(async () => {
    setSyncingNow(true);
    try {
      const updated = await call("sync:triggerSync", undefined);
      if (updated && typeof updated === "object" && "mode" in updated) {
        setSyncStatus(updated);
      }
      if (updated?.mode === "terminal" && updated.state === "CONNECTED" && loadOfflineBillQueue().length > 0) {
        await flushOfflineBillQueue((payload: SaveSalePayload) => call("sales:save", payload));
      }
      window.dispatchEvent(
        new CustomEvent("stockbill:sync-event", {
          detail: {
            revision: updated?.revision ?? Date.now(),
            domains: ["all"],
            channel: "sync:triggerSync",
            actor: username,
            terminalName: "Manual",
            at: new Date().toISOString(),
          },
        }),
      );
    } catch {
      // Ignore manual sync error in UI bar
    } finally {
      setSyncingNow(false);
    }
  }, [username]);

  const handleChangeWindowMode = useCallback(async (nextMode: WindowMode) => {
    if (nextMode !== "borderless") {
      lastNonBorderlessRef.current = nextMode;
    }
    setWindowMode(nextMode);
    try {
      const res = await call("window:setMode", { mode: nextMode });
      const applied: WindowMode =
        res && (res.mode === "windowed" || res.mode === "bordered" || res.mode === "borderless")
          ? res.mode
          : nextMode;
      setWindowMode(applied);
      window.dispatchEvent(new CustomEvent("stockbill:window-mode", { detail: applied }));
    } catch {
      // Keep UI responsive even in partial test mocks
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    let delayedTimer: ReturnType<typeof setTimeout> | null = null;
    let onFocusHandler: (() => void) | null = null;

    const refreshAlertCount = () => {
      call("inventory:alertSummary", undefined)
        .then((summary) => {
          if (!cancelled && summary && typeof summary.totalAlerts === "number") {
            setStockAlertCount(summary.totalAlerts);
          }
        })
        .catch(() => {});
    };

    const refreshUpdateState = () => {
      call("updater:getState", undefined)
        .then((up) => {
          if (cancelled || !up) return;
          if (up.status === "AVAILABLE" || up.status === "DOWNLOADED") {
            setUpdateNotice(up);
          } else {
            setUpdateNotice(null);
          }
        })
        .catch(() => {});
    };

    call("window:getMode", undefined)
      .then((res) => {
        if (
          !cancelled &&
          res &&
          (res.mode === "windowed" || res.mode === "bordered" || res.mode === "borderless")
        ) {
          setWindowMode(res.mode);
          if (res.mode !== "borderless") {
            lastNonBorderlessRef.current = res.mode;
          }
        }
      })
      .catch(() => {});

    const onWindowModeEvent = (evt: Event) => {
      const detail = (evt as CustomEvent<WindowMode>).detail;
      if (detail === "windowed" || detail === "bordered" || detail === "borderless") {
        setWindowMode(detail);
        if (detail !== "borderless") {
          lastNonBorderlessRef.current = detail;
        }
      }
    };
    window.addEventListener("stockbill:window-mode", onWindowModeEvent);

    refreshAlertCount();
    refreshSyncStatus();
    const onInventoryUpdated = () => refreshAlertCount();
    window.addEventListener("stockbill:inventory-updated", onInventoryUpdated);

    call("auth:status", undefined)
      .then((status) => {
        if (!cancelled && status) {
          setUsername(status.username);
          const resolvedRole: UserRole = status.role ?? session?.role ?? "owner";
          setRole(resolvedRole);
          if (resolvedRole === "owner") {
            refreshUpdateState();
            delayedTimer = setTimeout(refreshUpdateState, 9_500);
            onFocusHandler = () => {
              refreshUpdateState();
              refreshAlertCount();
              refreshSyncStatus();
            };
            window.addEventListener("focus", onFocusHandler);
          } else {
            onFocusHandler = () => {
              refreshAlertCount();
              refreshSyncStatus();
            };
            window.addEventListener("focus", onFocusHandler);
          }
        }
      })
      .catch(() => {
        if (!cancelled) {
          setUsername(session?.username ?? null);
        }
      });
    const onQueueUpdate = () => setQueuedCount(loadOfflineBillQueue().length);
    window.addEventListener(OFFLINE_QUEUE_EVENT, onQueueUpdate);
    window.addEventListener("storage", onQueueUpdate);

    return () => {
      cancelled = true;
      window.removeEventListener("stockbill:window-mode", onWindowModeEvent);
      window.removeEventListener("stockbill:inventory-updated", onInventoryUpdated);
      window.removeEventListener(OFFLINE_QUEUE_EVENT, onQueueUpdate);
      window.removeEventListener("storage", onQueueUpdate);
      if (delayedTimer) clearTimeout(delayedTimer);
      if (onFocusHandler) window.removeEventListener("focus", onFocusHandler);
    };
  }, [session?.role, session?.username, refreshSyncStatus]);

  useSyncRefresh(["all", "inventory", "sales", "suppliers", "customers", "settings", "staff"], () => {
    refreshSyncStatus();
    call("inventory:alertSummary", undefined)
      .then((summary) => {
        if (summary && typeof summary.totalAlerts === "number") {
          setStockAlertCount(summary.totalAlerts);
        }
      })
      .catch(() => {});
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "F11") {
        e.preventDefault();
        const nextMode: WindowMode =
          windowMode === "borderless" ? lastNonBorderlessRef.current : "borderless";
        void handleChangeWindowMode(nextMode);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [windowMode, handleChangeWindowMode]);

  async function handleSignOut(): Promise<void> {
    try {
      await call("auth:logout", undefined);
    } finally {
      if (session) {
        session.markSignedOut();
      }
      navigate("/login");
    }
  }

  const links = role === "cashier" ? DESK_CLERK_LINKS : OWNER_LINKS;
  const roleLabel = role === "cashier" ? t("nav.deskClerk") : t("nav.owner");

  const syncLabel = (() => {
    if (!syncStatus || syncStatus.mode === "standalone") return null;
    if (syncStatus.mode === "host") {
      if (syncStatus.state === "HOST_ERROR") return t("sync.navOffline");
      const count = syncStatus.connectedTerminals.length;
      return count > 0
        ? t("sync.navHostTerminals", { count })
        : t("sync.navHostReady");
    }
    if (syncStatus.state === "CONNECTED") return t("sync.navConnected");
    if (syncStatus.state === "RECONNECTING") return t("sync.navReconnecting");
    return t("sync.navOffline");
  })();

  const syncWarn =
    syncStatus?.state === "OFFLINE" || syncStatus?.state === "HOST_ERROR";

  return (
    <>
      <nav className="navbar no-print">
        <span className="navbar__wordmark">{t("app.name")}</span>
        <ul className="navbar__links">
          {links.map((link) => (
            <li key={link.to} className="navbar__item">
              <NavLink
                to={link.to}
                end={link.end}
                className={({ isActive }) =>
                  isActive ? "navbar__link navbar__link--active" : "navbar__link"
                }
              >
                {t(link.key)}
              </NavLink>
              {link.to === "/inventory" && stockAlertCount > 0 && (
                <Link
                  to="/inventory?filter=alerts"
                  className="navbar__badge"
                  aria-label={t("nav.alertsLabel", { count: stockAlertCount })}
                  title={t("nav.alertsTitle", { count: stockAlertCount })}
                >
                  {stockAlertCount}
                </Link>
              )}
            </li>
          ))}
        </ul>
        <div className="navbar__account">
          {syncLabel && (
            <div className="navbar__sync-box" role="status">
              <span
                className={
                  syncWarn
                    ? "navbar__sync-label navbar__sync-label--warn"
                    : "navbar__sync-label"
                }
                title={syncStatus?.error ?? syncStatus?.listenUrls[0] ?? undefined}
              >
                {syncLabel}
              </span>
              {queuedCount > 0 && (
                <Link
                  to="/sales"
                  className="navbar__badge"
                  title={t("sync.offlineQueueTitle", { count: queuedCount })}
                >
                  {t("sync.queuedNavBadge", { count: queuedCount })}
                </Link>
              )}
              <button
                type="button"
                className="navbar__sync-btn"
                disabled={syncingNow}
                onClick={() => void handleManualSync()}
              >
                {t("sync.syncNow")}
              </button>
            </div>
          )}
          {!syncLabel && queuedCount > 0 && (
            <Link to="/sales" className="navbar__badge" style={{ marginRight: "var(--space-2)" }}>
              {t("sync.queuedNavBadge", { count: queuedCount })}
            </Link>
          )}
          <div className="navbar__window-modes" role="group" aria-label={t("nav.windowGroup")}>
            {WINDOW_MODES.map((opt) => (
              <button
                key={opt.mode}
                type="button"
                title={t(opt.titleKey)}
                aria-pressed={windowMode === opt.mode}
                className={
                  windowMode === opt.mode
                    ? "navbar__win-btn navbar__win-btn--active"
                    : "navbar__win-btn"
                }
                onClick={() => void handleChangeWindowMode(opt.mode)}
              >
                {t(opt.labelKey)}
              </button>
            ))}
          </div>
          <span className="navbar__username">
            {username ? `${username} · ${roleLabel}` : ""}
          </span>
          <button type="button" className="navbar__signout" onClick={handleSignOut}>
            {t("nav.signOut")}
          </button>
        </div>
      </nav>
      {role === "owner" && updateNotice && (
        <div
          className="no-print"
          role="status"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "var(--space-4)",
            padding: "var(--space-2) var(--space-8)",
            background: "var(--paper-hi)",
            borderBottom: "var(--border-thin) solid var(--ink)",
            fontSize: "var(--text-xs)",
          }}
        >
          <span>
            <strong>
              {updateNotice.status === "DOWNLOADED"
                ? t("nav.updateReady", { version: updateNotice.latestVersion ?? "" })
                : t("nav.updateAvailable", { version: updateNotice.latestVersion ?? "" })}
            </strong>
          </span>
          <Link
            to="/settings"
            style={{
              color: "var(--red)",
              fontWeight: 700,
              textDecoration: "underline",
              minHeight: "32px",
              display: "inline-flex",
              alignItems: "center",
            }}
          >
            {t("nav.openUpdates")}
          </Link>
        </div>
      )}
    </>
  );
}
