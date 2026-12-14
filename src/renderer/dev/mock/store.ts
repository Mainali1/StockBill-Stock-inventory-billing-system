import type { UserRole } from "@shared/ipc/auth";
import type { CustomerPaymentDto } from "@shared/ipc/customers";
import type { ExpenseDto } from "@shared/ipc/expenses";
import type { StockAdjustmentDto } from "@shared/ipc/inventory";
import type { PaymentMethod, SaleBillDto, SaleReturnDto, SaleRowDto } from "@shared/ipc/sales";
import type {
  AppLanguage,
  AuditLogDto,
  AutoBackupStateDto,
  ShopSettingsDto,
  WindowMode,
} from "@shared/ipc/settings";
import type { CashShiftDto } from "@shared/ipc/shifts";
import type { InvoiceDto, PurchaseOrderDto, SupplierPaymentDto } from "@shared/ipc/suppliers";
import type { SyncConfigDto } from "@shared/ipc/sync";
import type { UpdaterConfigDto } from "@shared/ipc/updater";
import { DEFAULT_RETENTION_COUNT } from "../../../main/domain/backup";
import { DEFAULT_LOW_STOCK_THRESHOLD } from "../../../main/domain/dashboard";
import { nowDbDateTime, todayDb } from "../../../main/domain/dates";
import { DEFAULT_APP_LANGUAGE } from "../../../main/domain/language";
import { DEFAULT_GITHUB_OWNER, DEFAULT_GITHUB_REPO } from "../../../main/domain/updater";
import { DEFAULT_WINDOW_MODE } from "../../../main/domain/windowMode";

export interface StoreUser {
  id: number;
  username: string;
  password: string;
  role: UserRole;
  active: boolean;
}

export interface StoreProduct {
  id: number;
  name: string;
  code: string | null;
  category: string;
  supplierId: number | null;
  supplierIds?: number[];
  cost: number;
  price: number;
  quantity: number;
  reorderLevel: number;
  batchNo?: string | null;
  expiryDate?: string | null;
  unit?: string;
  archived: boolean;
}

export interface StoreSupplier {
  id: number;
  name: string;
  contactName: string | null;
  phone: string | null;
  address: string | null;
  supplies: string | null;
  archived: boolean;
  invoices: InvoiceDto[];
  payments?: SupplierPaymentDto[];
}

export interface StoreCustomer {
  id: number;
  name: string;
  phone: string | null;
  address: string | null;
  notes: string | null;
  archived: boolean;
}

export interface StoreSaleRecord {
  id: number;
  billNo: string | null;
  soldAt: string;
  productId: number;
  productName: string;
  quantity: number;
  unitPrice: number;
  unitCost: number;
  paymentMethod: PaymentMethod;
  customerId: number | null;
  customerName: string | null;
}

export interface StoreState {
  version: number;
  syncRevision?: number;
  hasUser: boolean;
  settings: ShopSettingsDto;
  users: StoreUser[];
  products: StoreProduct[];
  suppliers: StoreSupplier[];
  purchaseOrders: PurchaseOrderDto[];
  customers: StoreCustomer[];
  customerPayments: CustomerPaymentDto[];
  sales: StoreSaleRecord[];
  bills: SaleBillDto[];
  saleReturns: SaleReturnDto[];
  stockAdjustments: StockAdjustmentDto[];
  expenses: ExpenseDto[];
  cashShifts: CashShiftDto[];
  auditLogs: AuditLogDto[];
  backupSnapshots: Record<string, string>;
  autoBackup: AutoBackupStateDto;
  updaterConfig: UpdaterConfigDto;
  syncConfig: SyncConfigDto;
  windowMode: WindowMode;
  appLanguage: AppLanguage;
  lowStockThreshold: number;
  nextIds: {
    user: number;
    product: number;
    supplier: number;
    invoice: number;
    supplierPayment: number;
    po: number;
    customer: number;
    customerPayment: number;
    sale: number;
    bill: number;
    returnId: number;
    adjustment: number;
    expense: number;
    shift: number;
    audit: number;
  };
}

