export interface CashShiftDto {
  id: number;
  openedBy: string;
  openedAt: string;
  openingCash: number;
  closedBy: string | null;
  closedAt: string | null;
  cashSales: number;
  qrTotal: number;
  creditTotal: number;
  cashRefunds: number;
  expectedCash: number;
  countedCash: number | null;
  variance: number | null;
  notes: string | null;
  status: "OPEN" | "CLOSED";
}

export interface ShiftsChannels {
  "shifts:current": { in: void; out: CashShiftDto | null };
  "shifts:open": { in: { openingCash: number; openedAt?: string }; out: CashShiftDto };
  "shifts:close": {
    in: { countedCash: number; notes?: string | null; closedAt?: string };
    out: CashShiftDto;
  };
  "shifts:history": { in: { limit?: number } | void; out: CashShiftDto[] };
}
