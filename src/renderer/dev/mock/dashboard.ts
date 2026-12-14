import { lineAmount } from "@shared/units";
import type { DashboardDto, LowStockMonitorDto } from "@shared/ipc/reports";
import {
  buildWeekBars,
  isDateToday,
  normalizeLowStockThreshold,
} from "../../../main/domain/dashboard";
import { weekRange } from "../../../main/domain/dates";
import type { MockModule } from "../mockApi";
import { getMockSessionRole } from "./auth";
import { getStore, getTotalCustomerDue, getTotalSupplierDue, saveStore } from "./store";

const dashboardMock: MockModule = {
  "dashboard:get": (payload: unknown): DashboardDto => {
    const store = getStore();
    const input = (payload ?? {}) as { date?: string };
    const date = input.date ?? "2026-11-03";
    const voidedBillNos = new Set(
      store.bills.filter((b) => Boolean(b.voidedAt)).map((b) => b.billNo),
    );
    const activeSales = store.sales.filter((s) => !s.billNo || !voidedBillNos.has(s.billNo));

    const daySales = activeSales.filter((s) => s.soldAt.slice(0, 10) === date);
    const salesTotal = daySales.reduce((acc, s) => acc + lineAmount(s.quantity, s.unitPrice), 0);
    const profitTotal = daySales.reduce(
      (acc, s) => acc + (lineAmount(s.quantity, s.unitPrice) - lineAmount(s.quantity, s.unitCost)),
      0,
    );

    const lowStockCount = store.products.filter(
      (p) => !p.archived && p.quantity <= p.reorderLevel,
    ).length;

    const restock = store.products
      .filter((p) => !p.archived && p.quantity <= p.reorderLevel)
      .sort(
        (a, b) =>
          a.quantity - b.quantity ||
          a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
      )
      .slice(0, 4)
      .map((p) => ({ productId: p.id, name: p.name, quantity: p.quantity }));

    const { start: from, end: to } = weekRange(date);
    const weekMap = new Map<string, { sales: number; profit: number }>();
    for (const s of activeSales) {
      const d = s.soldAt.slice(0, 10);
      if (d >= from && d <= to) {
        const cur = weekMap.get(d) ?? { sales: 0, profit: 0 };
        const sTotal = lineAmount(s.quantity, s.unitPrice);
        cur.sales += sTotal;
        cur.profit += sTotal - lineAmount(s.quantity, s.unitCost);
        weekMap.set(d, cur);
      }
    }

    const weekTotals = Array.from(weekMap.entries()).map(([d, v]) => ({
      date: d,
      sales: v.sales,
      profit: v.profit,
    }));

    const recentInvoices = store.suppliers
      .filter((s) => !s.archived)
      .flatMap((s) => s.invoices)
      .sort((a, b) => b.id - a.id)
      .slice(0, 4)
      .map((inv) => ({
        id: inv.id,
        supplierId: inv.supplierId,
        invoiceNo: inv.invoiceNo,
        supplierName: inv.supplierName,
        total: inv.total,
        status: inv.status,
      }));

    const isCashier = getMockSessionRole() === "cashier";
    const week = buildWeekBars(date, weekTotals);

    return {
      date,
      isToday: isDateToday(date),
      sales: salesTotal,
      profit: isCashier ? 0 : profitTotal,
      lowStockCount,
      supplierDue: isCashier ? 0 : getTotalSupplierDue(store),
      customerDue: getTotalCustomerDue(store),
      week: isCashier ? week.map((w) => ({ ...w, profit: 0 })) : week,
      restock,
      recentInvoices: isCashier ? [] : recentInvoices,
    };
  },

  "dashboard:getLowStock": (payload: unknown): LowStockMonitorDto => {
    const store = getStore();
    const input = (payload ?? {}) as { threshold?: number; save?: boolean };
    const isCashier = getMockSessionRole() === "cashier";

    const threshold =
      input.threshold !== undefined
        ? normalizeLowStockThreshold(input.threshold)
        : normalizeLowStockThreshold(store.lowStockThreshold);

    if (input.threshold !== undefined && input.save && !isCashier) {
      store.lowStockThreshold = threshold;
      saveStore();
    }

    const activeSuppliers = new Map(
      store.suppliers.filter((s) => !s.archived).map((s) => [s.id, s.name]),
    );

    const matching = store.products
      .filter((p) => !p.archived && p.quantity <= threshold)
      .sort(
        (a, b) =>
          a.quantity - b.quantity ||
          a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
      );

    const outOfStockCount = matching.filter((p) => p.quantity <= 0).length;

    return {
      threshold,
      totalCount: matching.length,
      outOfStockCount,
      items: matching.slice(0, 50).map((p) => {
        const supName = p.supplierId ? (activeSuppliers.get(p.supplierId) ?? null) : null;
        return {
          productId: p.id,
          name: p.name,
          code: p.code,
          category: p.category,
          quantity: p.quantity,
          reorderLevel: p.reorderLevel,
          unit: p.unit ?? "pcs",
          supplierId: isCashier ? null : p.supplierId,
          supplierName: isCashier ? null : supName,
        };
      }),
    };
  },
};

export default dashboardMock;