export function createDefaultAutoBackupState(): AutoBackupStateDto {
  return {
    config: {
      enabled: false,
      directory: "StockBill Backups",
      schedule: "both",
      retentionCount: DEFAULT_RETENTION_COUNT,
    },
    lastBackupAt: null,
    lastBackupFile: null,
    lastStatus: "NEVER",
    lastError: null,
    files: [],
  };
}

export function createDefaultUpdaterConfig(): UpdaterConfigDto {
  return {
    autoCheckOnLaunch: false,
    repoOwner: DEFAULT_GITHUB_OWNER,
    repoName: DEFAULT_GITHUB_REPO,
  };
}

export function createDefaultSyncConfig(): SyncConfigDto {
  return {
    mode: "standalone",
    hostPort: 38450,
    pairingKey: "SB-DEMO-7842-SYNC",
    hostUrl: "",
    terminalName: "Main Counter",
  };
}

const STORAGE_KEY = "stockbill_web_store_v1";

function shiftDateStr(baseYmd: string, deltaDays: number): string {
  const parts = baseYmd.split("-").map(Number);
  const d = new Date(parts[0] ?? 2026, (parts[1] ?? 1) - 1, parts[2] ?? 1);
  d.setDate(d.getDate() + deltaDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function createSeedState(): StoreState {
  const today = todayDb();
  const d1 = shiftDateStr(today, -1);
  const d2 = shiftDateStr(today, -2);
  const d3 = shiftDateStr(today, -3);
  const d4 = shiftDateStr(today, -4);
  const d5 = shiftDateStr(today, -5);

  const expSoon = shiftDateStr(today, 14);
  const expQuarter = shiftDateStr(today, 120);
  const expYear = shiftDateStr(today, 300);

  const products: StoreProduct[] = [
    { id: 1, name: "Basmati Rice 5kg", code: "RICE5", category: "Grocery", supplierId: 1, cost: 98000, price: 115000, quantity: 24, reorderLevel: 10, batchNo: "B-26A", expiryDate: expYear, unit: "bag", archived: false },
    { id: 2, name: "Lentils 1kg", code: "LENT1", category: "Grocery", supplierId: 1, cost: 14000, price: 17000, quantity: 35, reorderLevel: 15, batchNo: "L-09", expiryDate: expQuarter, unit: "kg", archived: false },
    { id: 3, name: "Wheat Flour 5kg", code: "FLR5", category: "Grocery", supplierId: 1, cost: 52000, price: 60000, quantity: 18, reorderLevel: 8, batchNo: "WF-14", expiryDate: expSoon, unit: "bag", archived: false },
    { id: 4, name: "Sunflower Oil 1L", code: "OIL1", category: "Grocery", supplierId: 2, cost: 27000, price: 32000, quantity: 4, reorderLevel: 12, batchNo: "OIL-22", expiryDate: expQuarter, unit: "L", archived: false },
    { id: 5, name: "Tea 250g", code: "TEA250", category: "Grocery", supplierId: 3, cost: 23500, price: 28000, quantity: 2, reorderLevel: 8, batchNo: "TEA-03", expiryDate: expYear, unit: "pack", archived: false },
    { id: 6, name: "Sugar 1kg", code: "SUG1", category: "Grocery", supplierId: 3, cost: 9500, price: 11000, quantity: 60, reorderLevel: 20, batchNo: null, expiryDate: null, unit: "kg", archived: false },
    { id: 7, name: "Salt 1kg", code: "SALT1", category: "Grocery", supplierId: 3, cost: 2200, price: 2800, quantity: 0, reorderLevel: 15, batchNo: null, expiryDate: null, unit: "pack", archived: false },
    { id: 8, name: "Notebook A4", code: "NB04", category: "Stationery", supplierId: 4, cost: 7200, price: 9000, quantity: 5, reorderLevel: 15, batchNo: null, expiryDate: null, unit: "pcs", archived: false },
    { id: 9, name: "Ballpoint Pen Pack", code: "PEN10", category: "Stationery", supplierId: 4, cost: 4500, price: 6000, quantity: 40, reorderLevel: 12, batchNo: null, expiryDate: null, unit: "pack", archived: false },
    { id: 10, name: "Marker Set", code: "MRK4", category: "Stationery", supplierId: 4, cost: 12000, price: 16000, quantity: 22, reorderLevel: 6, batchNo: null, expiryDate: null, unit: "box", archived: false },
    { id: 11, name: "Soap Bar", code: "SOAP1", category: "Household", supplierId: 5, cost: 3600, price: 4500, quantity: 80, reorderLevel: 25, batchNo: null, expiryDate: null, unit: "pcs", archived: false },
    { id: 12, name: "Detergent Powder 1kg", code: "DET1", category: "Household", supplierId: 5, cost: 13000, price: 16000, quantity: 14, reorderLevel: 10, batchNo: null, expiryDate: null, unit: "pack", archived: false },
  ].map((p) => ({
    ...p,
    supplierIds: p.supplierId ? [p.supplierId] : [],
  }));

  const suppliers: StoreSupplier[] = [
    {
      id: 1,
      name: "Koshi Wholesale",
      contactName: "Koshi Rep",
      phone: "9800000001",
      address: "Biratnagar",
      supplies: "Grocery staples",
      archived: false,
      invoices: [
        {
          id: 6,
          supplierId: 1,
          supplierName: "Koshi Wholesale",
          invoiceNo: "KW-2026-019",
          invoiceDate: d2,
          total: 1568000,
          paidAmount: 0,
          status: "DUE",
          items: [{ productId: 1, productName: "Basmati Rice 5kg", quantity: 16, unitCost: 98000 }],
        },
        {
          id: 1,
          supplierId: 1,
          supplierName: "Koshi Wholesale",
          invoiceNo: "KW-2026-014",
          invoiceDate: d5,
          total: 6380000,
          paidAmount: 6380000,
          status: "PAID",
          items: [
            { productId: 1, productName: "Basmati Rice 5kg", quantity: 38, unitCost: 98000 },
            { productId: 2, productName: "Lentils 1kg", quantity: 56, unitCost: 14000 },
            { productId: 3, productName: "Wheat Flour 5kg", quantity: 36, unitCost: 52000 },
          ],
        },
      ],
      payments: [
        {
          id: 1,
          supplierId: 1,
          amount: 3380000,
          paidAt: `${d4} 15:30`,
          allocations: [{ invoiceId: 1, invoiceNo: "KW-2026-014", amount: 3380000 }],
        },
      ],
    },
    {
      id: 2,
      name: "Everest Oil Depot",
      contactName: "Everest Rep",
      phone: "9800000002",
      address: "Kathmandu",
      supplies: "Cooking oil",
      archived: false,
      invoices: [
        {
          id: 2,
          supplierId: 2,
          supplierName: "Everest Oil Depot",
          invoiceNo: "EOD-0881",
          invoiceDate: d4,
          total: 810000,
          paidAmount: 810000,
          status: "PAID",
          items: [{ productId: 4, productName: "Sunflower Oil 1L", quantity: 30, unitCost: 27000 }],
        },
      ],
    },
    {
      id: 3,
      name: "Himal Traders",
      contactName: "Himal Rep",
      phone: "9800000003",
      address: "Pokhara",
      supplies: "Tea, sugar, salt",
      archived: false,
      invoices: [
        {
          id: 3,
          supplierId: 3,
          supplierName: "Himal Traders",
          invoiceNo: "HT-3302",
          invoiceDate: d3,
          total: 1788700,
          paidAmount: 894350,
          status: "DUE",
          items: [
            { productId: 5, productName: "Tea 250g", quantity: 33, unitCost: 23500 },
            { productId: 6, productName: "Sugar 1kg", quantity: 96, unitCost: 9500 },
            { productId: 7, productName: "Salt 1kg", quantity: 46, unitCost: 2200 },
          ],
        },
      ],
    },
    {
      id: 4,
      name: "Sagarmatha Stationers",
      contactName: "Sagarmatha Rep",
      phone: "9800000004",
      address: "Kathmandu",
      supplies: "Stationery",
      archived: false,
      invoices: [
        {
          id: 4,
          supplierId: 4,
          supplierName: "Sagarmatha Stationers",
          invoiceNo: "SS-207",
          invoiceDate: d1,
          total: 741000,
          paidAmount: 0,
          status: "DUE",
          items: [
            { productId: 8, productName: "Notebook A4", quantity: 35, unitCost: 7200 },
            { productId: 9, productName: "Ballpoint Pen Pack", quantity: 50, unitCost: 4500 },
            { productId: 10, productName: "Marker Set", quantity: 22, unitCost: 12000 },
          ],
        },
      ],
    },
    {
      id: 5,
      name: "Mechi Household Supplies",
      contactName: "Mechi Rep",
      phone: "9800000005",
      address: "Jhapa",
      supplies: "Soap, cleaning",
      archived: false,
      invoices: [
        {
          id: 5,
          supplierId: 5,
          supplierName: "Mechi Household Supplies",
          invoiceNo: "MH-118",
          invoiceDate: d1,
          total: 659800,
          paidAmount: 659800,
          status: "PAID",
          items: [
            { productId: 11, productName: "Soap Bar", quantity: 93, unitCost: 3600 },
            { productId: 12, productName: "Detergent Powder 1kg", quantity: 25, unitCost: 13000 },
          ],
        },
      ],
    },
  ];

  const customers: StoreCustomer[] = [
    { id: 1, name: "Aarav Shrestha", phone: "9841001122", address: "Main Road, Ward 4", notes: "Monthly grocery account", archived: false },
    { id: 2, name: "Sita Gurung", phone: "9842003344", address: "College Chowk", notes: "Local tea shop", archived: false },
    { id: 3, name: "Madan Karki", phone: "9813005566", address: "Hospital Lane", notes: null, archived: false },
  ];

  const bills: SaleBillDto[] = [
    {
      id: 1,
      billNo: "BILL-0001",
      soldAt: `${d3} 10:15`,
      customerId: 1,
      customerName: "Aarav Shrestha",
      paymentMethod: "CREDIT",
      subtotal: 294000,
      discount: 0,
      taxRate: 0,
      taxAmount: 0,
      total: 294000,
      items: [
        { productId: 1, productName: "Basmati Rice 5kg", quantity: 2, unitPrice: 115000, lineTotal: 230000 },
        { productId: 4, productName: "Sunflower Oil 1L", quantity: 2, unitPrice: 32000, lineTotal: 64000 },
      ],
    },
    {
      id: 2,
      billNo: "BILL-0002",
      soldAt: `${d2} 14:20`,
      customerId: 2,
      customerName: "Sita Gurung",
      paymentMethod: "CREDIT",
      subtotal: 162000,
      discount: 2000,
      taxRate: 0,
      taxAmount: 0,
      total: 160000,
      items: [
        { productId: 5, productName: "Tea 250g", quantity: 3, unitPrice: 28000, lineTotal: 84000 },
        { productId: 6, productName: "Sugar 1kg", quantity: 6, unitPrice: 11000, lineTotal: 66000 },
        { productId: 9, productName: "Ballpoint Pen Pack", quantity: 2, unitPrice: 6000, lineTotal: 12000 },
      ],
    },
    {
      id: 3,
      billNo: "BILL-0003",
      soldAt: `${d1} 16:45`,
      customerId: null,
      customerName: null,
      paymentMethod: "QR",
      subtotal: 194000,
      discount: 0,
      taxRate: 0,
      taxAmount: 0,
      total: 194000,
      items: [
        { productId: 3, productName: "Wheat Flour 5kg", quantity: 2, unitPrice: 60000, lineTotal: 120000 },
        { productId: 2, productName: "Lentils 1kg", quantity: 3, unitPrice: 17000, lineTotal: 51000 },
        { productId: 11, productName: "Soap Bar", quantity: 5, unitPrice: 4500, lineTotal: 22500 },
      ],
    },
    {
      id: 4,
      billNo: "BILL-0004",
      soldAt: `${today} 09:30`,
      customerId: null,
      customerName: null,
      paymentMethod: "CASH",
      subtotal: 164000,
      discount: 0,
      taxRate: 0,
      taxAmount: 0,
      total: 164000,
      items: [
        { productId: 1, productName: "Basmati Rice 5kg", quantity: 1, unitPrice: 115000, lineTotal: 115000 },
        { productId: 12, productName: "Detergent Powder 1kg", quantity: 2, unitPrice: 16000, lineTotal: 32000 },
        { productId: 2, productName: "Lentils 1kg", quantity: 1, unitPrice: 17000, lineTotal: 17000 },
      ],
    },
    {
      id: 5,
      billNo: "BILL-0005",
      soldAt: `${today} 11:15`,
      customerId: 3,
      customerName: "Madan Karki",
      paymentMethod: "QR",
      subtotal: 82000,
      discount: 0,
      taxRate: 0,
      taxAmount: 0,
      total: 82000,
      items: [
        { productId: 10, productName: "Marker Set", quantity: 3, unitPrice: 16000, lineTotal: 48000 },
        { productId: 8, productName: "Notebook A4", quantity: 2, unitPrice: 9000, lineTotal: 18000 },
        { productId: 12, productName: "Detergent Powder 1kg", quantity: 1, unitPrice: 16000, lineTotal: 16000 },
      ],
    },
  ];

  const sales: StoreSaleRecord[] = [
    { id: 1, billNo: "BILL-0001", soldAt: `${d3} 10:15`, productId: 1, productName: "Basmati Rice 5kg", quantity: 2, unitPrice: 115000, unitCost: 98000, paymentMethod: "CREDIT", customerId: 1, customerName: "Aarav Shrestha" },
    { id: 2, billNo: "BILL-0001", soldAt: `${d3} 10:15`, productId: 4, productName: "Sunflower Oil 1L", quantity: 2, unitPrice: 32000, unitCost: 27000, paymentMethod: "CREDIT", customerId: 1, customerName: "Aarav Shrestha" },
    { id: 3, billNo: "BILL-0002", soldAt: `${d2} 14:20`, productId: 5, productName: "Tea 250g", quantity: 3, unitPrice: 28000, unitCost: 23500, paymentMethod: "CREDIT", customerId: 2, customerName: "Sita Gurung" },
    { id: 4, billNo: "BILL-0002", soldAt: `${d2} 14:20`, productId: 6, productName: "Sugar 1kg", quantity: 6, unitPrice: 11000, unitCost: 9500, paymentMethod: "CREDIT", customerId: 2, customerName: "Sita Gurung" },
    { id: 5, billNo: "BILL-0002", soldAt: `${d2} 14:20`, productId: 9, productName: "Ballpoint Pen Pack", quantity: 2, unitPrice: 6000, unitCost: 4500, paymentMethod: "CREDIT", customerId: 2, customerName: "Sita Gurung" },
    { id: 6, billNo: "BILL-0003", soldAt: `${d1} 16:45`, productId: 3, productName: "Wheat Flour 5kg", quantity: 2, unitPrice: 60000, unitCost: 52000, paymentMethod: "QR", customerId: null, customerName: null },
    { id: 7, billNo: "BILL-0003", soldAt: `${d1} 16:45`, productId: 2, productName: "Lentils 1kg", quantity: 3, unitPrice: 17000, unitCost: 14000, paymentMethod: "QR", customerId: null, customerName: null },
    { id: 8, billNo: "BILL-0003", soldAt: `${d1} 16:45`, productId: 11, productName: "Soap Bar", quantity: 5, unitPrice: 4500, unitCost: 3600, paymentMethod: "QR", customerId: null, customerName: null },
    { id: 9, billNo: "BILL-0004", soldAt: `${today} 09:30`, productId: 1, productName: "Basmati Rice 5kg", quantity: 1, unitPrice: 115000, unitCost: 98000, paymentMethod: "CASH", customerId: null, customerName: null },
    { id: 10, billNo: "BILL-0004", soldAt: `${today} 09:30`, productId: 12, productName: "Detergent Powder 1kg", quantity: 2, unitPrice: 16000, unitCost: 13000, paymentMethod: "CASH", customerId: null, customerName: null },
    { id: 11, billNo: "BILL-0004", soldAt: `${today} 09:30`, productId: 2, productName: "Lentils 1kg", quantity: 1, unitPrice: 17000, unitCost: 14000, paymentMethod: "CASH", customerId: null, customerName: null },
    { id: 12, billNo: "BILL-0005", soldAt: `${today} 11:15`, productId: 10, productName: "Marker Set", quantity: 3, unitPrice: 16000, unitCost: 12000, paymentMethod: "QR", customerId: 3, customerName: "Madan Karki" },
    { id: 13, billNo: "BILL-0005", soldAt: `${today} 11:15`, productId: 8, productName: "Notebook A4", quantity: 2, unitPrice: 9000, unitCost: 7200, paymentMethod: "QR", customerId: 3, customerName: "Madan Karki" },
    { id: 14, billNo: "BILL-0005", soldAt: `${today} 11:15`, productId: 12, productName: "Detergent Powder 1kg", quantity: 1, unitPrice: 16000, unitCost: 13000, paymentMethod: "QR", customerId: 3, customerName: "Madan Karki" },
  ];

  const customerPayments: CustomerPaymentDto[] = [
    { id: 1, customerId: 1, amount: 100000, note: "Partial cash payment", paidAt: `${d1} 18:00` },
  ];

  return {
    version: 1,
    hasUser: true,
    settings: {
      shopName: "Himalaya Traders",
      address: "Station Road, Siliguri",
      phone: "9800000000",
      panVatNo: "19AABCU9603R1ZM",
      defaultTaxRate: 18,
      receiptFooter: "Thank you for your business! Goods sold are returnable within 7 days with bill.",
      currencySymbol: "₹",
      numberLocale: "en-IN",
      taxLabel: "GST",
      taxIdLabel: "GSTIN",
    },
    users: [
      { id: 1, username: "admin", password: "password123", role: "owner", active: true },
      { id: 2, username: "cashier1", password: "password123", role: "cashier", active: true },
    ],
    products,
    suppliers,
    purchaseOrders: [],
    customers,
    customerPayments,
    sales,
    bills,
    saleReturns: [],
    stockAdjustments: [
      {
        id: 1,
        productId: 4,
        productName: "Sunflower Oil 1L",
        delta: -1,
        reason: "DAMAGED",
        note: "Leaking bottle during shelf restock",
        createdAt: `${d2} 09:10`,
      },
    ],
    expenses: [
      { id: 1, expenseDate: d2, category: "Utilities", description: "Shop electricity & Wi-Fi", amount: 220000, createdBy: "admin", createdAt: `${d2} 10:00` },
      { id: 2, expenseDate: d1, category: "Supplies", description: "Carry bags & thermal rolls", amount: 85000, createdBy: "admin", createdAt: `${d1} 12:30` },
    ],
    cashShifts: [
      {
        id: 1,
        openedBy: "cashier1",
        openedAt: `${d1} 08:30`,
        openingCash: 500000,
        closedBy: "cashier1",
        closedAt: `${d1} 20:00`,
        cashSales: 164000,
        qrTotal: 193500,
        creditTotal: 0,
        cashRefunds: 0,
        expectedCash: 664000,
        countedCash: 664000,
        variance: 0,
        notes: "Evening register balanced",
        status: "CLOSED",
      },
    ],
    auditLogs: [
      {
        id: 1,
        actorUsername: "admin",
        actorRole: "owner",
        action: "SUPPLIER_INVOICE_CREATED",
        entityType: "supplier",
        entityId: "1",
        summary: "Recorded invoice KW-2026-019 from Koshi Wholesale",
        createdAt: `${d2} 11:00`,
      },
      {
        id: 2,
        actorUsername: "cashier1",
        actorRole: "cashier",
        action: "SALE_SAVED",
        entityType: "sale",
        entityId: "BILL-0005",
        summary: "Saved bill BILL-0005 (QR) for Madan Karki",
        createdAt: `${today} 11:15`,
      },
    ],
    backupSnapshots: {},
    autoBackup: createDefaultAutoBackupState(),
    updaterConfig: createDefaultUpdaterConfig(),
    syncConfig: createDefaultSyncConfig(),
    windowMode: DEFAULT_WINDOW_MODE,
    appLanguage: DEFAULT_APP_LANGUAGE,
    lowStockThreshold: DEFAULT_LOW_STOCK_THRESHOLD,
    nextIds: {
      user: 3,
      product: 13,
      supplier: 6,
      invoice: 7,
      supplierPayment: 2,
      po: 1,
      customer: 4,
      customerPayment: 2,
      sale: 15,
      bill: 6,
      returnId: 1,
      adjustment: 2,
      expense: 3,
      shift: 2,
      audit: 3,
    },
  };
}

let cachedState: StoreState | null = null;

function hydrateStoreDefaults(state: StoreState): StoreState {
  if (!state.settings.currencySymbol) state.settings.currencySymbol = "₹";
  if (state.settings.numberLocale !== "en-US" && state.settings.numberLocale !== "en-IN") {
    state.settings.numberLocale = "en-IN";
  }
  if (!state.settings.taxLabel) state.settings.taxLabel = "GST";
  if (!state.settings.taxIdLabel) state.settings.taxIdLabel = "GSTIN";
  if (!state.autoBackup) state.autoBackup = createDefaultAutoBackupState();
  if (!state.updaterConfig) state.updaterConfig = createDefaultUpdaterConfig();
  if (!state.syncConfig) state.syncConfig = createDefaultSyncConfig();
  if (!Array.isArray(state.purchaseOrders)) state.purchaseOrders = [];
  if (!Array.isArray(state.saleReturns)) state.saleReturns = [];
  if (!Array.isArray(state.expenses)) state.expenses = [];
  if (!Array.isArray(state.cashShifts)) state.cashShifts = [];
  if (!Array.isArray(state.auditLogs)) state.auditLogs = [];
  if (!state.backupSnapshots || typeof state.backupSnapshots !== "object") state.backupSnapshots = {};
  if (typeof state.lowStockThreshold !== "number" || !Number.isFinite(state.lowStockThreshold)) {
    state.lowStockThreshold = DEFAULT_LOW_STOCK_THRESHOLD;
  }
  if (
    state.windowMode !== "windowed" &&
    state.windowMode !== "bordered" &&
    state.windowMode !== "borderless"
  ) {
    state.windowMode = DEFAULT_WINDOW_MODE;
  }
  if (state.appLanguage !== "en" && state.appLanguage !== "ne") {
    state.appLanguage = DEFAULT_APP_LANGUAGE;
  }
  if (!state.nextIds.po) state.nextIds.po = state.purchaseOrders.length + 1;
  if (!state.nextIds.supplierPayment) state.nextIds.supplierPayment = 100;
  for (const sup of state.suppliers) {
    if (!Array.isArray(sup.payments)) sup.payments = [];
  }
  if (!state.nextIds.returnId) state.nextIds.returnId = 1;
  if (!state.nextIds.expense) state.nextIds.expense = state.expenses.length + 1;
  if (!state.nextIds.shift) state.nextIds.shift = state.cashShifts.length + 1;
  if (!state.nextIds.audit) state.nextIds.audit = state.auditLogs.length + 1;
  for (const p of state.products) {
    if (!p.unit) p.unit = "pcs";
    if (!Array.isArray(p.supplierIds)) {
      p.supplierIds = p.supplierId ? [p.supplierId] : [];
    } else if (p.supplierId && !p.supplierIds.includes(p.supplierId)) {
      p.supplierIds = [p.supplierId, ...p.supplierIds];
    }
  }
  return state;
}

function loadFromStorage(): StoreState | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoreState;
    if (parsed && parsed.version === 1 && Array.isArray(parsed.products)) {
      return hydrateStoreDefaults(parsed);
    }
  } catch {
    // Ignore storage read errors
  }
  return null;
}

