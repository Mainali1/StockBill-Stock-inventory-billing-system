import type {
  InvoiceDto,
  InvoiceInput,
  LowStockReorderGroupDto,
  PurchaseOrderCreateInput,
  PurchaseOrderDto,
  PurchaseOrderStatus,
  SuppliedProductDto,
  SupplierDetailDto,
  SupplierInput,
  SupplierPaymentAllocationDto,
  SupplierSummaryDto,
} from "@shared/ipc/suppliers";
import { isFractionalUnit, isValidUnitQty, lineAmount, roundQty } from "@shared/units";
import type { MockModule } from "../mockApi";
import { nowDbDateTime } from "../../../main/domain/dates";
import { requireOwnerRole } from "./auth";
import { applyMockInvoiceItems } from "./inventory";
import { getStore, saveStore, type StoreProduct, type StoreSupplier } from "./store";

function calculateDue(s: StoreSupplier): number {
  return s.invoices.reduce((acc, inv) => acc + (inv.total - inv.paidAmount), 0);
}

function getLastInvoiceDate(s: StoreSupplier): string | null {
  if (s.invoices.length === 0) return null;
  const sorted = [...s.invoices].sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate));
  return sorted[0]?.invoiceDate ?? null;
}

function productBelongsToSupplier(p: StoreProduct, supplierId: number): boolean {
  if (p.archived) return false;
  if (p.supplierId === supplierId) return true;
  return Array.isArray(p.supplierIds) && p.supplierIds.includes(supplierId);
}

function getSuppliedProducts(supplierId: number): SuppliedProductDto[] {
  const store = getStore();
  return store.products
    .filter((p) => productBelongsToSupplier(p, supplierId))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }))
    .map((p) => ({
      id: p.id,
      name: p.name,
      code: p.code,
      category: p.category,
      cost: p.cost,
      price: p.price,
      quantity: p.quantity,
      reorderLevel: p.reorderLevel,
      unit: p.unit ?? "pcs",
      isPrimary: p.supplierId === supplierId,
    }));
}

function getSupplierDetailInternal(id: number): SupplierDetailDto {
  const store = getStore();
  const s = store.suppliers.find((x) => x.id === id && !x.archived);
  if (!s) {
    throw { code: "NOT_FOUND", message: "Supplier not found." };
  }
  return {
    id: s.id,
    name: s.name,
    contactName: s.contactName,
    phone: s.phone,
    address: s.address,
    supplies: s.supplies,
    due: calculateDue(s),
    invoices: [...s.invoices].sort((a, b) => {
      const d = b.invoiceDate.localeCompare(a.invoiceDate);
      return d !== 0 ? d : b.id - a.id;
    }),
    payments: [...(s.payments ?? [])].sort((a, b) => {
      const d = b.paidAt.localeCompare(a.paidAt);
      return d !== 0 ? d : b.id - a.id;
    }),
    suppliedProducts: getSuppliedProducts(s.id),
  };
}

