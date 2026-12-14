export type PaymentMethod = "CASH" | "QR" | "CREDIT" | "SPLIT";

export type RefundMethod = "CASH" | "QR" | "CREDIT_NOTE";

export interface SalePickerProductDto {
  id: number;
  name: string;
  code: string | null;
  category: string;
  quantity: number;
  price: number;
  cost?: number;
  unit?: string;
}

export interface SaleLineInput {
  productId: number;
  quantity: number;
  unitPrice: number;
}

export interface SaleBillItemDto {
  productId: number;
  productName: string;
  unit?: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

export interface SaleReturnItemDto {
  productId: number;
  productName: string;
  unit?: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

export interface SaleReturnDto {
  id: number;
  returnNo: string;
  billId: number;
  billNo: string;
  returnedAt: string;
  refundMethod: RefundMethod;
  totalRefund: number;
  reason: string | null;
  items: SaleReturnItemDto[];
}

export interface SaleBillDto {
  id: number;
  billNo: string;
  soldAt: string;
  customerId: number | null;
  customerName: string | null;
  paymentMethod: PaymentMethod;
  cashAmount?: number;
  qrAmount?: number;
  creditAmount?: number;
  subtotal: number;
  discount: number;
  taxRate: number;
  taxAmount: number;
  total: number;
  items: SaleBillItemDto[];
  returnedAmount?: number;
  returns?: SaleReturnDto[];
  voidedAt?: string | null;
  voidedBy?: string | null;
  voidReason?: string | null;
}

export interface SaleRowDto {
  id: number;
  soldAt: string;
  productId: number;
  productName: string;
  unit?: string;
  quantity: number;
  unitPrice: number;
  unitCost: number;
  lineTotal: number;
  profit: number;
  billNo?: string | null;
  paymentMethod?: PaymentMethod;
  customerName?: string | null;
}

export interface DaySalesDto {
  date: string;
  total: number;
  profit: number;
  count: number;
  /** 24 entries, index = hour 0 to 23, value = sales in paisa */
  hourly: number[];
  rows: SaleRowDto[];
  bills?: SaleBillDto[];
  returns?: SaleReturnDto[];
}

export interface SalesSaveInput {
  soldAt: string;
  lines: SaleLineInput[];
  customerId?: number | null;
  paymentMethod?: PaymentMethod;
  cashAmount?: number;
  qrAmount?: number;
  creditAmount?: number;
  discount?: number;
  applyTax?: boolean;
  taxRate?: number;
}

export interface SalesCreateReturnInput {
  billNo: string;
  returnedAt: string;
  refundMethod: RefundMethod;
  reason?: string | null;
  items: { productId: number; quantity: number }[];
}

export interface SalesChannels {
  "sales:picker": {
    in: { search?: string; category?: string | null };
    out: { products: SalePickerProductDto[]; categories: string[] };
  };
  "sales:save": { in: SalesSaveInput; out: DaySalesDto };
  "sales:day": { in: { date: string }; out: DaySalesDto };
  "sales:update": { in: { id: number; quantity: number; unitPrice: number; soldAt: string }; out: void };
  "sales:delete": { in: { id: number }; out: void };
  "sales:getBill": { in: { billNo: string }; out: SaleBillDto };
  "sales:createReturn": { in: SalesCreateReturnInput; out: SaleReturnDto };
  "sales:voidBill": { in: { billNo: string; reason: string }; out: SaleBillDto };
}
