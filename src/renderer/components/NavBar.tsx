import { useEffect, useState } from "react";
import { Link, NavLink, useNavigate } from "react-router-dom";
import type { UserRole } from "@shared/ipc/auth";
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

/** Top navigation bar: wordmark, role-scoped section links, username, update notice, and Sign out. */
export function NavBar() {
  const navigate = useNavigate();
  const session = useSession();
  const [username, setUsername] = useState<string | null>(session?.username ?? null);
  const [role, setRole] = useState<UserRole>(session?.role ?? "owner");
  const [updateNotice, setUpdateNotice] = useState<UpdateStateDto | null>(null);

  useEffect(() => {
    let cancelled = false;
    call("auth:status", undefined)
      .then((status) => {
        if (!cancelled && status) {
          setUsername(status.username);
          const resolvedRole: UserRole = status.role ?? session?.role ?? "owner";
          setRole(resolvedRole);
          if (resolvedRole === "owner") {
            call("updater:getState", undefined)
              .then((up) => {
                if (!cancelled && up && (up.status === "AVAILABLE" || up.status === "DOWNLOADED")) {
                  setUpdateNotice(up);
                }
              })
              .catch(() => {});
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
    };
  }, [session?.role, session?.username]);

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
            <li key={link.to}>
              <NavLink
                to={link.to}
                end={link.end}
                className={({ isActive }) =>
                  isActive ? "navbar__link navbar__link--active" : "navbar__link"
                }
              >
                {link.label}
              </NavLink>
            </li>
          ))}
        </ul>
        <div className="navbar__account">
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
