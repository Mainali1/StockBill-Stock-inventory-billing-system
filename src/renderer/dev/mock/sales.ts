import type {
  DaySalesDto,
  PaymentMethod,
  SaleBillDto,
  SalePickerProductDto,
  SalesSaveInput,
} from "@shared/ipc/sales";
import type { MockModule } from "../mockApi";
import { getMockSessionRole, requireOwnerRole } from "./auth";
import { getStore, saveStore, toSaleRowDto } from "./store";

function buildDaySales(date: string): DaySalesDto {
  const store = getStore();
  const dayRecords = store.sales
    .filter((s) => s.soldAt.slice(0, 10) === date)
    .sort((a, b) => a.soldAt.localeCompare(b.soldAt) || a.id - b.id);

  const hourly = new Array<number>(24).fill(0);
  let total = 0;
  let profit = 0;

  for (const r of dayRecords) {
    const lineTotal = r.quantity * r.unitPrice;
    const lineProfit = r.quantity * (r.unitPrice - r.unitCost);
    total += lineTotal;
    profit += lineProfit;
    const hr = Number(r.soldAt.slice(11, 13));
    if (Number.isInteger(hr) && hr >= 0 && hr < 24) {
      hourly[hr] = (hourly[hr] ?? 0) + lineTotal;
    }
  }

  const bills = store.bills
    .filter((b) => b.soldAt.slice(0, 10) === date)
    .sort((a, b) => b.soldAt.localeCompare(a.soldAt) || b.id - a.id);

  const isCashier = getMockSessionRole() === "cashier";
  const rows = dayRecords.map((r) => {
    const dto = toSaleRowDto(r);
    return isCashier ? { ...dto, unitCost: 0, profit: 0 } : dto;
  });

  return {
    date,
    total,
    profit: isCashier ? 0 : profit,
    count: dayRecords.length,
    hourly,
    rows,
    bills,
  };
}

const salesMock: MockModule = {
  "sales:picker": (payload: unknown) => {
    const store = getStore();
    const filter = (payload ?? {}) as { search?: string; category?: string | null };
    let list = store.products.filter((p) => !p.archived);

    if (filter.search && filter.search.trim().length > 0) {
      const q = filter.search.trim().toLowerCase();
      list = list.filter(
        (p) => p.name.toLowerCase().includes(q) || (p.code && p.code.toLowerCase().includes(q)),
      );
    }

    if (filter.category && filter.category.trim().length > 0) {
      const cat = filter.category.trim().toLowerCase();
      list = list.filter((p) => p.category.toLowerCase() === cat);
    }

    list.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));

    const categories = Array.from(
      new Set(store.products.filter((p) => !p.archived).map((p) => p.category)),
    ).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));

    const products: SalePickerProductDto[] = list.map((p) => ({
      id: p.id,
      name: p.name,
      code: p.code,
      category: p.category,
      quantity: p.quantity,
      price: p.price,
    }));

    return { products, categories };
  },

  "sales:save": (payload: unknown) => {
    const store = getStore();
    const input = payload as SalesSaveInput;
    if (!input.lines || input.lines.length === 0) {
      throw { code: "VALIDATION", message: "Add at least one item." };
    }

    const paymentMethod: PaymentMethod = input.paymentMethod ?? "CASH";
    const customer = input.customerId
      ? store.customers.find((c) => c.id === input.customerId && !c.archived)
      : null;

    if (paymentMethod === "CREDIT" && !customer) {
      throw {
        code: "VALIDATION",
        message: "Select a customer to record a Credit (Khata) sale.",
      };
    }

    const requiredMap = new Map<number, number>();
    for (const l of input.lines) {
      requiredMap.set(l.productId, (requiredMap.get(l.productId) ?? 0) + l.quantity);
    }

    for (const l of input.lines) {
      const prod = store.products.find((p) => p.id === l.productId && !p.archived);
      if (!prod) {
        throw { code: "NOT_FOUND", message: "Product not found." };
      }
      const totalReq = requiredMap.get(l.productId) ?? 0;
      if (totalReq > prod.quantity) {
        throw { code: "RULE", message: `Only ${prod.quantity} of ${prod.name} in stock.` };
      }
    }

    const billId = store.nextIds.bill++;
    const billNo = `BILL-${String(billId).padStart(4, "0")}`;
    let subtotal = 0;

    const billItems: SaleBillDto["items"] = [];
    for (const l of input.lines) {
      const prod = store.products.find((p) => p.id === l.productId && !p.archived)!;
      prod.quantity -= l.quantity;
      const lineTotal = l.quantity * l.unitPrice;
      subtotal += lineTotal;

      billItems.push({
        productId: prod.id,
        productName: prod.name,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        lineTotal,
      });

      store.sales.push({
        id: store.nextIds.sale++,
        billNo,
        soldAt: input.soldAt,
        productId: prod.id,
        productName: prod.name,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        unitCost: prod.cost,
        paymentMethod,
        customerId: customer ? customer.id : null,
        customerName: customer ? customer.name : null,
      });
    }

    const discount = Math.max(0, Math.min(subtotal, input.discount ?? 0));
    const taxable = Math.max(0, subtotal - discount);
    const taxRate = input.applyTax ? (input.taxRate ?? store.settings.defaultTaxRate) : 0;
    const taxAmount = taxRate > 0 ? Math.round((taxable * taxRate) / 100) : 0;
    const total = taxable + taxAmount;

    store.bills.push({
      id: billId,
      billNo,
      soldAt: input.soldAt,
      customerId: customer ? customer.id : null,
      customerName: customer ? customer.name : null,
      paymentMethod,
      subtotal,
      discount,
      taxRate,
      taxAmount,
      total,
      items: billItems,
    });

    saveStore();
    return buildDaySales(input.soldAt.slice(0, 10));
  },

  "sales:day": (payload: unknown) => {
    const input = payload as { date: string };
    return buildDaySales(input.date);
  },

  "sales:update": (payload: unknown) => {
    requireOwnerRole();
    const store = getStore();
    const input = payload as { id: number; quantity: number; unitPrice: number; soldAt: string };
    const sale = store.sales.find((s) => s.id === input.id);
    if (!sale) {
      throw { code: "NOT_FOUND", message: "Sale row not found." };
    }
    const prod = store.products.find((p) => p.id === sale.productId);
    if (!prod) {
      throw { code: "NOT_FOUND", message: "Product not found." };
    }
    const diff = input.quantity - sale.quantity;
    if (diff > prod.quantity) {
      throw { code: "RULE", message: `Only ${prod.quantity} more of ${prod.name} in stock.` };
    }
    prod.quantity -= diff;
    sale.quantity = input.quantity;
    sale.unitPrice = input.unitPrice;
    sale.soldAt = input.soldAt;
    saveStore();
  },

  "sales:delete": (payload: unknown) => {
    requireOwnerRole();
    const store = getStore();
    const input = payload as { id: number };
    const idx = store.sales.findIndex((s) => s.id === input.id);
    if (idx === -1) {
      throw { code: "NOT_FOUND", message: "Sale row not found." };
    }
    const sale = store.sales[idx]!;
    const prod = store.products.find((p) => p.id === sale.productId);
    if (prod) {
      prod.quantity += sale.quantity;
    }
    store.sales.splice(idx, 1);
    saveStore();
  },

  "sales:getBill": (payload: unknown) => {
    const store = getStore();
    const input = payload as { billNo: string };
    const bill = store.bills.find((b) => b.billNo === input.billNo);
    if (!bill) {
      throw { code: "NOT_FOUND", message: "Receipt not found." };
    }
    return bill;
  },
};

export default salesMock;