export function refreshStoreFromStorage(): void {
  const fromStorage = loadFromStorage();
  if (fromStorage) {
    cachedState = fromStorage;
  }
}

export function getStore(): StoreState {
  if (cachedState === null) {
    cachedState = loadFromStorage() ?? createSeedState();
  }
  return cachedState;
}

export function saveStore(): void {
  if (!cachedState || typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cachedState));
  } catch {
    // Ignore storage quota errors
  }
}

export function replaceStore(next: StoreState): void {
  cachedState = hydrateStoreDefaults(next);
  saveStore();
}

export function resetDemoStore(): void {
  cachedState = createSeedState();
  saveStore();
}

export function appendAuditLog(
  state: StoreState,
  entry: {
    actorUsername: string;
    actorRole: string;
    action: string;
    entityType: string;
    entityId?: string | number | null;
    summary: string;
  },
): void {
  state.auditLogs.unshift({
    id: state.nextIds.audit++,
    actorUsername: entry.actorUsername,
    actorRole: entry.actorRole,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId !== undefined && entry.entityId !== null ? String(entry.entityId) : null,
    summary: entry.summary,
    createdAt: nowDbDateTime(),
  });
  if (state.auditLogs.length > 500) {
    state.auditLogs.length = 500;
  }
}

export function toSaleRowDto(r: StoreSaleRecord): SaleRowDto {
  const lineTotal = r.quantity * r.unitPrice;
  const profit = r.quantity * (r.unitPrice - r.unitCost);
  return {
    id: r.id,
    soldAt: r.soldAt,
    productId: r.productId,
    productName: r.productName,
    quantity: r.quantity,
    unitPrice: r.unitPrice,
    unitCost: r.unitCost,
    lineTotal,
    profit,
    billNo: r.billNo,
    paymentMethod: r.paymentMethod,
    customerName: r.customerName,
  };
}

