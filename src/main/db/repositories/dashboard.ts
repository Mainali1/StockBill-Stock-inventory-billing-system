import type BetterSqlite3 from "better-sqlite3";
import type { InvoiceStatus } from "@shared/ipc/common";
import type { DashboardDto, LowStockItemDto, LowStockMonitorDto } from "@shared/ipc/reports";
import {
  buildWeekBars,
  DEFAULT_LOW_STOCK_THRESHOLD,
  isDateToday,
  normalizeLowStockThreshold,
} from "../../domain/dashboard";
import { weekRange } from "../../domain/dates";
import * as settingsRepo from "./settings";
import { getTotalCustomerDue } from "./customers";

const KEY_LOW_STOCK_THRESHOLD = "low_stock_threshold";

export function getDashboardData(db: BetterSqlite3.Database, date: string): DashboardDto {
  // 1. Sales and profit on that date
  const salesRow = db.prepare<[string, string], { totalSales: number; totalProfit: number }>(`
    SELECT
      COALESCE(SUM(CAST(ROUND(s.quantity * s.unit_price) AS INTEGER)), 0) AS totalSales,
      COALESCE(SUM(CAST(ROUND(s.quantity * (s.unit_price - s.unit_cost)) AS INTEGER)), 0) AS totalProfit
    FROM sales s
    LEFT JOIN sale_bills b ON b.bill_no = s.bill_no
    WHERE s.sold_at >= ? AND s.sold_at <= ?
      AND (b.id IS NULL OR b.voided_at IS NULL)
  `).get(`${date} 00:00`, `${date} 23:59`);

  // 2. Low-stock items count (products with quantity <= reorder_level and archived = 0)
  const lowStockRow = db.prepare<[], { count: number }>(`
    SELECT COUNT(*) AS count
    FROM products
    WHERE archived = 0 AND quantity <= reorder_level
  `).get();

  // 3. Supplier dues across active (non-archived) suppliers
  const dueRow = db.prepare<[], { totalDue: number }>(`
    SELECT COALESCE(SUM(i.total - i.paid_amount), 0) AS totalDue
    FROM supplier_invoices i
    JOIN suppliers s ON s.id = i.supplier_id
    WHERE s.archived = 0
  `).get();

  // 4. Week bars for the week containing `date`
  const { start, end } = weekRange(date);
  const weekSalesRows = db.prepare<[string, string], { dayDate: string; daySales: number; dayProfit: number }>(`
    SELECT
      substr(s.sold_at, 1, 10) AS dayDate,
      COALESCE(SUM(CAST(ROUND(s.quantity * s.unit_price) AS INTEGER)), 0) AS daySales,
      COALESCE(SUM(CAST(ROUND(s.quantity * (s.unit_price - s.unit_cost)) AS INTEGER)), 0) AS dayProfit
    FROM sales s
    LEFT JOIN sale_bills b ON b.bill_no = s.bill_no
    WHERE s.sold_at >= ? AND s.sold_at <= ?
      AND (b.id IS NULL OR b.voided_at IS NULL)
    GROUP BY dayDate
  `).all(`${start} 00:00`, `${end} 23:59`);

  const week = buildWeekBars(
    date,
    weekSalesRows.map((r) => ({
      date: r.dayDate,
      sales: r.daySales,
      profit: r.dayProfit,
    }))
  );

  // 5. Restock list: up to 4 non-archived products at or below reorder level, lowest quantity first, then name
  const restockRows = db.prepare<[], { productId: number; name: string; quantity: number }>(`
    SELECT
      id AS productId,
      name,
      quantity
    FROM products
    WHERE archived = 0 AND quantity <= reorder_level
    ORDER BY quantity ASC, name COLLATE NOCASE ASC
    LIMIT 4
  `).all();

  // 6. Recent supplier invoices: the last 4 by created_at descending then id descending
  const recentInvoicesRows = db.prepare<
    [],
    {
      id: number;
      supplierId: number;
      invoiceNo: string;
      supplierName: string;
      total: number;
      status: InvoiceStatus;
    }
  >(`
    SELECT
      i.id,
      i.supplier_id AS supplierId,
      i.invoice_no AS invoiceNo,
      s.name AS supplierName,
      i.total,
      CASE WHEN i.paid_amount >= i.total THEN 'PAID' ELSE 'DUE' END AS status
    FROM supplier_invoices i
    JOIN suppliers s ON s.id = i.supplier_id
    ORDER BY i.created_at DESC, i.id DESC
    LIMIT 4
  `).all();

  let customerDue = 0;
  try {
    customerDue = getTotalCustomerDue(db);
  } catch {
    customerDue = 0;
  }

  return {
    date,
    isToday: isDateToday(date),
    sales: salesRow?.totalSales ?? 0,
    profit: salesRow?.totalProfit ?? 0,
    lowStockCount: lowStockRow?.count ?? 0,
    supplierDue: dueRow?.totalDue ?? 0,
    customerDue,
    week,
    restock: restockRows,
    recentInvoices: recentInvoicesRows,
  };
}

export function getSavedLowStockThreshold(db: BetterSqlite3.Database): number {
  const raw = settingsRepo.get(db, KEY_LOW_STOCK_THRESHOLD);
  if (raw === null) return DEFAULT_LOW_STOCK_THRESHOLD;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? normalizeLowStockThreshold(parsed) : DEFAULT_LOW_STOCK_THRESHOLD;
}

export function getLowStockMonitor(
  db: BetterSqlite3.Database,
  options?: { threshold?: number; save?: boolean },
): LowStockMonitorDto {
  const hasExplicit = options?.threshold !== undefined;
  const threshold = hasExplicit
    ? normalizeLowStockThreshold(options.threshold)
    : getSavedLowStockThreshold(db);

  if (hasExplicit && options?.save) {
    settingsRepo.set(db, KEY_LOW_STOCK_THRESHOLD, String(threshold));
  }

  const countRow = db
    .prepare<[number], { totalCount: number; outOfStockCount: number }>(`
      SELECT
        COUNT(*) AS totalCount,
        COALESCE(SUM(CASE WHEN quantity <= 0 THEN 1 ELSE 0 END), 0) AS outOfStockCount
      FROM products
      WHERE archived = 0 AND quantity <= ?
    `)
    .get(threshold);

  const items = db
    .prepare<[number], LowStockItemDto>(`
      SELECT
        p.id AS productId,
        p.name,
        p.code,
        p.category,
        p.quantity,
        p.reorder_level AS reorderLevel,
        p.unit,
        p.supplier_id AS supplierId,
        s.name AS supplierName
      FROM products p
      LEFT JOIN suppliers s ON s.id = p.supplier_id AND s.archived = 0
      WHERE p.archived = 0 AND p.quantity <= ?
      ORDER BY p.quantity ASC, p.name COLLATE NOCASE ASC
      LIMIT 50
    `)
    .all(threshold);

  return {
    threshold,
    totalCount: countRow?.totalCount ?? 0,
    outOfStockCount: countRow?.outOfStockCount ?? 0,
    items,
  };
}
