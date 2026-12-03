import type {
  InvoiceDto,
  InvoiceInput,
  SupplierDetailDto,
  SupplierInput,
  SupplierSummaryDto,
} from "@shared/ipc/suppliers";
import type { MockModule } from "../mockApi";
import { requireOwnerRole } from "./auth";
import { applyMockInvoiceItems } from "./inventory";
import { getStore, saveStore, type StoreSupplier } from "./store";

function calculateDue(s: StoreSupplier): number {
  return s.invoices.reduce((acc, inv) => acc + (inv.total - inv.paidAmount), 0);
}

function getLastInvoiceDate(s: StoreSupplier): string | null {
  if (s.invoices.length === 0) return null;
  const sorted = [...s.invoices].sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate));
  return sorted[0]?.invoiceDate ?? null;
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
      .map((p) => ({ id: p.id, name: p.name, code: p.code, cost: p.cost }))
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
    if (s.invoices.length > 0) {
      s.archived = true;
      saveStore();
      return { result: "archived" };
    } else {
      store.suppliers = store.suppliers.filter((x) => x.id !== input.id);
      saveStore();
      return { result: "deleted" };
    }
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
      total += item.quantity * item.unitCost;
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
        };
      }),
    };
    s.invoices.unshift(newInvoice);
    applyMockInvoiceItems(input.items);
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
      const formattedDue = (due / 100).toLocaleString("en-IN", {
        minimumFractionDigits: due % 100 !== 0 ? 2 : 0,
      });
      throw {
        code: "RULE",
        message: `Payment is more than the balance due (Rs. ${formattedDue}).`,
      };
    }
    const unpaid = [...s.invoices]
      .filter((i) => i.paidAmount < i.total)
      .sort((a, b) => a.invoiceDate.localeCompare(b.invoiceDate) || a.id - b.id);
    let remaining = input.amount;
    for (const inv of unpaid) {
      if (remaining <= 0) break;
      const invDue = inv.total - inv.paidAmount;
      const pay = Math.min(remaining, invDue);
      inv.paidAmount += pay;
      inv.status = inv.paidAmount >= inv.total ? "PAID" : "DUE";
      remaining -= pay;
    }
    saveStore();
    return getSupplierDetailInternal(s.id);
  },
};

export default suppliersMock;
