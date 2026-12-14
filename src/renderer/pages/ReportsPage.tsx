import React, { useCallback, useEffect, useState } from "react";
import type { UserRole } from "@shared/ipc/auth";
import type {
  DuesReportDto,
  ProfitReportDto,
  ReportDto,
  ReportTab,
  SalesReportDto,
  StockReportDto,
} from "@shared/ipc/reports";
import type { ExpenseDto } from "@shared/ipc/expenses";
import { formatCard, formatTable, rupeesToPaisa } from "../money";
import { formatLong, formatShort, todayDb } from "../../main/domain/dates";
import { resolveRange, type RangePreset } from "../../main/domain/reports";
import { ApiCallError, call } from "../api";
import { BarChart, type BarGroup } from "../components/BarChart";
import { Button, Chip, Field, Select, TextInput } from "../components/Controls";
import { DataTable } from "../components/DataTable";
import { EmptyState, Loading } from "../components/EmptyState";
import { NavBar } from "../components/NavBar";
import { PageFrame } from "../components/PageFrame";
import { PageHeader } from "../components/PageHeader";
import { Panel } from "../components/Panel";
import { Stamp } from "../components/Stamp";
import { StatCard } from "../components/StatCard";
import { useSyncRefresh } from "../sync/events";
import { useToast } from "../components/Toast";
import { useSession } from "../session";
import { useTranslation, type TranslationKey } from "../i18n";

type TranslatorFn = (key: TranslationKey, vars?: Record<string, string | number>) => string;

type ReportsViewTab = ReportTab | "expenses";

const EXPENSE_CATEGORIES = ["Rent", "Utilities", "Salaries", "Supplies", "Maintenance", "Other"] as const;

