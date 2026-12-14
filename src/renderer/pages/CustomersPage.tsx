import React, { useCallback, useEffect, useRef, useState } from "react";
import type {
  CustomerDetailDto,
  CustomerInput,
  CustomerSummaryDto,
} from "@shared/ipc/customers";
import { ApiCallError, call } from "../api";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Button, Field, TextInput } from "../components/Controls";
import { DataTable, type Column } from "../components/DataTable";
import { EmptyState, Loading } from "../components/EmptyState";
import { NavBar } from "../components/NavBar";
import { PageFrame } from "../components/PageFrame";
import { PageHeader } from "../components/PageHeader";
import { Panel } from "../components/Panel";
import { Stamp } from "../components/Stamp";
import { useToast } from "../components/Toast";
import { useTranslation } from "../i18n";
import { useSyncRefresh } from "../sync/events";
import { formatCard, formatTable, getCurrencySymbol, rupeesToPaisa } from "../money";
import { saveElementAsPdf } from "../printPdf";
import { todayDb } from "../dates";

function getDaysBetween(fromDate: string, toDate: string): number {
  const start = new Date(`${fromDate.slice(0, 10)}T00:00:00Z`).getTime();
  const end = new Date(`${toDate.slice(0, 10)}T00:00:00Z`).getTime();
  if (Number.isNaN(start) || Number.isNaN(end)) return 0;
  return Math.max(0, Math.floor((end - start) / 86_400_000));
}

function getAgingBucket(days: number): { label: string; color: string } {
  if (days > 30) return { label: `Overdue ${days}d (30+d)`, color: "var(--red)" };
  if (days >= 16) return { label: `Overdue ${days}d (16-30d)`, color: "var(--red)" };
  return { label: `${days}d (0-15d)`, color: "var(--ink-soft)" };
}

interface CustomerFormState {
  id?: number;
  name: string;
  phone: string;
  address: string;
  notes: string;
}

const emptyForm: CustomerFormState = {
  name: "",
  phone: "",
  address: "",
  notes: "",
};

