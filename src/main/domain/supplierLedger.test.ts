import { describe, expect, it } from "vitest";
import {
  buildSupplierFifoLedger,
  sliceSupplierStatementPeriod,
} from "@shared/supplierLedger";
import type { InvoiceDto, SupplierPaymentDto } from "@shared/ipc/suppliers";

function makeInvoice(
  id: number,
  invoiceNo: string,
  invoiceDate: string,
  total: number,
  paidAmount: number,
): InvoiceDto {
  return {
    id,
    supplierId: 1,
    supplierName: "Koshi Wholesale",
    invoiceNo,
    invoiceDate,
    total,
    paidAmount,
    status: paidAmount >= total ? "PAID" : "DUE",
    items: [
      {
        productId: id,
        productName: `Product ${id}`,
        quantity: 10,
        unitCost: Math.floor(total / 10),
      },
    ],
  };
}

describe("domain/supplierLedger", () => {
  it("SUP-5: builds FIFO ledger reconciling paidAtInvoice, explicit payment allocations, and outstanding balance", () => {
    const invoices: InvoiceDto[] = [
      makeInvoice(1, "INV-A", "2026-10-01", 3000000, 3000000), // 1M paid at entry + 2M via PAY-1
      makeInvoice(2, "INV-B", "2026-10-10", 2000000, 1200000), // 500k via PAY-1 + 700k via PAY-2 -> PARTIAL (800k due)
      makeInvoice(3, "INV-C", "2026-10-18", 1500000, 0),       // DUE (1.5M due)
    ];

    const payments: SupplierPaymentDto[] = [
      {
        id: 1,
        supplierId: 1,
        amount: 2500000,
        paidAt: "2026-10-12 14:30",
        allocations: [
          { invoiceId: 1, invoiceNo: "INV-A", amount: 2000000 },
          { invoiceId: 2, invoiceNo: "INV-B", amount: 500000 },
        ],
      },
      {
        id: 2,
        supplierId: 1,
        amount: 700000,
        paidAt: "2026-10-15 10:00",
        allocations: [{ invoiceId: 2, invoiceNo: "INV-B", amount: 700000 }],
      },
    ];

    const ledger = buildSupplierFifoLedger(invoices, payments, "2026-10-20");

    expect(ledger.totalBilled).toBe(6500000);
    expect(ledger.totalPaid).toBe(4200000);
    expect(ledger.outstandingDue).toBe(2300000);

    expect(ledger.invoiceSummaries[0]).toMatchObject({
      invoiceNo: "INV-A",
      paidAtInvoice: 1000000,
      paidViaPayments: 2000000,
      remainingDue: 0,
      status: "PAID",
      ageDays: 0,
    });
    expect(ledger.invoiceSummaries[1]).toMatchObject({
      invoiceNo: "INV-B",
      paidAtInvoice: 0,
      paidViaPayments: 1200000,
      remainingDue: 800000,
      status: "PARTIAL",
      ageDays: 10,
    });
    expect(ledger.invoiceSummaries[2]).toMatchObject({
      invoiceNo: "INV-C",
      remainingDue: 1500000,
      status: "DUE",
      ageDays: 2,
    });

    // Returned newest first for detail view
    expect(ledger.paymentsWithFifo.map((p) => p.id)).toEqual([2, 1]);

    // Full statement running balance equals exact supplier due
    const fullPeriod = sliceSupplierStatementPeriod(ledger.entries, "2026-10-01", "2026-10-20");
    expect(fullPeriod.openingBalance).toBe(0);
    expect(fullPeriod.periodDebits).toBe(6500000);
    expect(fullPeriod.periodCredits).toBe(4200000);
    expect(fullPeriod.closingBalance).toBe(2300000);

    // Date-range slice carries accurate opening balance from earlier period
    const sliced = sliceSupplierStatementPeriod(ledger.entries, "2026-10-12", "2026-10-20");
    // Before 2026-10-12: INV-A (+3M), INV-A paidAtInvoice (-1M), INV-B (+2M) = 4,000,000
    expect(sliced.openingBalance).toBe(4000000);
    expect(sliced.periodDebits).toBe(1500000);
    expect(sliced.periodCredits).toBe(3200000);
    expect(sliced.closingBalance).toBe(2300000);
  });

  it("SUP-4: reconstructs FIFO allocations deterministically for legacy payments without stored allocation rows", () => {
    const invoices: InvoiceDto[] = [
      makeInvoice(10, "OLD-1", "2026-09-01", 1000000, 1000000),
      makeInvoice(11, "OLD-2", "2026-09-10", 2000000, 500000),
    ];
    const legacyPayments: SupplierPaymentDto[] = [
      {
        id: 99,
        supplierId: 1,
        amount: 1500000,
        paidAt: "2026-09-15 11:00",
        allocations: [],
      },
    ];

    const ledger = buildSupplierFifoLedger(invoices, legacyPayments, "2026-09-20");
    expect(ledger.paymentsWithFifo[0]?.allocations).toEqual([
      { invoiceId: 10, invoiceNo: "OLD-1", amount: 1000000 },
      { invoiceId: 11, invoiceNo: "OLD-2", amount: 500000 },
    ]);
    expect(ledger.outstandingDue).toBe(1500000);
  });
});