export function ReportsPage(): React.JSX.Element {
  const { t } = useTranslation();
  const session = useSession();
  const initialRole: UserRole = session?.role ?? "owner";
  const [role, setRole] = useState<UserRole>(initialRole);
  const [tab, setTab] = useState<ReportsViewTab>(initialRole === "cashier" ? "sales" : "profit");
  const [preset, setPreset] = useState<RangePreset | "custom">("week");
  const today = todayDb(new Date());
  const initialWeekRange = resolveRange("week", today);
  const [from, setFrom] = useState<string>(initialWeekRange.from);
  const [to, setTo] = useState<string>(initialWeekRange.to);

  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<ReportDto | null>(null);
  const [expensesList, setExpensesList] = useState<ExpenseDto[]>([]);
  const [expensesTotal, setExpensesTotal] = useState<number>(0);
  const [expDate, setExpDate] = useState<string>(today);
  const [expCategory, setExpCategory] = useState<string>("Rent");
  const [expDescription, setExpDescription] = useState<string>("");
  const [expAmountRupees, setExpAmountRupees] = useState<string>("");
  const [savingExpense, setSavingExpense] = useState<boolean>(false);
  const [deletingExpenseId, setDeletingExpenseId] = useState<number | null>(null);
  const [exportingCsv, setExportingCsv] = useState<boolean>(false);
  const [shopName, setShopName] = useState<string>("");

  const toast = useToast();
  const { error: toastError } = toast;

  useEffect(() => {
    call("auth:status", undefined)
      .then((status) => {
        if (status?.shopName) {
          setShopName(status.shopName);
        }
        const resolvedRole: UserRole = status?.role ?? session?.role ?? "owner";
        setRole(resolvedRole);
        if (resolvedRole === "cashier") {
          setTab((prev) => (prev === "profit" || prev === "dues" || prev === "expenses" ? "sales" : prev));
        }
      })
      .catch(() => {
        // fallback
      });
  }, [session?.role]);

  const isOwner = role === "owner";

  const loadExpenses = useCallback(
    async (currentFrom: string, currentTo: string) => {
      setLoading(true);
      setError(null);
      try {
        const res = await call("expenses:list", { from: currentFrom, to: currentTo });
        setExpensesList(res?.expenses ?? []);
        setExpensesTotal(res?.total ?? 0);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "Failed to load expenses.";
        setError(msg);
        toastError(msg);
      } finally {
        setLoading(false);
      }
    },
    [toastError],
  );

  const loadReport = useCallback(
    (currentTab: ReportsViewTab, currentFrom: string, currentTo: string) => {
      if (currentTab === "expenses") {
        void loadExpenses(currentFrom, currentTo);
        return () => {};
      }
      setLoading(true);
      setError(null);
      let active = true;
      call("reports:get", { tab: currentTab, from: currentFrom, to: currentTo })
        .then((res) => {
          if (active) {
            setReport(res);
            setLoading(false);
          }
        })
        .catch((err) => {
          if (active) {
            const isForbidden = err instanceof ApiCallError && err.code === "FORBIDDEN";
            if (isForbidden && (currentTab === "profit" || currentTab === "dues")) {
              setRole("cashier");
              setTab("sales");
              return;
            }
            const msg = err?.message || "Failed to load report.";
            setError(msg);
            toastError(msg);
            setLoading(false);
          }
        });
      return () => {
        active = false;
      };
    },
    [toastError, loadExpenses]
  );

  useSyncRefresh(["all", "sales", "inventory", "suppliers", "customers", "expenses", "shifts"], () => {
    void loadReport(tab, from, to);
  });

  useEffect(() => {
    return loadReport(tab, from, to);
  }, [tab, from, to, loadReport]);

  const handleTabChange = (newTab: ReportsViewTab) => {
    setTab(newTab);
  };

  const handleSaveExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingExpense) return;
    let amountPaisa = 0;
    try {
      amountPaisa = rupeesToPaisa(expAmountRupees.trim());
    } catch {
      toast.error("Enter a valid positive amount.");
      return;
    }
    if (amountPaisa <= 0 || !expDescription.trim()) {
      toast.error("Enter both a description and an amount greater than 0.");
      return;
    }
    setSavingExpense(true);
    try {
      await call("expenses:save", {
        expenseDate: expDate,
        category: expCategory,
        description: expDescription.trim(),
        amount: amountPaisa,
      });
      toast.success("Expense recorded.");
      setExpDescription("");
      setExpAmountRupees("");
      await loadExpenses(from, to);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save expense.");
    } finally {
      setSavingExpense(false);
    }
  };

  const handleDeleteExpense = async (id: number) => {
    if (deletingExpenseId !== null) return;
    setDeletingExpenseId(id);
    try {
      await call("expenses:delete", { id });
      toast.success("Expense deleted.");
      await loadExpenses(from, to);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to delete expense.");
    } finally {
      setDeletingExpenseId(null);
    }
  };

  const handlePresetChange = (newPreset: RangePreset | "custom") => {
    setPreset(newPreset);
    if (newPreset !== "custom") {
      const range = resolveRange(newPreset, today);
      setFrom(range.from);
      setTo(range.to);
    }
  };

  const handleExportCsv = async () => {
    if (exportingCsv) return;
    const exportTab: ReportTab = tab === "expenses" ? "profit" : tab;
    setExportingCsv(true);
    try {
      const res = await call("reports:exportCsv", { tab: exportTab, from, to });
      if (res.saved) {
        if (res.csvContent) {
          const blob = new Blob([res.csvContent], { type: "text/csv;charset=utf-8" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = res.filename ?? `stockbill-${tab}-${from}-to-${to}.csv`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
        }
        toast.success(`Report exported to ${res.path ?? "CSV"}.`);
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Failed to export CSV.";
      toast.error(message);
    } finally {
      setExportingCsv(false);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  const isCurrentOnly = tab === "stock" || tab === "dues";

  return (
    <>
      <div className="no-print">
        <NavBar />
      </div>

      <PageFrame>
        {/* Print-only header */}
        <div
          className="print-only"
          style={{
            marginBottom: "var(--space-4)",
            borderBottom: "var(--border-thin) solid var(--ink)",
            paddingBottom: "var(--space-2)",
          }}
        >
          <div style={{ fontFamily: "var(--font-display)", fontSize: "var(--text-xl)", fontWeight: 700 }}>
            {shopName}
          </div>
          <div style={{ fontSize: "var(--text-sm)", color: "var(--ink-soft)" }}>
            {t("rep.title")}: {tab.toUpperCase()} · {isCurrentOnly ? t("rep.currentFigures") : `${from} — ${to}`}
          </div>
        </div>

        <div className="no-print">
          <PageHeader
            title={t("rep.title")}
            subtitle={
              isOwner
                ? t("rep.subtitleOwner")
                : t("rep.subtitleClerk")
            }
            right={
              <div style={{ display: "flex", gap: "var(--space-2)" }}>
                <Button variant="secondary" disabled={exportingCsv} onClick={handleExportCsv}>
                  {t("rep.exportCsv")}
                </Button>
                <Button variant="primary" onClick={handlePrint}>
                  {t("rep.printReport")}
                </Button>
              </div>
            }
          />
        </div>

        {/* Navigation & Filter Row */}
        <div
          className="no-print"
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "var(--space-3)",
            marginTop: "var(--space-4)",
            marginBottom: "var(--space-5)",
          }}
        >
          {/* Tabs */}
          <div style={{ display: "flex", gap: "var(--space-2)" }}>
            <button
              type="button"
              onClick={() => handleTabChange("sales")}
              style={{
                minHeight: "40px",
                padding: "0 var(--space-4)",
                border: "var(--border-thin) solid var(--ink)",
                cursor: "pointer",
                fontFamily: "var(--font-body)",
                fontSize: "var(--text-sm)",
                fontWeight: 500,
                background: tab === "sales" ? "var(--ink)" : "transparent",
                color: tab === "sales" ? "var(--paper-hi)" : "var(--ink)",
              }}
            >
              {t("rep.tabSales")}
            </button>
            {isOwner && (
              <button
                type="button"
                onClick={() => handleTabChange("profit")}
                style={{
                  minHeight: "40px",
                  padding: "0 var(--space-4)",
                  border: "var(--border-thin) solid var(--ink)",
                  cursor: "pointer",
                  fontFamily: "var(--font-body)",
                  fontSize: "var(--text-sm)",
                  fontWeight: 500,
                  background: tab === "profit" ? "var(--ink)" : "transparent",
                  color: tab === "profit" ? "var(--paper-hi)" : "var(--ink)",
                }}
              >
                {t("rep.tabProfit")}
              </button>
            )}
            <button
              type="button"
              onClick={() => handleTabChange("stock")}
              style={{
                minHeight: "40px",
                padding: "0 var(--space-4)",
                border: "var(--border-thin) solid var(--ink)",
                cursor: "pointer",
                fontFamily: "var(--font-body)",
                fontSize: "var(--text-sm)",
                fontWeight: 500,
                background: tab === "stock" ? "var(--ink)" : "transparent",
                color: tab === "stock" ? "var(--paper-hi)" : "var(--ink)",
              }}
            >
              {t("rep.tabStock")}
            </button>
            {isOwner && (
              <button
                type="button"
                onClick={() => handleTabChange("dues")}
                style={{
                  minHeight: "40px",
                  padding: "0 var(--space-4)",
                  border: "var(--border-thin) solid var(--ink)",
                  cursor: "pointer",
                  fontFamily: "var(--font-body)",
                  fontSize: "var(--text-sm)",
                  fontWeight: 500,
                  background: tab === "dues" ? "var(--ink)" : "transparent",
                  color: tab === "dues" ? "var(--paper-hi)" : "var(--ink)",
                }}
              >
                {t("rep.tabDues")}
              </button>
            )}
            {isOwner && (
              <button
                type="button"
                onClick={() => handleTabChange("expenses")}
                style={{
                  minHeight: "40px",
                  padding: "0 var(--space-4)",
                  border: "var(--border-thin) solid var(--ink)",
                  cursor: "pointer",
                  fontFamily: "var(--font-body)",
                  fontSize: "var(--text-sm)",
                  fontWeight: 500,
                  background: tab === "expenses" ? "var(--ink)" : "transparent",
                  color: tab === "expenses" ? "var(--paper-hi)" : "var(--ink)",
                }}
              >
                {t("rep.tabExpenses")}
              </button>
            )}
          </div>

          {/* Range Selection */}
          <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
            {isCurrentOnly ? (
              <span style={{ fontSize: "var(--text-sm)", color: "var(--ink-soft)", fontStyle: "italic" }}>
                {t("rep.currentFigures")}
              </span>
            ) : (
              <>
                <Chip selected={preset === "today"} onClick={() => handlePresetChange("today")}>
                  {t("rep.today")}
                </Chip>
                <Chip selected={preset === "week"} onClick={() => handlePresetChange("week")}>
                  {t("rep.thisWeek")}
                </Chip>
                <Chip selected={preset === "month"} onClick={() => handlePresetChange("month")}>
                  {t("rep.thisMonth")}
                </Chip>
                <Chip selected={preset === "custom"} onClick={() => handlePresetChange("custom")}>
                  {t("rep.custom")}
                </Chip>
              </>
            )}
          </div>
        </div>

        {/* Custom Date Inputs if Custom selected */}
        {!isCurrentOnly && preset === "custom" && (
          <div
            className="no-print"
            style={{
              display: "flex",
              gap: "var(--space-4)",
              marginBottom: "var(--space-5)",
              background: "var(--paper-hi)",
              padding: "var(--space-3) var(--space-4)",
              border: "var(--border-thin) solid var(--ink)",
            }}
          >
            <label style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", fontSize: "var(--text-sm)" }}>
              <span>{t("rep.from")}</span>
              <TextInput type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", fontSize: "var(--text-sm)" }}>
              <span>{t("rep.to")}</span>
              <TextInput type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            </label>
          </div>
        )}

        {/* Body content */}
        {loading ? (
          <Loading />
        ) : error ? (
          <EmptyState title={t("rep.couldNotLoad")} hint={error} />
        ) : tab === "expenses" && isOwner ? (
          <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-5)" }}>
            <div style={{ display: "flex", gap: "var(--space-4)", flexWrap: "wrap" }}>
              <div style={{ flex: "1 1 220px" }}>
                <StatCard label={t("rep.operatingExpenses")} value={formatCard(expensesTotal)} tone={expensesTotal > 0 ? "bad" : "default"} />
              </div>
              <div style={{ flex: "1 1 220px" }}>
                <StatCard label={t("rep.expenseEntries")} value={expensesList.length.toString()} />
              </div>
            </div>

            <div style={{ display: "flex", gap: "var(--space-6)", alignItems: "flex-start", flexWrap: "wrap" }}>
              <div style={{ flex: "1 1 320px", minWidth: 0 }}>
                <Panel title={t("rep.recordExpense")}>
                  <form onSubmit={handleSaveExpense} style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
                    <Field label={t("common.date")}>
                      <TextInput type="date" value={expDate} onChange={(e) => setExpDate(e.target.value)} />
                    </Field>
                    <Field label={t("common.category")}>
                      <Select value={expCategory} onChange={(e) => setExpCategory(e.target.value)}>
                        {EXPENSE_CATEGORIES.map((cat) => (
                          <option key={cat} value={cat}>{cat}</option>
                        ))}
                      </Select>
                    </Field>
                    <Field label={t("rep.colDescription")}>
                      <TextInput
                        value={expDescription}
                        onChange={(e) => setExpDescription(e.target.value)}
                        placeholder="e.g. Monthly shop rent"
                      />
                    </Field>
                    <Field label={t("common.amount")}>
                      <TextInput
                        mono
                        value={expAmountRupees}
                        onChange={(e) => setExpAmountRupees(e.target.value)}
                        placeholder="0.00"
                      />
                    </Field>
                    <Button type="submit" variant="primary" disabled={savingExpense}>
                      {t("rep.saveExpense")}
                    </Button>
                  </form>
                </Panel>
              </div>

              <div style={{ flex: "2 1 420px", minWidth: 0 }}>
                <DataTable
                  columns={[
                    { header: t("rep.colDate"), mono: true, render: (e) => e.expenseDate },
                    { header: t("rep.colCategory"), render: (e) => <strong>{e.category}</strong> },
                    { header: t("rep.colDescription"), render: (e) => e.description },
                    { header: t("rep.colAmount"), align: "right", mono: true, render: (e) => formatTable(e.amount) },
                    {
                      header: "",
                      align: "right",
                      render: (e) => (
                        <Button
                          variant="secondary"
                          disabled={deletingExpenseId === e.id}
                          onClick={() => void handleDeleteExpense(e.id)}
                          style={{ minHeight: "32px", padding: "0 var(--space-2)", fontSize: "var(--text-xs)", color: "var(--red)" }}
                        >
                          {t("common.delete")}
                        </Button>
                      ),
                    },
                  ]}
                  rows={expensesList}
                  rowKey={(e) => e.id}
                  emptyTitle={t("rep.noExpenses")}
                  emptyHint={t("rep.noExpensesHint")}
                />
              </div>
            </div>
          </div>
        ) : !report ? (
          <EmptyState title={t("rep.noData")} />
        ) : (
          renderReportContent(report, from, isOwner, t)
        )}
      </PageFrame>
    </>
  );
}

function renderReportContent(report: ReportDto, from: string, isOwner: boolean, t: TranslatorFn): React.JSX.Element {
  if (report.tab === "sales") {
    return renderSalesReport(report, from, isOwner, t);
  }
  if (report.tab === "profit") {
    return renderProfitReport(report, t);
  }
  if (report.tab === "stock") {
    return renderStockReport(report, isOwner, t);
  }
  if (report.tab === "dues") {
    return renderDuesReport(report, t);
  }
  return <div />;
}

function renderSalesReport(report: SalesReportDto, from: string, isOwner: boolean, t: TranslatorFn): React.JSX.Element {
  const isSingleDay = report.byHour !== null;
  const groups: BarGroup[] = report.byDay.map((d, index) => {
    const isOver31 = report.byDay.length > 31;
    let label = formatShort(d.date);
    if (isOver31 && index % 7 !== 0 && index !== 0) {
      label = "";
    }
    return {
      label,
      values: [{ value: d.sales, tone: "ink" }],
    };
  });

  const hourlyGroups: BarGroup[] = (report.byHour ?? []).map((val, idx) => ({
    label: idx.toString().padStart(2, "0"),
    values: [{ value: val, tone: "ink" }],
  }));

  const hasSales = report.total > 0;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-5)" }}>
      {/* Stat Cards */}
      <div style={{ display: "flex", gap: "var(--space-4)" }}>
        <div style={{ flex: 1 }}>
          <StatCard label={t("rep.totalSales")} value={formatCard(report.total)} />
        </div>
        <div style={{ flex: 1 }}>
          <StatCard label={t("rep.saleRows")} value={report.count.toString()} />
        </div>
      </div>

      {!hasSales ? (
        <EmptyState title={t("rep.noSales")} hint={t("rep.noSalesHint")} />
      ) : (
        <>
          {/* By day chart */}
          <div>
            <div
              style={{
                fontFamily: "var(--font-display)",
                fontSize: "var(--text-lg)",
                fontWeight: 600,
                marginBottom: "var(--space-3)",
              }}
            >
              {t("rep.salesByDay")}
            </div>
            <BarChart groups={groups} valueFormatter={(v) => formatCard(v)} height={160} />
          </div>

          {/* If single day, By hour chart */}
          {isSingleDay && (
            <div style={{ marginTop: "var(--space-4)" }}>
              <div
                style={{
                  fontFamily: "var(--font-display)",
                  fontSize: "var(--text-lg)",
                  fontWeight: 600,
                  marginBottom: "var(--space-3)",
                }}
              >
                {t("rep.byHour", { date: formatLong(from) })}
              </div>
              <BarChart groups={hourlyGroups} valueFormatter={(v) => formatCard(v)} height={140} />
            </div>
          )}

          {/* By day table */}
          <div style={{ marginTop: "var(--space-4)" }}>
            <DataTable
              columns={[
                {
                  header: t("rep.colDate"),
                  render: (row) => formatShort(row.date),
                },
                {
                  header: t("sales.saleRowsCard"),
                  align: "right",
                  mono: true,
                  render: (row) => row.count.toString(),
                },
                {
                  header: t("rep.colSales"),
                  align: "right",
                  mono: true,
                  render: (row) => formatTable(row.sales),
                },
                ...(isOwner
                  ? [
                      {
                        header: t("rep.colProfit"),
                        align: "right" as const,
                        mono: true,
                        render: (row: SalesReportDto["byDay"][number]) => (
                          <span style={{ color: row.profit < 0 ? "var(--red)" : "inherit" }}>
                            {formatTable(row.profit)}
                          </span>
                        ),
                      },
                    ]
                  : []),
              ]}
              rows={report.byDay.filter((b) => b.count > 0 || !isSingleDay)}
              rowKey={(r) => r.date}
            />
          </div>
        </>
      )}
    </div>
  );
}

