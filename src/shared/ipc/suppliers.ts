import type { InvoiceStatus } from "./common";

export interface SupplierSummaryDto {
  id: number;
  name: string;
  supplies: string | null;
  lastInvoiceDate: string | null;
  due: number;
  suppliedCount?: number;
}

export interface SuppliedProductDto {
  id: number;
  name: string;
  code: string | null;
  category: string;
  cost: number;
  price: number;
  quantity: number;
  reorderLevel: number;
  unit: string;
  isPrimary: boolean;
}

export interface InvoiceItemDto {
  productId: number;
  productName: string;
  quantity: number;
  unitCost: number;
  unit?: string;
  batchNo?: string | null;
  expiryDate?: string | null;
}

export interface InvoiceDto {
  id: number;
  supplierId: number;
  supplierName: string;
  invoiceNo: string;
  invoiceDate: string;
  total: number;
  paidAmount: number;
  status: InvoiceStatus;
  items: InvoiceItemDto[];
}

export interface SupplierPaymentAllocationDto {
  invoiceId: number;
  invoiceNo: string;
  amount: number;
}

export interface SupplierPaymentDto {
  id: number;
  supplierId: number;
  amount: number;
  paidAt: string;
  allocations?: SupplierPaymentAllocationDto[];
}

export interface SupplierDetailDto {
  id: number;
  name: string;
  contactName: string | null;
  phone: string | null;
  address: string | null;
  supplies: string | null;
  due: number;
  invoices: InvoiceDto[];
  payments?: SupplierPaymentDto[];
  suppliedProducts?: SuppliedProductDto[];
}

export interface SupplierInput {
  id?: number;
  name: string;
  contactName: string | null;
  phone: string | null;
  address: string | null;
  supplies: string | null;
}

export interface InvoiceInput {
  supplierId: number;
  invoiceNo: string;
  invoiceDate: string;
  items: {
    productId: number;
    quantity: number;
    unitCost: number;
    batchNo?: string | null;
    expiryDate?: string | null;
  }[];
  paidNow: number;
}

export type PurchaseOrderStatus = "DRAFT" | "ORDERED" | "RECEIVED" | "CANCELLED";

export interface PurchaseOrderItemDto {
  productId: number;
  productName: string;
  productCode: string | null;
  unit: string;
  quantity: number;
  unitCost: number;
}

export interface PurchaseOrderDto {
  id: number;
  poNo: string;
  supplierId: number;
  supplierName: string;
  orderDate: string;
  expectedDate: string | null;
  status: PurchaseOrderStatus;
  notes: string | null;
  receivedInvoiceId: number | null;
  receivedInvoiceNo: string | null;
  createdAt: string;
  total: number;
  items: PurchaseOrderItemDto[];
}

export interface PurchaseOrderCreateInput {
  supplierId: number;
  orderDate: string;
  expectedDate?: string | null;
  notes?: string | null;
  status?: "DRAFT" | "ORDERED";
  items: {
    productId: number;
    quantity: number;
    unitCost: number;
  }[];
}

export interface LowStockReorderItemDto {
  productId: number;
  productName: string;
  productCode: string | null;
  unit: string;
  onHand: number;
  reorderLevel: number;
  suggestedQty: number;
  unitCost: number;
}

export interface LowStockReorderGroupDto {
  supplierId: number;
  supplierName: string;
  supplierPhone: string | null;
  items: LowStockReorderItemDto[];
  estimatedTotal: number;
}

export interface SuppliersChannels {
  "suppliers:listActive": { in: void; out: { id: number; name: string }[] };
  "suppliers:productOptions": {
    in: void;
    out: { id: number; name: string; code: string | null; cost: number; unit?: string }[];
  };
  "suppliers:list": { in: { search?: string }; out: { suppliers: SupplierSummaryDto[]; totalDue: number } };
  "suppliers:get": { in: { id: number }; out: SupplierDetailDto };
  "suppliers:save": { in: SupplierInput; out: SupplierDetailDto };
  "suppliers:delete": { in: { id: number }; out: { result: "deleted" | "archived" } };
  "suppliers:setProducts": {
    in: { supplierId: number; productIds: number[] };
    out: SupplierDetailDto;
  };
  "invoices:create": { in: InvoiceInput; out: InvoiceDto };
  "payments:record": { in: { supplierId: number; amount: number }; out: SupplierDetailDto };
  "po:list": { in: { supplierId?: number; status?: PurchaseOrderStatus } | void; out: PurchaseOrderDto[] };
  "po:suggestLowStock": { in: void; out: LowStockReorderGroupDto[] };
  "po:create": { in: PurchaseOrderCreateInput; out: PurchaseOrderDto };
  "po:updateStatus": { in: { id: number; status: "DRAFT" | "ORDERED" | "CANCELLED" }; out: PurchaseOrderDto };
  "po:convertToInvoice": {
    in: { poId: number; invoiceNo: string; invoiceDate: string; paidNow: number };
    out: { po: PurchaseOrderDto; invoice: InvoiceDto };
  };
}

