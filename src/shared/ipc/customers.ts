import type { SaleBillDto } from "./sales";

export interface CustomerSummaryDto {
  id: number;
  name: string;
  phone: string | null;
  address: string | null;
  due: number;
  lastPurchaseDate: string | null;
}

export interface CustomerPaymentDto {
  id: number;
  customerId: number;
  amount: number;
  note: string | null;
  paidAt: string;
}

export interface CustomerDetailDto {
  id: number;
  name: string;
  phone: string | null;
  address: string | null;
  notes: string | null;
  due: number;
  bills: SaleBillDto[];
  payments: CustomerPaymentDto[];
}

export interface CustomerInput {
  id?: number;
  name: string;
  phone: string | null;
  address: string | null;
  notes: string | null;
}

export interface CustomersChannels {
  "customers:listActive": { in: void; out: { id: number; name: string; due: number }[] };
  "customers:list": {
    in: { search?: string };
    out: { customers: CustomerSummaryDto[]; totalDue: number };
  };
  "customers:get": { in: { id: number }; out: CustomerDetailDto };
  "customers:save": { in: CustomerInput; out: CustomerDetailDto };
  "customers:delete": { in: { id: number }; out: { result: "deleted" | "archived" } };
  "customers:recordPayment": {
    in: { customerId: number; amount: number; note?: string | null };
    out: CustomerDetailDto;
  };
}
