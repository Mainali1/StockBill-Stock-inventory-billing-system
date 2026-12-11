import React, { useState } from "react";
import type { UserRole } from "@shared/ipc/auth";
import { call, ApiCallError } from "../api";
import { LanguagePicker } from "../components/LanguagePicker";
import { useTranslation } from "../i18n";

interface SetupPageProps {
  version: string;
  onSuccess: (data: { username: string; shopName: string; role?: UserRole }) => void;
  onTerminalPaired?: () => void;
}

export function SetupPage({ version, onSuccess, onTerminalPaired }: SetupPageProps): JSX.Element {
  const { t } = useTranslation();
  const [shopName, setShopName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [terminalMode, setTerminalMode] = useState(false);
  const [hostUrl, setHostUrl] = useState("");
  const [pairingKey, setPairingKey] = useState("");
  const [terminalName, setTerminalName] = useState("");
  const [pairNotice, setPairNotice] = useState<string | null>(null);
  const [testingPair, setTestingPair] = useState(false);
  const [connectingPair, setConnectingPair] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (password.length < 8) {
      setError(t("setup.passwordMin"));
      return;
    }

    if (password !== confirmPassword) {
      setError(t("setup.passwordMismatch"));
      return;
    }

    setIsSubmitting(true);
    try {
      const data = await call("auth:setup", {
        shopName,
        username,
        password,
        confirmPassword,
      });
      setIsSubmitting(false);
      onSuccess(data);
    } catch (err) {
      setIsSubmitting(false);
      if (err instanceof ApiCallError) {
        setError(err.message);
      } else {
        setError(t("setup.failed"));
      }
    }
  };

  const handleTestPair = async () => {
    setError(null);
    setPairNotice(null);
    setTestingPair(true);
    try {
      const res = await call("sync:testConnection", {
        hostUrl,
        pairingKey,
        terminalName: terminalName || undefined,
      });
      setPairNotice(
        t("sync.connectionSuccess", {
          shopName: res.shopName || "StockBill Host",
          rev: res.revision,
        }),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : t("setup.failed"));
    } finally {
      setTestingPair(false);
    }
  };

  const handleConnectTerminal = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setPairNotice(null);
    setConnectingPair(true);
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
      setPairNotice(
        t("sync.pairSuccess", {
          shopName: tested.shopName || "StockBill Host",
        }),
      );
      onTerminalPaired?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("setup.failed"));
    } finally {
      setConnectingPair(false);
    }
  };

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
              {t("setup.welcome")}
            </div>
          </div>
          <LanguagePicker />
        </div>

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
            {terminalMode ? t("sync.modeTerminalTitle") : t("setup.heading")}
          </h1>
          <div style={{ fontSize: "13px", color: "var(--ink-soft)" }}>
            {terminalMode ? t("sync.connectAsTerminalHint") : t("setup.subtitle")}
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
            }}
          >
            {error}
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

        {!terminalMode ? (
          <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
            <div>
              <label
                htmlFor="shopName"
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
                {t("setup.shopName")}
              </label>
              <input
                id="shopName"
                type="text"
                value={shopName}
                onChange={(e) => setShopName(e.target.value)}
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
                }}
              />
            </div>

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
                {t("setup.username")}
              </label>
              <input
                id="username"
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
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
                {t("setup.password")}
              </label>
              <div style={{ display: "flex", width: "100%" }}>
                <input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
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

            <div>
              <label
                htmlFor="confirmPassword"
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
                {t("setup.confirmPassword")}
              </label>
              <input
                id="confirmPassword"
                type={showPassword ? "text" : "password"}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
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
                }}
              />
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              style={{
                height: "44px",
                marginTop: "10px",
                backgroundColor: "var(--red)",
                color: "var(--paper-hi)",
                border: "var(--border-thin) solid var(--ink)",
                fontSize: "14px",
                fontWeight: 600,
                cursor: isSubmitting ? "not-allowed" : "pointer",
              }}
            >
              {isSubmitting ? t("setup.submitting") : t("setup.submit")}
            </button>
          </form>
        ) : (
          <form onSubmit={handleConnectTerminal} style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
            <div>
              <label
                htmlFor="setupHostUrl"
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
                {t("sync.hostUrlLabel")}
              </label>
              <input
                id="setupHostUrl"
                type="text"
                value={hostUrl}
                onChange={(e) => setHostUrl(e.target.value)}
                placeholder={t("sync.hostUrlPlaceholder")}
                required
                style={{
                  width: "100%",
                  height: "38px",
                  padding: "8px 12px",
                  border: "var(--border-thin) solid var(--ink)",
                  backgroundColor: "var(--paper-hi)",
                  fontSize: "14px",
                  fontFamily: "var(--font-mono)",
                  color: "var(--ink)",
                  boxSizing: "border-box",
                }}
              />
            </div>

            <div>
              <label
                htmlFor="setupPairingKey"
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
                {t("sync.pairingKeyLabel")}
              </label>
              <input
                id="setupPairingKey"
                type="text"
                value={pairingKey}
                onChange={(e) => setPairingKey(e.target.value)}
                placeholder={t("sync.pairingKeyPlaceholder")}
                required
                style={{
                  width: "100%",
                  height: "38px",
                  padding: "8px 12px",
                  border: "var(--border-thin) solid var(--ink)",
                  backgroundColor: "var(--paper-hi)",
                  fontSize: "14px",
                  fontFamily: "var(--font-mono)",
                  color: "var(--ink)",
                  boxSizing: "border-box",
                }}
              />
            </div>

            <div>
              <label
                htmlFor="setupTerminalName"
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
                {t("sync.terminalNameLabel")}
              </label>
              <input
                id="setupTerminalName"
                type="text"
                value={terminalName}
                onChange={(e) => setTerminalName(e.target.value)}
                placeholder={t("sync.terminalNamePlaceholder")}
                style={{
                  width: "100%",
                  height: "38px",
                  padding: "8px 12px",
                  border: "var(--border-thin) solid var(--ink)",
                  backgroundColor: "var(--paper-hi)",
                  fontSize: "14px",
                  color: "var(--ink)",
                  boxSizing: "border-box",
                }}
              />
            </div>

            <div style={{ display: "flex", gap: "10px", marginTop: "6px" }}>
              <button
                type="button"
                disabled={testingPair}
                onClick={() => void handleTestPair()}
                style={{
                  flex: 1,
                  height: "40px",
                  backgroundColor: "var(--paper-hi)",
                  color: "var(--ink)",
                  border: "var(--border-thin) solid var(--ink)",
                  fontSize: "13px",
                  fontWeight: 600,
                  cursor: testingPair ? "wait" : "pointer",
                }}
              >
                {testingPair ? t("sync.testingConnection") : t("sync.testConnection")}
              </button>
              <button
                type="submit"
                disabled={connectingPair}
                style={{
                  flex: 1,
                  height: "40px",
                  backgroundColor: "var(--red)",
                  color: "var(--paper-hi)",
                  border: "var(--border-thin) solid var(--ink)",
                  fontSize: "13px",
                  fontWeight: 600,
                  cursor: connectingPair ? "wait" : "pointer",
                }}
              >
                {connectingPair ? t("sync.saving") : t("sync.connectTerminal")}
              </button>
            </div>
          </form>
        )}

        <div
          style={{
            borderTop: "var(--border-thin) dashed var(--rule)",
            paddingTop: "14px",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "12px",
          }}
        >
          <button
            type="button"
            onClick={() => {
              setError(null);
              setPairNotice(null);
              setTerminalMode((prev) => !prev);
            }}
            style={{
              minHeight: "34px",
              padding: "0 12px",
              backgroundColor: "var(--paper-hi)",
              color: "var(--ink)",
              border: "var(--border-thin) solid var(--ink)",
              fontSize: "12px",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            {terminalMode ? t("sync.hideTerminalConnect") : t("sync.connectAsTerminalToggle")}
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
