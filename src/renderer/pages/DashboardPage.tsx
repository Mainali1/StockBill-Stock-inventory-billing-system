import React, { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import type { UserRole } from "@shared/ipc/auth";
import type { DashboardDto, LowStockMonitorDto, WeekBarDto } from "@shared/ipc/reports";
import { ApiCallError, call } from "../api";
import { NavBar } from "../components/NavBar";
import { PageFrame } from "../components/PageFrame";
import { PageHeader } from "../components/PageHeader";
import { Panel } from "../components/Panel";
import { StatCard } from "../components/StatCard";
import { Stamp } from "../components/Stamp";
import { Button, Chip } from "../components/Controls";
import { EmptyState, Loading } from "../components/EmptyState";
import { useSession } from "../session";
import { useTranslation } from "../i18n";
import { useSyncRefresh } from "../sync/events";
import { formatCard, formatTable } from "../../main/domain/money";
import { formatLong, formatShort, todayDb } from "../../main/domain/dates";
import {
  DEFAULT_LOW_STOCK_THRESHOLD,
  normalizeLowStockThreshold,
} from "../../main/domain/dashboard";

const LOW_STOCK_PRESETS = [5, 10, 20, 50] as const;

export function DashboardPage(): React.JSX.Element {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const session = useSession();
  const [role, setRole] = useState<UserRole>(session?.role ?? "owner");
  const [selectedDate, setSelectedDate] = useState<string>(() => todayDb());
  const [data, setData] = useState<DashboardDto | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [thresholdInput, setThresholdInput] = useState<string>(
    String(DEFAULT_LOW_STOCK_THRESHOLD),
  );
  const [lowStockData, setLowStockData] = useState<LowStockMonitorDto | null>(null);
  const [lowStockLoading, setLowStockLoading] = useState<boolean>(true);
  const [lowStockError, setLowStockError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    call("auth:status", undefined)
      .then((status) => {
        if (!cancelled && status?.role) {
          setRole(status.role);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const isOwner = role === "owner";

  const loadDashboard = useCallback(async (date: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await call("dashboard:get", { date });
      setData(res);
    } catch (err: unknown) {
      setError(
        err instanceof ApiCallError
          ? err.message
          : "Failed to load dashboard data. Please try again.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDashboard(selectedDate);
  }, [selectedDate, loadDashboard]);

  const loadLowStock = useCallback(async (threshold?: number, save?: boolean) => {
    setLowStockLoading(true);
    setLowStockError(null);
    try {
      const res = await call(
        "dashboard:getLowStock",
        threshold === undefined ? {} : { threshold, save },
      );
      if (!res) {
        setLowStockData({
          threshold: threshold ?? DEFAULT_LOW_STOCK_THRESHOLD,
          totalCount: 0,
          outOfStockCount: 0,
          items: [],
        });
      } else {
        setLowStockData(res);
        if (threshold === undefined) {
          setThresholdInput(String(res.threshold));
        }
      }
    } catch (err: unknown) {
      setLowStockError(
        err instanceof ApiCallError
          ? err.message
          : "Failed to load low-inventory monitor.",
      );
    } finally {
      setLowStockLoading(false);
    }
  }, []);

  useEffect(() => {
    loadLowStock();
  }, [loadLowStock]);

  useSyncRefresh(
    ["all", "sales", "inventory", "suppliers", "customers", "expenses", "shifts", "settings"],
    () => {
      void loadDashboard(selectedDate);
      void loadLowStock();
    },
  );

  const handleApplyThreshold = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = thresholdInput.trim();
    const parsed = raw === "" ? DEFAULT_LOW_STOCK_THRESHOLD : Number(raw);
    const normalized = normalizeLowStockThreshold(parsed);
    setThresholdInput(String(normalized));
    void loadLowStock(normalized, isOwner);
  };

  const handleSelectThresholdPreset = (preset: number) => {
    setThresholdInput(String(preset));
    void loadLowStock(preset, isOwner);
  };

  const activeThreshold = lowStockData?.threshold ?? DEFAULT_LOW_STOCK_THRESHOLD;
  const maxWeekSales = data?.week ? Math.max(0, ...data.week.map((w: WeekBarDto) => w.sales)) : 0;

  return (
    <>
      <NavBar />
      <PageFrame>
        <PageHeader
          title={t("dash.title")}
          subtitle={formatLong(selectedDate)}
          right={
            <div style={{ display: "flex", alignItems: "center", gap: "var(--space-3)" }}>
              <input
                type="date"
                aria-label={t("dash.dateLabel")}
                value={selectedDate}
                onChange={(e) => {
                  if (e.target.value) {
                    setSelectedDate(e.target.value);
                  }
                }}
                style={{
                  minHeight: "36px",
                  padding: "0 var(--space-2)",
                  background: "var(--paper-hi)",
                  border: "var(--border-thin) solid var(--ink)",
                  color: "var(--ink)",
                  fontFamily: "var(--font-mono)",
                  fontSize: "var(--text-sm)",
                }}
              />
              <Link to="/sales" style={{ textDecoration: "none" }}>
                <Button variant="primary" style={{ minHeight: "36px" }}>
                  {t("dash.newSale")}
                </Button>
              </Link>
            </div>
          }
        />

        {loading ? (
          <Loading />
        ) : error ? (
          <div
            style={{
              padding: "var(--space-6)",
              textAlign: "center",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: "var(--space-3)",
            }}
          >
            <p style={{ color: "var(--red)", fontWeight: 600, margin: 0 }}>{error}</p>
            <Button variant="secondary" onClick={() => loadDashboard(selectedDate)}>
              {t("common.retry")}
            </Button>
          </div>
        ) : data ? (
          <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-6)" }}>
            {/* Stat Cards */}
            <div
              style={{
                display: "grid",
                gridTemplateColumns: isOwner ? "repeat(4, 1fr)" : "repeat(2, 1fr)",
                gap: "var(--space-4)",
              }}
            >
              <StatCard
                label={
                  data.isToday
                    ? t("dash.todaySales")
                    : t("dash.salesOn", { date: formatShort(data.date).toUpperCase() })
                }
                value={formatCard(data.sales)}
                tone="default"
              />
              {isOwner && (
                <StatCard
                  label={
                    data.isToday
                      ? t("dash.todayProfit")
                      : t("dash.profitOn", { date: formatShort(data.date).toUpperCase() })
                  }
                  value={formatCard(data.profit)}
                  tone={data.profit >= 0 ? "good" : "bad"}
                />
              )}
              <StatCard label={t("dash.lowStockItems")} value={data.lowStockCount} tone="bad" />
              {isOwner && (
                <StatCard label={t("dash.supplierDues")} value={formatCard(data.supplierDue)} tone="default" />
              )}
            </div>

            {data.customerDue !== undefined && (
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  padding: "var(--space-3) var(--space-4)",
                  border: "var(--border-thin) solid var(--ink)",
                  background: "var(--paper-hi)",
                }}
              >
                <span style={{ fontSize: "var(--text-sm)" }}>
                  {t("dash.customerKhata")}{" "}
                  <strong style={{ fontFamily: "var(--font-mono)", color: data.customerDue > 0 ? "var(--red)" : "var(--green)" }}>
                    {formatCard(data.customerDue)}
                  </strong>
                </span>
                <Link
                  to="/customers"
                  style={{
                    fontSize: "var(--text-sm)",
                    fontWeight: 600,
                    color: "var(--red)",
                    textDecoration: "underline",
                  }}
                >
                  {t("dash.openCustomerLedger")}
                </Link>
              </div>
            )}

            {/* Middle Section: Sales This Week & Needs Restock */}
            <div style={{ display: "flex", gap: "var(--space-6)" }}>
              {/* Sales this week chart */}
              <section
                style={{
                  flex: 3,
                  display: "flex",
                  flexDirection: "column",
                  gap: "var(--space-3)",
                }}
              >
                <h2
                  style={{
                    fontFamily: "var(--font-display)",
                    fontWeight: 600,
                    fontSize: "var(--text-lg)",
                    color: "var(--ink)",
                    margin: 0,
                  }}
                >
                  {t("dash.salesThisWeek")}
                </h2>
                <div
                  className="dashboard-week-chart"
                  style={{
                    display: "flex",
                    alignItems: "flex-end",
                    height: "180px",
                    gap: "var(--space-3)",
                    borderBottom: "var(--border-thin) solid var(--ink)",
                    paddingBottom: "var(--space-1)",
                    width: "100%",
                  }}
                >
                  {data.week.map((day: WeekBarDto) => {
                    const isSelected = day.date === data.date;
                    const pct = maxWeekSales > 0 ? (day.sales / maxWeekSales) * 100 : 0;
                    const isZero = day.sales === 0;
                    const titleText = `${day.label}: ${formatCard(day.sales)}`;

                    return (
                      <div
                        key={day.date}
                        style={{
                          flex: 1,
                          display: "flex",
                          flexDirection: "column",
                          alignItems: "center",
                          justifyContent: "flex-end",
                          height: "100%",
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            alignItems: "flex-end",
                            justifyContent: "center",
                            width: "100%",
                            flex: 1,
                          }}
                        >
                          <div
                            title={titleText}
                            aria-label={titleText}
                            style={{
                              position: "relative",
                              width: "80%",
                              maxWidth: "28px",
                              height: isZero ? "2px" : `${Math.max(2, pct)}%`,
                              background: "var(--ink)",
                              minHeight: "2px",
                            }}
                          >
                            {!isZero && (
                              <div
                                style={{
                                  position: "absolute",
                                  bottom: 0,
                                  left: 0,
                                  width: 0,
                                  height: 0,
                                  borderStyle: "solid",
                                  borderWidth: "4px 0 0 4px",
                                  borderColor:
                                    "transparent transparent transparent var(--paper-hi)",
                                }}
                              />
                            )}
                          </div>
                        </div>
                        <span
                          style={{
                            fontSize: "var(--text-xs)",
                            fontFamily: isSelected ? "var(--font-body)" : "var(--font-mono)",
                            color: isSelected ? "var(--ink)" : "var(--ink-soft)",
                            fontWeight: isSelected ? 700 : 400,
                            marginTop: "var(--space-1)",
                          }}
                        >
                          {day.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Needs restock list */}
              <section
                style={{
                  flex: 2,
                  display: "flex",
                  flexDirection: "column",
                  gap: "var(--space-3)",
                }}
              >
                <h2
                  style={{
                    fontFamily: "var(--font-display)",
                    fontWeight: 600,
                    fontSize: "var(--text-lg)",
                    color: "var(--ink)",
                    margin: 0,
                  }}
                >
                  {t("dash.needsRestock")}
                </h2>
                {data.restock.length === 0 ? (
                  <EmptyState title={t("dash.nothingNeedsRestock")} />
                ) : (
                  <div style={{ display: "flex", flexDirection: "column" }}>
                    {data.restock.map((item) => (
                      <Link
                        key={item.productId}
                        to={`/inventory?product=${item.productId}`}
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          padding: "var(--space-2) 0",
                          borderBottom: "var(--border-thin) solid var(--rule)",
                          textDecoration: "none",
                          color: "var(--ink)",
                          fontSize: "var(--text-sm)",
                        }}
                      >
                        <span style={{ fontWeight: 500 }}>{item.name}</span>
                        <span
                          style={{
                            fontFamily: "var(--font-mono)",
                            color: "var(--red)",
                            fontWeight: 700,
                          }}
                        >
                          {t("dash.leftCount", { qty: item.quantity })}
                        </span>
                      </Link>
                    ))}
                  </div>
                )}
              </section>
            </div>

            {/* Low Inventory Threshold Monitor */}
            <Panel title={t("dash.lowWidgetTitle")}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "var(--space-3)",
                }}
              >
                <form
                  onSubmit={handleApplyThreshold}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: "var(--space-2)",
                  }}
                >
                  <label
                    htmlFor="dashboard-min-threshold"
                    style={{
                      fontSize: "var(--text-xs)",
                      color: "var(--ink-soft)",
                      textTransform: "uppercase",
                      letterSpacing: "0.05em",
                      fontWeight: 600,
                    }}
                  >
                    {t("dash.minThreshold")}
                  </label>
                  <input
                    id="dashboard-min-threshold"
                    type="number"
                    min={0}
                    max={100000}
                    step={1}
                    value={thresholdInput}
                    onChange={(e) => setThresholdInput(e.target.value)}
                    style={{
                      minHeight: "32px",
                      width: "84px",
                      padding: "var(--space-1) var(--space-2)",
                      border: "var(--border-thin) solid var(--ink)",
                      background: "var(--paper)",
                      color: "var(--ink)",
                      fontFamily: "var(--font-mono)",
                      fontSize: "var(--text-sm)",
                    }}
                  />
                  <Button type="submit" variant="primary" disabled={lowStockLoading}>
                    {t("common.apply")}
                  </Button>
                  <div
                    role="group"
                    aria-label={t("dash.presetsLabel")}
                    style={{ display: "flex", alignItems: "center", gap: "var(--space-1)", marginLeft: "var(--space-2)" }}
                  >
                    {LOW_STOCK_PRESETS.map((preset) => (
                      <Chip
                        key={preset}
                        selected={activeThreshold === preset}
                        onClick={() => handleSelectThresholdPreset(preset)}
                      >
                        {`≤ ${preset}`}
                      </Chip>
                    ))}
                  </div>
                </form>

                {lowStockData && (
                  <Stamp
                    kind={
                      lowStockData.totalCount === 0
                        ? "paid"
                        : lowStockData.outOfStockCount > 0
                          ? "out"
                          : "low"
                    }
                  >
                    {lowStockData.totalCount === 0
                      ? t("dash.allStocked")
                      : t("dash.atOrBelow", { count: lowStockData.totalCount, threshold: lowStockData.threshold })}
                  </Stamp>
                )}
              </div>

              {lowStockLoading && !lowStockData ? (
                <Loading />
              ) : lowStockError ? (
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "var(--space-3)",
                    padding: "var(--space-3)",
                    border: "var(--border-thin) solid var(--red)",
                  }}
                >
                  <span style={{ color: "var(--red)", fontSize: "var(--text-sm)" }}>
                    {lowStockError}
                  </span>
                  <Button variant="secondary" onClick={() => void loadLowStock(activeThreshold, false)}>
                    {t("common.retry")}
                  </Button>
                </div>
              ) : !lowStockData || lowStockData.items.length === 0 ? (
                <EmptyState title={t("dash.noItemsBelow", { threshold: activeThreshold })} />
              ) : (
                <>
                  <div style={{ width: "100%", overflowX: "auto" }}>
                    <table
                      style={{
                        width: "100%",
                        borderCollapse: "collapse",
                        fontSize: "var(--text-sm)",
                        textAlign: "left",
                      }}
                    >
                      <thead>
                        <tr style={{ borderBottom: "var(--border-thin) solid var(--ink)" }}>
                          <th
                            style={{
                              padding: "var(--space-2) var(--space-3)",
                              fontSize: "var(--text-xs)",
                              color: "var(--ink-soft)",
                              textTransform: "uppercase",
                              letterSpacing: "0.05em",
                              fontWeight: 600,
                            }}
                          >
                            {t("dash.colItem")}
                          </th>
                          <th
                            style={{
                              padding: "var(--space-2) var(--space-3)",
                              textAlign: "right",
                              fontSize: "var(--text-xs)",
                              color: "var(--ink-soft)",
                              textTransform: "uppercase",
                              letterSpacing: "0.05em",
                              fontWeight: 600,
                            }}
                          >
                            {t("dash.colOnHand")}
                          </th>
                          <th
                            style={{
                              padding: "var(--space-2) var(--space-3)",
                              textAlign: "right",
                              fontSize: "var(--text-xs)",
                              color: "var(--ink-soft)",
                              textTransform: "uppercase",
                              letterSpacing: "0.05em",
                              fontWeight: 600,
                            }}
                          >
                            {t("dash.colReorder")}
                          </th>
                          <th
                            style={{
                              padding: "var(--space-2) var(--space-3)",
                              textAlign: "right",
                              fontSize: "var(--text-xs)",
                              color: "var(--ink-soft)",
                              textTransform: "uppercase",
                              letterSpacing: "0.05em",
                              fontWeight: 600,
                            }}
                          >
                            {t("dash.colShortfall")}
                          </th>
                          {isOwner && (
                            <th
                              style={{
                                padding: "var(--space-2) var(--space-3)",
                                fontSize: "var(--text-xs)",
                                color: "var(--ink-soft)",
                                textTransform: "uppercase",
                                letterSpacing: "0.05em",
                                fontWeight: 600,
                              }}
                            >
                              {t("dash.colSupplier")}
                            </th>
                          )}
                          <th
                            style={{
                              padding: "var(--space-2) var(--space-3)",
                              textAlign: "right",
                              fontSize: "var(--text-xs)",
                              color: "var(--ink-soft)",
                              textTransform: "uppercase",
                              letterSpacing: "0.05em",
                              fontWeight: 600,
                            }}
                          >
                            {t("dash.colAction")}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {lowStockData.items.map((item) => {
                          const shortfall = Math.max(0, activeThreshold - item.quantity);
                          return (
                            <tr
                              key={item.productId}
                              style={{ borderBottom: "var(--border-thin) solid var(--rule)" }}
                            >
                              <td style={{ padding: "var(--space-2) var(--space-3)" }}>
                                <div style={{ fontWeight: 600 }}>{item.name}</div>
                                <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                                  {item.code ? `${item.code} · ` : ""}
                                  {item.category}
                                </div>
                              </td>
                              <td
                                style={{
                                  padding: "var(--space-2) var(--space-3)",
                                  textAlign: "right",
                                  fontFamily: "var(--font-mono)",
                                  fontWeight: 700,
                                  color: "var(--red)",
                                }}
                              >
                                {t("dash.leftCount", { qty: `${item.quantity} ${item.unit ?? t("common.pcs")}` })}
                              </td>
                              <td
                                style={{
                                  padding: "var(--space-2) var(--space-3)",
                                  textAlign: "right",
                                  fontFamily: "var(--font-mono)",
                                  color: "var(--ink-soft)",
                                }}
                              >
                                {item.reorderLevel}
                              </td>
                              <td
                                style={{
                                  padding: "var(--space-2) var(--space-3)",
                                  textAlign: "right",
                                  fontFamily: "var(--font-mono)",
                                }}
                              >
                                {shortfall > 0 ? t("dash.needShortfall", { count: shortfall }) : t("dash.atLimit")}
                              </td>
                              {isOwner && (
                                <td style={{ padding: "var(--space-2) var(--space-3)" }}>
                                  {item.supplierName ?? "—"}
                                </td>
                              )}
                              <td style={{ padding: "var(--space-2) var(--space-3)", textAlign: "right" }}>
                                <div style={{ display: "inline-flex", gap: "var(--space-2)", alignItems: "center", justifyContent: "flex-end" }}>
                                  {isOwner && item.supplierId && (
                                    <Link
                                      to={`/suppliers?supplier=${item.supplierId}&restockProduct=${item.productId}&qty=${Math.max(1, shortfall || 1)}`}
                                      style={{
                                        display: "inline-flex",
                                        alignItems: "center",
                                        justifyContent: "center",
                                        minHeight: "32px",
                                        padding: "0 var(--space-3)",
                                        border: "var(--border-thin) solid var(--ink)",
                                        background: "var(--ink)",
                                        color: "var(--paper-hi)",
                                        fontSize: "var(--text-xs)",
                                        fontWeight: 600,
                                        textDecoration: "none",
                                      }}
                                    >
                                      {t("dash.orderRestock")}
                                    </Link>
                                  )}
                                  <Link
                                    to={isOwner ? `/inventory?product=${item.productId}` : "/inventory"}
                                    style={{
                                      display: "inline-flex",
                                      alignItems: "center",
                                      justifyContent: "center",
                                      minHeight: "32px",
                                      padding: "0 var(--space-3)",
                                      border: "var(--border-thin) solid var(--ink)",
                                      background: "var(--paper)",
                                      color: "var(--ink)",
                                      fontSize: "var(--text-xs)",
                                      fontWeight: 600,
                                      textDecoration: "none",
                                    }}
                                  >
                                    {t("dash.restockBtn")}
                                  </Link>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  {lowStockData.totalCount > lowStockData.items.length && (
                    <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                      {t("dash.showingFirstLow", {
                        shown: lowStockData.items.length,
                        total: lowStockData.totalCount,
                        threshold: lowStockData.threshold,
                      })}
                    </div>
                  )}
                </>
              )}
            </Panel>

            {/* Bottom Section: Recent supplier invoices (Owner only) */}
            {isOwner && (
            <section
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "var(--space-3)",
              }}
            >
              <h2
                style={{
                  fontFamily: "var(--font-display)",
                  fontWeight: 600,
                  fontSize: "var(--text-lg)",
                  color: "var(--ink)",
                  margin: 0,
                }}
              >
                {t("dash.recentInvoices")}
              </h2>
              {data.recentInvoices.length === 0 ? (
                <EmptyState title={t("dash.noSupplierInvoices")} />
              ) : (
                <div style={{ width: "100%", overflowX: "auto" }}>
                  <table
                    style={{
                      width: "100%",
                      borderCollapse: "collapse",
                      fontSize: "var(--text-sm)",
                      textAlign: "left",
                    }}
                  >
                    <thead>
                      <tr
                        style={{
                          borderBottom: "var(--border-thin) solid var(--ink)",
                        }}
                      >
                        <th
                          style={{
                            padding: "var(--space-2) var(--space-3)",
                            fontSize: "var(--text-xs)",
                            color: "var(--ink-soft)",
                            textTransform: "uppercase",
                            letterSpacing: "0.05em",
                            fontWeight: 600,
                          }}
                        >
                          {t("dash.colNo")}
                        </th>
                        <th
                          style={{
                            padding: "var(--space-2) var(--space-3)",
                            fontSize: "var(--text-xs)",
                            color: "var(--ink-soft)",
                            textTransform: "uppercase",
                            letterSpacing: "0.05em",
                            fontWeight: 600,
                          }}
                        >
                          {t("dash.colSupplier")}
                        </th>
                        <th
                          style={{
                            padding: "var(--space-2) var(--space-3)",
                            textAlign: "right",
                            fontSize: "var(--text-xs)",
                            color: "var(--ink-soft)",
                            textTransform: "uppercase",
                            letterSpacing: "0.05em",
                            fontWeight: 600,
                          }}
                        >
                          {t("common.amount")}
                        </th>
                        <th
                          style={{
                            padding: "var(--space-2) var(--space-3)",
                            textAlign: "right",
                            fontSize: "var(--text-xs)",
                            color: "var(--ink-soft)",
                            textTransform: "uppercase",
                            letterSpacing: "0.05em",
                            fontWeight: 600,
                          }}
                        >
                          {t("dash.colStatus")}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.recentInvoices.map((inv) => (
                        <tr
                          key={inv.id}
                          onClick={() => navigate(`/suppliers?supplier=${inv.supplierId}`)}
                          style={{
                            borderBottom: "var(--border-thin) solid var(--rule)",
                            cursor: "pointer",
                          }}
                        >
                          <td
                            style={{
                              padding: "var(--space-2) var(--space-3)",
                              fontFamily: "var(--font-mono)",
                            }}
                          >
                            <Link
                              to={`/suppliers?supplier=${inv.supplierId}`}
                              style={{
                                color: "var(--ink)",
                                textDecoration: "none",
                              }}
                              onClick={(e) => e.stopPropagation()}
                            >
                              {inv.invoiceNo}
                            </Link>
                          </td>
                          <td style={{ padding: "var(--space-2) var(--space-3)" }}>
                            {inv.supplierName}
                          </td>
                          <td
                            style={{
                              padding: "var(--space-2) var(--space-3)",
                              textAlign: "right",
                              fontFamily: "var(--font-mono)",
                            }}
                          >
                            {formatTable(inv.total)}
                          </td>
                          <td
                            style={{
                              padding: "var(--space-2) var(--space-3)",
                              textAlign: "right",
                            }}
                          >
                            <Stamp kind={inv.status === "PAID" ? "paid" : "due"} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
            )}
          </div>
        ) : null}
      </PageFrame>
    </>
  );
}
