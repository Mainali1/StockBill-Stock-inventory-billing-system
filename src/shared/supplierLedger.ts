import type {
  InvoiceDto,
  SupplierPaymentAllocationDto,
  SupplierPaymentDto,
} from "./ipc/suppliers";

export type SupplierFifoStatus = "PAID" | "PARTIAL" | "DUE";

export interface SupplierInvoiceFifoSummary {
  invoiceId: number;
  invoiceNo: string;
  invoiceDate: string;
  total: number;
  paidAtInvoice: number;
  paidViaPayments: number;
  paidAmount: number;
  remainingDue: number;
  status: SupplierFifoStatus;
  ageDays: number;
}

export interface SupplierPaymentWithFifo {
  id: number;
  supplierId: number;
  amount: number;
  paidAt: string;
  allocations: SupplierPaymentAllocationDto[];
}

export type SupplierLedgerEntryKind = "INVOICE" | "INVOICE_PAYMENT" | "PAYMENT";

export interface SupplierLedgerEntry {
  id: string;
  date: string;
  dateTime: string;
  ref: string;
  kind: SupplierLedgerEntryKind;
  itemCount?: number;
  allocations?: SupplierPaymentAllocationDto[];
  debit: number;
  credit: number;
  remainingDue?: number;
  fifoStatus?: SupplierFifoStatus;
}

export interface SupplierLedgerRow extends SupplierLedgerEntry {
  runningBalance: number;
}

export interface SupplierFifoLedgerResult {
  invoiceSummaries: SupplierInvoiceFifoSummary[];
  paymentsWithFifo: SupplierPaymentWithFifo[];
  entries: SupplierLedgerEntry[];
  totalBilled: number;
  totalPaid: number;
  outstandingDue: number;
}

export interface SupplierStatementPeriod {
  openingBalance: number;
  periodDebits: number;
  periodCredits: number;
  closingBalance: number;
  rows: SupplierLedgerRow[];
}

function getDaysBetween(fromDate: string, toDate: string): number {
  const start = new Date(`${fromDate.slice(0, 10)}T00:00:00Z`).getTime();
  const end = new Date(`${toDate.slice(0, 10)}T00:00:00Z`).getTime();
  if (Number.isNaN(start) || Number.isNaN(end)) return 0;
  return Math.max(0, Math.floor((end - start) / 86_400_000));
}

