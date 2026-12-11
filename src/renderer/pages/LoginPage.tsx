import React, { useState, useEffect } from "react";
import type { UserRole } from "@shared/ipc/auth";
import { call, ApiCallError } from "../api";
import { LanguagePicker } from "../components/LanguagePicker";
import { useTranslation } from "../i18n";

import type { SyncStatusDto } from "@shared/ipc/sync";

interface LoginPageProps {
  version: string;
  shopName: string;
  onSuccess: (data: { username: string; shopName: string; role?: UserRole }) => void;
  onTerminalUpdated?: () => void;
}

export function LoginPage({
  version,
  shopName,
  onSuccess,
  onTerminalUpdated,
}: LoginPageProps): JSX.Element {
  const { t } = useTranslation();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [lockoutRemaining, setLockoutRemaining] = useState<number | null>(null);

  const [syncStatus, setSyncStatus] = useState<SyncStatusDto | null>(null);
  const [showTerminalBox, setShowTerminalBox] = useState(false);
  const [hostUrl, setHostUrl] = useState("");
  const [pairingKey, setPairingKey] = useState("");
  const [terminalName, setTerminalName] = useState("");
  const [pairNotice, setPairNotice] = useState<string | null>(null);
  const [savingTerminal, setSavingTerminal] = useState(false);

  useEffect(() => {
    let cancelled = false;
    call("sync:getStatus", undefined)
      .then((res) => {
        if (!cancelled && res && typeof res === "object" && "mode" in res) {
          setSyncStatus(res);
          if (res.mode === "terminal" && res.listenUrls[0]) {
            setHostUrl(res.listenUrls[0]);
          }
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (lockoutRemaining === null || lockoutRemaining <= 0) {
      return;
    }

    const timer = setInterval(() => {
      setLockoutRemaining((prev) => {
        if (prev === null || prev <= 1) {
          clearInterval(timer);
          setError(null);
          return null;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [lockoutRemaining]);

  const handleOpenTerminalBox = () => {
    const next = !showTerminalBox;
    setShowTerminalBox(next);
    setPairNotice(null);
    if (next) {
      call("sync:getConfig", undefined)
        .then((cfg) => {
          if (cfg && typeof cfg === "object" && "mode" in cfg) {
            if (cfg.hostUrl) setHostUrl(cfg.hostUrl);
            if (cfg.terminalName) setTerminalName(cfg.terminalName);
          }
        })
        .catch(() => {});
    }
  };

  const handleSaveTerminal = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setPairNotice(null);
    setSavingTerminal(true);
    try {
      const tested = await call("sync:testConnection", {
        hostUrl,
        pairingKey,
        terminalName: terminalName || undefined,
      });
      await call("sync:saveConfig", {
        mode: "terminal",
        hostUrl,
        pairingKey,
        terminalName: terminalName || undefined,
      });
      const updated = await call("sync:getStatus", undefined);
      if (updated && typeof updated === "object" && "mode" in updated) {
        setSyncStatus(updated);
      }
      setPairNotice(
        t("sync.pairSuccess", { shopName: tested.shopName || "StockBill Host" }),
      );
      setShowTerminalBox(false);
      onTerminalUpdated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("login.invalidError"));
    } finally {
      setSavingTerminal(false);
    }
  };

  const handleDisconnectTerminal = async () => {
    setError(null);
    setPairNotice(null);
    setSavingTerminal(true);
    try {
      await call("sync:saveConfig", { mode: "standalone" });
      const updated = await call("sync:getStatus", undefined);
      if (updated && typeof updated === "object" && "mode" in updated) {
        setSyncStatus(updated);
      }
      setShowTerminalBox(false);
      onTerminalUpdated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("login.invalidError"));
    } finally {
      setSavingTerminal(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (lockoutRemaining && lockoutRemaining > 0) {
      return;
    }

    setError(null);
    setIsSubmitting(true);

    try {
      const data = await call("auth:login", { username, password });
      setIsSubmitting(false);
      onSuccess(data);
    } catch (err) {
      setIsSubmitting(false);
      const msg = err instanceof ApiCallError ? err.message : t("login.invalidError");
      setError(msg === "Invalid username or password." ? t("login.invalidError") : msg);

      const match = msg.match(/Locked out for (\d+) seconds/i);
      if (match && match[1]) {
        setLockoutRemaining(parseInt(match[1], 10));
      }
    }
  };

  const terminalHostLabel = syncStatus?.listenUrls[0] ?? hostUrl;

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        minHeight: "100vh",
        backgroundColor: "var(--bg-edge)",
        backgroundImage: "radial-gradient(ellipse at 50% 40%, var(--paper-hi), var(--bg-edge) 100%)",
        fontFamily: "var(--font-body)",
      }}
    >
      <div
        style={{
          width: "440px",
          backgroundColor: "var(--paper)",
          border: "var(--border-thin) solid var(--ink)",
          boxShadow: "var(--shadow-frame)",
          padding: "36px 32px 28px 32px",
          display: "flex",
          flexDirection: "column",
          gap: "24px",
          boxSizing: "border-box",
        }}
      >
        <div
          style={{
            borderBottom: "var(--border-thin) solid var(--ink)",
            paddingBottom: "14px",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            gap: "12px",
          }}
        >
          <div>
            <div
              style={{
                fontFamily: "var(--font-display)",
                fontSize: "32px",
                fontWeight: 700,
                color: "var(--ink)",
                lineHeight: 1.1,
              }}
            >
              {t("app.name")}
            </div>
            <div
              style={{
                fontSize: "13px",
                color: "var(--ink-soft)",
                marginTop: "4px",
              }}
            >
              {shopName
                ? t("login.subtitleShop", { shopName })
                : t("login.subtitleFallback")}
            </div>
          </div>
          <LanguagePicker />
        </div>

        {syncStatus?.mode === "terminal" && (
          <div
            role="status"
            style={{
              padding: "8px 10px",
              backgroundColor: "var(--paper-hi)",
              border:
                syncStatus.state === "OFFLINE"
                  ? "var(--border-thin) solid var(--red)"
                  : "var(--border-thin) solid var(--green)",
              color: syncStatus.state === "OFFLINE" ? "var(--red)" : "var(--green)",
              fontSize: "12px",
              fontFamily: "var(--font-mono)",
            }}
          >
            {syncStatus.state === "OFFLINE"
              ? t("sync.terminalBannerOffline", { host: terminalHostLabel || "Host" })
              : t("sync.terminalBannerConnected", { host: terminalHostLabel || "Host" })}
          </div>
        )}

        <div>
          <h1
            style={{
              fontFamily: "var(--font-display)",
              fontSize: "20px",
              fontWeight: 600,
              color: "var(--ink)",
              marginBottom: "4px",
              marginTop: 0,
            }}
          >
            {t("login.heading")}
          </h1>
          <div style={{ fontSize: "13px", color: "var(--ink-soft)" }}>
            {t("login.subtitle")}
          </div>
        </div>

        {error && (
          <div
            role="alert"
            style={{
              padding: "10px 12px",
              backgroundColor: "var(--paper-hi)",
              border: "var(--border-thin) solid var(--red)",
              color: "var(--red)",
              fontSize: "13px",
              borderRadius: "2px",
            }}
          >
            {lockoutRemaining && lockoutRemaining > 0
              ? t("login.lockoutError", { seconds: lockoutRemaining })
              : error}
          </div>
        )}

        {pairNotice && (
          <div
            role="status"
            style={{
              padding: "10px 12px",
              backgroundColor: "var(--paper-hi)",
              border: "var(--border-thin) solid var(--green)",
              color: "var(--green)",
              fontSize: "13px",
            }}
          >
            {pairNotice}
          </div>
        )}

        <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
          <div>
            <label
              htmlFor="username"
              style={{
                display: "block",
                fontSize: "11px",
                fontWeight: 600,
                color: "var(--ink)",
                textTransform: "uppercase",
                letterSpacing: "0.5px",
                marginBottom: "6px",
              }}
            >
              {t("login.username")}
            </label>
            <input
              id="username"
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              disabled={lockoutRemaining !== null && lockoutRemaining > 0}
              required
              style={{
                width: "100%",
                height: "38px",
                padding: "8px 12px",
                border: "var(--border-thin) solid var(--ink)",
                backgroundColor: "var(--paper-hi)",
                fontSize: "14px",
                color: "var(--ink)",
                boxSizing: "border-box",
                outline: "none",
              }}
            />
          </div>

          <div>
            <label
              htmlFor="password"
              style={{
                display: "block",
                fontSize: "11px",
                fontWeight: 600,
                color: "var(--ink)",
                textTransform: "uppercase",
                letterSpacing: "0.5px",
                marginBottom: "6px",
              }}
            >
              {t("login.password")}
            </label>
            <div style={{ display: "flex", width: "100%" }}>
              <input
                id="password"
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={lockoutRemaining !== null && lockoutRemaining > 0}
                required
                style={{
                  flex: 1,
                  height: "38px",
                  padding: "8px 12px",
                  border: "var(--border-thin) solid var(--ink)",
                  borderRight: "none",
                  backgroundColor: "var(--paper-hi)",
                  fontSize: "14px",
                  color: "var(--ink)",
                  boxSizing: "border-box",
                  outline: "none",
                }}
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                disabled={lockoutRemaining !== null && lockoutRemaining > 0}
                style={{
                  height: "38px",
                  padding: "0 14px",
                  border: "var(--border-thin) solid var(--ink)",
                  backgroundColor: "var(--paper)",
                  fontSize: "12px",
                  fontWeight: 500,
                  color: "var(--ink)",
                  cursor: "pointer",
                }}
              >
                {showPassword ? t("common.hide") : t("common.show")}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={isSubmitting || (lockoutRemaining !== null && lockoutRemaining > 0)}
            style={{
              height: "44px",
              marginTop: "10px",
              backgroundColor: "var(--red)",
              color: "var(--paper-hi)",
              border: "var(--border-thin) solid var(--ink)",
              fontSize: "14px",
              fontWeight: 600,
              cursor:
                isSubmitting || (lockoutRemaining !== null && lockoutRemaining > 0)
                  ? "not-allowed"
                  : "pointer",
              opacity: lockoutRemaining !== null && lockoutRemaining > 0 ? 0.6 : 1,
            }}
          >
            {isSubmitting
              ? t("login.submitting")
              : lockoutRemaining !== null && lockoutRemaining > 0
                ? t("login.locked", { seconds: lockoutRemaining })
                : t("login.submit")}
          </button>
        </form>

        {showTerminalBox && (
          <form
            onSubmit={handleSaveTerminal}
            style={{
              borderTop: "var(--border-thin) dashed var(--rule)",
              paddingTop: "14px",
              display: "flex",
              flexDirection: "column",
              gap: "10px",
            }}
          >
            <input
              type="text"
              aria-label={t("sync.hostUrlLabel")}
              value={hostUrl}
              onChange={(e) => setHostUrl(e.target.value)}
              placeholder={t("sync.hostUrlPlaceholder")}
              required
              style={{
                width: "100%",
                height: "36px",
                padding: "6px 10px",
                border: "var(--border-thin) solid var(--ink)",
                backgroundColor: "var(--paper-hi)",
                fontSize: "13px",
                fontFamily: "var(--font-mono)",
                color: "var(--ink)",
                boxSizing: "border-box",
              }}
            />
            <input
              type="text"
              aria-label={t("sync.pairingKeyLabel")}
              value={pairingKey}
              onChange={(e) => setPairingKey(e.target.value)}
              placeholder={t("sync.pairingKeyPlaceholder")}
              required
              style={{
                width: "100%",
                height: "36px",
                padding: "6px 10px",
                border: "var(--border-thin) solid var(--ink)",
                backgroundColor: "var(--paper-hi)",
                fontSize: "13px",
                fontFamily: "var(--font-mono)",
                color: "var(--ink)",
                boxSizing: "border-box",
              }}
            />
            <input
              type="text"
              aria-label={t("sync.terminalNameLabel")}
              value={terminalName}
              onChange={(e) => setTerminalName(e.target.value)}
              placeholder={t("sync.terminalNamePlaceholder")}
              style={{
                width: "100%",
                height: "36px",
                padding: "6px 10px",
                border: "var(--border-thin) solid var(--ink)",
                backgroundColor: "var(--paper-hi)",
                fontSize: "13px",
                color: "var(--ink)",
                boxSizing: "border-box",
              }}
            />
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
              <button
                type="submit"
                disabled={savingTerminal}
                style={{
                  flex: 1,
                  minHeight: "34px",
                  padding: "0 10px",
                  backgroundColor: "var(--ink)",
                  color: "var(--paper-hi)",
                  border: "var(--border-thin) solid var(--ink)",
                  fontSize: "12px",
                  fontWeight: 600,
                  cursor: savingTerminal ? "wait" : "pointer",
                }}
              >
                {savingTerminal ? t("sync.saving") : t("sync.connectTerminal")}
              </button>
              {syncStatus?.mode === "terminal" && (
                <button
                  type="button"
                  disabled={savingTerminal}
                  onClick={() => void handleDisconnectTerminal()}
                  style={{
                    minHeight: "34px",
                    padding: "0 10px",
                    backgroundColor: "var(--paper-hi)",
                    color: "var(--red)",
                    border: "var(--border-thin) solid var(--red)",
                    fontSize: "12px",
                    fontWeight: 600,
                    cursor: savingTerminal ? "wait" : "pointer",
                  }}
                >
                  {t("sync.disconnectTerminal")}
                </button>
              )}
            </div>
          </form>
        )}

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "10px",
            marginTop: "6px",
          }}
        >
          <button
            type="button"
            onClick={handleOpenTerminalBox}
            style={{
              minHeight: "32px",
              padding: "0 10px",
              backgroundColor: "var(--paper-hi)",
              color: "var(--ink-soft)",
              border: "var(--border-thin) solid var(--rule)",
              fontSize: "12px",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            {t("sync.terminalManageToggle")}
          </button>

          <span
            style={{
              fontFamily: "var(--font-mono)",
              fontSize: "11px",
              color: "var(--ink-soft)",
            }}
          >
            {t("common.version", { version })}
          </span>
        </div>
      </div>
    </div>
  );
}