function renderProfitReport(report: ProfitReportDto, t: TranslatorFn): React.JSX.Element {
  const groups: BarGroup[] = report.byDay.map((d, index) => {
    const isOver31 = report.byDay.length > 31;
    let label = formatShort(d.date);
    if (isOver31 && index % 7 !== 0 && index !== 0) {
      label = "";
    }
    return {
      label,
      values: [
        { value: d.sales, tone: "ink" },
        { value: Math.max(0, d.profit), tone: "green" },
      ],
    };
  });

  const hasSales = report.totalSales > 0;
  const operatingExpenses = report.operatingExpenses ?? 0;
  const netProfit = report.netProfit ?? (report.grossProfit - operatingExpenses);
  const expenseBreakdown = report.expenseBreakdown ?? [];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-5)" }}>
      {/* Stat Cards */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: "var(--space-4)" }}>
        <StatCard label={t("rep.totalSales")} value={formatCard(report.totalSales)} />
        <StatCard label={t("rep.costOfGoods")} value={formatCard(report.costOfGoods)} />
        <StatCard
          label={t("rep.grossProfit")}
          value={formatCard(report.grossProfit)}
          tone={report.grossProfit < 0 ? "bad" : "good"}
        />
        <StatCard
          label={t("rep.operatingExpenses")}
          value={formatCard(operatingExpenses)}
          tone={operatingExpenses > 0 ? "bad" : "default"}
        />
        <StatCard
          label={t("rep.netProfit")}
          value={formatCard(netProfit)}
          tone={netProfit < 0 ? "bad" : "good"}
        />
        <StatCard label={t("rep.saleRows")} value={report.count.toString()} />
      </div>

      {!hasSales && expenseBreakdown.length === 0 ? (
        <EmptyState title={t("rep.noSales")} hint={t("rep.noSalesHint")} />
      ) : (
        <div style={{ display: "flex", gap: "var(--space-8)", flexWrap: "wrap" }}>
          {/* Left: Paired Chart */}
          <div style={{ flex: 3, minWidth: "300px" }}>
            <div
              style={{
                fontFamily: "var(--font-display)",
                fontSize: "var(--text-lg)",
                fontWeight: 600,
                marginBottom: "var(--space-3)",
              }}
            >
              {t("rep.salesAndProfitByDay")}
            </div>
            <BarChart groups={groups} valueFormatter={(v) => formatCard(v)} height={160} />
            <div
              style={{
                display: "flex",
                gap: "var(--space-4)",
                fontSize: "var(--text-xs)",
                color: "var(--ink-soft)",
                marginTop: "var(--space-2)",
              }}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: "var(--space-1)" }}>
                <span
                  style={{
                    display: "inline-block",
                    width: "10px",
                    height: "10px",
                    background: "var(--ink)",
                  }}
                />
                {t("rep.colSales")}
              </span>
              <span style={{ display: "inline-flex", alignItems: "center", gap: "var(--space-1)" }}>
                <span
                  style={{
                    display: "inline-block",
                    width: "10px",
                    height: "10px",
                    background: "var(--green)",
                  }}
                />
                {t("rep.colProfit")}
              </span>
            </div>
          </div>

          {/* Right: Top Selling Products & Expense Breakdown */}
          <div style={{ flex: 2, minWidth: "260px", display: "flex", flexDirection: "column", gap: "var(--space-5)" }}>
            <div>
              <div
                style={{
                  fontFamily: "var(--font-display)",
                  fontSize: "var(--text-lg)",
                  fontWeight: 600,
                  marginBottom: "var(--space-3)",
                }}
              >
                {t("rep.topSelling")}
              </div>
              <DataTable
                columns={[
                  {
                    header: t("rep.colProduct"),
                    render: (row) => row.name,
                  },
                  {
                    header: t("rep.colSold"),
                    align: "right",
                    mono: true,
                    render: (row) => row.sold.toString(),
                  },
                  {
                    header: t("rep.colSales"),
                    align: "right",
                    mono: true,
                    render: (row) => formatTable(row.sales),
                  },
                  {
                    header: t("rep.colProfit"),
                    align: "right",
                    mono: true,
                    render: (row) => (
                      <span style={{ color: row.profit < 0 ? "var(--red)" : "var(--green)", fontWeight: 700 }}>
                        {formatTable(row.profit)}
                      </span>
                    ),
                  },
                ]}
                rows={report.top}
                rowKey={(r) => r.productId}
                emptyTitle={t("rep.noSales")}
              />
            </div>

            {expenseBreakdown.length > 0 && (
              <div>
                <div
                  style={{
                    fontFamily: "var(--font-display)",
                    fontSize: "var(--text-lg)",
                    fontWeight: 600,
                    marginBottom: "var(--space-3)",
                  }}
                >
                  {t("rep.expenseBreakdown")}
                </div>
                <DataTable
                  columns={[
                    { header: t("rep.colCategory"), render: (row) => row.category },
                    { header: t("rep.colAmount"), align: "right", mono: true, render: (row) => formatTable(row.total) },
                  ]}
                  rows={expenseBreakdown}
                  rowKey={(r) => r.category}
                />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function renderStockReport(report: StockReportDto, isOwner: boolean, t: TranslatorFn): React.JSX.Element {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-5)" }}>
      {/* Stat Cards */}
      <div style={{ display: "flex", gap: "var(--space-4)" }}>
        {isOwner && (
          <div style={{ flex: 1 }}>
            <StatCard label={t("rep.stockValue")} value={formatCard(report.valuation)} />
          </div>
        )}
        <div style={{ flex: 1 }}>
          <StatCard label={t("rep.productsCard")} value={report.productCount.toString()} />
        </div>
        <div style={{ flex: 1 }}>
          <StatCard
            label={t("rep.lowOrOutCard")}
            value={report.low.length.toString()}
            tone={report.low.length > 0 ? "bad" : "default"}
          />
        </div>
      </div>

      <div>
        <div
          style={{
            fontFamily: "var(--font-display)",
            fontSize: "var(--text-lg)",
            fontWeight: 600,
            marginBottom: "var(--space-3)",
          }}
        >
          {t("rep.lowAndOutTitle")}
        </div>

        <DataTable
          columns={[
            {
              header: t("rep.colProduct"),
              render: (row) => row.name,
            },
            {
              header: t("inv.colQty"),
              align: "right",
              mono: true,
              render: (row) => (
                <span style={{ color: "var(--red)", fontWeight: 700 }}>
                  {row.quantity}
                </span>
              ),
            },
            {
              header: t("inv.fieldReorder"),
              align: "right",
              mono: true,
              render: (row) => row.reorderLevel.toString(),
            },
            {
              header: t("inv.colStatus"),
              align: "center",
              render: (row) => (
                <Stamp kind={row.status === "OUT" ? "out" : "low"} />
              ),
            },
          ]}
          rows={report.low}
          rowKey={(r) => r.id}
          emptyTitle={t("rep.allInStockTitle")}
          emptyHint={t("rep.allInStockHint")}
        />
      </div>
    </div>
  );
}

