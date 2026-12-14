import { lineAmount } from "@shared/units";
import type {
  DayBucketDto,
  DuesReportDto,
  ProfitReportDto,
  ReportDto,
  ReportTab,
  SalesReportDto,
  StockReportDto,
} from "@shared/ipc/reports";
import type { MockModule } from "../mockApi";
import { getMockSessionRole } from "./auth";
import { getStore } from "./store";

interface MockReportsGetInput {
  tab: ReportTab;
  from: string;
  to: string;
}

function escapeCsvCell(value: string | number): string {
  const s = String(value);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function buildReport(tab: ReportTab, from: string, to: string): ReportDto {
  const store = getStore();
  const voidedBillNos = new Set(
    store.bills.filter((b) => Boolean(b.voidedAt)).map((b) => b.billNo),
  );
  const rangeSales = store.sales.filter((s) => {
    if (s.billNo && voidedBillNos.has(s.billNo)) return false;
    const d = s.soldAt.slice(0, 10);
    return d >= from && d <= to;
  });

  const dayMap = new Map<string, DayBucketDto>();
  for (const s of rangeSales) {
    const d = s.soldAt.slice(0, 10);
    const cur = dayMap.get(d) ?? { date: d, sales: 0, profit: 0, count: 0 };
    const sTotal = lineAmount(s.quantity, s.unitPrice);
    cur.sales += sTotal;
    cur.profit += sTotal - lineAmount(s.quantity, s.unitCost);
    cur.count += 1;
    dayMap.set(d, cur);
  }
  const byDay = Array.from(dayMap.values()).sort((a, b) => a.date.localeCompare(b.date));

  if (tab === "profit") {
    const totalSales = rangeSales.reduce((acc, s) => acc + lineAmount(s.quantity, s.unitPrice), 0);
    const costOfGoods = rangeSales.reduce((acc, s) => acc + lineAmount(s.quantity, s.unitCost), 0);
    const grossProfit = totalSales - costOfGoods;

    const topMap = new Map<
      number,
      { productId: number; name: string; sold: number; sales: number; profit: number }
    >();
    for (const s of rangeSales) {
      const cur = topMap.get(s.productId) ?? {
        productId: s.productId,
        name: s.productName,
        sold: 0,
        sales: 0,
        profit: 0,
      };
      const sTotal = lineAmount(s.quantity, s.unitPrice);
      cur.sold += s.quantity;
      cur.sales += sTotal;
      cur.profit += sTotal - lineAmount(s.quantity, s.unitCost);
      topMap.set(s.productId, cur);
    }
    const top = Array.from(topMap.values())
      .sort((a, b) => b.profit - a.profit || b.sales - a.sales)
      .slice(0, 10);

    const rangeExpenses = store.expenses.filter(
      (e) => e.expenseDate >= from && e.expenseDate <= to,
    );
    const expenseByCategory = new Map<string, number>();
    let operatingExpenses = 0;
    for (const e of rangeExpenses) {
      operatingExpenses += e.amount;
      expenseByCategory.set(e.category, (expenseByCategory.get(e.category) ?? 0) + e.amount);
    }
    const expenseBreakdown = Array.from(expenseByCategory.entries())
      .map(([category, total]) => ({ category, total }))
      .sort((a, b) => b.total - a.total);

    const profitReport: ProfitReportDto = {
      tab: "profit",
      totalSales,
      costOfGoods,
      grossProfit,
      operatingExpenses,
      netProfit: grossProfit - operatingExpenses,
      expenseBreakdown,
      count: rangeSales.length,
      byDay,
      top,
    };
    return profitReport;
  }

  if (tab === "sales") {
    const total = rangeSales.reduce((acc, s) => acc + lineAmount(s.quantity, s.unitPrice), 0);
    let byHour: number[] | null = null;
    if (from === to) {
      byHour = new Array<number>(24).fill(0);
      for (const s of rangeSales) {
        const hr = Number(s.soldAt.slice(11, 13));
        if (Number.isInteger(hr) && hr >= 0 && hr < 24) {
          byHour[hr] = (byHour[hr] ?? 0) + lineAmount(s.quantity, s.unitPrice);
        }
      }
    }

    const salesReport: SalesReportDto = {
      tab: "sales",
      total,
      count: rangeSales.length,
      byDay,
      byHour,
    };
    return salesReport;
  }

  if (tab === "stock") {
    const activeProducts = store.products.filter((p) => !p.archived);
    const valuation = activeProducts.reduce((acc, p) => acc + lineAmount(p.quantity, p.cost), 0);
    const low = activeProducts
      .filter((p) => p.quantity <= p.reorderLevel)
      .sort((a, b) => a.quantity - b.quantity || a.name.localeCompare(b.name))
      .map((p) => ({
        id: p.id,
        name: p.name,
        quantity: p.quantity,
        reorderLevel: p.reorderLevel,
        status: p.quantity === 0 ? ("OUT" as const) : ("LOW" as const),
      }));

    const stockReport: StockReportDto = {
      tab: "stock",
      valuation,
      productCount: activeProducts.length,
      low,
    };
    return stockReport;
  }

  const suppliersWithDues = store.suppliers
    .filter((s) => !s.archived)
    .map((s) => ({
      id: s.id,
      name: s.name,
      due: s.invoices.reduce((acc, inv) => acc + (inv.total - inv.paidAmount), 0),
    }))
    .filter((s) => s.due > 0)
    .sort((a, b) => b.due - a.due);

  const duesReport: DuesReportDto = {
    tab: "dues",
    suppliers: suppliersWithDues,
    totalDue: suppliersWithDues.reduce((acc, s) => acc + s.due, 0),
  };
  return duesReport;
}

function toCsv(report: ReportDto): string {
  const sym = getStore().settings.currencySymbol?.trim() || "Rs.";
  const lines: string[] = [];
  if (report.tab === "sales") {
    lines.push(`Date,Sale Rows,Sales (${sym})`);
    for (const row of report.byDay) {
      lines.push(
        [escapeCsvCell(row.date), escapeCsvCell(row.count), escapeCsvCell((row.sales / 100).toFixed(2))].join(","),
      );
    }
  } else if (report.tab === "profit") {
    lines.push(`Date,Sale Rows,Sales (${sym}),Profit (${sym})`);
    for (const row of report.byDay) {
      lines.push(
        [
          escapeCsvCell(row.date),
          escapeCsvCell(row.count),
          escapeCsvCell((row.sales / 100).toFixed(2)),
          escapeCsvCell((row.profit / 100).toFixed(2)),
        ].join(","),
      );
    }
  } else if (report.tab === "stock") {
    lines.push("Product,Quantity,Reorder Level,Status");
    for (const row of report.low) {
      lines.push(
        [
          escapeCsvCell(row.name),
          escapeCsvCell(row.quantity),
          escapeCsvCell(row.reorderLevel),
          escapeCsvCell(row.status),
        ].join(","),
      );
    }
  } else {
    lines.push(`Supplier,Balance Due (${sym})`);
    for (const row of report.suppliers) {
      lines.push([escapeCsvCell(row.name), escapeCsvCell((row.due / 100).toFixed(2))].join(","));
    }
  }
  return lines.join("\n") + "\n";
}

const reportsMock: MockModule = {
  "reports:get": (rawInput: unknown) => {
    const { tab, from, to } = rawInput as MockReportsGetInput;
    const isCashier = getMockSessionRole() === "cashier";
    if (isCashier && (tab === "profit" || tab === "dues")) {
      throw {
        code: "FORBIDDEN",
        message: "Owner permission is required to view profit or supplier dues reports.",
      };
    }
    const report = buildReport(tab, from, to);
    if (isCashier && report.tab === "sales") {
      return {
        ...report,
        byDay: report.byDay.map((d) => ({ ...d, profit: 0 })),
      };
    }
    if (isCashier && report.tab === "stock") {
      return { ...report, valuation: 0 };
    }
    return report;
  },

  "reports:exportCsv": (rawInput: unknown) => {
    const { tab, from, to } = rawInput as MockReportsGetInput;
    const isCashier = getMockSessionRole() === "cashier";
    if (isCashier && (tab === "profit" || tab === "dues")) {
      throw {
        code: "FORBIDDEN",
        message: "Owner permission is required to export profit or supplier dues reports.",
      };
    }
    const report = buildReport(tab, from, to);
    const csvContent = toCsv(report);
    const filename = `stockbill-${tab}-${from}-to-${to}.csv`;
    return {
      saved: true,
      path: filename,
      csvContent,
      filename,
    };
  },
};

export default reportsMock;
