export interface ExpenseDto {
  id: number;
  expenseDate: string;
  category: string;
  description: string;
  amount: number;
  createdBy: string | null;
  createdAt: string;
}

export interface ExpenseInput {
  id?: number;
  expenseDate: string;
  category: string;
  description: string;
  amount: number;
}

export interface ExpensesChannels {
  "expenses:list": {
    in: { from?: string; to?: string; category?: string } | void;
    out: { expenses: ExpenseDto[]; total: number };
  };
  "expenses:save": { in: ExpenseInput; out: ExpenseDto };
  "expenses:delete": { in: { id: number }; out: { deleted: boolean } };
}
