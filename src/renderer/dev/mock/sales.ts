import { parseFallbackBarcodeId } from "@shared/barcode";
import { isFractionalUnit, isValidUnitQty, lineAmount, roundQty } from "@shared/units";
import type {
  DaySalesDto,
  PaymentMethod,
  SaleBillDto,
  SalePickerProductDto,
  SaleReturnDto,
  SalesCreateReturnInput,
  SalesSaveInput,
} from "@shared/ipc/sales";
import { isValidDateTime, nowDbDateTime } from "../../../main/domain/dates";
import { formatCard } from "../../money";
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
  const voidedBillNos = new Set(
    store.bills.filter((b) => Boolean(b.voidedAt)).map((b) => b.billNo),
  );
  const dayRecords = store.sales
    .filter((s) => s.soldAt.slice(0, 10) === date && (!s.billNo || !voidedBillNos.has(s.billNo)))
    .sort((a, b) => a.soldAt.localeCompare(b.soldAt) || a.id - b.id);

  const hourly = new Array<number>(24).fill(0);
  let total = 0;
  let profit = 0;

  for (const r of dayRecords) {
    const lineTotal = lineAmount(r.quantity, r.unitPrice);
    const lineProfit = lineTotal - lineAmount(r.quantity, r.unitCost);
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
    .filter((r) => r.returnedAt.slice(0, 10) === date && !voidedBillNos.has(r.billNo))
    .sort((a, b) => b.id - a.id);

  const isCashier = getMockSessionRole() === "cashier";
  const rows = dayRecords.map((r) => {
    const dto = toSaleRowDto(r);
    const prod = store.products.find((p) => p.id === r.productId);
    const lineTotal = lineAmount(r.quantity, r.unitPrice);
    const lineProfit = lineTotal - lineAmount(r.quantity, r.unitCost);
    const withUnit = {
      ...dto,
      unit: prod?.unit ?? "pcs",
      lineTotal,
      profit: lineProfit,
    };
    return isCashier ? { ...withUnit, unitCost: 0, profit: 0 } : withUnit;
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
      const fallbackId = parseFallbackBarcodeId(filter.search.trim());
      list = list.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          (p.code && p.code.toLowerCase().includes(q)) ||
          (fallbackId !== null && p.id === fallbackId),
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

    const isCashier = getMockSessionRole() === "cashier";
    const products: SalePickerProductDto[] = list.map((p) => ({
      id: p.id,
      name: p.name,
      code: p.code,
      category: p.category,
      quantity: p.quantity,
      price: p.price,
      ...(isCashier ? {} : { cost: p.cost }),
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
      requiredMap.set(l.productId, roundQty((requiredMap.get(l.productId) ?? 0) + l.quantity));
    }

    let subtotalPreview = 0;
    for (const l of input.lines) {
      const prod = store.products.find((p) => p.id === l.productId && !p.archived);
      if (!prod) {
        throw { code: "NOT_FOUND", message: "Product not found." };
      }
      if (!isValidUnitQty(l.quantity, prod.unit, { positive: true })) {
        throw {
          code: "VALIDATION",
          message: isFractionalUnit(prod.unit)
            ? "Enter a quantity greater than 0 (up to 3 decimals)."
            : "Enter a whole number of 1 or more.",
        };
      }
      const totalReq = requiredMap.get(l.productId) ?? 0;
      if (totalReq > prod.quantity + 1e-9) {
        throw { code: "RULE", message: `Only ${prod.quantity} of ${prod.name} in stock.` };
      }
      subtotalPreview += lineAmount(l.quantity, l.unitPrice);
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
      const qty = roundQty(l.quantity);
      prod.quantity = Math.max(0, roundQty(prod.quantity - qty));
      const lineTotal = lineAmount(qty, l.unitPrice);

      billItems.push({
        productId: prod.id,
        productName: prod.name,
        unit: prod.unit ?? "pcs",
        quantity: qty,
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
      summary: `Saved bill ${billNo} (${paymentMethod}, ${formatCard(total)})`,
    });

    saveStore();
    return buildDaySales(input.soldAt.slice(0, 10));
  },

  "sales:day": (payload: unknown) => {
    const input = payload as { date: string };
    return buildDaySales(input.date);
  },

  "sales:update": () => {
    requireOwnerRole();
    throw {
      code: "RULE",
      message: "Finalized sales bills cannot be edited. Void the bill or record a sales return instead.",
    };
  },

  "sales:delete": () => {
    requireOwnerRole();
    throw {
      code: "RULE",
      message: "Finalized sales bills cannot be deleted. Void the bill or record a sales return instead.",
    };
  },

  "sales:voidBill": (payload: unknown) => {
    requireOwnerRole();
    const store = getStore();
    const input = payload as { billNo: string; reason: string };
    const reason = input.reason?.trim() ?? "";
    if (reason.length < 3) {
      throw {
        code: "VALIDATION",
        message: "Enter a reason (at least 3 characters) to void this bill.",
        fields: { reason: "Enter a reason (at least 3 characters)." },
      };
    }
    const bill = store.bills.find((b) => b.billNo === input.billNo);
    if (!bill) {
      throw { code: "NOT_FOUND", message: "Receipt not found." };
    }
    if (bill.voidedAt) {
      throw { code: "RULE", message: `Bill ${bill.billNo} has already been voided.` };
    }

    const alreadyReturned = new Map<number, number>();
    for (const ret of store.saleReturns.filter((r) => r.billId === bill.id)) {
      for (const item of ret.items) {
        alreadyReturned.set(
          item.productId,
          roundQty((alreadyReturned.get(item.productId) ?? 0) + item.quantity),
        );
      }
    }

    const restoreByProduct = new Map<number, number>();
    for (const item of bill.items) {
      restoreByProduct.set(
        item.productId,
        roundQty((restoreByProduct.get(item.productId) ?? 0) + item.quantity),
      );
    }
    for (const [productId, returnedQty] of alreadyReturned.entries()) {
      restoreByProduct.set(
        productId,
        Math.max(0, roundQty((restoreByProduct.get(productId) ?? 0) - returnedQty)),
      );
    }

    for (const [productId, restoreQty] of restoreByProduct.entries()) {
      if (restoreQty <= 0) continue;
      const prod = store.products.find((p) => p.id === productId);
      if (prod) {
        prod.quantity = roundQty(prod.quantity + restoreQty);
      }
    }

    bill.voidedAt = nowDbDateTime();
    bill.voidedBy = getMockSessionUsername() ?? "owner";
    bill.voidReason = reason;

    appendAuditLog(store, {
      actorUsername: bill.voidedBy,
      actorRole: getMockSessionRole() ?? "owner",
      action: "BILL_VOIDED",
      entityType: "bill",
      entityId: bill.billNo,
      summary: `Voided bill ${bill.billNo} (${reason})`,
    });
    saveStore();
    return hydrateBill(bill);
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
    if (bill.voidedAt) {
      throw { code: "RULE", message: "Voided bills cannot have returns recorded against them." };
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
        existing.quantity = roundQty(existing.quantity + item.quantity);
      } else {
        billedQtyByProd.set(item.productId, {
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          name: item.productName,
        });
      }
    }

    const priorReturns = store.saleReturns.filter((r) => r.billId === bill.id);
    const alreadyReturned = new Map<number, number>();
    let alreadyReturnedAmount = 0;
    for (const ret of priorReturns) {
      alreadyReturnedAmount += ret.totalRefund;
      for (const item of ret.items) {
        alreadyReturned.set(
          item.productId,
          roundQty((alreadyReturned.get(item.productId) ?? 0) + item.quantity),
        );
      }
    }

    const consolidated = new Map<number, number>();
    for (const req of input.items) {
      const cleanQty = roundQty(req.quantity);
      if (cleanQty <= 0) {
        throw { code: "VALIDATION", message: "Return quantity must be greater than 0." };
      }
      consolidated.set(req.productId, roundQty((consolidated.get(req.productId) ?? 0) + cleanQty));
    }

    let rawReturnSubtotal = 0;
    const returnItems: SaleReturnDto["items"] = [];
    for (const [productId, cleanQty] of consolidated.entries()) {
      const billed = billedQtyByProd.get(productId);
      if (!billed) {
        throw { code: "RULE", message: "Returned item is not present on this bill." };
      }
      const remaining = roundQty(billed.quantity - (alreadyReturned.get(productId) ?? 0));
      if (cleanQty > remaining + 1e-9) {
        throw {
          code: "RULE",
          message: `Cannot return ${cleanQty} unit(s); only ${Math.max(0, remaining)} unit(s) remaining.`,
        };
      }
      const lineTotal = lineAmount(cleanQty, billed.unitPrice);
      rawReturnSubtotal += lineTotal;
      returnItems.push({
        productId,
        productName: billed.name,
        quantity: cleanQty,
        unitPrice: billed.unitPrice,
        lineTotal,
      });
    }

    let isReturningAllRemaining = true;
    for (const [productId, billed] of billedQtyByProd.entries()) {
      const returnedBefore = alreadyReturned.get(productId) ?? 0;
      const returningNow = consolidated.get(productId) ?? 0;
      if (roundQty(billed.quantity - returnedBefore - returningNow) > 1e-6) {
        isReturningAllRemaining = false;
        break;
      }
    }

    const remainingBillRefundable = Math.max(0, bill.total - alreadyReturnedAmount);
    let totalRefund = rawReturnSubtotal;
    if (isReturningAllRemaining) {
      totalRefund = remainingBillRefundable;
    } else if (bill.subtotal > 0 && (bill.discount > 0 || bill.taxAmount > 0)) {
      totalRefund = Math.min(
        remainingBillRefundable,
        Math.max(0, Math.round((rawReturnSubtotal * bill.total) / bill.subtotal)),
      );
    } else {
      totalRefund = Math.min(remainingBillRefundable, rawReturnSubtotal);
    }

    for (const item of returnItems) {
      const prod = store.products.find((p) => p.id === item.productId);
      if (prod) {
        prod.quantity = roundQty(prod.quantity + item.quantity);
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
      summary: `Return ${returnNo} for ${bill.billNo} (${formatCard(totalRefund)}, ${input.refundMethod})`,
    });
    saveStore();
    return created;
  },
};

export default salesMock;