const suppliersMock: MockModule = {
  "suppliers:listActive": () => {
    requireOwnerRole();
    const store = getStore();
    return store.suppliers
      .filter((s) => !s.archived)
      .map((s) => ({ id: s.id, name: s.name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  },

  "suppliers:productOptions": () => {
    requireOwnerRole();
    const store = getStore();
    return store.products
      .filter((p) => !p.archived)
      .map((p) => ({ id: p.id, name: p.name, code: p.code, cost: p.cost, unit: p.unit ?? "pcs" }))
      .sort((a, b) => a.name.localeCompare(b.name));
  },

  "suppliers:list": (payload: unknown) => {
    requireOwnerRole();
    const store = getStore();
    const input = payload as { search?: string } | undefined;
    let list = store.suppliers.filter((s) => !s.archived);
    if (input?.search && input.search.trim()) {
      const q = input.search.trim().toLowerCase();
      list = list.filter(
        (s) =>
          s.name.toLowerCase().includes(q) ||
          (s.supplies && s.supplies.toLowerCase().includes(q)),
      );
    }
    const summaries: SupplierSummaryDto[] = list.map((s) => ({
      id: s.id,
      name: s.name,
      supplies: s.supplies,
      lastInvoiceDate: getLastInvoiceDate(s),
      due: calculateDue(s),
      suppliedCount: getSuppliedProducts(s.id).length,
    }));
    summaries.sort((a, b) => a.name.localeCompare(b.name));
    const totalDue = summaries.reduce((acc, s) => acc + s.due, 0);
    return { suppliers: summaries, totalDue };
  },

  "suppliers:get": (payload: unknown) => {
    requireOwnerRole();
    const input = payload as { id: number };
    return getSupplierDetailInternal(input.id);
  },

  "suppliers:save": (payload: unknown) => {
    requireOwnerRole();
    const store = getStore();
    const input = payload as SupplierInput;
    const name = input.name?.trim() ?? "";
    if (!name) {
      throw {
        code: "VALIDATION",
        message: "Name is required.",
        fields: { name: "Name is required." },
      };
    }
    const dup = store.suppliers.find(
      (s) => s.id !== input.id && s.name.toLowerCase() === name.toLowerCase(),
    );
    if (dup) {
      throw {
        code: "CONFLICT",
        message: "A supplier with that name already exists.",
        fields: { name: "A supplier with that name already exists." },
      };
    }

    if (input.id) {
      const s = store.suppliers.find((x) => x.id === input.id && !x.archived);
      if (!s) throw { code: "NOT_FOUND", message: "Supplier not found." };
      s.name = name;
      s.contactName = input.contactName?.trim() || null;
      s.phone = input.phone?.trim() || null;
      s.address = input.address?.trim() || null;
      s.supplies = input.supplies?.trim() || null;
      saveStore();
      return getSupplierDetailInternal(s.id);
    } else {
      const newS: StoreSupplier = {
        id: store.nextIds.supplier++,
        name,
        contactName: input.contactName?.trim() || null,
        phone: input.phone?.trim() || null,
        address: input.address?.trim() || null,
        supplies: input.supplies?.trim() || null,
        archived: false,
        invoices: [],
        payments: [],
      };
      store.suppliers.push(newS);
      saveStore();
      return getSupplierDetailInternal(newS.id);
    }
  },

  "suppliers:delete": (payload: unknown) => {
    requireOwnerRole();
    const store = getStore();
    const input = payload as { id: number };
    const s = store.suppliers.find((x) => x.id === input.id && !x.archived);
    if (!s) throw { code: "NOT_FOUND", message: "Supplier not found." };
    const hasLinkedProducts = store.products.some((p) => productBelongsToSupplier(p, s.id));
    if (s.invoices.length > 0 || hasLinkedProducts) {
      s.archived = true;
      saveStore();
      return { result: "archived" };
    } else {
      store.suppliers = store.suppliers.filter((x) => x.id !== input.id);
      saveStore();
      return { result: "deleted" };
    }
  },

  "suppliers:setProducts": (payload: unknown) => {
    requireOwnerRole();
    const store = getStore();
    const input = payload as { supplierId: number; productIds: number[] };
    const s = store.suppliers.find((x) => x.id === input.supplierId && !x.archived);
    if (!s) throw { code: "NOT_FOUND", message: "Supplier not found." };
    const desired = new Set(input.productIds);

    for (const pid of desired) {
      const p = store.products.find((prod) => prod.id === pid && !prod.archived);
      if (!p) throw { code: "NOT_FOUND", message: "Product not found." };
    }

    for (const p of store.products) {
      if (p.archived) continue;
      const currentlyLinked = productBelongsToSupplier(p, s.id);
      if (currentlyLinked && !desired.has(p.id)) {
        const remaining = (p.supplierIds ?? []).filter(
          (sid) => sid !== s.id && store.suppliers.some((sup) => sup.id === sid && !sup.archived),
        );
        if (remaining.length === 0) {
          throw {
            code: "RULE",
            message: `${p.name} must keep at least one supplier.`,
          };
        }
        p.supplierIds = remaining;
        if (p.supplierId === s.id) {
          p.supplierId = remaining[0] ?? null;
        }
      } else if (desired.has(p.id)) {
        p.supplierIds = Array.from(new Set([...(p.supplierIds ?? []), s.id]));
        if (!p.supplierId) p.supplierId = s.id;
      }
    }

    saveStore();
    return getSupplierDetailInternal(s.id);
  },

  "invoices:create": (payload: unknown) => {
    requireOwnerRole();
    const store = getStore();
    const input = payload as InvoiceInput;
    const s = store.suppliers.find((x) => x.id === input.supplierId && !x.archived);
    if (!s) throw { code: "NOT_FOUND", message: "Supplier not found." };
    const invNo = input.invoiceNo?.trim() ?? "";
    if (!invNo) {
      throw {
        code: "VALIDATION",
        message: "Invoice number is required.",
        fields: { invoiceNo: "Invoice number is required." },
      };
    }
    if (s.invoices.some((i) => i.invoiceNo === invNo)) {
      throw {
        code: "CONFLICT",
        message: "This supplier already has an invoice with that number.",
        fields: { invoiceNo: "This supplier already has an invoice with that number." },
      };
    }
    if (!input.items || input.items.length === 0) {
      throw {
        code: "VALIDATION",
        message: "Add at least one item.",
        fields: { items: "Add at least one item." },
      };
    }
    let total = 0;
    for (const item of input.items) {
      const prod = store.products.find((p) => p.id === item.productId && !p.archived);
      if (!prod) {
        throw { code: "NOT_FOUND", message: "Product not found." };
      }
      if (!isValidUnitQty(item.quantity, prod.unit, { positive: true })) {
        throw {
          code: "VALIDATION",
          message: isFractionalUnit(prod.unit)
            ? "Enter a quantity greater than 0 (up to 3 decimals)."
            : "Enter a whole number of 1 or more.",
        };
      }
      total += lineAmount(roundQty(item.quantity), item.unitCost);
    }
    if (input.paidNow > total) {
      throw {
        code: "VALIDATION",
        message: "Amount paid cannot be more than the invoice total.",
        fields: { paidNow: "Amount paid cannot be more than the invoice total." },
      };
    }
    const newInvoice: InvoiceDto = {
      id: store.nextIds.invoice++,
      supplierId: s.id,
      supplierName: s.name,
      invoiceNo: invNo,
      invoiceDate: input.invoiceDate,
      total,
      paidAmount: input.paidNow,
      status: input.paidNow >= total ? "PAID" : "DUE",
      items: input.items.map((it) => {
        const prod = store.products.find((p) => p.id === it.productId);
        return {
          productId: it.productId,
          productName: prod?.name ?? "Unknown",
          quantity: it.quantity,
          unitCost: it.unitCost,
          unit: prod?.unit ?? "pcs",
          batchNo: it.batchNo?.trim() || null,
          expiryDate: it.expiryDate?.trim() || null,
        };
      }),
    };
    s.invoices.unshift(newInvoice);
    applyMockInvoiceItems(input.items, s.id);
    saveStore();
    return newInvoice;
  },

  "payments:record": (payload: unknown) => {
    requireOwnerRole();
    const store = getStore();
    const input = payload as { supplierId: number; amount: number };
    if (input.amount <= 0) {
      throw {
        code: "VALIDATION",
        message: "Enter an amount greater than 0.",
        fields: { amount: "Enter an amount greater than 0." },
      };
    }
    const s = store.suppliers.find((x) => x.id === input.supplierId && !x.archived);
    if (!s) throw { code: "NOT_FOUND", message: "Supplier not found." };
    const due = calculateDue(s);
    if (input.amount > due) {
      const locale = store.settings.numberLocale ?? "en-IN";
      const sym = store.settings.currencySymbol ?? "Rs.";
      const formattedDue = (due / 100).toLocaleString(locale, {
        minimumFractionDigits: due % 100 !== 0 ? 2 : 0,
      });
      throw {
        code: "RULE",
        message: `Payment is more than the balance due (${sym} ${formattedDue}).`,
      };
    }
    const unpaid = [...s.invoices]
      .filter((i) => i.paidAmount < i.total)
      .sort((a, b) => a.invoiceDate.localeCompare(b.invoiceDate) || a.id - b.id);
    let remaining = input.amount;
    const allocations: SupplierPaymentAllocationDto[] = [];
    for (const inv of unpaid) {
      if (remaining <= 0) break;
      const invDue = inv.total - inv.paidAmount;
      const pay = Math.min(remaining, invDue);
      if (pay > 0) {
        inv.paidAmount += pay;
        inv.status = inv.paidAmount >= inv.total ? "PAID" : "DUE";
        allocations.push({ invoiceId: inv.id, invoiceNo: inv.invoiceNo, amount: pay });
        remaining -= pay;
      }
    }
    if (!Array.isArray(s.payments)) s.payments = [];
    s.payments.unshift({
      id: store.nextIds.supplierPayment++,
      supplierId: s.id,
      amount: input.amount,
      paidAt: nowDbDateTime(),
      allocations,
    });
    saveStore();
    return getSupplierDetailInternal(s.id);
  },

  "po:list": (payload: unknown) => {
    requireOwnerRole();
    const store = getStore();
    const filter = (payload as { supplierId?: number; status?: PurchaseOrderStatus } | undefined) ?? {};
    return [...store.purchaseOrders]
      .filter((po) => {
        if (filter.supplierId && po.supplierId !== filter.supplierId) return false;
        if (filter.status && po.status !== filter.status) return false;
        return true;
      })
      .sort((a, b) => b.orderDate.localeCompare(a.orderDate) || b.id - a.id);
  },

  "po:suggestLowStock": () => {
    requireOwnerRole();
    const store = getStore();
    const groups = new Map<number, LowStockReorderGroupDto>();
    for (const p of store.products) {
      if (p.archived || p.quantity > p.reorderLevel) continue;
      const sup =
        store.suppliers.find((s) => !s.archived && s.id === p.supplierId) ??
        store.suppliers.find((s) => !s.archived && (p.supplierIds ?? []).includes(s.id));
      if (!sup) continue;
      const target = p.reorderLevel > 0 ? p.reorderLevel * 2 : 5;
      const suggestedQty = Math.max(1, Math.ceil(target - p.quantity));
      let g = groups.get(sup.id);
      if (!g) {
        g = {
          supplierId: sup.id,
          supplierName: sup.name,
          supplierPhone: sup.phone,
          items: [],
          estimatedTotal: 0,
        };
        groups.set(sup.id, g);
      }
      g.items.push({
        productId: p.id,
        productName: p.name,
        productCode: p.code,
        unit: p.unit ?? "pcs",
        onHand: p.quantity,
        reorderLevel: p.reorderLevel,
        suggestedQty,
        unitCost: p.cost,
      });
      g.estimatedTotal += suggestedQty * p.cost;
    }
    return Array.from(groups.values()).sort((a, b) => a.supplierName.localeCompare(b.supplierName));
  },

  "po:create": (payload: unknown) => {
    requireOwnerRole();
    const store = getStore();
    const input = payload as PurchaseOrderCreateInput;
    const s = store.suppliers.find((x) => x.id === input.supplierId && !x.archived);
    if (!s) throw { code: "NOT_FOUND", message: "Supplier not found." };
    if (!input.items || input.items.length === 0) {
      throw { code: "VALIDATION", message: "Add at least one item.", fields: { items: "Add at least one item." } };
    }
    const items = input.items.map((it) => {
      const p = store.products.find((prod) => prod.id === it.productId && !prod.archived);
      if (!p) throw { code: "NOT_FOUND", message: "Product not found." };
      return {
        productId: p.id,
        productName: p.name,
        productCode: p.code,
        unit: p.unit ?? "pcs",
        quantity: Math.round(it.quantity * 1000) / 1000,
        unitCost: it.unitCost,
      };
    });
    const seq = store.nextIds.po++;
    const po: PurchaseOrderDto = {
      id: seq,
      poNo: `PO-${String(seq).padStart(4, "0")}`,
      supplierId: s.id,
      supplierName: s.name,
      orderDate: input.orderDate,
      expectedDate: input.expectedDate?.trim() || null,
      status: input.status === "ORDERED" ? "ORDERED" : "DRAFT",
      notes: input.notes?.trim() || null,
      receivedInvoiceId: null,
      receivedInvoiceNo: null,
      createdAt: nowDbDateTime(),
      total: items.reduce((acc, it) => acc + Math.round(it.quantity * it.unitCost), 0),
      items,
    };
    store.purchaseOrders.unshift(po);
    saveStore();
    return po;
  },

  "po:updateStatus": (payload: unknown) => {
    requireOwnerRole();
    const store = getStore();
    const input = payload as { id: number; status: "DRAFT" | "ORDERED" | "CANCELLED" };
    const po = store.purchaseOrders.find((p) => p.id === input.id);
    if (!po) throw { code: "NOT_FOUND", message: "Purchase order not found." };
    if (po.status === "RECEIVED") {
      throw { code: "RULE", message: "Received purchase orders cannot be modified." };
    }
    po.status = input.status;
    saveStore();
    return { ...po };
  },

  "po:convertToInvoice": (payload: unknown) => {
    requireOwnerRole();
    const store = getStore();
    const input = payload as { poId: number; invoiceNo: string; invoiceDate: string; paidNow: number };
    const po = store.purchaseOrders.find((p) => p.id === input.poId);
    if (!po) throw { code: "NOT_FOUND", message: "Purchase order not found." };
    if (po.status === "RECEIVED") throw { code: "RULE", message: "Purchase order has already been received." };
    if (po.status === "CANCELLED") throw { code: "RULE", message: "Cancelled purchase orders cannot be received." };

    const invoiceHandler = suppliersMock["invoices:create"]!;
    const invoice = invoiceHandler({
      supplierId: po.supplierId,
      invoiceNo: input.invoiceNo,
      invoiceDate: input.invoiceDate,
      paidNow: input.paidNow,
      items: po.items.map((it) => ({
        productId: it.productId,
        quantity: it.quantity,
        unitCost: it.unitCost,
      })),
    }) as InvoiceDto;

    po.status = "RECEIVED";
    po.receivedInvoiceId = invoice.id;
    po.receivedInvoiceNo = invoice.invoiceNo;
    saveStore();
    return { po: { ...po }, invoice };
  },
};

export default suppliersMock;
