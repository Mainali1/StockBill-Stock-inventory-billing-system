import type BetterSqlite3 from "better-sqlite3";
import type { CashShiftDto } from "@shared/ipc/shifts";
import { isValidDateTime, nowDbDateTime } from "../../domain/dates";
import { DomainError } from "../../domain/errors";

interface RawShiftRow {
  id: number;
  openedBy: string;
  openedAt: string;
  openingCash: number;
  closedBy: string | null;
  closedAt: string | null;
  expectedCash: number | null;
  countedCash: number | null;
  variance: number | null;
  qrTotal: number | null;
  creditTotal: number | null;
  cashRefunds: number | null;
  notes: string | null;
  status: "OPEN" | "CLOSED";
}

function computeLiveTotals(
  db: BetterSqlite3.Database,
  openedAt: string,
  untilAt: string,
): { cashSales: number; qrTotal: number; creditTotal: number; cashRefunds: number } {
  const billRow = db
    .prepare<[string, string], { cashSales: number; qrTotal: number; creditTotal: number }>(
      `SELECT
         COALESCE(SUM(CASE WHEN payment_method = 'CASH' THEN total WHEN payment_method = 'SPLIT' THEN cash_amount ELSE 0 END), 0) AS cashSales,
         COALESCE(SUM(CASE WHEN payment_method = 'QR' THEN total WHEN payment_method = 'SPLIT' THEN qr_amount ELSE 0 END), 0) AS qrTotal,
         COALESCE(SUM(CASE WHEN payment_method = 'CREDIT' THEN total WHEN payment_method = 'SPLIT' THEN credit_amount ELSE 0 END), 0) AS creditTotal
       FROM sale_bills
       WHERE sold_at >= ? AND sold_at <= ? AND voided_at IS NULL`,
    )
    .get(openedAt, untilAt);

  const refundRow = db
    .prepare<[string, string], { cashRefunds: number }>(
      `SELECT COALESCE(SUM(r.total_refund), 0) AS cashRefunds
       FROM sale_returns r
       JOIN sale_bills b ON b.id = r.bill_id
       WHERE r.refund_method = 'CASH' AND r.returned_at >= ? AND r.returned_at <= ? AND b.voided_at IS NULL`,
    )
    .get(openedAt, untilAt);

  return {
    cashSales: billRow?.cashSales ?? 0,
    qrTotal: billRow?.qrTotal ?? 0,
    creditTotal: billRow?.creditTotal ?? 0,
    cashRefunds: refundRow?.cashRefunds ?? 0,
  };
}

function toDto(db: BetterSqlite3.Database, row: RawShiftRow): CashShiftDto {
  if (row.status === "OPEN") {
    const live = computeLiveTotals(db, row.openedAt, nowDbDateTime());
    const expectedCash = row.openingCash + live.cashSales - live.cashRefunds;
    return {
      id: row.id,
      openedBy: row.openedBy,
      openedAt: row.openedAt,
      openingCash: row.openingCash,
      closedBy: null,
      closedAt: null,
      cashSales: live.cashSales,
      qrTotal: live.qrTotal,
      creditTotal: live.creditTotal,
      cashRefunds: live.cashRefunds,
      expectedCash,
      countedCash: null,
      variance: null,
      notes: row.notes,
      status: "OPEN",
    };
  }

  const closedAt = row.closedAt ?? nowDbDateTime();
  const live = computeLiveTotals(db, row.openedAt, closedAt);
  const expectedCash = row.expectedCash ?? row.openingCash + live.cashSales - live.cashRefunds;
  return {
    id: row.id,
    openedBy: row.openedBy,
    openedAt: row.openedAt,
    openingCash: row.openingCash,
    closedBy: row.closedBy,
    closedAt: row.closedAt,
    cashSales: live.cashSales,
    qrTotal: row.qrTotal ?? live.qrTotal,
    creditTotal: row.creditTotal ?? live.creditTotal,
    cashRefunds: row.cashRefunds ?? live.cashRefunds,
    expectedCash,
    countedCash: row.countedCash,
    variance: row.variance,
    notes: row.notes,
    status: "CLOSED",
  };
}

export function getCurrentShift(db: BetterSqlite3.Database): CashShiftDto | null {
  const row = db
    .prepare<[], RawShiftRow>(
      `SELECT
         id,
         opened_by AS openedBy,
         opened_at AS openedAt,
         opening_cash AS openingCash,
         closed_by AS closedBy,
         closed_at AS closedAt,
         expected_cash AS expectedCash,
         counted_cash AS countedCash,
         variance,
         qr_total AS qrTotal,
         credit_total AS creditTotal,
         cash_refunds AS cashRefunds,
         notes,
         status
       FROM cash_shifts
       WHERE status = 'OPEN'
       ORDER BY id DESC
       LIMIT 1`,
    )
    .get();
  return row ? toDto(db, row) : null;
}

