import type {
  CustomerDetailDto,
  CustomerInput,
  CustomerSummaryDto,
} from "@shared/ipc/customers";
import { nowDbDateTime } from "../../../main/domain/dates";
import type { MockModule } from "../mockApi";
import { getCustomerDue, getStore, saveStore, type StoreCustomer } from "./store";

function lastPurchaseDate(customerId: number): string | null {
  const store = getStore();
  const bills = store.bills
    .filter((b) => b.customerId === customerId && !b.voidedAt)
    .sort((a, b) => b.soldAt.localeCompare(a.soldAt));
  return bills[0] ? bills[0].soldAt.slice(0, 10) : null;
}

function getCustomerDetailInternal(id: number): CustomerDetailDto {
  const store = getStore();
  const c = store.customers.find((x) => x.id === id && !x.archived);
  if (!c) {
    throw { code: "NOT_FOUND", message: "Customer not found." };
  }
  const bills = store.bills
    .filter((b) => b.customerId === id)
    .sort((a, b) => b.soldAt.localeCompare(a.soldAt) || b.id - a.id);
  const payments = store.customerPayments
    .filter((p) => p.customerId === id)
    .sort((a, b) => b.paidAt.localeCompare(a.paidAt) || b.id - a.id);
  return {
    id: c.id,
    name: c.name,
    phone: c.phone,
    address: c.address,
    notes: c.notes,
    due: getCustomerDue(store, c.id),
    bills,
    payments,
  };
}

const customersMock: MockModule = {
  "customers:listActive": () => {
    const store = getStore();
    return store.customers
      .filter((c) => !c.archived)
      .map((c) => ({ id: c.id, name: c.name, due: getCustomerDue(store, c.id) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  },

  "customers:list": (payload: unknown) => {
    const store = getStore();
    const input = payload as { search?: string } | undefined;
    let list = store.customers.filter((c) => !c.archived);
    if (input?.search && input.search.trim()) {
      const q = input.search.trim().toLowerCase();
      list = list.filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          (c.phone && c.phone.toLowerCase().includes(q)) ||
          (c.address && c.address.toLowerCase().includes(q)),
      );
    }
    const customers: CustomerSummaryDto[] = list
      .map((c) => ({
        id: c.id,
        name: c.name,
        phone: c.phone,
        address: c.address,
        due: getCustomerDue(store, c.id),
        lastPurchaseDate: lastPurchaseDate(c.id),
      }))
      .sort((a, b) => b.due - a.due || a.name.localeCompare(b.name));
    const totalDue = customers.reduce((acc, c) => acc + c.due, 0);
    return { customers, totalDue };
  },

  "customers:get": (payload: unknown) => {
    const input = payload as { id: number };
    return getCustomerDetailInternal(input.id);
  },

  "customers:save": (payload: unknown) => {
    const store = getStore();
    const input = payload as CustomerInput;
    const name = input.name?.trim() ?? "";
    if (!name) {
      throw {
        code: "VALIDATION",
        message: "Customer name is required.",
        fields: { name: "Customer name is required." },
      };
    }

    if (input.id) {
      const c = store.customers.find((x) => x.id === input.id && !x.archived);
      if (!c) throw { code: "NOT_FOUND", message: "Customer not found." };
      c.name = name;
      c.phone = input.phone?.trim() || null;
      c.address = input.address?.trim() || null;
      c.notes = input.notes?.trim() || null;
      saveStore();
      return getCustomerDetailInternal(c.id);
    } else {
      const created: StoreCustomer = {
        id: store.nextIds.customer++,
        name,
        phone: input.phone?.trim() || null,
        address: input.address?.trim() || null,
        notes: input.notes?.trim() || null,
        archived: false,
      };
      store.customers.push(created);
      saveStore();
      return getCustomerDetailInternal(created.id);
    }
  },

  "customers:delete": (payload: unknown) => {
    const store = getStore();
    const input = payload as { id: number };
    const c = store.customers.find((x) => x.id === input.id && !x.archived);
    if (!c) throw { code: "NOT_FOUND", message: "Customer not found." };
    const due = getCustomerDue(store, c.id);
    if (due > 0) {
      throw {
        code: "RULE",
        message: "Cannot delete a customer with an unpaid credit balance.",
      };
    }
    const hasBills = store.bills.some((b) => b.customerId === c.id);
    if (hasBills) {
      c.archived = true;
      saveStore();
      return { result: "archived" };
    }
    store.customers = store.customers.filter((x) => x.id !== c.id);
    saveStore();
    return { result: "deleted" };
  },

  "customers:recordPayment": (payload: unknown) => {
    const store = getStore();
    const input = payload as { customerId: number; amount: number; note?: string | null };
    if (input.amount <= 0) {
      throw {
        code: "VALIDATION",
        message: "Enter an amount greater than 0.",
        fields: { amount: "Enter an amount greater than 0." },
      };
    }
    const c = store.customers.find((x) => x.id === input.customerId && !x.archived);
    if (!c) throw { code: "NOT_FOUND", message: "Customer not found." };
    const due = getCustomerDue(store, c.id);
    if (input.amount > due) {
      const locale = store.settings.numberLocale ?? "en-IN";
      const sym = store.settings.currencySymbol ?? "Rs.";
      const formattedDue = (due / 100).toLocaleString(locale, {
        minimumFractionDigits: due % 100 !== 0 ? 2 : 0,
      });
      throw {
        code: "RULE",
        message: `Payment exceeds balance due (${sym} ${formattedDue}).`,
      };
    }
    store.customerPayments.push({
      id: store.nextIds.customerPayment++,
      customerId: c.id,
      amount: input.amount,
      note: input.note?.trim() || null,
      paidAt: nowDbDateTime(),
    });
    saveStore();
    return getCustomerDetailInternal(c.id);
  },
};

export default customersMock;