export function CustomersPage(): React.JSX.Element {
  const { success, error: toastError } = useToast();
  const { t } = useTranslation();

  const [customers, setCustomers] = useState<CustomerSummaryDto[]>([]);
  const [totalDue, setTotalDue] = useState(0);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<CustomerDetailDto | null>(null);
  const [mode, setMode] = useState<"view" | "create" | "edit">("view");
  const [form, setForm] = useState<CustomerFormState>(emptyForm);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [savingCustomer, setSavingCustomer] = useState(false);

  // Payment overlay
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [payAmountRupees, setPayAmountRupees] = useState("");
  const [payNote, setPayNote] = useState("");
  const [payError, setPayError] = useState<string | null>(null);
  const [savingPayment, setSavingPayment] = useState(false);

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletingCustomer, setDeletingCustomer] = useState(false);

  // Account Statement Modal
  const [statementOpen, setStatementOpen] = useState(false);
  const [statementFrom, setStatementFrom] = useState(() => `${todayDb().slice(0, 7)}-01`);
  const [statementTo, setStatementTo] = useState(() => todayDb());

  const searchTimerRef = useRef<NodeJS.Timeout | null>(null);
  const handleSearchChange = (val: string) => {
    setSearch(val);
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    searchTimerRef.current = setTimeout(() => {
      setDebouncedSearch(val);
    }, 200);
  };

  const loadList = useCallback(async () => {
    try {
      setLoading(true);
      const res = await call("customers:list", {
        search: debouncedSearch.trim() || undefined,
      });
      setCustomers(res.customers);
      setTotalDue(res.totalDue);
    } catch (err) {
      toastError(err instanceof Error ? err.message : "Failed to load customers.");
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, toastError]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const loadDetail = useCallback(
    async (id: number) => {
      try {
        const res = await call("customers:get", { id });
        setDetail(res);
      } catch (err) {
        toastError(err instanceof Error ? err.message : "Failed to load customer.");
      }
    },
    [toastError],
  );

  useSyncRefresh(["all", "customers", "sales"], () => {
    void loadList();
    if (selectedId !== null) {
      void loadDetail(selectedId);
    }
  });

  const selectCustomer = (id: number) => {
    setSelectedId(id);
    setMode("view");
    setFieldErrors({});
    void loadDetail(id);
  };

  const startCreate = () => {
    setSelectedId(null);
    setDetail(null);
    setForm(emptyForm);
    setFieldErrors({});
    setMode("create");
  };

  const startEdit = () => {
    if (!detail) return;
    setForm({
      id: detail.id,
      name: detail.name,
      phone: detail.phone ?? "",
      address: detail.address ?? "",
      notes: detail.notes ?? "",
    });
    setFieldErrors({});
    setMode("edit");
  };

  const handleSaveCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingCustomer) return;
    setFieldErrors({});
    if (!form.name.trim()) {
      setFieldErrors({ name: "Customer name is required." });
      return;
    }

    const payload: CustomerInput = {
      id: mode === "edit" ? form.id : undefined,
      name: form.name.trim(),
      phone: form.phone.trim() || null,
      address: form.address.trim() || null,
      notes: form.notes.trim() || null,
    };

    setSavingCustomer(true);
    try {
      const saved = await call("customers:save", payload);
      success(mode === "create" ? "Customer added." : "Customer updated.");
      setSelectedId(saved.id);
      setDetail(saved);
      setMode("view");
      await loadList();
    } catch (err) {
      if (err instanceof ApiCallError && err.fields) {
        setFieldErrors(err.fields);
      } else {
        toastError(err instanceof Error ? err.message : "Failed to save customer.");
      }
    } finally {
      setSavingCustomer(false);
    }
  };

  const handleDeleteCustomer = async () => {
    if (!detail || deletingCustomer) return;
    setDeletingCustomer(true);
    try {
      const res = await call("customers:delete", { id: detail.id });
      setDeleteOpen(false);
      success(
        res.result === "archived"
          ? "Customer archived (has billing history)."
          : "Customer deleted.",
      );
      setSelectedId(null);
      setDetail(null);
      setMode("view");
      await loadList();
    } catch (err) {
      setDeleteOpen(false);
      toastError(err instanceof Error ? err.message : "Could not delete customer.");
    } finally {
      setDeletingCustomer(false);
    }
  };

  const openPaymentModal = () => {
    if (!detail) return;
    setPayAmountRupees("");
    setPayNote("");
    setPayError(null);
    setPaymentOpen(true);
  };

  useEffect(() => {
    if (!paymentOpen && !statementOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (paymentOpen && !savingPayment) setPaymentOpen(false);
        if (statementOpen) setStatementOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [paymentOpen, statementOpen, savingPayment]);

  const [savingStatementPdf, setSavingStatementPdf] = useState(false);

  const handlePrintStatement = () => {
    const prevTitle = document.title;
    document.title = `Statement-${detail?.name.replaceAll(/\s+/g, "_") ?? "Customer"}`;
    document.body.classList.add("printing-statement");
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      document.body.classList.remove("printing-statement");
      document.title = prevTitle;
      window.removeEventListener("afterprint", cleanup);
    };
    window.addEventListener("afterprint", cleanup);
    window.print();
    setTimeout(cleanup, 400);
  };

  const handleSaveStatementPdf = async () => {
    if (!detail || savingStatementPdf) return;
    setSavingStatementPdf(true);
    const safeName = detail.name.replaceAll(/\s+/g, "_");
    try {
      const res = await saveElementAsPdf({
        bodyClass: "printing-statement",
        documentTitle: `Statement-${safeName}`,
        defaultFilename: `Statement-${safeName}-${statementTo}.pdf`,
        pageSize: "A4",
      });
      if (!res.canceled && res.filePath) {
        success(t("pdf.savedToast", { path: res.filePath }));
      }
    } catch (err) {
      toastError(err instanceof Error ? err.message : t("pdf.exportFailed"));
    } finally {
      setSavingStatementPdf(false);
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || savingPayment) return;
    setPayError(null);

    let paisa = 0;
    try {
      paisa = rupeesToPaisa(payAmountRupees);
    } catch {
      setPayError("Enter a valid amount greater than 0.");
      return;
    }

    setSavingPayment(true);
    try {
      const updated = await call("customers:recordPayment", {
        customerId: detail.id,
        amount: paisa,
        note: payNote.trim() || null,
      });
      setDetail(updated);
      setPaymentOpen(false);
      success("Customer payment recorded.");
      await loadList();
    } catch (err) {
      setPayError(err instanceof Error ? err.message : "Failed to record payment.");
    } finally {
      setSavingPayment(false);
    }
  };

  const columns: Column<CustomerSummaryDto>[] = [
    {
      header: t("cus.colCustomer"),
      render: (c) => (
        <div>
          <div style={{ fontWeight: 600 }}>{c.name}</div>
          {c.phone && (
            <div
              style={{
                fontSize: "var(--text-xs)",
                fontFamily: "var(--font-mono)",
                color: "var(--ink-soft)",
              }}
            >
              {c.phone}
            </div>
          )}
        </div>
      ),
    },
    {
      header: t("cus.colLastBill"),
      mono: true,
      render: (c) => c.lastPurchaseDate ?? "—",
    },
    {
      header: t("cus.colDue"),
      align: "right",
      mono: true,
      render: (c) => (
        <span
          style={{
            fontWeight: 700,
            color: c.due > 0 ? "var(--red)" : "var(--green)",
          }}
        >
          {formatTable(c.due)}
        </span>
      ),
    },
  ];

  return (
    <>
      <NavBar />
      <PageFrame>
        <PageHeader
          title={t("cus.title")}
          subtitle={t("cus.subtitle")}
          right={
            <Button variant="primary" onClick={startCreate} style={{ minHeight: "40px" }}>
              {t("cus.addCustomer")}
            </Button>
          }
        />

        <div
          style={{
            display: "flex",
            gap: "var(--space-6)",
            alignItems: "flex-start",
            flexWrap: "wrap",
          }}
        >
          {/* Left column: Customer list */}
          <section
            style={{
              flex: "3 1 460px",
              minWidth: "320px",
              display: "flex",
              flexDirection: "column",
              gap: "var(--space-3)",
            }}
          >
            <TextInput
              placeholder={t("cus.searchPlaceholder")}
              value={search}
              onChange={(e) => handleSearchChange(e.target.value)}
            />

            {loading ? (
              <Loading />
            ) : (
              <DataTable
                columns={columns}
                rows={customers}
                rowKey={(c) => c.id}
                selectedKey={selectedId ?? undefined}
                onRowClick={(c) => selectCustomer(c.id)}
                emptyTitle={t("cus.emptyTitle")}
                emptyHint={t("cus.emptyHint")}
              />
            )}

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
              <span
                style={{
                  fontSize: "var(--text-xs)",
                  textTransform: "uppercase",
                  letterSpacing: "0.06em",
                  color: "var(--ink-soft)",
                  fontWeight: 600,
                }}
              >
                {t("cus.totalReceivable")}
              </span>
              <span
                style={{
                  fontFamily: "var(--font-mono)",
                  fontSize: "var(--text-lg)",
                  fontWeight: 700,
                  color: totalDue > 0 ? "var(--red)" : "var(--green)",
                }}
              >
                {formatCard(totalDue)}
              </span>
            </div>
          </section>

          {/* Right column: Detail or Form */}
          <div style={{ flex: "2 1 360px", minWidth: "320px" }}>
            {mode === "create" || mode === "edit" ? (
              <Panel title={mode === "create" ? t("cus.newCustomer") : t("cus.editCustomer")}>
                <form
                  onSubmit={handleSaveCustomer}
                  style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}
                >
                  <Field label={t("common.name")} error={fieldErrors["name"]}>
                    <TextInput
                      value={form.name}
                      onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                      placeholder="e.g. Aarav Shrestha"
                    />
                  </Field>
                  <Field label={t("common.phone")}>
                    <TextInput
                      mono
                      value={form.phone}
                      onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))}
                      placeholder="e.g. 9841001122"
                    />
                  </Field>
                  <Field label={t("common.address")}>
                    <TextInput
                      value={form.address}
                      onChange={(e) => setForm((p) => ({ ...p, address: e.target.value }))}
                      placeholder="Ward / Street"
                    />
                  </Field>
                  <Field label={t("common.notes")}>
                    <TextInput
                      value={form.notes}
                      onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
                      placeholder="Credit terms or notes"
                    />
                  </Field>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "flex-end",
                      gap: "var(--space-2)",
                      marginTop: "var(--space-2)",
                    }}
                  >
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={savingCustomer}
                      onClick={() => setMode("view")}
                    >
                      {t("common.cancel")}
                    </Button>
                    <Button type="submit" variant="primary" disabled={savingCustomer}>
                      {t("cus.saveCustomer")}
                    </Button>
                  </div>
                </form>
              </Panel>
            ) : detail ? (
              <Panel title={detail.name}>
                <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      borderBottom: "var(--border-thin) solid var(--rule)",
                      paddingBottom: "var(--space-3)",
                    }}
                  >
                    <div>
                      <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                        {t("cus.balanceDue")}
                      </div>
                      <div
                        style={{
                          fontFamily: "var(--font-mono)",
                          fontSize: "var(--text-xl)",
                          fontWeight: 700,
                          color: detail.due > 0 ? "var(--red)" : "var(--green)",
                        }}
                      >
                        {formatCard(detail.due)}
                      </div>
                    </div>
                    <Stamp kind={detail.due > 0 ? "due" : "paid"} />
                  </div>

                  <div style={{ fontSize: "var(--text-sm)", display: "flex", flexDirection: "column", gap: "4px" }}>
                    <div>
                      <strong>{t("common.phone")}:</strong> {detail.phone ?? "—"}
                    </div>
                    <div>
                      <strong>{t("common.address")}:</strong> {detail.address ?? "—"}
                    </div>
                    {detail.notes && (
                      <div>
                        <strong>{t("common.notes")}:</strong> {detail.notes}
                      </div>
                    )}
                  </div>

                  <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap" }}>
                    {detail.due > 0 && (
                      <Button variant="primary" onClick={openPaymentModal}>
                        {t("cus.receivePayment")}
                      </Button>
                    )}
                    <Button
                      variant="secondary"
                      onClick={() => {
                        const firstBillDate =
                          detail.bills.length > 0
                            ? detail.bills[detail.bills.length - 1]!.soldAt.slice(0, 10)
                            : `${todayDb().slice(0, 7)}-01`;
                        setStatementFrom(firstBillDate);
                        setStatementTo(todayDb());
                        setStatementOpen(true);
                      }}
                    >
                      {t("cus.printStatement")}
                    </Button>
                    <Button variant="secondary" onClick={startEdit}>
                      {t("common.edit")}
                    </Button>
                    <Button variant="danger" onClick={() => setDeleteOpen(true)}>
                      {t("common.delete")}
                    </Button>
                  </div>

                  {/* Credit Bills */}
                  <div>
                    <h4
                      style={{
                        fontSize: "var(--text-xs)",
                        textTransform: "uppercase",
                        letterSpacing: "0.06em",
                        color: "var(--ink-soft)",
                        marginBottom: "var(--space-2)",
                      }}
                    >
                      {t("cus.billsHeading", { count: detail.bills.length })}
                    </h4>
                    {detail.bills.length === 0 ? (
                      <EmptyState title={t("cus.noBills")} />
                    ) : (
                      <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                        {detail.bills.map((b) => {
                          const isVoided = Boolean(b.voidedAt);
                          const isCreditExposure =
                            b.paymentMethod === "CREDIT" ||
                            (b.paymentMethod === "SPLIT" && (b.creditAmount ?? 0) > 0);
                          const aging =
                            !isVoided && detail.due > 0 && isCreditExposure
                              ? getAgingBucket(getDaysBetween(b.soldAt, todayDb()))
                              : null;
                          return (
                            <div
                              key={b.id}
                              style={{
                                display: "flex",
                                justifyContent: "space-between",
                                alignItems: "center",
                                padding: "var(--space-2)",
                                border: "var(--border-thin) solid var(--rule)",
                                background: "var(--paper)",
                                opacity: isVoided ? 0.72 : 1,
                                fontSize: "var(--text-xs)",
                              }}
                            >
                              <div>
                                <div style={{ fontFamily: "var(--font-mono)", fontWeight: 700, display: "flex", alignItems: "center", gap: "6px" }}>
                                  <span>{b.billNo} · {b.paymentMethod}</span>
                                  {isVoided && (
                                    <span
                                      style={{
                                        color: "var(--red)",
                                        border: "1px solid var(--red)",
                                        padding: "0 4px",
                                        fontSize: "10px",
                                      }}
                                    >
                                      {t("cus.voidedTag")}
                                    </span>
                                  )}
                                </div>
                                <div style={{ color: "var(--ink-soft)" }}>{b.soldAt}</div>
                                {isVoided && b.voidReason && (
                                  <div style={{ color: "var(--red)", marginTop: "2px" }}>
                                    {b.voidReason}
                                  </div>
                                )}
                                {aging && (
                                  <div style={{ color: aging.color, fontWeight: 700, marginTop: "2px" }}>
                                    Aging: {aging.label}
                                  </div>
                                )}
                              </div>
                              <div style={{ textAlign: "right" }}>
                                <div
                                  style={{
                                    fontFamily: "var(--font-mono)",
                                    fontWeight: 700,
                                    textDecoration: isVoided ? "line-through" : "none",
                                  }}
                                >
                                  {getCurrencySymbol()} {formatTable(b.total)}
                                </div>
                                {(b.returnedAmount ?? 0) > 0 && (
                                  <div style={{ color: "var(--green)", fontFamily: "var(--font-mono)" }}>
                                    Ret: -{getCurrencySymbol()} {formatTable(b.returnedAmount ?? 0)}
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Payment History */}
                  <div>
                    <h4
                      style={{
                        fontSize: "var(--text-xs)",
                        textTransform: "uppercase",
                        letterSpacing: "0.06em",
                        color: "var(--ink-soft)",
                        marginBottom: "var(--space-2)",
                      }}
                    >
                      {t("cus.paymentsHeading", { count: detail.payments.length })}
                    </h4>
                    {detail.payments.length === 0 ? (
                      <EmptyState title={t("cus.noPaymentsYet")} />
                    ) : (
                      <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                        {detail.payments.map((p) => (
                          <div
                            key={p.id}
                            style={{
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              padding: "var(--space-2)",
                              border: "var(--border-thin) solid var(--rule)",
                              background: "var(--paper)",
                              fontSize: "var(--text-xs)",
                            }}
                          >
                            <div>
                              <div style={{ fontFamily: "var(--font-mono)" }}>{p.paidAt}</div>
                              {p.note && <div style={{ color: "var(--ink-soft)" }}>{p.note}</div>}
                            </div>
                            <div
                              style={{
                                fontFamily: "var(--font-mono)",
                                fontWeight: 700,
                                color: "var(--green)",
                              }}
                            >
                              +{getCurrencySymbol()} {formatTable(p.amount)}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </Panel>
            ) : (
              <Panel title={t("cus.customerLedger")}>
                <EmptyState
                  title={t("cus.selectCustomerTitle")}
                  hint={t("cus.selectCustomerHint")}
                />
              </Panel>
            )}
          </div>
        </div>

        {/* Record Payment Modal */}
        {paymentOpen && detail && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="customer-pay-title"
            style={{
              position: "fixed",
              inset: 0,
              background: "rgba(59, 42, 26, 0.45)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              zIndex: 1000,
            }}
          >
            <form
              onSubmit={handleRecordPayment}
              style={{
                background: "var(--paper-hi)",
                border: "var(--border-thick) solid var(--ink)",
                padding: "var(--space-6)",
                width: "400px",
                maxWidth: "92vw",
                display: "flex",
                flexDirection: "column",
                gap: "var(--space-4)",
              }}
            >
              <h3 id="customer-pay-title" style={{ margin: 0, fontSize: "var(--text-lg)" }}>
                {t("cus.receiveFromTitle", { name: detail.name })}
              </h3>

              <div style={{ fontSize: "var(--text-sm)" }}>
                {t("cus.balanceDue")}: <strong>{formatCard(detail.due)}</strong>
              </div>

              {payError && (
                <div
                  role="alert"
                  style={{
                    padding: "var(--space-2)",
                    border: "var(--border-thin) solid var(--red)",
                    color: "var(--red)",
                    fontSize: "var(--text-sm)",
                  }}
                >
                  {payError}
                </div>
              )}

              <Field label={t("common.amount")}>
                <div style={{ display: "flex", gap: "var(--space-2)" }}>
                  <TextInput
                    mono
                    value={payAmountRupees}
                    onChange={(e) => setPayAmountRupees(e.target.value)}
                    placeholder="0.00"
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setPayAmountRupees((detail.due / 100).toFixed(2))}
                  >
                    {t("cus.payFullBalance")}
                  </Button>
                </div>
              </Field>

              <Field label={t("cus.noteOptional")}>
                <TextInput
                  value={payNote}
                  onChange={(e) => setPayNote(e.target.value)}
                  placeholder="Cash / QR reference"
                />
              </Field>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: "var(--space-2)" }}>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={savingPayment}
                  onClick={() => setPaymentOpen(false)}
                >
                  {t("common.cancel")}
                </Button>
                <Button type="submit" variant="primary" disabled={savingPayment}>
                  {t("cus.savePayment")}
                </Button>
              </div>
            </form>
          </div>
        )}

        <ConfirmDialog
          open={deleteOpen}
          title={t("cus.deleteTitle")}
          message={t("cus.deleteMsg", { name: detail?.name ?? "" })}
          confirmLabel={t("common.delete")}
          busy={deletingCustomer}
          destructive
          onConfirm={() => void handleDeleteCustomer()}
          onCancel={() => {
            if (!deletingCustomer) setDeleteOpen(false);
          }}
        />

        {/* Printable Customer Account Statement Modal */}
        {statementOpen && detail && (() => {
          type LedgerEntry = { date: string; ref: string; kind: string; debit: number; credit: number };
          const entries: LedgerEntry[] = [];
          for (const b of detail.bills) {
            if (b.voidedAt) continue;
            const creditCharge =
              b.paymentMethod === "CREDIT"
                ? b.total
                : b.paymentMethod === "SPLIT"
                  ? (b.creditAmount ?? 0)
                  : 0;
            entries.push({
              date: b.soldAt.slice(0, 10),
              ref: b.billNo,
              kind: t("cus.stmtSaleKind", { method: b.paymentMethod }),
              debit: creditCharge,
              credit: 0,
            });
            for (const ret of b.returns ?? []) {
              if (ret.refundMethod === "CREDIT_NOTE") {
                entries.push({
                  date: ret.returnedAt.slice(0, 10),
                  ref: ret.returnNo,
                  kind: t("cus.stmtCreditNoteKind", { billNo: b.billNo }),
                  debit: 0,
                  credit: ret.totalRefund,
                });
              }
            }
          }
          for (const p of detail.payments) {
            entries.push({
              date: p.paidAt.slice(0, 10),
              ref: `PAY-${p.id}`,
              kind: p.note
                ? t("cus.stmtPaymentNote", { note: p.note })
                : t("cus.stmtPaymentReceived"),
              debit: 0,
              credit: p.amount,
            });
          }
          entries.sort((a, b) => a.date.localeCompare(b.date));

          const openingBalance = entries
            .filter((e) => e.date < statementFrom)
            .reduce((sum, e) => sum + e.debit - e.credit, 0);
          const periodEntries = entries.filter(
            (e) => e.date >= statementFrom && e.date <= statementTo,
          );
          let running = openingBalance;
          const periodRows = periodEntries.map((e) => {
            running += e.debit - e.credit;
            return { ...e, balance: running };
          });

          return (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="statement-modal-title"
              className="print-modal-backdrop"
              style={{
                position: "fixed",
                inset: 0,
                background: "rgba(59, 42, 26, 0.45)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: "var(--space-6)",
                zIndex: 1000,
              }}
              onClick={() => setStatementOpen(false)}
            >
              <div
                className="print-sheet"
                onClick={(e) => e.stopPropagation()}
                style={{
                  width: "760px",
                  maxWidth: "96vw",
                  maxHeight: "92vh",
                  overflowY: "auto",
                  background: "var(--paper-hi)",
                  border: "var(--border-thick) solid var(--ink)",
                  boxShadow: "var(--shadow-frame)",
                  padding: "var(--space-6)",
                  display: "flex",
                  flexDirection: "column",
                  gap: "var(--space-4)",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", borderBottom: "var(--border-thick) solid var(--ink)", paddingBottom: "var(--space-3)" }}>
                  <div>
                    <h3 id="statement-modal-title" style={{ margin: 0, fontFamily: "var(--font-display)", fontSize: "var(--text-xl)" }}>
                      {t("cus.statementTitle")}
                    </h3>
                    <div style={{ fontSize: "var(--text-sm)", fontWeight: 600 }}>{detail.name}</div>
                    <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                      {detail.phone ? `${t("cus.stmtTel")} ${detail.phone}` : ""}{" "}
                      {detail.address ? `· ${detail.address}` : ""}
                    </div>
                  </div>
                  <div style={{ textAlign: "right", fontSize: "var(--text-xs)", fontFamily: "var(--font-mono)" }}>
                    <div>{statementFrom} — {statementTo}</div>
                    <div style={{ marginTop: "4px" }}>{t("cus.balanceDue")}: <strong>{formatCard(detail.due)}</strong></div>
                  </div>
                </div>

                <div className="no-print" style={{ display: "flex", gap: "var(--space-3)", alignItems: "flex-end", flexWrap: "wrap" }}>
                  <label style={{ display: "flex", flexDirection: "column", gap: "4px", fontSize: "var(--text-xs)" }}>
                    <span>{t("rep.from")}</span>
                    <TextInput type="date" value={statementFrom} onChange={(e) => setStatementFrom(e.target.value)} />
                  </label>
                  <label style={{ display: "flex", flexDirection: "column", gap: "4px", fontSize: "var(--text-xs)" }}>
                    <span>{t("rep.to")}</span>
                    <TextInput type="date" value={statementTo} onChange={(e) => setStatementTo(e.target.value)} />
                  </label>
                  <div style={{ marginLeft: "auto", display: "flex", gap: "var(--space-2)" }}>
                    <Button type="button" variant="secondary" onClick={() => setStatementOpen(false)}>
                      {t("common.close")}
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={savingStatementPdf}
                      onClick={() => void handleSaveStatementPdf()}
                    >
                      {savingStatementPdf ? t("pdf.saving") : t("pdf.saveBtn")}
                    </Button>
                    <Button type="button" variant="primary" onClick={handlePrintStatement}>
                      {t("cus.printSavePdf")}
                    </Button>
                  </div>
                </div>

                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "var(--text-xs)", border: "var(--border-thin) solid var(--ink)" }}>
                  <thead>
                    <tr style={{ background: "var(--paper)", borderBottom: "var(--border-thin) solid var(--ink)" }}>
                      <th style={{ textAlign: "left", padding: "8px" }}>{t("common.date")}</th>
                      <th style={{ textAlign: "left", padding: "8px" }}>{t("cus.stmtColRef")}</th>
                      <th style={{ textAlign: "left", padding: "8px" }}>{t("cus.stmtColParticulars")}</th>
                      <th style={{ textAlign: "right", padding: "8px" }}>{t("cus.stmtColDebit")}</th>
                      <th style={{ textAlign: "right", padding: "8px" }}>{t("cus.stmtColCredit")}</th>
                      <th style={{ textAlign: "right", padding: "8px" }}>{t("cus.stmtColBalance")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr style={{ borderBottom: "var(--border-thin) solid var(--rule)", fontStyle: "italic" }}>
                      <td style={{ padding: "6px 8px", fontFamily: "var(--font-mono)" }}>{statementFrom}</td>
                      <td style={{ padding: "6px 8px" }}>—</td>
                      <td style={{ padding: "6px 8px" }}>{t("cus.openingBalance")}</td>
                      <td style={{ padding: "6px 8px", textAlign: "right" }}>—</td>
                      <td style={{ padding: "6px 8px", textAlign: "right" }}>—</td>
                      <td style={{ padding: "6px 8px", textAlign: "right", fontFamily: "var(--font-mono)", fontWeight: 700 }}>
                        {formatTable(openingBalance)}
                      </td>
                    </tr>
                    {periodRows.map((row, idx) => (
                      <tr key={`${row.ref}-${idx}`} style={{ borderBottom: "var(--border-thin) solid var(--rule)" }}>
                        <td style={{ padding: "6px 8px", fontFamily: "var(--font-mono)" }}>{row.date}</td>
                        <td style={{ padding: "6px 8px", fontFamily: "var(--font-mono)" }}>{row.ref}</td>
                        <td style={{ padding: "6px 8px" }}>{row.kind}</td>
                        <td style={{ padding: "6px 8px", textAlign: "right", fontFamily: "var(--font-mono)" }}>
                          {row.debit > 0 ? formatTable(row.debit) : "—"}
                        </td>
                        <td style={{ padding: "6px 8px", textAlign: "right", fontFamily: "var(--font-mono)", color: "var(--green)" }}>
                          {row.credit > 0 ? formatTable(row.credit) : "—"}
                        </td>
                        <td style={{ padding: "6px 8px", textAlign: "right", fontFamily: "var(--font-mono)", fontWeight: 600 }}>
                          {formatTable(row.balance)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                <div className="print-avoid-break" style={{ display: "flex", justifyContent: "flex-end", fontFamily: "var(--font-mono)", fontWeight: 700, fontSize: "var(--text-base)" }}>
                  {t("cus.closingBalance")} {formatCard(running)}
                </div>
              </div>
            </div>
          );
        })()}
      </PageFrame>
    </>
  );
}
