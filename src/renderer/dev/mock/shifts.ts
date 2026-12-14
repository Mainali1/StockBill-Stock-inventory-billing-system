import type { CashShiftDto } from "@shared/ipc/shifts";
import { nowDbDateTime } from "../../../main/domain/dates";
import { formatCard } from "../../money";
import type { MockModule } from "../mockApi";
import { getMockSessionRole, getMockSessionUsername } from "./auth";
import { appendAuditLog, getStore, saveStore } from "./store";

function computeTotals(openedAt: string, untilAt: string) {
  const store = getStore();
  const voidedBillIds = new Set(store.bills.filter((b) => Boolean(b.voidedAt)).map((b) => b.id));
  let cashSales = 0;
  let qrTotal = 0;
  let creditTotal = 0;
  for (const b of store.bills) {
    if (!b.voidedAt && b.soldAt >= openedAt && b.soldAt <= untilAt) {
      if (b.paymentMethod === "CASH") cashSales += b.total;
      else if (b.paymentMethod === "QR") qrTotal += b.total;
      else if (b.paymentMethod === "CREDIT") creditTotal += b.total;
      else {
        cashSales += b.cashAmount ?? 0;
        qrTotal += b.qrAmount ?? 0;
        creditTotal += b.creditAmount ?? 0;
      }
    }
  }
  const cashRefunds = store.saleReturns
    .filter(
      (r) =>
        !voidedBillIds.has(r.billId) &&
        r.refundMethod === "CASH" &&
        r.returnedAt >= openedAt &&
        r.returnedAt <= untilAt,
    )
    .reduce((sum, r) => sum + r.totalRefund, 0);
  return { cashSales, qrTotal, creditTotal, cashRefunds };
}

function refreshOpenShift(shift: CashShiftDto): CashShiftDto {
  if (shift.status !== "OPEN") return shift;
  const totals = computeTotals(shift.openedAt, nowDbDateTime());
  return {
    ...shift,
    cashSales: totals.cashSales,
    qrTotal: totals.qrTotal,
    creditTotal: totals.creditTotal,
    cashRefunds: totals.cashRefunds,
    expectedCash: shift.openingCash + totals.cashSales - totals.cashRefunds,
  };
}

const shiftsMock: MockModule = {
  "shifts:current": () => {
    const store = getStore();
    const open = store.cashShifts.find((s) => s.status === "OPEN");
    return open ? refreshOpenShift(open) : null;
  },

  "shifts:open": (payload: unknown) => {
    const store = getStore();
    const input = payload as { openingCash: number; openedAt?: string };
    if (!Number.isInteger(input.openingCash) || input.openingCash < 0) {
      throw { code: "VALIDATION", message: "Enter a non-negative opening cash float." };
    }
    if (store.cashShifts.some((s) => s.status === "OPEN")) {
      throw { code: "CONFLICT", message: "A cash shift is already open." };
    }
    const actor = getMockSessionUsername() ?? "cashier";
    const created: CashShiftDto = {
      id: store.nextIds.shift++,
      openedBy: actor,
      openedAt: input.openedAt ?? nowDbDateTime(),
      openingCash: input.openingCash,
      closedBy: null,
      closedAt: null,
      cashSales: 0,
      qrTotal: 0,
      creditTotal: 0,
      cashRefunds: 0,
      expectedCash: input.openingCash,
      countedCash: null,
      variance: null,
      notes: null,
      status: "OPEN",
    };
    store.cashShifts.unshift(created);
    appendAuditLog(store, {
      actorUsername: actor,
      actorRole: getMockSessionRole() ?? "cashier",
      action: "SHIFT_OPENED",
      entityType: "shift",
      entityId: created.id,
      summary: `Opened cash shift #${created.id} with ${formatCard(created.openingCash)}`,
    });
    saveStore();
    return refreshOpenShift(created);
  },

  "shifts:close": (payload: unknown) => {
    const store = getStore();
    const input = payload as { countedCash: number; notes?: string | null; closedAt?: string };
    const open = store.cashShifts.find((s) => s.status === "OPEN");
    if (!open) {
      throw { code: "RULE", message: "No open cash shift to close." };
    }
    const actor = getMockSessionUsername() ?? "cashier";
    const closedAt = input.closedAt ?? nowDbDateTime();
    const totals = computeTotals(open.openedAt, closedAt);
    const expectedCash = open.openingCash + totals.cashSales - totals.cashRefunds;
    const variance = input.countedCash - expectedCash;

    open.closedBy = actor;
    open.closedAt = closedAt;
    open.cashSales = totals.cashSales;
    open.qrTotal = totals.qrTotal;
    open.creditTotal = totals.creditTotal;
    open.cashRefunds = totals.cashRefunds;
    open.expectedCash = expectedCash;
    open.countedCash = input.countedCash;
    open.variance = variance;
    open.notes = input.notes?.trim() || null;
    open.status = "CLOSED";

    appendAuditLog(store, {
      actorUsername: actor,
      actorRole: getMockSessionRole() ?? "cashier",
      action: "SHIFT_CLOSED",
      entityType: "shift",
      entityId: open.id,
      summary: `Closed shift #${open.id} — variance ${(variance / 100).toFixed(2)}`,
    });
    saveStore();
    return { ...open };
  },

  "shifts:history": (payload: unknown) => {
    const store = getStore();
    const limit = Math.max(1, Math.min(200, ((payload as { limit?: number })?.limit ?? 30)));
    return store.cashShifts
      .slice()
      .sort((a, b) => b.id - a.id)
      .slice(0, limit)
      .map((s) => (s.status === "OPEN" ? refreshOpenShift(s) : s));
  },
};

export default shiftsMock;
