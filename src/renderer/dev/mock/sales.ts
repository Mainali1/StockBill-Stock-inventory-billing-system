import type {
  DaySalesDto,
  PaymentMethod,
  SaleBillDto,
  SalePickerProductDto,
  SaleReturnDto,
  SalesCreateReturnInput,
  SalesSaveInput,
} from "@shared/ipc/sales";
import { isValidDateTime } from "../../../main/domain/dates";
import type { MockModule } from "../mockApi";
import { getMockSessionRole, getMockSessionUsername, requireOwnerRole } from "./auth";
import { appendAuditLog, getStore, saveStore, toSaleRowDto } from "./store";

function hydrateBill(bill: SaleBillDto): SaleBillDto {
  const store = getStore();
  const returns = store.saleReturns
    .filter((r) => r.billId === bill.id)
    .sort((a, b) => b.id - a.id);
  const returnedAmount = returns.reduce((acc, r) => acc + r.totalRefund, 0);
  return {
    ...bill,
    cashAmount: bill.cashAmount ?? (bill.paymentMethod === "CASH" ? bill.total : 0),
    qrAmount: bill.qrAmount ?? (bill.paymentMethod === "QR" ? bill.total : 0),
    creditAmount: bill.creditAmount ?? (bill.paymentMethod === "CREDIT" ? bill.total : 0),
    returns,
    returnedAmount,
  };
}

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
    .sort((a, b) => b.soldAt.localeCompare(a.soldAt) || b.id - a.id)
    .map(hydrateBill);

  const returns = store.saleReturns
    .filter((r) => r.returnedAt.slice(0, 10) === date)
    .sort((a, b) => b.id - a.id);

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
    returns,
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
      unit: p.unit ?? "pcs",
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

    let subtotalPreview = 0;
    for (const l of input.lines) {
      const prod = store.products.find((p) => p.id === l.productId && !p.archived);
      if (!prod) {
        throw { code: "NOT_FOUND", message: "Product not found." };
      }
      const totalReq = requiredMap.get(l.productId) ?? 0;
      if (totalReq > prod.quantity) {
        throw { code: "RULE", message: `Only ${prod.quantity} of ${prod.name} in stock.` };
      }
      subtotalPreview += l.quantity * l.unitPrice;
    }

    const discount = Math.max(0, Math.min(subtotalPreview, input.discount ?? 0));
    const taxable = Math.max(0, subtotalPreview - discount);
    const taxRate = input.applyTax ? (input.taxRate ?? store.settings.defaultTaxRate) : 0;
    const taxAmount = taxRate > 0 ? Math.round((taxable * taxRate) / 100) : 0;
    const total = taxable + taxAmount;

    let cashAmount = 0;
    let qrAmount = 0;
    let creditAmount = 0;
    if (paymentMethod === "CASH") {
      cashAmount = total;
    } else if (paymentMethod === "QR") {
      qrAmount = total;
    } else if (paymentMethod === "CREDIT") {
      creditAmount = total;
    } else {
      cashAmount = input.cashAmount ?? 0;
      qrAmount = input.qrAmount ?? 0;
      creditAmount = input.creditAmount ?? 0;
      if (cashAmount < 0 || qrAmount < 0 || creditAmount < 0) {
        throw { code: "VALIDATION", message: "Split payment amounts must be 0 or more." };
      }
      if (cashAmount + qrAmount + creditAmount !== total) {
        throw { code: "VALIDATION", message: "Split payments must equal the bill total." };
      }
      if (creditAmount > 0 && !customer) {
        throw { code: "VALIDATION", message: "Select a customer when part of the split is on Credit." };
      }
    }

    const billId = store.nextIds.bill++;
    const billNo = `BILL-${String(billId).padStart(4, "0")}`;

    const billItems: SaleBillDto["items"] = [];
    for (const l of input.lines) {
      const prod = store.products.find((p) => p.id === l.productId && !p.archived)!;
      prod.quantity -= l.quantity;
      const lineTotal = l.quantity * l.unitPrice;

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

    store.bills.push({
      id: billId,
      billNo,
      soldAt: input.soldAt,
      customerId: customer ? customer.id : null,
      customerName: customer ? customer.name : null,
      paymentMethod,
      cashAmount,
      qrAmount,
      creditAmount,
      subtotal: subtotalPreview,
      discount,
      taxRate,
      taxAmount,
      total,
      items: billItems,
    });

    appendAuditLog(store, {
      actorUsername: getMockSessionUsername() ?? "cashier",
      actorRole: getMockSessionRole() ?? "cashier",
      action: "SALE_SAVED",
      entityType: "sale",
      entityId: billNo,
      summary: `Saved bill ${billNo} (${paymentMethod}, Rs. ${(total / 100).toFixed(2)})`,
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
    appendAuditLog(store, {
      actorUsername: getMockSessionUsername() ?? "owner",
      actorRole: getMockSessionRole() ?? "owner",
      action: "SALE_UPDATED",
      entityType: "sale",
      entityId: sale.id,
      summary: `Updated sale #${sale.id} (${sale.productName}, qty ${input.quantity})`,
    });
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
    appendAuditLog(store, {
      actorUsername: getMockSessionUsername() ?? "owner",
      actorRole: getMockSessionRole() ?? "owner",
      action: "SALE_DELETED",
      entityType: "sale",
      entityId: input.id,
      summary: `Deleted sale row #${input.id} (${sale.productName})`,
    });
    saveStore();
  },

  "sales:getBill": (payload: unknown) => {
    const store = getStore();
    const input = payload as { billNo: string };
    const bill = store.bills.find((b) => b.billNo === input.billNo);
    if (!bill) {
      throw { code: "NOT_FOUND", message: "Receipt not found." };
    }
    return hydrateBill(bill);
  },

  "sales:createReturn": (payload: unknown): SaleReturnDto => {
    const store = getStore();
    const input = payload as SalesCreateReturnInput;
    if (!isValidDateTime(input.returnedAt)) {
      throw { code: "VALIDATION", message: "Enter a valid return date and time." };
    }
    const bill = store.bills.find((b) => b.billNo === input.billNo);
    if (!bill) {
      throw { code: "NOT_FOUND", message: "Receipt not found." };
    }
    if (input.refundMethod === "CREDIT_NOTE" && !bill.customerId) {
      throw {
        code: "VALIDATION",
        message: "Credit note refunds require a customer attached to the original bill.",
      };
    }
    if (!input.items || input.items.length === 0) {
      throw { code: "VALIDATION", message: "Select at least one item to return." };
    }

    const billedQtyByProd = new Map<number, { quantity: number; unitPrice: number; name: string }>();
    for (const item of bill.items) {
      const existing = billedQtyByProd.get(item.productId);
      if (existing) {
        existing.quantity += item.quantity;
      } else {
        billedQtyByProd.set(item.productId, {
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          name: item.productName,
        });
      }
    }

    const alreadyReturned = new Map<number, number>();
    for (const ret of store.saleReturns.filter((r) => r.billId === bill.id)) {
      for (const item of ret.items) {
        alreadyReturned.set(item.productId, (alreadyReturned.get(item.productId) ?? 0) + item.quantity);
      }
    }

    let totalRefund = 0;
    const returnItems: SaleReturnDto["items"] = [];
    for (const req of input.items) {
      const billed = billedQtyByProd.get(req.productId);
      if (!billed) {
        throw { code: "RULE", message: "Returned item is not present on this bill." };
      }
      const remaining = billed.quantity - (alreadyReturned.get(req.productId) ?? 0);
      if (req.quantity < 1 || req.quantity > remaining) {
        throw {
          code: "RULE",
          message: `Cannot return ${req.quantity} unit(s); only ${Math.max(0, remaining)} unit(s) remaining.`,
        };
      }
      const lineTotal = req.quantity * billed.unitPrice;
      totalRefund += lineTotal;
      returnItems.push({
        productId: req.productId,
        productName: billed.name,
        quantity: req.quantity,
        unitPrice: billed.unitPrice,
        lineTotal,
      });
    }

    for (const item of returnItems) {
      const prod = store.products.find((p) => p.id === item.productId);
      if (prod) {
        prod.quantity += item.quantity;
      }
    }

    const id = store.nextIds.returnId++;
    const returnNo = `RET-${String(id).padStart(4, "0")}`;
    const created: SaleReturnDto = {
      id,
      returnNo,
      billId: bill.id,
      billNo: bill.billNo,
      returnedAt: input.returnedAt,
      refundMethod: input.refundMethod,
      totalRefund,
      reason: input.reason?.trim() || null,
      items: returnItems,
    };

    store.saleReturns.unshift(created);
    appendAuditLog(store, {
      actorUsername: getMockSessionUsername() ?? "cashier",
      actorRole: getMockSessionRole() ?? "cashier",
      action: "SALE_RETURNED",
      entityType: "return",
      entityId: returnNo,
      summary: `Return ${returnNo} for ${bill.billNo} (Rs. ${(totalRefund / 100).toFixed(2)}, ${input.refundMethod})`,
    });
    saveStore();
    return created;
  },
};

export default salesMock;
