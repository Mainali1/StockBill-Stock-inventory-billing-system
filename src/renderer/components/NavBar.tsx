import { useCallback, useEffect, useRef, useState } from "react";
import { Link, NavLink, useNavigate } from "react-router-dom";
import type { UserRole } from "@shared/ipc/auth";
import type { WindowMode } from "@shared/ipc/settings";
import type { UpdateStateDto } from "@shared/ipc/updater";
import { call } from "../api";
import { useSession } from "../session";

const DESK_CLERK_LINKS = [
  { to: "/", label: "Dashboard", end: true },
  { to: "/sales", label: "Sales", end: false },
  { to: "/inventory", label: "Inventory", end: false },
  { to: "/customers", label: "Customers", end: false },
  { to: "/reports", label: "Reports", end: false },
];

const OWNER_LINKS = [
  { to: "/", label: "Dashboard", end: true },
  { to: "/sales", label: "Sales", end: false },
  { to: "/inventory", label: "Inventory", end: false },
  { to: "/customers", label: "Customers", end: false },
  { to: "/suppliers", label: "Suppliers", end: false },
  { to: "/reports", label: "Reports", end: false },
  { to: "/settings", label: "Settings", end: false },
];

const WINDOW_MODES: { mode: WindowMode; label: string; title: string }[] = [
  { mode: "windowed", label: "Windowed", title: "Standard resizable window" },
  { mode: "bordered", label: "Bordered", title: "Maximized window with title bar and borders" },
  { mode: "borderless", label: "Borderless", title: "Borderless fullscreen (F11)" },
];

/** Top navigation bar: wordmark, role-scoped section links, alert badge, screen mode, username, and Sign out. */
export function NavBar() {
  const navigate = useNavigate();
  const session = useSession();
  const [username, setUsername] = useState<string | null>(session?.username ?? null);
  const [role, setRole] = useState<UserRole>(session?.role ?? "owner");
  const [updateNotice, setUpdateNotice] = useState<UpdateStateDto | null>(null);
  const [stockAlertCount, setStockAlertCount] = useState<number>(0);
  const [windowMode, setWindowMode] = useState<WindowMode>("windowed");
  const lastNonBorderlessRef = useRef<"windowed" | "bordered">("windowed");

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
    return () => {
      cancelled = true;
      window.removeEventListener("stockbill:window-mode", onWindowModeEvent);
      window.removeEventListener("stockbill:inventory-updated", onInventoryUpdated);
      if (delayedTimer) clearTimeout(delayedTimer);
      if (onFocusHandler) window.removeEventListener("focus", onFocusHandler);
    };
  }, [session?.role, session?.username]);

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
  const roleLabel = role === "cashier" ? "Desk Clerk" : "Owner";

  return (
    <>
      <nav className="navbar no-print">
        <span className="navbar__wordmark">StockBill</span>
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
                {link.label}
              </NavLink>
              {link.to === "/inventory" && stockAlertCount > 0 && (
                <Link
                  to="/inventory?filter=alerts"
                  className="navbar__badge"
                  aria-label={`${stockAlertCount} inventory stock alerts`}
                  title={`${stockAlertCount} items need attention or restocking`}
                >
                  {stockAlertCount}
                </Link>
              )}
            </li>
          ))}
        </ul>
        <div className="navbar__account">
          <div className="navbar__window-modes" role="group" aria-label="Window display mode">
            {WINDOW_MODES.map((opt) => (
              <button
                key={opt.mode}
                type="button"
                title={opt.title}
                aria-pressed={windowMode === opt.mode}
                className={
                  windowMode === opt.mode
                    ? "navbar__win-btn navbar__win-btn--active"
                    : "navbar__win-btn"
                }
                onClick={() => void handleChangeWindowMode(opt.mode)}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <span className="navbar__username">
            {username ? `${username} · ${roleLabel}` : ""}
          </span>
          <button type="button" className="navbar__signout" onClick={handleSignOut}>
            Sign out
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
                ? `Update v${updateNotice.latestVersion} is downloaded and ready to install.`
                : `New StockBill update v${updateNotice.latestVersion} is available on GitHub.`}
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
            Open update settings
          </Link>
        </div>
      )}
    </>
  );
}