export function getCustomerDue(state: StoreState, customerId: number): number {
  const activeBills = state.bills.filter((b) => b.customerId === customerId && !b.voidedAt);
  const customerBillIds = new Set(activeBills.map((b) => b.id));
  const creditTotal = activeBills.reduce((acc, b) => {
    if (b.paymentMethod === "CREDIT") return acc + b.total;
    if (b.paymentMethod === "SPLIT") return acc + (b.creditAmount ?? 0);
    return acc;
  }, 0);
  const paidTotal = state.customerPayments
    .filter((p) => p.customerId === customerId)
    .reduce((acc, p) => acc + p.amount, 0);
  const creditNotesTotal = state.saleReturns
    .filter((r) => customerBillIds.has(r.billId) && r.refundMethod === "CREDIT_NOTE")
    .reduce((acc, r) => acc + r.totalRefund, 0);
  return Math.max(0, creditTotal - paidTotal - creditNotesTotal);
}

export function getTotalCustomerDue(state: StoreState): number {
  return state.customers
    .filter((c) => !c.archived)
    .reduce((acc, c) => acc + getCustomerDue(state, c.id), 0);
}

export function getTotalSupplierDue(state: StoreState): number {
  return state.suppliers
    .filter((s) => !s.archived)
    .reduce(
      (acc, s) => acc + s.invoices.reduce((sum, inv) => sum + (inv.total - inv.paidAmount), 0),
      0,
    );
}
