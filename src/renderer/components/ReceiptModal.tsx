import React, { useEffect, useState } from "react";
import type { SaleBillDto, SaleReturnDto } from "@shared/ipc/sales";
import type { ShopSettingsDto } from "@shared/ipc/settings";
import { formatTable } from "../../main/domain/money";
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
  const [mode, setMode] = useState<PrintBillMode>(initialMode);

  useEffect(() => {
    setMode(initialMode);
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
  const taxableAmount = activeBill ? Math.max(0, activeBill.subtotal - activeBill.discount) : 0;
  const totalUnits = creditNote
    ? creditNote.items.reduce((acc, item) => acc + item.quantity, 0)
    : (activeBill?.items.reduce((acc, item) => acc + item.quantity, 0) ?? 0);

  const handlePrint = () => {
    const docId = creditNote ? creditNote.returnNo : activeBill!.billNo;
    const bodyClass = isInvoice ? "printing-invoice" : "printing-receipt";
    const prevTitle = document.title;
    document.title = creditNote
      ? `CreditNote-${docId}`
      : isInvoice
        ? `Invoice-${docId}`
        : `Receipt-${docId}`;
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
                  PAN / VAT No.: <strong>{settings.panVatNo}</strong>
                </div>
              )}
            </div>
            <div style={{ textAlign: "right", display: "flex", flexDirection: "column", alignItems: "flex-end", gap: "var(--space-2)" }}>
              <div style={{ fontFamily: "var(--font-display)", fontSize: "var(--text-xl)", fontWeight: 700 }}>
                CREDIT NOTE / RETURN
              </div>
              <div style={{ fontSize: "var(--text-xs)", fontFamily: "var(--font-mono)" }}>
                <div>Return No.: <strong>{creditNote.returnNo}</strong></div>
                <div>Original Bill: <strong>{creditNote.billNo}</strong></div>
                <div>Returned At: <strong>{creditNote.returnedAt}</strong></div>
              </div>
              <Stamp kind="neutral">{creditNote.refundMethod.replace("_", " ")}</Stamp>
            </div>
          </div>

          <div style={{ fontSize: "var(--text-sm)" }}>
            <strong>Total Units Returned:</strong> {totalUnits}
            {creditNote.reason && (
              <div style={{ color: "var(--ink-soft)", marginTop: "4px" }}>
                Reason: {creditNote.reason}
              </div>
            )}
          </div>

          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "var(--text-sm)", border: "var(--border-thin) solid var(--ink)" }}>
            <thead>
              <tr style={{ background: "var(--paper)", borderBottom: "var(--border-thin) solid var(--ink)" }}>
                <th style={{ textAlign: "left", padding: "var(--space-2) var(--space-3)" }}>Item</th>
                <th style={{ textAlign: "right", padding: "var(--space-2) var(--space-3)" }}>Qty</th>
                <th style={{ textAlign: "right", padding: "var(--space-2) var(--space-3)" }}>Rate (Rs.)</th>
                <th style={{ textAlign: "right", padding: "var(--space-2) var(--space-3)" }}>Refund (Rs.)</th>
              </tr>
            </thead>
            <tbody>
              {creditNote.items.map((it, idx) => (
                <tr key={`${it.productId}-${idx}`} style={{ borderBottom: "var(--border-thin) solid var(--rule)" }}>
                  <td style={{ padding: "var(--space-2) var(--space-3)" }}>{it.productName}</td>
                  <td style={{ textAlign: "right", fontFamily: "var(--font-mono)", padding: "var(--space-2) var(--space-3)" }}>{it.quantity}</td>
                  <td style={{ textAlign: "right", fontFamily: "var(--font-mono)", padding: "var(--space-2) var(--space-3)" }}>{formatTable(it.unitPrice)}</td>
                  <td style={{ textAlign: "right", fontFamily: "var(--font-mono)", fontWeight: 600, padding: "var(--space-2) var(--space-3)" }}>{formatTable(it.lineTotal)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div style={{ display: "flex", justifyContent: "flex-end" }}>
            <div style={{ border: "var(--border-thin) solid var(--ink)", background: "var(--paper)", padding: "var(--space-3) var(--space-5)", fontFamily: "var(--font-mono)", fontWeight: 700, fontSize: "var(--text-lg)" }}>
              TOTAL REFUND: Rs. {formatTable(creditNote.totalRefund)}
            </div>
          </div>

          <div className="no-print" style={{ display: "flex", justifyContent: "flex-end", gap: "var(--space-2)" }}>
            <Button type="button" variant="secondary" onClick={onClose}>
              Close
            </Button>
            <Button type="button" variant="primary" onClick={handlePrint}>
              Print / Save PDF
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
              PDF Invoice (A4)
            </Button>
            <Button
              type="button"
              variant={!isInvoice ? "primary" : "secondary"}
              onClick={() => setMode("receipt")}
              style={{ minHeight: "32px", padding: "0 var(--space-3)", fontSize: "var(--text-xs)" }}
            >
              Thermal Receipt (80mm)
            </Button>
          </div>
          <span style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
            {isDraft ? "Unsaved current transaction preview" : "Saved transaction"}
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
                    Tel: {settings.phone}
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
                    PAN / VAT No.: <strong>{settings.panVatNo}</strong>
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
                  {isDraft ? "PROFORMA INVOICE" : "TAX INVOICE"}
                </div>
                <div style={{ fontSize: "var(--text-xs)", fontFamily: "var(--font-mono)" }}>
                  <div>
                    Invoice No.: <strong>{bill.billNo}</strong>
                  </div>
                  <div>
                    Date &amp; Time: <strong>{bill.soldAt}</strong>
                  </div>
                </div>
                <Stamp kind={isDraft ? "neutral" : bill.paymentMethod === "CREDIT" ? "due" : "paid"}>
                  {isDraft ? "CURRENT TXN" : bill.paymentMethod === "CREDIT" ? "DUE" : "PAID"}
                </Stamp>
              </div>
            </div>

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
                  Bill To
                </div>
                <div style={{ fontWeight: 700 }}>{bill.customerName ?? "Walk-in Customer"}</div>
                <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)", marginTop: "2px" }}>
                  Counter sale · {bill.items.length} line item(s), {totalUnits} total unit(s)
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
                  <span style={{ color: "var(--ink-soft)" }}>PAYMENT:</span>
                  <strong>{bill.paymentMethod}</strong>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span style={{ color: "var(--ink-soft)" }}>TAX APPLIED:</span>
                  <strong>{bill.taxAmount > 0 ? `VAT ${bill.taxRate}%` : "No VAT"}</strong>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span style={{ color: "var(--ink-soft)" }}>CURRENCY:</span>
                  <strong>NPR (Rs.)</strong>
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
                    Item Description
                  </th>
                  <th
                    style={{
                      textAlign: "right",
                      padding: "var(--space-2) var(--space-3)",
                      fontSize: "var(--text-xs)",
                      textTransform: "uppercase",
                    }}
                  >
                    Qty
                  </th>
                  <th
                    style={{
                      textAlign: "right",
                      padding: "var(--space-2) var(--space-3)",
                      fontSize: "var(--text-xs)",
                      textTransform: "uppercase",
                    }}
                  >
                    Unit Rate (Rs.)
                  </th>
                  <th
                    style={{
                      textAlign: "right",
                      padding: "var(--space-2) var(--space-3)",
                      fontSize: "var(--text-xs)",
                      textTransform: "uppercase",
                    }}
                  >
                    Amount (Rs.)
                  </th>
                </tr>
              </thead>
              <tbody>
                {bill.items.map((it, idx) => (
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
                      {it.quantity}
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
                  Terms &amp; Notes
                </div>
                <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                  {settings.receiptFooter || "Thank you for your business."}
                </div>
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
                  <span>Subtotal</span>
                  <span>{formatTable(bill.subtotal)}</span>
                </div>
                {bill.discount > 0 && (
                  <div style={{ display: "flex", justifyContent: "space-between", color: "var(--green)" }}>
                    <span>Discount</span>
                    <span>-{formatTable(bill.discount)}</span>
                  </div>
                )}
                {bill.taxAmount > 0 && (
                  <>
                    <div style={{ display: "flex", justifyContent: "space-between" }}>
                      <span>Taxable Amount</span>
                      <span>{formatTable(taxableAmount)}</span>
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between" }}>
                      <span>VAT ({bill.taxRate}%)</span>
                      <span>{formatTable(bill.taxAmount)}</span>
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
                  <span>GRAND TOTAL</span>
                  <span>Rs. {formatTable(bill.total)}</span>
                </div>
              </div>
            </div>

            {/* Signatory Lines */}
            <div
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
                Customer Signature
              </div>
              <div
                style={{
                  borderTop: "var(--border-thin) solid var(--ink)",
                  paddingTop: "6px",
                  textAlign: "right",
                }}
              >
                Authorized Signatory ({settings.shopName})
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
                  Tel: {settings.phone}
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
                  PAN/VAT: {settings.panVatNo}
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
                  <strong>Bill:</strong> {bill.billNo}
                </div>
                <div>
                  <strong>Date:</strong> {bill.soldAt}
                </div>
                <div>
                  <strong>Customer:</strong> {bill.customerName ?? "Walk-in"}
                </div>
                <div>
                  <strong>Pay:</strong> {bill.paymentMethod}
                </div>
              </div>
              <Stamp kind={isDraft ? "neutral" : bill.paymentMethod === "CREDIT" ? "due" : "paid"}>
                {isDraft ? "DRAFT" : bill.paymentMethod === "CREDIT" ? "DUE" : "PAID"}
              </Stamp>
            </div>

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
                  <th style={{ textAlign: "left", padding: "6px 0" }}>Item</th>
                  <th style={{ textAlign: "right", padding: "6px 4px" }}>Qty</th>
                  <th style={{ textAlign: "right", padding: "6px 4px" }}>Rate</th>
                  <th style={{ textAlign: "right", padding: "6px 0" }}>Amt</th>
                </tr>
              </thead>
              <tbody>
                {bill.items.map((it, idx) => (
                  <tr key={`${it.productId}-${idx}`} style={{ borderBottom: "1px dotted var(--rule)" }}>
                    <td style={{ padding: "5px 4px 5px 0" }}>{it.productName}</td>
                    <td style={{ textAlign: "right", fontFamily: "var(--font-mono)", padding: "5px 4px" }}>
                      {it.quantity}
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
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "4px",
                fontSize: "var(--text-sm)",
                fontFamily: "var(--font-mono)",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span>Subtotal</span>
                <span>{formatTable(bill.subtotal)}</span>
              </div>
              {bill.discount > 0 && (
                <div style={{ display: "flex", justifyContent: "space-between", color: "var(--green)" }}>
                  <span>Discount</span>
                  <span>-{formatTable(bill.discount)}</span>
                </div>
              )}
              {bill.taxAmount > 0 && (
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>VAT ({bill.taxRate}%)</span>
                  <span>{formatTable(bill.taxAmount)}</span>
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
                <span>TOTAL (Rs.)</span>
                <span>{formatTable(bill.total)}</span>
              </div>
            </div>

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
            Close
          </Button>
          <Button type="button" variant="primary" onClick={handlePrint}>
            {isInvoice ? "Print / Save PDF" : "Print receipt"}
          </Button>
        </div>
      </div>
    </div>
  );
}
