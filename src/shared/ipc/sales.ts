export type PaymentMethod = "CASH" | "QR" | "CREDIT";

export interface SalePickerProductDto {
  id: number;
  name: string;
  code: string | null;
  category: string;
  quantity: number;
  price: number;
}

export interface SaleLineInput {
  productId: number;
  quantity: number;
  unitPrice: number;
}

export interface SaleBillItemDto {
  productId: number;
  productName: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

export interface SaleBillDto {
  id: number;
  billNo: string;
  soldAt: string;
  customerId: number | null;
  customerName: string | null;
  paymentMethod: PaymentMethod;
  subtotal: number;
  discount: number;
  taxRate: number;
  taxAmount: number;
  total: number;
  items: SaleBillItemDto[];
}

export interface SaleRowDto {
  id: number;
  soldAt: string;
  productId: number;
  productName: string;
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
}

export interface SalesSaveInput {
  soldAt: string;
  lines: SaleLineInput[];
  customerId?: number | null;
  paymentMethod?: PaymentMethod;
  discount?: number;
  applyTax?: boolean;
  taxRate?: number;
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
}
