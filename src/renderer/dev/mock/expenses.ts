import type { ExpenseDto, ExpenseInput } from "@shared/ipc/expenses";
import { isValidDate, nowDbDateTime } from "../../../main/domain/dates";
import { formatCard } from "../../money";
import type { MockModule } from "../mockApi";
import { getMockSessionRole, getMockSessionUsername, requireOwnerRole } from "./auth";
import { appendAuditLog, getStore, saveStore } from "./store";

const expensesMock: MockModule = {
  "expenses:list": (payload: unknown) => {
    requireOwnerRole();
    const store = getStore();
    const filter = (payload ?? {}) as { from?: string; to?: string; category?: string };
    let list = [...store.expenses];
    if (filter.from && isValidDate(filter.from)) {
      list = list.filter((e) => e.expenseDate >= filter.from!);
    }
    if (filter.to && isValidDate(filter.to)) {
      list = list.filter((e) => e.expenseDate <= filter.to!);
    }
    if (filter.category && filter.category.trim()) {
      const cat = filter.category.trim();
      list = list.filter((e) => e.category === cat);
    }
    list.sort((a, b) => b.expenseDate.localeCompare(a.expenseDate) || b.id - a.id);
    const total = list.reduce((sum, e) => sum + e.amount, 0);
    return { expenses: list, total };
  },

  "expenses:save": (payload: unknown): ExpenseDto => {
    requireOwnerRole();
    const store = getStore();
    const input = payload as ExpenseInput;
    if (!isValidDate(input.expenseDate)) {
      throw { code: "VALIDATION", message: "Enter a valid date.", fields: { expenseDate: "Enter a valid date." } };
    }
    const category = input.category?.trim() ?? "";
    const description = input.description?.trim() ?? "";
    if (!category) {
      throw { code: "VALIDATION", message: "Category is required.", fields: { category: "Category is required." } };
    }
    if (!description) {
      throw { code: "VALIDATION", message: "Description is required.", fields: { description: "Description is required." } };
    }
    if (!Number.isInteger(input.amount) || input.amount <= 0) {
      throw { code: "VALIDATION", message: "Enter an amount greater than 0.", fields: { amount: "Enter an amount greater than 0." } };
    }

    const actor = getMockSessionUsername() ?? "owner";
    if (input.id) {
      const existing = store.expenses.find((e) => e.id === input.id);
      if (!existing) throw { code: "NOT_FOUND", message: "Expense not found." };
      existing.expenseDate = input.expenseDate;
      existing.category = category;
      existing.description = description;
      existing.amount = input.amount;
      appendAuditLog(store, {
        actorUsername: actor,
        actorRole: getMockSessionRole() ?? "owner",
        action: "EXPENSE_UPDATED",
        entityType: "expense",
        entityId: existing.id,
        summary: `${category}: ${description}`,
      });
      saveStore();
      return existing;
    }

    const created: ExpenseDto = {
      id: store.nextIds.expense++,
      expenseDate: input.expenseDate,
      category,
      description,
      amount: input.amount,
      createdBy: actor,
      createdAt: nowDbDateTime(),
    };
    store.expenses.unshift(created);
    appendAuditLog(store, {
      actorUsername: actor,
      actorRole: getMockSessionRole() ?? "owner",
      action: "EXPENSE_CREATED",
      entityType: "expense",
      entityId: created.id,
      summary: `${category}: ${description} (${formatCard(created.amount)})`,
    });
    saveStore();
    return created;
  },

  "expenses:delete": (payload: unknown) => {
    requireOwnerRole();
    const store = getStore();
    const { id } = payload as { id: number };
    const idx = store.expenses.findIndex((e) => e.id === id);
    if (idx === -1) throw { code: "NOT_FOUND", message: "Expense not found." };
    store.expenses.splice(idx, 1);
    appendAuditLog(store, {
      actorUsername: getMockSessionUsername() ?? "owner",
      actorRole: getMockSessionRole() ?? "owner",
      action: "EXPENSE_DELETED",
      entityType: "expense",
      entityId: id,
      summary: `Deleted expense #${id}`,
    });
    saveStore();
    return { deleted: true };
  },
};

export default expensesMock;