export function openShift(
  db: BetterSqlite3.Database,
  input: { openingCash: number; openedAt?: string },
  actorUsername: string,
): CashShiftDto {
  if (!Number.isInteger(input.openingCash) || input.openingCash < 0) {
    throw new DomainError("VALIDATION", "Enter a non-negative opening cash float.", {
      openingCash: "Enter 0 or more.",
    });
  }

  const existing = getCurrentShift(db);
  if (existing) {
    throw new DomainError("CONFLICT", "A cash shift is already open. Close it before opening a new one.");
  }

  const openedAt = input.openedAt && isValidDateTime(input.openedAt) ? input.openedAt : nowDbDateTime();
  const info = db
    .prepare<[string, string, number]>(
      `INSERT INTO cash_shifts (opened_by, opened_at, opening_cash, status)
       VALUES (?, ?, ?, 'OPEN')`,
    )
    .run(actorUsername, openedAt, input.openingCash);

  const row = db
    .prepare<[number], RawShiftRow>(
      `SELECT id, opened_by AS openedBy, opened_at AS openedAt, opening_cash AS openingCash,
              closed_by AS closedBy, closed_at AS closedAt, expected_cash AS expectedCash,
              counted_cash AS countedCash, variance, qr_total AS qrTotal,
              credit_total AS creditTotal, cash_refunds AS cashRefunds, notes, status
       FROM cash_shifts WHERE id = ?`,
    )
    .get(Number(info.lastInsertRowid))!;
  return toDto(db, row);
}

export function closeShift(
  db: BetterSqlite3.Database,
  input: { countedCash: number; notes?: string | null; closedAt?: string },
  actorUsername: string,
): CashShiftDto {
  if (!Number.isInteger(input.countedCash) || input.countedCash < 0) {
    throw new DomainError("VALIDATION", "Enter a non-negative counted cash amount.", {
      countedCash: "Enter 0 or more.",
    });
  }

  const current = getCurrentShift(db);
  if (!current) {
    throw new DomainError("RULE", "No open cash shift to close.");
  }

  const closedAt = input.closedAt && isValidDateTime(input.closedAt) ? input.closedAt : nowDbDateTime();
  const totals = computeLiveTotals(db, current.openedAt, closedAt);
  const expectedCash = current.openingCash + totals.cashSales - totals.cashRefunds;
  const variance = input.countedCash - expectedCash;
  const notes = input.notes?.trim() || null;

  db.prepare<[string, string, number, number, number, number, number, number, string | null, number]>(
    `UPDATE cash_shifts
     SET closed_by = ?, closed_at = ?, expected_cash = ?, counted_cash = ?, variance = ?,
         qr_total = ?, credit_total = ?, cash_refunds = ?, notes = ?, status = 'CLOSED'
     WHERE id = ?`,
  ).run(
    actorUsername,
    closedAt,
    expectedCash,
    input.countedCash,
    variance,
    totals.qrTotal,
    totals.creditTotal,
    totals.cashRefunds,
    notes,
    current.id,
  );

  return {
    id: current.id,
    openedBy: current.openedBy,
    openedAt: current.openedAt,
    openingCash: current.openingCash,
    closedBy: actorUsername,
    closedAt,
    cashSales: totals.cashSales,
    qrTotal: totals.qrTotal,
    creditTotal: totals.creditTotal,
    cashRefunds: totals.cashRefunds,
    expectedCash,
    countedCash: input.countedCash,
    variance,
    notes,
    status: "CLOSED",
  };
}

export function listShiftHistory(db: BetterSqlite3.Database, limit = 30): CashShiftDto[] {
  const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
  const rows = db
    .prepare<[number], RawShiftRow>(
      `SELECT
         id,
         opened_by AS openedBy,
         opened_at AS openedAt,
         opening_cash AS openingCash,
         closed_by AS closedBy,
         closed_at AS closedAt,
         expected_cash AS expectedCash,
         counted_cash AS countedCash,
         variance,
         qr_total AS qrTotal,
         credit_total AS creditTotal,
         cash_refunds AS cashRefunds,
         notes,
         status
       FROM cash_shifts
       ORDER BY id DESC
       LIMIT ?`,
    )
    .all(safeLimit);
  return rows.map((row) => toDto(db, row));
}