export function buildSupplierFifoLedger(
  invoices: readonly InvoiceDto[],
  payments: readonly SupplierPaymentDto[],
  todayDate?: string,
): SupplierFifoLedgerResult {
  const invoicesChrono = [...invoices].sort(
    (a, b) => a.invoiceDate.localeCompare(b.invoiceDate) || a.id - b.id,
  );
  const paymentsChrono = [...payments].sort(
    (a, b) => a.paidAt.localeCompare(b.paidAt) || a.id - b.id,
  );

  const invoicePaidViaPayments = new Map<number, number>();
  const resolvedAllocations = new Map<number, SupplierPaymentAllocationDto[]>();

  // 1. Honor explicitly persisted FIFO allocations first
  for (const pay of paymentsChrono) {
    if (Array.isArray(pay.allocations) && pay.allocations.length > 0) {
      const cleaned = pay.allocations
        .filter((a) => a.amount > 0)
        .map((a) => ({ ...a }));
      resolvedAllocations.set(pay.id, cleaned);
      for (const alloc of cleaned) {
        invoicePaidViaPayments.set(
          alloc.invoiceId,
          (invoicePaidViaPayments.get(alloc.invoiceId) ?? 0) + alloc.amount,
        );
      }
    }
  }

  // 2. Reconstruct FIFO allocations deterministically for legacy payments without stored rows
  const legacyPayments = paymentsChrono.filter((p) => !resolvedAllocations.has(p.id));
  if (legacyPayments.length > 0) {
    const remainingRoomByInvoice = new Map<number, number>();
    for (const inv of invoicesChrono) {
      const alreadyAllocated = invoicePaidViaPayments.get(inv.id) ?? 0;
      remainingRoomByInvoice.set(inv.id, Math.max(0, inv.paidAmount - alreadyAllocated));
    }

    for (const pay of legacyPayments) {
      let rem = pay.amount;
      const allocs: SupplierPaymentAllocationDto[] = [];
      const payDate = pay.paidAt.slice(0, 10);

      // Prefer invoices dated on or before the payment date in strict FIFO order
      for (const inv of invoicesChrono) {
        if (rem <= 0) break;
        if (inv.invoiceDate > payDate) continue;
        const room = remainingRoomByInvoice.get(inv.id) ?? 0;
        if (room <= 0) continue;
        const take = Math.min(rem, room);
        remainingRoomByInvoice.set(inv.id, room - take);
        invoicePaidViaPayments.set(
          inv.id,
          (invoicePaidViaPayments.get(inv.id) ?? 0) + take,
        );
        allocs.push({ invoiceId: inv.id, invoiceNo: inv.invoiceNo, amount: take });
        rem -= take;
      }

      // Fallback if any historical invoice has a later date than paidAt
      if (rem > 0) {
        for (const inv of invoicesChrono) {
          if (rem <= 0) break;
          const room = remainingRoomByInvoice.get(inv.id) ?? 0;
          if (room <= 0) continue;
          const take = Math.min(rem, room);
          remainingRoomByInvoice.set(inv.id, room - take);
          invoicePaidViaPayments.set(
            inv.id,
            (invoicePaidViaPayments.get(inv.id) ?? 0) + take,
          );
          allocs.push({ invoiceId: inv.id, invoiceNo: inv.invoiceNo, amount: take });
          rem -= take;
        }
      }

      resolvedAllocations.set(pay.id, allocs);
    }
  }

  const invoiceSummaries: SupplierInvoiceFifoSummary[] = invoicesChrono.map((inv) => {
    const paidViaPayments = invoicePaidViaPayments.get(inv.id) ?? 0;
    const paidAtInvoice = Math.max(0, inv.paidAmount - paidViaPayments);
    const remainingDue = Math.max(0, inv.total - inv.paidAmount);
    const status: SupplierFifoStatus =
      remainingDue === 0 ? "PAID" : inv.paidAmount > 0 ? "PARTIAL" : "DUE";
    const ageDays = remainingDue > 0 && todayDate ? getDaysBetween(inv.invoiceDate, todayDate) : 0;

    return {
      invoiceId: inv.id,
      invoiceNo: inv.invoiceNo,
      invoiceDate: inv.invoiceDate,
      total: inv.total,
      paidAtInvoice,
      paidViaPayments,
      paidAmount: inv.paidAmount,
      remainingDue,
      status,
      ageDays,
    };
  });

  const summaryById = new Map(invoiceSummaries.map((s) => [s.invoiceId, s]));

  // Payments returned newest-first for UI display, each carrying its FIFO allocations
  const paymentsWithFifo: SupplierPaymentWithFifo[] = [...paymentsChrono]
    .reverse()
    .map((pay) => ({
      id: pay.id,
      supplierId: pay.supplierId,
      amount: pay.amount,
      paidAt: pay.paidAt,
      allocations: resolvedAllocations.get(pay.id) ?? [],
    }));

  type SortableEntry = SupplierLedgerEntry & { _order: number; _seq: number };
  const rawEntries: SortableEntry[] = [];

  for (const inv of invoicesChrono) {
    const summary = summaryById.get(inv.id)!;
    rawEntries.push({
      id: `inv-${inv.id}`,
      date: inv.invoiceDate,
      dateTime: `${inv.invoiceDate} 00:00`,
      ref: inv.invoiceNo,
      kind: "INVOICE",
      itemCount: inv.items.length,
      debit: inv.total,
      credit: 0,
      remainingDue: summary.remainingDue,
      fifoStatus: summary.status,
      _order: 1,
      _seq: inv.id,
    });

    if (summary.paidAtInvoice > 0) {
      rawEntries.push({
        id: `inv-pay-${inv.id}`,
        date: inv.invoiceDate,
        dateTime: `${inv.invoiceDate} 00:01`,
        ref: inv.invoiceNo,
        kind: "INVOICE_PAYMENT",
        allocations: [
          {
            invoiceId: inv.id,
            invoiceNo: inv.invoiceNo,
            amount: summary.paidAtInvoice,
          },
        ],
        debit: 0,
        credit: summary.paidAtInvoice,
        _order: 2,
        _seq: inv.id,
      });
    }
  }

  for (const pay of paymentsChrono) {
    rawEntries.push({
      id: `pay-${pay.id}`,
      date: pay.paidAt.slice(0, 10),
      dateTime: pay.paidAt,
      ref: `PAY-${pay.id}`,
      kind: "PAYMENT",
      allocations: resolvedAllocations.get(pay.id) ?? [],
      debit: 0,
      credit: pay.amount,
      _order: 3,
      _seq: pay.id,
    });
  }

  rawEntries.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a._order - b._order ||
      a.dateTime.localeCompare(b.dateTime) ||
      a._seq - b._seq,
  );

  const entries: SupplierLedgerEntry[] = rawEntries.map(({ _order, _seq, ...rest }) => rest);

  const totalBilled = invoiceSummaries.reduce((sum, s) => sum + s.total, 0);
  const totalPaid = invoiceSummaries.reduce((sum, s) => sum + s.paidAmount, 0);
  const outstandingDue = invoiceSummaries.reduce((sum, s) => sum + s.remainingDue, 0);

  return {
    invoiceSummaries,
    paymentsWithFifo,
    entries,
    totalBilled,
    totalPaid,
    outstandingDue,
  };
}

export function sliceSupplierStatementPeriod(
  entries: readonly SupplierLedgerEntry[],
  dateFrom?: string,
  dateTo?: string,
): SupplierStatementPeriod {
  const from = dateFrom?.trim() || "";
  const to = dateTo?.trim() || "";

  const openingBalance = from
    ? entries
        .filter((e) => e.date < from)
        .reduce((sum, e) => sum + e.debit - e.credit, 0)
    : 0;

  const periodEntries = entries.filter((e) => {
    if (from && e.date < from) return false;
    if (to && e.date > to) return false;
    return true;
  });

  let running = openingBalance;
  let periodDebits = 0;
  let periodCredits = 0;

  const rows: SupplierLedgerRow[] = periodEntries.map((entry) => {
    periodDebits += entry.debit;
    periodCredits += entry.credit;
    running += entry.debit - entry.credit;
    return {
      ...entry,
      runningBalance: running,
    };
  });

  return {
    openingBalance,
    periodDebits,
    periodCredits,
    closingBalance: running,
    rows,
  };
}
