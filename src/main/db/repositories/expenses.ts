import type BetterSqlite3 from "better-sqlite3";
import type { ExpenseDto, ExpenseInput } from "@shared/ipc/expenses";
import { isValidDate, nowDbDateTime } from "../../domain/dates";
import { DomainError } from "../../domain/errors";

export function listExpenses(
  db: BetterSqlite3.Database,
  filter?: { from?: string; to?: string; category?: string },
): { expenses: ExpenseDto[]; total: number } {
  let sql = `
    SELECT
      id,
      expense_date AS expenseDate,
      category,
      description,
      amount,
      created_by AS createdBy,
      created_at AS createdAt
    FROM expenses
    WHERE 1 = 1
  `;
  const params: string[] = [];

  if (filter?.from && isValidDate(filter.from)) {
    sql += ` AND expense_date >= ?`;
    params.push(filter.from);
  }
  if (filter?.to && isValidDate(filter.to)) {
    sql += ` AND expense_date <= ?`;
    params.push(filter.to);
  }
  if (filter?.category && filter.category.trim().length > 0) {
    sql += ` AND category = ?`;
    params.push(filter.category.trim());
  }

  sql += ` ORDER BY expense_date DESC, id DESC`;

  const expenses = db.prepare(sql).all(...params) as ExpenseDto[];
  const total = expenses.reduce((sum, item) => sum + item.amount, 0);
  return { expenses, total };
}

export function sumExpensesByRange(
  db: BetterSqlite3.Database,
  from: string,
  to: string,
): { total: number; breakdown: { category: string; total: number }[] } {
  const breakdown = db
    .prepare<[string, string], { category: string; total: number }>(
      `SELECT category, COALESCE(SUM(amount), 0) AS total
       FROM expenses
       WHERE expense_date >= ? AND expense_date <= ?
       GROUP BY category
       ORDER BY total DESC, category ASC`,
    )
    .all(from, to);

  const total = breakdown.reduce((acc, row) => acc + row.total, 0);
  return { total, breakdown };
}

export function saveExpense(
  db: BetterSqlite3.Database,
  input: ExpenseInput,
  actorUsername: string,
): ExpenseDto {
  const fields: Record<string, string> = {};
  if (!isValidDate(input.expenseDate)) {
    fields["expenseDate"] = "Enter a valid date.";
  }
  const category = input.category?.trim() ?? "";
  if (category.length === 0 || category.length > 40) {
    fields["category"] = "Category is required.";
  }
  const description = input.description?.trim() ?? "";
  if (description.length === 0 || description.length > 160) {
    fields["description"] = "Description is required.";
  }
  if (typeof input.amount !== "number" || !Number.isInteger(input.amount) || input.amount <= 0) {
    fields["amount"] = "Enter an amount greater than 0.";
  }

  if (Object.keys(fields).length > 0) {
    const first = Object.values(fields)[0] ?? "Validation failed.";
    throw new DomainError("VALIDATION", first, fields);
  }

  const createdAt = nowDbDateTime();

  if (input.id) {
    const existing = db
      .prepare<[number], { id: number }>("SELECT id FROM expenses WHERE id = ?")
      .get(input.id);
    if (!existing) {
      throw new DomainError("NOT_FOUND", "Expense not found.");
    }
    db.prepare<[string, string, string, number, number]>(
      `UPDATE expenses SET expense_date = ?, category = ?, description = ?, amount = ? WHERE id = ?`,
    ).run(input.expenseDate, category, description, input.amount, input.id);

    return db
      .prepare<[number], ExpenseDto>(
        `SELECT id, expense_date AS expenseDate, category, description, amount, created_by AS createdBy, created_at AS createdAt
         FROM expenses WHERE id = ?`,
      )
      .get(input.id)!;
  }

  const info = db
    .prepare<[string, string, string, number, string, string]>(
      `INSERT INTO expenses (expense_date, category, description, amount, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(input.expenseDate, category, description, input.amount, actorUsername, createdAt);

  const id = Number(info.lastInsertRowid);
  return db
    .prepare<[number], ExpenseDto>(
      `SELECT id, expense_date AS expenseDate, category, description, amount, created_by AS createdBy, created_at AS createdAt
       FROM expenses WHERE id = ?`,
    )
    .get(id)!;
}

export function deleteExpense(db: BetterSqlite3.Database, id: number): { deleted: boolean } {
  const res = db.prepare<[number]>("DELETE FROM expenses WHERE id = ?").run(id);
  if (res.changes === 0) {
    throw new DomainError("NOT_FOUND", "Expense not found.");
  }
  return { deleted: true };
}
