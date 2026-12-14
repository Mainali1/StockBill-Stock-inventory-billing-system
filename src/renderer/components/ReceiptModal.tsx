import React, { useEffect, useState } from "react";
import type { SaleBillDto, SaleReturnDto } from "@shared/ipc/sales";
import type { ShopSettingsDto } from "@shared/ipc/settings";
import { formatQty, roundQty } from "@shared/units";
import { getCurrencySymbol, getNumberLocale, getTaxIdLabel, getTaxLabel, formatTable } from "../money";
import { useTranslation } from "../i18n";
import { saveElementAsPdf } from "../printPdf";
import { Button } from "./Controls";
import { Stamp } from "./Stamp";

export type PrintBillMode = "receipt" | "invoice";

interface ReceiptModalProps {
  bill: SaleBillDto | null;
  creditNote?: SaleReturnDto | null;
  settings: ShopSettingsDto;
  initialMode?: PrintBillMode;
  isDraft?: boolean;
  onClose: () => void;
}

export function ReceiptModal({
  bill,
  creditNote = null,
  settings,
  initialMode = "receipt",
  isDraft = false,
  onClose,
}: ReceiptModalProps): React.JSX.Element | null {
  const { t } = useTranslation();
  const [mode, setMode] = useState<PrintBillMode>(initialMode);
  const [savingPdf, setSavingPdf] = useState(false);
  const [pdfNotice, setPdfNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    setMode(initialMode);
    setPdfNotice(null);
  }, [bill, creditNote, initialMode]);

  useEffect(() => {
    if (!bill && !creditNote) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [bill, creditNote, onClose]);

  if (!bill && !creditNote) return null;

  const isCreditNote = Boolean(creditNote);
  const isInvoice = mode === "invoice" || isCreditNote;
  const activeBill = bill;
  const currency = settings.currencySymbol?.trim() || getCurrencySymbol();
  const numberLocale = settings.numberLocale ?? getNumberLocale();
  const taxLabel = settings.taxLabel?.trim() || getTaxLabel();
  const taxIdLabel = settings.taxIdLabel?.trim() || getTaxIdLabel();
  const taxableAmount = activeBill ? Math.max(0, activeBill.subtotal - activeBill.discount) : 0;
  const totalUnits = roundQty(
    creditNote
      ? creditNote.items.reduce((acc, item) => acc + item.quantity, 0)
      : (activeBill?.items.reduce((acc, item) => acc + item.quantity, 0) ?? 0),
  );
  const isVoided = Boolean(activeBill?.voidedAt);
  const showBillPaymentQr = Boolean(
    activeBill &&
      !isVoided &&
      settings.paymentQrDataUrl &&
      (activeBill.paymentMethod === "QR" ||
        activeBill.paymentMethod === "CREDIT" ||
        isDraft ||
        (activeBill.paymentMethod === "SPLIT" && (activeBill.qrAmount ?? 0) > 0)),
  );

  const buildDocumentMeta = () => {
    const docId = creditNote ? creditNote.returnNo : activeBill!.billNo;
    const bodyClass = isInvoice ? "printing-invoice" : "printing-receipt";
    const documentTitle = creditNote
      ? `CreditNote-${docId}`
      : isInvoice
        ? `Invoice-${docId}`
        : `Receipt-${docId}`;
    return { bodyClass, documentTitle, defaultFilename: `${documentTitle}.pdf` };
  };

  const handlePrint = () => {
    const { bodyClass, documentTitle } = buildDocumentMeta();
    const prevTitle = document.title;
    document.title = documentTitle;
    document.body.classList.add(bodyClass);

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      document.body.classList.remove(bodyClass);
      document.title = prevTitle;
      window.removeEventListener("afterprint", cleanup);
    };

    window.addEventListener("afterprint", cleanup);
    window.print();
    setTimeout(cleanup, 400);
  };

  const handleSavePdf = async () => {
    if (savingPdf) return;
    setSavingPdf(true);
    setPdfNotice(null);
    const { bodyClass, documentTitle, defaultFilename } = buildDocumentMeta();
    try {
      const res = await saveElementAsPdf({
        bodyClass,
        documentTitle,
        defaultFilename,
        pageSize: "A4",
      });
      if (!res.canceled && res.filePath) {
        setPdfNotice({ tone: "ok", text: t("pdf.savedToast", { path: res.filePath }) });
      }
    } catch (err) {
      setPdfNotice({
        tone: "err",
        text: err instanceof Error ? err.message : t("pdf.exportFailed"),
      });
    } finally {
      setSavingPdf(false);
    }
  };

  if (creditNote) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="receipt-modal-title"
        className="receipt-modal-backdrop"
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
        onClick={onClose}
      >
        <div
          className="receipt-paper receipt-paper--invoice"
          onClick={(e) => e.stopPropagation()}
          style={{
            width: "760px",
            maxWidth: "96vw",
            maxHeight: "92vh",
            overflowY: "auto",
            background: "var(--paper-hi)",
            border: "var(--border-thick) solid var(--ink)",
            boxShadow: "var(--shadow-frame)",
            padding: "var(--space-8)",
            display: "flex",
            flexDirection: "column",
            gap: "var(--space-5)",
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "flex-start",
              gap: "var(--space-4)",
              paddingBottom: "var(--space-4)",
              borderBottom: "var(--border-thick) solid var(--ink)",
              flexWrap: "wrap",
            }}
          >
            <div>
              <h3
                id="receipt-modal-title"
                style={{
                  margin: 0,
                  fontFamily: "var(--font-display)",
                  fontSize: "var(--text-2xl)",
                  fontWeight: 700,
                }}
              >
                {settings.shopName}
              </h3>
              {settings.address && (
                <div style={{ fontSize: "var(--text-sm)", color: "var(--ink-soft)" }}>
                  {settings.address}
                </div>
              )}
              {settings.panVatNo && (
                <div style={{ fontSize: "var(--text-xs)", fontFamily: "var(--font-mono)" }}>
                  {t("receipt.panVatColon", { taxIdLabel })} <strong>{settings.panVatNo}</strong>
                </div>
              )}
            </div>
            <div style={{ textAlign: "right", display: "flex", flexDirection: "column", alignItems: "flex-end", gap: "var(--space-2)" }}>
              <div style={{ fontFamily: "var(--font-display)", fontSize: "var(--text-xl)", fontWeight: 700 }}>
                {t("receipt.creditNoteBanner")}
              </div>
              <div style={{ fontSize: "var(--text-xs)", fontFamily: "var(--font-mono)" }}>
                <div>{t("receipt.returnNo")} <strong>{creditNote.returnNo}</strong></div>
                <div>{t("receipt.originalBill")} <strong>{creditNote.billNo}</strong></div>
                <div>{t("receipt.returnedAt")} <strong>{creditNote.returnedAt}</strong></div>
              </div>
              <Stamp kind="neutral">{creditNote.refundMethod.replace("_", " ")}</Stamp>
            </div>
          </div>

          <div style={{ fontSize: "var(--text-sm)" }}>
            <strong>{t("receipt.totalUnitsReturned")}</strong> {formatQty(totalUnits)}
            {creditNote.reason && (
              <div style={{ color: "var(--ink-soft)", marginTop: "4px" }}>
                {t("receipt.reasonLabel")} {creditNote.reason}
              </div>
            )}
          </div>

          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "var(--text-sm)", border: "var(--border-thin) solid var(--ink)" }}>
            <thead>
              <tr style={{ background: "var(--paper)", borderBottom: "var(--border-thin) solid var(--ink)" }}>
                <th style={{ textAlign: "left", padding: "var(--space-2) var(--space-3)" }}>{t("receipt.item")}</th>
                <th style={{ textAlign: "right", padding: "var(--space-2) var(--space-3)" }}>{t("receipt.qty")}</th>
                <th style={{ textAlign: "right", padding: "var(--space-2) var(--space-3)" }}>{t("receipt.rateRs", { currency })}</th>
                <th style={{ textAlign: "right", padding: "var(--space-2) var(--space-3)" }}>{t("receipt.refundRs", { currency })}</th>
              </tr>
            </thead>
            <tbody>
              {creditNote.items.map((it, idx) => (
                <tr key={`${it.productId}-${idx}`} style={{ borderBottom: "var(--border-thin) solid var(--rule)" }}>
                  <td style={{ padding: "var(--space-2) var(--space-3)" }}>{it.productName}</td>
                  <td style={{ textAlign: "right", fontFamily: "var(--font-mono)", padding: "var(--space-2) var(--space-3)" }}>
                    {formatQty(it.quantity)}
                  </td>
                  <td style={{ textAlign: "right", fontFamily: "var(--font-mono)", padding: "var(--space-2) var(--space-3)" }}>
                    {formatTable(it.unitPrice)}
                  </td>
                  <td style={{ textAlign: "right", fontFamily: "var(--font-mono)", fontWeight: 600, padding: "var(--space-2) var(--space-3)" }}>
                    {formatTable(it.lineTotal)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="print-avoid-break" style={{ display: "flex", justifyContent: "flex-end" }}>
            <div style={{ border: "var(--border-thin) solid var(--ink)", background: "var(--paper)", padding: "var(--space-3) var(--space-5)", fontFamily: "var(--font-mono)", fontWeight: 700, fontSize: "var(--text-lg)" }}>
              {t("receipt.totalRefundBanner", { amount: formatTable(creditNote.totalRefund), currency })}
            </div>
          </div>

          {pdfNotice && (
            <div
              className="no-print"
              role={pdfNotice.tone === "err" ? "alert" : "status"}
              style={{
                fontSize: "var(--text-xs)",
                fontFamily: "var(--font-mono)",
                color: pdfNotice.tone === "err" ? "var(--red)" : "var(--green)",
                border: `var(--border-thin) solid ${pdfNotice.tone === "err" ? "var(--red)" : "var(--green)"}`,
                background: "var(--paper)",
                padding: "var(--space-2) var(--space-3)",
              }}
            >
              {pdfNotice.text}
            </div>
          )}

          <div className="no-print" style={{ display: "flex", justifyContent: "flex-end", gap: "var(--space-2)" }}>
            <Button type="button" variant="secondary" onClick={onClose}>
              {t("common.close")}
            </Button>
            <Button type="button" variant="secondary" disabled={savingPdf} onClick={() => void handleSavePdf()}>
              {savingPdf ? t("pdf.saving") : t("pdf.saveBtn")}
            </Button>
            <Button type="button" variant="primary" onClick={handlePrint}>
              {t("receipt.printSavePdf")}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (!activeBill) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="receipt-modal-title"
      className="receipt-modal-backdrop"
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
      onClick={onClose}
    >
      <div
        className={isInvoice ? "receipt-paper receipt-paper--invoice" : "receipt-paper"}
        onClick={(e) => e.stopPropagation()}
        style={{
          width: isInvoice ? "760px" : "380px",
          maxWidth: "96vw",
          maxHeight: "92vh",
          overflowY: "auto",
          background: "var(--paper-hi)",
          border: "var(--border-thick) solid var(--ink)",
          boxShadow: "var(--shadow-frame)",
          padding: isInvoice ? "var(--space-8)" : "var(--space-6)",
          display: "flex",
          flexDirection: "column",
          gap: isInvoice ? "var(--space-5)" : "var(--space-4)",
        }}
      >
        {/* Top Layout Switcher (hidden on print) */}
        <div
          className="no-print"
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "var(--space-3)",
            paddingBottom: "var(--space-3)",
            borderBottom: "var(--border-thin) solid var(--rule)",
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", gap: "var(--space-2)" }}>
            <Button
              type="button"
              variant={isInvoice ? "primary" : "secondary"}
              onClick={() => setMode("invoice")}
              style={{ minHeight: "32px", padding: "0 var(--space-3)", fontSize: "var(--text-xs)" }}
            >
              {t("receipt.pdfInvoiceTab")}
            </Button>
            <Button
              type="button"
              variant={!isInvoice ? "primary" : "secondary"}
              onClick={() => setMode("receipt")}
              style={{ minHeight: "32px", padding: "0 var(--space-3)", fontSize: "var(--text-xs)" }}
            >
              {t("receipt.thermalReceiptTab")}
            </Button>
          </div>
          <span style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
            {isDraft ? t("receipt.unsavedPreview") : t("receipt.savedTxn")}
          </span>
        </div>

        {isInvoice ? (
          <>
            {/* Professional A4 Invoice Letterhead */}
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "flex-start",
                gap: "var(--space-4)",
                paddingBottom: "var(--space-4)",
                borderBottom: "var(--border-thick) solid var(--ink)",
                flexWrap: "wrap",
              }}
            >
              <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                <h3
                  id="receipt-modal-title"
                  style={{
                    margin: 0,
                    fontFamily: "var(--font-display)",
                    fontSize: "var(--text-2xl)",
                    fontWeight: 700,
                    lineHeight: 1.1,
                  }}
                >
                  {settings.shopName}
                </h3>
                {settings.address && (
                  <div style={{ fontSize: "var(--text-sm)", color: "var(--ink-soft)" }}>
                    {settings.address}
                  </div>
                )}
                {settings.phone && (
                  <div style={{ fontSize: "var(--text-sm)", color: "var(--ink-soft)" }}>
                    {t("receipt.telPrefix")} {settings.phone}
                  </div>
                )}
                {settings.panVatNo && (
                  <div
                    style={{
                      fontSize: "var(--text-xs)",
                      fontFamily: "var(--font-mono)",
                      color: "var(--ink)",
                      marginTop: "2px",
                    }}
                  >
                    {t("receipt.panVatColon", { taxIdLabel })} <strong>{settings.panVatNo}</strong>
                  </div>
                )}
              </div>

              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "flex-end",
                  gap: "var(--space-2)",
                  textAlign: "right",
                }}
              >
                <div
                  style={{
                    fontFamily: "var(--font-display)",
                    fontSize: "var(--text-xl)",
                    fontWeight: 700,
                    letterSpacing: "0.06em",
                    textTransform: "uppercase",
                  }}
                >
                  {isDraft ? t("receipt.proformaInvoice") : t("receipt.taxInvoice")}
                </div>
                <div style={{ fontSize: "var(--text-xs)", fontFamily: "var(--font-mono)" }}>
                  <div>
                    {t("receipt.invoiceNoColon")} <strong>{activeBill.billNo}</strong>
                  </div>
                  <div>
                    {t("receipt.dateTimeColon")} <strong>{activeBill.soldAt}</strong>
                  </div>
                </div>
                <Stamp
                  kind={
                    isVoided
                      ? "due"
                      : isDraft
                        ? "neutral"
                        : activeBill.paymentMethod === "CREDIT"
                          ? "due"
                          : "paid"
                  }
                >
                  {isVoided
                    ? t("receipt.stampVoided")
                    : isDraft
                      ? t("receipt.stampCurrentTxn")
                      : activeBill.paymentMethod === "CREDIT"
                        ? t("receipt.stampDue")
                        : t("receipt.stampPaid")}
                </Stamp>
              </div>
            </div>

            {isVoided && (
              <div
                role="status"
                style={{
                  border: "var(--border-thin) solid var(--red)",
                  background: "var(--paper)",
                  color: "var(--red)",
                  padding: "var(--space-2) var(--space-3)",
                  fontSize: "var(--text-xs)",
                  fontWeight: 700,
                }}
              >
                {t("sales.voidedInfo", {
                  at: activeBill.voidedAt ?? "",
                  by: activeBill.voidedBy ?? "owner",
                  reason: activeBill.voidReason ?? "",
                })}
              </div>
            )}

            {/* Bill To & Transaction Summary Grid */}
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1.4fr 1fr",
                gap: "var(--space-4)",
                padding: "var(--space-3) var(--space-4)",
                border: "var(--border-thin) solid var(--ink)",
                background: "var(--paper)",
                fontSize: "var(--text-sm)",
              }}
            >
              <div>
                <div
                  style={{
                    fontSize: "var(--text-xs)",
                    textTransform: "uppercase",
                    letterSpacing: "0.06em",
                    color: "var(--ink-soft)",
                    fontWeight: 600,
                    marginBottom: "4px",
                  }}
                >
                  {t("receipt.billTo")}
                </div>
                <div style={{ fontWeight: 700 }}>
                  {activeBill.customerName ?? t("receipt.walkInCustomer")}
                </div>
                <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)", marginTop: "2px" }}>
                  {t("receipt.counterSummary", {
                    items: activeBill.items.length,
                    units: formatQty(totalUnits),
                  })}
                </div>
              </div>
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "4px",
                  fontSize: "var(--text-xs)",
                  fontFamily: "var(--font-mono)",
                  borderLeft: "var(--border-thin) solid var(--rule)",
                  paddingLeft: "var(--space-4)",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span style={{ color: "var(--ink-soft)" }}>{t("receipt.paymentMeta")}</span>
                  <strong>{activeBill.paymentMethod}</strong>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span style={{ color: "var(--ink-soft)" }}>{t("receipt.taxAppliedMeta")}</span>
                  <strong>
                    {activeBill.taxAmount > 0
                      ? t("receipt.vatPercent", { rate: activeBill.taxRate, taxLabel })
                      : t("receipt.noVat", { taxLabel })}
                  </strong>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span style={{ color: "var(--ink-soft)" }}>{t("receipt.currencyMeta")}</span>
                  <strong>{t("receipt.currencyValue", { currency, locale: numberLocale })}</strong>
                </div>
              </div>
            </div>

            {/* Itemized Table */}
            <table
              style={{
                width: "100%",
                borderCollapse: "collapse",
                fontSize: "var(--text-sm)",
                border: "var(--border-thin) solid var(--ink)",
              }}
            >
              <thead>
                <tr
                  style={{
                    background: "var(--paper)",
                    borderBottom: "var(--border-thin) solid var(--ink)",
                  }}
                >
                  <th
                    style={{
                      textAlign: "left",
                      padding: "var(--space-2) var(--space-3)",
                      width: "44px",
                      fontSize: "var(--text-xs)",
                      textTransform: "uppercase",
                    }}
                  >
                    #
                  </th>
                  <th
                    style={{
                      textAlign: "left",
                      padding: "var(--space-2) var(--space-3)",
                      fontSize: "var(--text-xs)",
                      textTransform: "uppercase",
                    }}
                  >
                    {t("receipt.colItemDesc")}
                  </th>
                  <th
                    style={{
                      textAlign: "right",
                      padding: "var(--space-2) var(--space-3)",
                      fontSize: "var(--text-xs)",
                      textTransform: "uppercase",
                    }}
                  >
                    {t("receipt.qty")}
                  </th>
                  <th
                    style={{
                      textAlign: "right",
                      padding: "var(--space-2) var(--space-3)",
                      fontSize: "var(--text-xs)",
                      textTransform: "uppercase",
                    }}
                  >
                    {t("receipt.colUnitRateRs", { currency })}
                  </th>
                  <th
                    style={{
                      textAlign: "right",
                      padding: "var(--space-2) var(--space-3)",
                      fontSize: "var(--text-xs)",
                      textTransform: "uppercase",
                    }}
                  >
                    {t("receipt.colAmountRs", { currency })}
                  </th>
                </tr>
              </thead>
              <tbody>
                {activeBill.items.map((it, idx) => (
                  <tr
                    key={`${it.productId}-${idx}`}
                    style={{ borderBottom: "var(--border-thin) solid var(--rule)" }}
                  >
                    <td
                      style={{
                        padding: "var(--space-2) var(--space-3)",
                        fontFamily: "var(--font-mono)",
                        color: "var(--ink-soft)",
                      }}
                    >
                      {idx + 1}
                    </td>
                    <td style={{ padding: "var(--space-2) var(--space-3)", fontWeight: 500 }}>
                      {it.productName}
                    </td>
                    <td
                      style={{
                        textAlign: "right",
                        fontFamily: "var(--font-mono)",
                        padding: "var(--space-2) var(--space-3)",
                      }}
                    >
                      {formatQty(it.quantity)}
                    </td>
                    <td
                      style={{
                        textAlign: "right",
                        fontFamily: "var(--font-mono)",
                        padding: "var(--space-2) var(--space-3)",
                      }}
                    >
                      {formatTable(it.unitPrice)}
                    </td>
                    <td
                      style={{
                        textAlign: "right",
                        fontFamily: "var(--font-mono)",
                        fontWeight: 600,
                        padding: "var(--space-2) var(--space-3)",
                      }}
                    >
                      {formatTable(it.lineTotal)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {/* Totals & Notes */}
            <div
              className="print-avoid-break"
              style={{
                display: "grid",
                gridTemplateColumns: "1.3fr 1fr",
                gap: "var(--space-6)",
                alignItems: "start",
              }}
            >
              <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
                <div
                  style={{
                    fontSize: "var(--text-xs)",
                    textTransform: "uppercase",
                    letterSpacing: "0.06em",
                    color: "var(--ink-soft)",
                    fontWeight: 600,
                  }}
                >
                  {t("receipt.termsNotes")}
                </div>
                <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                  {settings.receiptFooter || t("receipt.defaultFooter")}
                </div>
                {showBillPaymentQr && settings.paymentQrDataUrl && (
                  <div
                    className="print-avoid-break"
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "var(--space-3)",
                      marginTop: "var(--space-2)",
                      padding: "var(--space-2) var(--space-3)",
                      border: "var(--border-thin) solid var(--ink)",
                      background: "#fff",
                      alignSelf: "flex-start",
                    }}
                  >
                    <img
                      src={settings.paymentQrDataUrl}
                      alt={settings.paymentQrLabel || t("set.paymentQrAlt")}
                      style={{ width: "84px", height: "84px", objectFit: "contain" }}
                    />
                    <div style={{ fontSize: "var(--text-xs)", color: "#111" }}>
                      <div style={{ fontWeight: 700, textTransform: "uppercase" }}>
                        {t("receipt.scanToPay")}
                      </div>
                      {settings.paymentQrLabel && (
                        <div style={{ marginTop: "2px" }}>{settings.paymentQrLabel}</div>
                      )}
                      {activeBill.paymentMethod === "SPLIT" && (activeBill.qrAmount ?? 0) > 0 && (
                        <div style={{ marginTop: "2px", fontFamily: "var(--font-mono)" }}>
                          {t("receipt.qrDue", { amount: formatTable(activeBill.qrAmount ?? 0), currency })}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "6px",
                  padding: "var(--space-3) var(--space-4)",
                  border: "var(--border-thin) solid var(--ink)",
                  background: "var(--paper)",
                  fontSize: "var(--text-sm)",
                  fontFamily: "var(--font-mono)",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>{t("receipt.subtotal")}</span>
                  <span>{formatTable(activeBill.subtotal)}</span>
                </div>
                {activeBill.discount > 0 && (
                  <div style={{ display: "flex", justifyContent: "space-between", color: "var(--green)" }}>
                    <span>{t("receipt.discount")}</span>
                    <span>-{formatTable(activeBill.discount)}</span>
                  </div>
                )}
                {activeBill.taxAmount > 0 && (
                  <>
                    <div style={{ display: "flex", justifyContent: "space-between" }}>
                      <span>{t("receipt.taxableAmount")}</span>
                      <span>{formatTable(taxableAmount)}</span>
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between" }}>
                      <span>{t("receipt.vatLabel", { rate: activeBill.taxRate, taxLabel })}</span>
                      <span>{formatTable(activeBill.taxAmount)}</span>
                    </div>
                  </>
                )}
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    borderTop: "var(--border-thin) solid var(--ink)",
                    paddingTop: "8px",
                    marginTop: "4px",
                    fontSize: "var(--text-lg)",
                    fontWeight: 700,
                  }}
                >
                  <span>{t("receipt.grandTotal")}</span>
                  <span>{currency} {formatTable(activeBill.total)}</span>
                </div>
              </div>
            </div>

            {/* Signatory Lines */}
            <div
              className="print-avoid-break"
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: "var(--space-8)",
                marginTop: "var(--space-4)",
                paddingTop: "var(--space-6)",
                fontSize: "var(--text-xs)",
                color: "var(--ink-soft)",
              }}
            >
              <div style={{ borderTop: "var(--border-thin) solid var(--ink)", paddingTop: "6px" }}>
                {t("receipt.customerSignature")}
              </div>
              <div
                style={{
                  borderTop: "var(--border-thin) solid var(--ink)",
                  paddingTop: "6px",
                  textAlign: "right",
                }}
              >
                {t("receipt.authorizedSignatory", { shopName: settings.shopName })}
              </div>
            </div>
          </>
        ) : (
          <>
            {/* Shop Header (80mm Receipt) */}
            <div
              style={{
                textAlign: "center",
                borderBottom: "var(--border-thin) dashed var(--ink)",
                paddingBottom: "var(--space-3)",
              }}
            >
              <h3
                id="receipt-modal-title"
                style={{
                  margin: 0,
                  fontFamily: "var(--font-display)",
                  fontSize: "var(--text-xl)",
                  fontWeight: 700,
                }}
              >
                {settings.shopName}
              </h3>
              {settings.address && (
                <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>{settings.address}</div>
              )}
              {settings.phone && (
                <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                  {t("receipt.telPrefix")} {settings.phone}
                </div>
              )}
              {settings.panVatNo && (
                <div
                  style={{
                    fontSize: "var(--text-xs)",
                    fontFamily: "var(--font-mono)",
                    color: "var(--ink-soft)",
                    marginTop: "2px",
                  }}
                >
                  {t("receipt.panVatShort", { taxIdLabel })} {settings.panVatNo}
                </div>
              )}
            </div>

            {/* Bill Metadata */}
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "flex-start",
                fontSize: "var(--text-xs)",
                fontFamily: "var(--font-mono)",
              }}
            >
              <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
                <div>
                  <strong>{t("receipt.billColon")}</strong> {activeBill.billNo}
                </div>
                <div>
                  <strong>{t("receipt.dateColon")}</strong> {activeBill.soldAt}
                </div>
                <div>
                  <strong>{t("receipt.customerColon")}</strong>{" "}
                  {activeBill.customerName ?? t("sales.walkInShort")}
                </div>
                <div>
                  <strong>{t("receipt.payColon")}</strong> {activeBill.paymentMethod}
                </div>
              </div>
              <Stamp
                kind={
                  isVoided
                    ? "due"
                    : isDraft
                      ? "neutral"
                      : activeBill.paymentMethod === "CREDIT"
                        ? "due"
                        : "paid"
                }
              >
                {isVoided
                  ? t("receipt.stampVoided")
                  : isDraft
                    ? t("receipt.stampDraft")
                    : activeBill.paymentMethod === "CREDIT"
                      ? t("receipt.stampDue")
                      : t("receipt.stampPaid")}
              </Stamp>
            </div>

            {isVoided && (
              <div
                role="status"
                style={{
                  border: "var(--border-thin) solid var(--red)",
                  background: "var(--paper)",
                  color: "var(--red)",
                  padding: "var(--space-2)",
                  fontSize: "var(--text-xs)",
                  fontWeight: 700,
                }}
              >
                {t("sales.voidedInfo", {
                  at: activeBill.voidedAt ?? "",
                  by: activeBill.voidedBy ?? "owner",
                  reason: activeBill.voidReason ?? "",
                })}
              </div>
            )}

            {/* Items */}
            <table
              style={{
                width: "100%",
                borderCollapse: "collapse",
                fontSize: "var(--text-xs)",
                borderTop: "var(--border-thin) solid var(--ink)",
                borderBottom: "var(--border-thin) solid var(--ink)",
              }}
            >
              <thead>
                <tr style={{ borderBottom: "var(--border-thin) dashed var(--rule)" }}>
                  <th style={{ textAlign: "left", padding: "6px 0" }}>{t("receipt.item")}</th>
                  <th style={{ textAlign: "right", padding: "6px 4px" }}>{t("receipt.qty")}</th>
                  <th style={{ textAlign: "right", padding: "6px 4px" }}>{t("receipt.rateShort")}</th>
                  <th style={{ textAlign: "right", padding: "6px 0" }}>{t("receipt.amtShort")}</th>
                </tr>
              </thead>
              <tbody>
                {activeBill.items.map((it, idx) => (
                  <tr key={`${it.productId}-${idx}`} style={{ borderBottom: "1px dotted var(--rule)" }}>
                    <td style={{ padding: "5px 4px 5px 0" }}>{it.productName}</td>
                    <td style={{ textAlign: "right", fontFamily: "var(--font-mono)", padding: "5px 4px" }}>
                      {formatQty(it.quantity)}
                    </td>
                    <td style={{ textAlign: "right", fontFamily: "var(--font-mono)", padding: "5px 4px" }}>
                      {formatTable(it.unitPrice)}
                    </td>
                    <td style={{ textAlign: "right", fontFamily: "var(--font-mono)", padding: "5px 0" }}>
                      {formatTable(it.lineTotal)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {/* Totals */}
            <div
              className="print-avoid-break"
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "4px",
                fontSize: "var(--text-sm)",
                fontFamily: "var(--font-mono)",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span>{t("receipt.subtotal")}</span>
                <span>{formatTable(activeBill.subtotal)}</span>
              </div>
              {activeBill.discount > 0 && (
                <div style={{ display: "flex", justifyContent: "space-between", color: "var(--green)" }}>
                  <span>{t("receipt.discount")}</span>
                  <span>-{formatTable(activeBill.discount)}</span>
                </div>
              )}
              {activeBill.taxAmount > 0 && (
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>{t("receipt.vatLabel", { rate: activeBill.taxRate, taxLabel })}</span>
                  <span>{formatTable(activeBill.taxAmount)}</span>
                </div>
              )}
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  borderTop: "var(--border-thin) solid var(--ink)",
                  paddingTop: "6px",
                  marginTop: "2px",
                  fontSize: "var(--text-base)",
                  fontWeight: 700,
                }}
              >
                <span>{t("receipt.totalRs", { currency })}</span>
                <span>{formatTable(activeBill.total)}</span>
              </div>
            </div>

            {/* Payment QR on 80mm receipt */}
            {showBillPaymentQr && settings.paymentQrDataUrl && (
              <div
                className="print-avoid-break"
                style={{
                  textAlign: "center",
                  paddingTop: "var(--space-2)",
                  borderTop: "var(--border-thin) dashed var(--rule)",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  gap: "4px",
                }}
              >
                <div style={{ fontSize: "var(--text-xs)", fontWeight: 700, textTransform: "uppercase" }}>
                  {settings.paymentQrLabel || t("receipt.scanToPay")}
                </div>
                <img
                  src={settings.paymentQrDataUrl}
                  alt={settings.paymentQrLabel || t("set.paymentQrAlt")}
                  style={{
                    width: "112px",
                    height: "112px",
                    objectFit: "contain",
                    background: "#fff",
                    padding: "4px",
                    border: "1px solid #000",
                  }}
                />
              </div>
            )}

            {/* Footer */}
            {settings.receiptFooter && (
              <div
                style={{
                  textAlign: "center",
                  fontSize: "var(--text-xs)",
                  color: "var(--ink-soft)",
                  borderTop: "var(--border-thin) dashed var(--rule)",
                  paddingTop: "var(--space-2)",
                }}
              >
                {settings.receiptFooter}
              </div>
            )}
          </>
        )}

        {pdfNotice && (
          <div
            className="no-print"
            role={pdfNotice.tone === "err" ? "alert" : "status"}
            style={{
              fontSize: "var(--text-xs)",
              fontFamily: "var(--font-mono)",
              color: pdfNotice.tone === "err" ? "var(--red)" : "var(--green)",
              border: `var(--border-thin) solid ${pdfNotice.tone === "err" ? "var(--red)" : "var(--green)"}`,
              background: "var(--paper)",
              padding: "var(--space-2) var(--space-3)",
            }}
          >
            {pdfNotice.text}
          </div>
        )}

        <div
          className="no-print"
          style={{
            display: "flex",
            justifyContent: "flex-end",
            gap: "var(--space-2)",
            marginTop: "var(--space-2)",
          }}
        >
          <Button type="button" variant="secondary" onClick={onClose}>
            {t("common.close")}
          </Button>
          <Button type="button" variant="secondary" disabled={savingPdf} onClick={() => void handleSavePdf()}>
            {savingPdf ? t("pdf.saving") : t("pdf.saveBtn")}
          </Button>
          <Button type="button" variant="primary" onClick={handlePrint}>
            {isInvoice ? t("receipt.printSavePdf") : t("receipt.printReceipt")}
          </Button>
        </div>
      </div>
    </div>
  );
}