function renderDuesReport(report: DuesReportDto, t: TranslatorFn): React.JSX.Element {
  const tableRows = [
    ...report.suppliers.map((s) => ({
      key: s.id.toString(),
      name: s.name,
      due: s.due,
      isTotal: false,
    })),
    {
      key: "total",
      name: t("sales.totalLabel"),
      due: report.totalDue,
      isTotal: true,
    },
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-5)" }}>
      {/* 2 Stat Cards */}
      <div style={{ display: "flex", gap: "var(--space-4)" }}>
        <div style={{ flex: 1 }}>
          <StatCard
            label={t("rep.totalDueCard")}
            value={formatCard(report.totalDue)}
            tone={report.totalDue > 0 ? "bad" : "default"}
          />
        </div>
        <div style={{ flex: 1 }}>
          <StatCard label={t("rep.suppliersOwedCard")} value={report.suppliers.length.toString()} />
        </div>
      </div>

      <div>
        <div
          style={{
            fontFamily: "var(--font-display)",
            fontSize: "var(--text-lg)",
            fontWeight: 600,
            marginBottom: "var(--space-3)",
          }}
        >
          {t("rep.outstandingBalances")}
        </div>

        <DataTable
          columns={[
            {
              header: t("inv.colSupplier"),
              render: (row) => (
                <span style={{ fontWeight: row.isTotal ? 700 : "inherit" }}>
                  {row.name}
                </span>
              ),
            },
            {
              header: t("dash.colStatus"),
              align: "right",
              mono: true,
              render: (row) => (
                <span
                  style={{
                    fontWeight: row.isTotal ? 700 : "inherit",
                    color: row.due > 0 ? "var(--red)" : "inherit",
                  }}
                >
                  {formatTable(row.due)}
                </span>
              ),
            },
          ]}
          rows={tableRows}
          rowKey={(r) => r.key}
          emptyTitle={t("rep.noDuesTitle")}
          emptyHint={t("rep.noDuesHint")}
        />
      </div>
    </div>
  );
}
