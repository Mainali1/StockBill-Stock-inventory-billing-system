import { useEffect, useState, type ReactNode } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import type { IpcChannels } from "@shared/ipc";
import { call } from "./api";
import { setMoneyFormatConfig } from "./money";
import { SessionContext, type SessionControls } from "./session";
import { subscribeSyncEvents } from "./sync/events";
import { SetupPage } from "./pages/SetupPage";
import { LoginPage } from "./pages/LoginPage";
import { InventoryPage } from "./pages/InventoryPage";
import { SuppliersPage } from "./pages/SuppliersPage";
import { CustomersPage } from "./pages/CustomersPage";
import { SalesPage } from "./pages/SalesPage";
import { DashboardPage } from "./pages/DashboardPage";
import { ReportsPage } from "./pages/ReportsPage";
import { SettingsPage } from "./pages/SettingsPage";

type AuthStatus = IpcChannels["auth:status"]["out"];

type GuardArea = "setup" | "login" | "app";

/** Sends the visitor to the screen that matches the current session state and role. */
function Guard({
  status,
  area,
  ownerOnly = false,
  children,
}: {
  status: AuthStatus;
  area: GuardArea;
  ownerOnly?: boolean;
  children: ReactNode;
}) {
  if (!status.hasUser) {
    return area === "setup" ? <>{children}</> : <Navigate to="/setup" replace />;
  }
  if (!status.signedIn) {
    return area === "login" ? <>{children}</> : <Navigate to="/login" replace />;
  }
  if (area === "app") {
    const role = status.role ?? "owner";
    if (ownerOnly && role !== "owner") {
      return <Navigate to="/" replace />;
    }
    return <>{children}</>;
  }
  return <Navigate to="/" replace />;
}

export function App() {
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [version, setVersion] = useState("0.0.0");

  const refreshStatus = () => {
    call("auth:status", undefined)
      .then((result) => {
        setStatus(result);
        if (result.language === "en" || result.language === "ne") {
          window.dispatchEvent(
            new CustomEvent("stockbill:language-changed", { detail: result.language }),
          );
        }
      })
      .catch(() => {
        setStatus({ hasUser: true, signedIn: false, username: null, shopName: null });
      });
  };

  useEffect(() => {
    let cancelled = false;
    call("auth:status", undefined)
      .then((result) => {
        if (!cancelled) {
          setStatus(result);
          if (result.language === "en" || result.language === "ne") {
            window.dispatchEvent(
              new CustomEvent("stockbill:language-changed", { detail: result.language }),
            );
          }
        }
      })
      .catch(() => {
        if (!cancelled) {
          setStatus({ hasUser: true, signedIn: false, username: null, shopName: null });
        }
      });

    call("app:getVersion", undefined)
      .then((res) => {
        if (!cancelled && res?.version) {
          setVersion(res.version);
        }
      })
      .catch(() => {
        // fallback
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!status?.signedIn) return;
    let cancelled = false;
    const loadFormatSettings = () => {
      call("settings:get", undefined)
        .then((s) => {
          if (cancelled || !s) return;
          setMoneyFormatConfig({
            currencySymbol: s.currencySymbol,
            numberLocale: s.numberLocale,
            taxLabel: s.taxLabel,
            taxIdLabel: s.taxIdLabel,
          });
          window.dispatchEvent(new CustomEvent("stockbill:settings-updated"));
        })
        .catch(() => {
          // Ignore partial mocks that omit settings:get
        });
    };
    loadFormatSettings();
    const unsub = subscribeSyncEvents((event) => {
      if (event.domains.includes("settings") || event.domains.includes("all")) {
        loadFormatSettings();
      }
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [status?.signedIn]);

  if (status === null) {
    return null;
  }

  const sessionControls: SessionControls = {
    role: status.role ?? "owner",
    username: status.username,
    markSignedOut: () => {
      setStatus((current) =>
        current === null ? current : { ...current, signedIn: false, username: null },
      );
    },
  };

  return (
    <SessionContext.Provider value={sessionControls}>
      <Routes>
        <Route
          path="/setup"
          element={
            <Guard status={status} area="setup">
              <SetupPage
                version={version}
                onSuccess={(data) => {
                  setStatus({
                    hasUser: true,
                    signedIn: true,
                    username: data.username,
                    shopName: data.shopName,
                    role: data.role ?? "owner",
                  });
                }}
                onTerminalPaired={refreshStatus}
              />
            </Guard>
          }
        />
        <Route
          path="/login"
          element={
            <Guard status={status} area="login">
              <LoginPage
                version={version}
                shopName={status.shopName ?? ""}
                onSuccess={(data) => {
                  setStatus({
                    hasUser: true,
                    signedIn: true,
                    username: data.username,
                    shopName: data.shopName,
                    role: data.role ?? "owner",
                  });
                }}
                onTerminalUpdated={refreshStatus}
              />
            </Guard>
          }
        />
        <Route
          path="/"
          element={
            <Guard status={status} area="app">
              <DashboardPage />
            </Guard>
          }
        />
        <Route
          path="/sales"
          element={
            <Guard status={status} area="app">
              <SalesPage />
            </Guard>
          }
        />
        <Route
          path="/inventory"
          element={
            <Guard status={status} area="app">
              <InventoryPage />
            </Guard>
          }
        />
        <Route
          path="/customers"
          element={
            <Guard status={status} area="app">
              <CustomersPage />
            </Guard>
          }
        />
        <Route
          path="/suppliers"
          element={
            <Guard status={status} area="app" ownerOnly>
              <SuppliersPage />
            </Guard>
          }
        />
        <Route
          path="/reports"
          element={
            <Guard status={status} area="app">
              <ReportsPage />
            </Guard>
          }
        />
        <Route
          path="/settings"
          element={
            <Guard status={status} area="app" ownerOnly>
              <SettingsPage />
            </Guard>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </SessionContext.Provider>
  );
}
