import React, { useEffect, useState, useMemo, useCallback, useRef } from "react";
import { NavBar } from "../components/NavBar";
import { PageFrame } from "../components/PageFrame";
import { PageHeader } from "../components/PageHeader";
import { Panel } from "../components/Panel";
import { StatCard } from "../components/StatCard";
import { BarChart, type BarGroup } from "../components/BarChart";
import { Button, Chip, Select, TextInput } from "../components/Controls";
import { DataTable, type Column } from "../components/DataTable";
import { EmptyState } from "../components/EmptyState";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { ReceiptModal, type PrintBillMode } from "../components/ReceiptModal";
import { Stamp } from "../components/Stamp";
import { call, ApiCallError } from "../api";
import { useToast } from "../components/Toast";
import { useTranslation } from "../i18n";
import { saveElementAsPdf } from "../printPdf";
import { subscribeSyncEvents, useSyncRefresh } from "../sync/events";
import {
  OFFLINE_QUEUE_EVENT,
  enqueueOfflineBill,
  flushOfflineBillQueue,
  isNetworkDisconnectError,
  isQueueEligibleSale,
  loadOfflineBillQueue,
  removeOfflineBill,
  type QueuedSaleEntry,
} from "../sync/offlineQueue";
import type { SyncMode } from "@shared/ipc/sync";
import {
  formatTable,
  formatCard,
  getCurrencySymbol,
  getTaxLabel,
  paisaToRupeesString,
  rupeesToPaisa,
} from "../money";
import { nowDbDateTime, dbToInput, inputToDb, formatLong } from "../../main/domain/dates";
import { formatFallbackBarcode, parseFallbackBarcodeId } from "@shared/barcode";
import { formatQty, isFractionalUnit, lineAmount, roundQty } from "@shared/units";
import type { UserRole } from "@shared/ipc/auth";
import type {
  SalePickerProductDto,
  DaySalesDto,
  SaleRowDto,
  SaleBillDto,
  SaleReturnDto,
  PaymentMethod,
  RefundMethod,
} from "@shared/ipc/sales";
import type { ShopSettingsDto } from "@shared/ipc/settings";
import type { CashShiftDto } from "@shared/ipc/shifts";

interface CartLine {
  productId: number;
  productName: string;
  unit?: string;
  quantity: number;
  maxStock: number;
  unitPricePaisa: number;
  unitPriceRupees: string;
  costPaisa?: number;
}

interface ParkedBill {
  id: string;
  parkedAt: string;
  customerId: number | null;
  paymentMethod: PaymentMethod;
  splitCashRupees: string;
  splitQrRupees: string;
  splitCreditRupees: string;
  discountRupees: string;
  applyTax: boolean;
  lines: CartLine[];
}

interface CustomerOption {
  id: number;
  name: string;
  due: number;
}

const PARKED_BILLS_STORAGE_KEY = "stockbill_parked_bills_v1";

function loadParkedBills(): ParkedBill[] {
  try {
    const raw = window.localStorage.getItem(PARKED_BILLS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ParkedBill[]) : [];
  } catch {
    return [];
  }
}

function saveParkedBills(bills: ParkedBill[]): void {
  try {
    window.localStorage.setItem(PARKED_BILLS_STORAGE_KEY, JSON.stringify(bills));
  } catch {
    // Ignore storage quota issues in restricted browser contexts
  }
}

const DEFAULT_SETTINGS: ShopSettingsDto = {
  shopName: "StockBill",
  address: "",
  phone: "",
  panVatNo: "",
  defaultTaxRate: 13,
  receiptFooter: "Thank you for your business!",
};

export function SalesPage(): React.JSX.Element {
  const toast = useToast();
  const { error: toastError } = toast;
  const { t } = useTranslation();

  // Picker state
  const [products, setProducts] = useState<SalePickerProductDto[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [barcodeInput, setBarcodeInput] = useState("");
  const [scanStatus, setScanStatus] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [scanningBusy, setScanningBusy] = useState(false);
  const barcodeInputRef = useRef<HTMLInputElement | null>(null);

  // Commercial POS checkout state
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [shopSettings, setShopSettings] = useState<ShopSettingsDto>(DEFAULT_SETTINGS);
  const [userRole, setUserRole] = useState<UserRole>("owner");
  const [selectedCustomerId, setSelectedCustomerId] = useState<number | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("CASH");
  const [splitCashRupees, setSplitCashRupees] = useState<string>("");
  const [splitQrRupees, setSplitQrRupees] = useState<string>("");
  const [splitCreditRupees, setSplitCreditRupees] = useState<string>("");
  const [cashTenderedRupees, setCashTenderedRupees] = useState<string>("");
  const [discountRupees, setDiscountRupees] = useState<string>("");
  const [applyTax, setApplyTax] = useState<boolean>(false);
  const [parkedBills, setParkedBills] = useState<ParkedBill[]>(() => loadParkedBills());

  // Cart / Entry state
  const [whenInput, setWhenInput] = useState<string>(() => dbToInput(nowDbDateTime()));
  const [lines, setLines] = useState<CartLine[]>([]);
  const [ruleError, setRuleError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [belowCostConfirmOpen, setBelowCostConfirmOpen] = useState(false);
  const [syncMode, setSyncMode] = useState<SyncMode>("standalone");
  const [offlineQueue, setOfflineQueue] = useState<QueuedSaleEntry[]>(() => loadOfflineBillQueue());
  const [flushingQueue, setFlushingQueue] = useState(false);

  // Receipt / PDF invoice / Credit note modal state
  const [activeReceipt, setActiveReceipt] = useState<SaleBillDto | null>(null);
  const [activeCreditNote, setActiveCreditNote] = useState<SaleReturnDto | null>(null);
  const [receiptMode, setReceiptMode] = useState<PrintBillMode>("receipt");
  const [receiptIsDraft, setReceiptIsDraft] = useState(false);
  const [lastSavedBill, setLastSavedBill] = useState<SaleBillDto | null>(null);

  // Return modal state
  const [returningBill, setReturningBill] = useState<SaleBillDto | null>(null);
  const [returnQuantities, setReturnQuantities] = useState<Record<number, number>>({});
  const [refundMethod, setRefundMethod] = useState<RefundMethod>("CASH");
  const [returnReason, setReturnReason] = useState<string>("");
  const [returnError, setReturnError] = useState<string | null>(null);
  const [savingReturn, setSavingReturn] = useState(false);

  // Cash shift / Z-report modal state
  const [shiftModalOpen, setShiftModalOpen] = useState(false);
  const [currentShift, setCurrentShift] = useState<CashShiftDto | null>(null);
  const [shiftHistory, setShiftHistory] = useState<CashShiftDto[]>([]);
  const [selectedPrintShift, setSelectedPrintShift] = useState<CashShiftDto | null>(null);
  const [openingCashRupees, setOpeningCashRupees] = useState<string>("0");
  const [countedCashRupees, setCountedCashRupees] = useState<string>("");
  const [shiftNotes, setShiftNotes] = useState<string>("");
  const [shiftBusy, setShiftBusy] = useState(false);
  const [shiftError, setShiftError] = useState<string | null>(null);

  // Day sales state
  const datePart = useMemo(() => {
    return whenInput ? whenInput.slice(0, 10) : nowDbDateTime().slice(0, 10);
  }, [whenInput]);

  const [daySales, setDaySales] = useState<DaySalesDto | null>(null);

  // Void finalized bill dialog state
  const [voidingBill, setVoidingBill] = useState<SaleBillDto | null>(null);
  const [voidReason, setVoidReason] = useState<string>("");
  const [voidError, setVoidError] = useState<string | null>(null);
  const [voidingBusy, setVoidingBusy] = useState(false);

  const voidOpenerRef = useRef<HTMLElement | null>(null);

  const closeVoidDialog = useCallback(() => {
    setVoidingBill(null);
    setVoidReason("");
    setVoidError(null);
    voidOpenerRef.current?.focus();
  }, []);

  // Escape closes active void, return, or shift dialogs
  useEffect(() => {
    if (!voidingBill && !returningBill && !shiftModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (voidingBill && !voidingBusy) {
        e.preventDefault();
        closeVoidDialog();
      } else if (returningBill && !savingReturn) {
        e.preventDefault();
        setReturningBill(null);
      } else if (shiftModalOpen && !shiftBusy) {
        e.preventDefault();
        setShiftModalOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [voidingBill, voidingBusy, closeVoidDialog, returningBill, savingReturn, shiftModalOpen, shiftBusy]);

  // Auxiliary metadata (silently falls back if unavailable in isolated tests)
  useEffect(() => {
    let cancelled = false;
    call("customers:listActive", undefined)
      .then((res) => {
        if (!cancelled && Array.isArray(res)) setCustomers(res);
      })
      .catch(() => {});
    call("settings:get", undefined)
      .then((res) => {
        if (!cancelled && res) setShopSettings(res);
      })
      .catch(() => {});
    call("auth:status", undefined)
      .then((res) => {
        if (!cancelled && res?.role) setUserRole(res.role);
      })
      .catch(() => {});
    call("sync:getStatus", undefined)
      .then((res) => {
        if (!cancelled && res && typeof res === "object" && "mode" in res) {
          setSyncMode(res.mode);
        }
      })
      .catch(() => {});
    const onQueueUpdated = () => setOfflineQueue(loadOfflineBillQueue());
    window.addEventListener(OFFLINE_QUEUE_EVENT, onQueueUpdated);
    return () => {
      cancelled = true;
      window.removeEventListener(OFFLINE_QUEUE_EVENT, onQueueUpdated);
    };
  }, []);

  const loadDaySales = useCallback(
    async (date: string) => {
      try {
        const res = await call("sales:day", { date });
        setDaySales(res);
      } catch (err) {
        toastError(err instanceof Error ? err.message : "Failed to load this day's sales.");
      }
    },
    [toastError],
  );

  useEffect(() => {
    if (datePart) {
      loadDaySales(datePart);
    }
  }, [datePart, loadDaySales]);

  const loadProducts = useCallback(async () => {
    try {
      const res = await call("sales:picker", {
        search: search.trim() || undefined,
        category: selectedCategory,
      });
      setProducts(res.products);
      setCategories(res.categories);
    } catch (err) {
      toastError(err instanceof Error ? err.message : "Failed to load products.");
    }
  }, [search, selectedCategory, toastError]);

  useEffect(() => {
    loadProducts();
  }, [selectedCategory, loadProducts]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadProducts();
    }, 200);
    return () => clearTimeout(timer);
  }, [search, loadProducts]);

  useSyncRefresh(["all", "sales", "inventory", "customers", "shifts", "settings"], () => {
    void loadProducts();
    if (datePart) {
      void loadDaySales(datePart);
    }
    call("customers:listActive", undefined)
      .then((res) => {
        if (Array.isArray(res)) setCustomers(res);
      })
      .catch(() => {});
    call("settings:get", undefined)
      .then((res) => {
        if (res) setShopSettings(res);
      })
      .catch(() => {});
  });

  const handleFlushOfflineQueue = useCallback(async () => {
    if (flushingQueue || loadOfflineBillQueue().length === 0) return;
    setFlushingQueue(true);
    try {
      const result = await flushOfflineBillQueue((payload) => call("sales:save", payload));
      setOfflineQueue(result.remaining);
      if (result.flushed > 0) {
        if (result.remaining.length === 0) {
          toast.success(t("sync.queueFlushedToast", { count: result.flushed }));
        } else {
          toast.success(
            t("sync.queuePartialToast", {
              flushed: result.flushed,
              remaining: result.remaining.length,
            }),
          );
        }
        await Promise.all([loadProducts(), loadDaySales(datePart)]);
        window.dispatchEvent(new CustomEvent("stockbill:inventory-updated"));
      }
    } finally {
      setFlushingQueue(false);
    }
  }, [flushingQueue, toast, t, loadProducts, loadDaySales, datePart]);

  useEffect(() => {
    return subscribeSyncEvents(() => {
      if (loadOfflineBillQueue().length === 0) return;
      call("sync:getStatus", undefined)
        .then((status) => {
          if (status && status.mode === "terminal" && status.state === "CONNECTED") {
            void handleFlushOfflineQueue();
          }
        })
        .catch(() => {});
    });
  }, [handleFlushOfflineQueue]);

  const handleResetNow = () => {
    setWhenInput(dbToInput(nowDbDateTime()));
  };

  const handleAddToCart = useCallback(
    (product: SalePickerProductDto): "added" | "out" | "max" => {
      if (product.quantity <= 0) {
        return "out";
      }
      const existingLine = lines.find((l) => l.productId === product.id);
      if (existingLine && existingLine.quantity >= product.quantity - 1e-9) {
        return "max";
      }
      const initialQty =
        isFractionalUnit(product.unit) && product.quantity < 1
          ? roundQty(product.quantity)
          : 1;
      setRuleError(null);
      setLines((prev) => {
        const existing = prev.find((l) => l.productId === product.id);
        if (existing) {
          if (existing.quantity >= product.quantity - 1e-9) return prev;
          const nextQty = roundQty(Math.min(product.quantity, existing.quantity + 1));
          return prev.map((l) =>
            l.productId === product.id ? { ...l, quantity: nextQty } : l,
          );
        }
        return [
          ...prev,
          {
            productId: product.id,
            productName: product.name,
            unit: product.unit ?? "pcs",
            quantity: initialQty,
            maxStock: product.quantity,
            unitPricePaisa: product.price,
            unitPriceRupees: paisaToRupeesString(product.price),
            costPaisa: product.cost,
          },
        ];
      });
      return "added";
    },
    [lines],
  );

  const handleBarcodeScan = useCallback(
    async (rawCode: string): Promise<void> => {
      const code = rawCode.trim();
      if (!code || scanningBusy) return;
      const needle = code.toLowerCase();

      setScanningBusy(true);
      try {
        const res = await call("sales:picker", { search: code, category: null });
        const fetched = res?.products ?? products;
        const fallbackId = parseFallbackBarcodeId(code);
        let target = fetched.find((p) => p.code && p.code.toLowerCase() === needle);
        if (!target && fallbackId !== null) {
          target = fetched.find((p) => p.id === fallbackId);
        }
        if (!target && fetched.length === 1) {
          const single = fetched[0];
          if (single && (!single.code || single.code.toLowerCase() === needle)) {
            target = single;
          }
        }

        if (!target) {
          const msg = t("sales.scanNotFound", { code });
          setScanStatus({ tone: "error", text: msg });
          toastError(msg);
          return;
        }

        const displayCode = target.code ?? formatFallbackBarcode(target.id);
        const outcome = handleAddToCart(target);
        if (outcome === "out") {
          const msg = t("sales.scanOutOfStock", { name: target.name, code: displayCode });
          setScanStatus({ tone: "error", text: msg });
          toastError(msg);
          return;
        }
        if (outcome === "max") {
          const msg = `Max available stock (${target.quantity}) of ${target.name} already in bill.`;
          setScanStatus({ tone: "error", text: msg });
          toastError(msg);
          return;
        }

        const msg = t("sales.scanAdded", { code: displayCode, name: target.name });
        setScanStatus({ tone: "ok", text: msg });
        toast.success(t("sales.toastAdded", { name: target.name }));
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Barcode scan lookup failed.";
        setScanStatus({ tone: "error", text: msg });
        toastError(msg);
      } finally {
        setBarcodeInput("");
        setScanningBusy(false);
        barcodeInputRef.current?.focus();
      }
    },
    [products, scanningBusy, handleAddToCart, toast, toastError, t],
  );

  const handleBarcodeFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void handleBarcodeScan(barcodeInput);
  };

  // Global USB HID wedge capture & F2 shortcut to focus barcode input
  const wedgeBufferRef = useRef("");
  const wedgeLastTimeRef = useRef(0);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "F2") {
        e.preventDefault();
        barcodeInputRef.current?.focus();
        barcodeInputRef.current?.select();
        return;
      }

      if (
        voidingBill ||
        returningBill ||
        shiftModalOpen ||
        activeReceipt ||
        activeCreditNote ||
        belowCostConfirmOpen
      ) {
        return;
      }

      if (e.key === "F4") {
        e.preventDefault();
        hotkeyActionsRef.current.park();
        return;
      }
      if (e.key === "F8") {
        e.preventDefault();
        setRuleError(null);
        setPaymentMethod("CASH");
        return;
      }
      if (e.key === "F9") {
        e.preventDefault();
        setRuleError(null);
        setPaymentMethod("QR");
        return;
      }
      if (e.key === "F12") {
        e.preventDefault();
        hotkeyActionsRef.current.save();
        return;
      }

      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (
        tag === "input" ||
        tag === "textarea" ||
        tag === "select" ||
        target?.isContentEditable
      ) {
        return;
      }

      const now = Date.now();
      if (e.key === "Enter") {
        if (wedgeBufferRef.current.length >= 3 && now - wedgeLastTimeRef.current < 120) {
          e.preventDefault();
          const code = wedgeBufferRef.current;
          wedgeBufferRef.current = "";
          void handleBarcodeScan(code);
        } else {
          wedgeBufferRef.current = "";
        }
        return;
      }

      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (now - wedgeLastTimeRef.current > 80) {
          wedgeBufferRef.current = "";
        }
        wedgeBufferRef.current += e.key;
        wedgeLastTimeRef.current = now;
      } else if (e.key !== "Shift") {
        wedgeBufferRef.current = "";
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    voidingBill,
    returningBill,
    shiftModalOpen,
    activeReceipt,
    activeCreditNote,
    belowCostConfirmOpen,
    handleBarcodeScan,
  ]);

  const handleBarcodeEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    const query = search.trim().toLowerCase();
    if (!query) return;

    const exactCode = products.find((p) => p.code && p.code.toLowerCase() === query);
    const inStockMatches = products.filter((p) => p.quantity > 0);
    const target = exactCode ?? (inStockMatches.length === 1 ? inStockMatches[0] : undefined);

    if (target) {
      e.preventDefault();
      const outcome = handleAddToCart(target);
      if (outcome === "added") {
        setSearch("");
        toast.success(`Added ${target.name}`);
      } else if (outcome === "out") {
        toastError(`${target.name} is out of stock.`);
      } else {
        toastError(`Max available stock (${target.quantity}) already in bill.`);
      }
    } else {
      e.preventDefault();
      void handleBarcodeScan(search.trim()).then(() => setSearch(""));
    }
  };

  const handleQuantityChange = (productId: number, qty: number) => {
    setRuleError(null);
    setLines((prev) =>
      prev.map((l) => {
        if (l.productId !== productId) return l;
        const fractional = isFractionalUnit(l.unit);
        const minQty = fractional ? Math.min(0.001, l.maxStock) : 1;
        const clamped = Math.max(minQty, Math.min(l.maxStock, qty));
        const validQty = fractional ? roundQty(clamped) : Math.floor(clamped);
        return { ...l, quantity: validQty };
      }),
    );
  };

  const handlePriceChange = (productId: number, val: string) => {
    setLines((prev) =>
      prev.map((l) => {
        if (l.productId !== productId) return l;
        try {
          const paisa = rupeesToPaisa(val);
          return { ...l, unitPriceRupees: val, unitPricePaisa: paisa };
        } catch {
          return { ...l, unitPriceRupees: val };
        }
      }),
    );
  };

  const handleRemoveLine = (productId: number) => {
    setRuleError(null);
    setLines((prev) => prev.filter((l) => l.productId !== productId));
  };

  const cartSubtotal = useMemo(() => {
    return lines.reduce((acc, l) => acc + lineAmount(l.quantity, l.unitPricePaisa), 0);
  }, [lines]);

  const discountPaisa = useMemo(() => {
    if (!discountRupees.trim()) return 0;
    try {
      const val = rupeesToPaisa(discountRupees.trim());
      return Math.max(0, Math.min(cartSubtotal, val));
    } catch {
      return 0;
    }
  }, [discountRupees, cartSubtotal]);

  const taxAmountPaisa = useMemo(() => {
    if (!applyTax || shopSettings.defaultTaxRate <= 0) return 0;
    const taxable = Math.max(0, cartSubtotal - discountPaisa);
    return Math.round((taxable * shopSettings.defaultTaxRate) / 100);
  }, [applyTax, shopSettings.defaultTaxRate, cartSubtotal, discountPaisa]);

  const cartTotal = Math.max(0, cartSubtotal - discountPaisa) + taxAmountPaisa;

  const parsePaisaSafe = (val: string): number => {
    if (!val.trim()) return 0;
    try {
      return Math.max(0, rupeesToPaisa(val.trim()));
    } catch {
      return -1;
    }
  };

  const splitAmounts = useMemo(() => {
    const cash = parsePaisaSafe(splitCashRupees);
    const qr = parsePaisaSafe(splitQrRupees);
    const credit = parsePaisaSafe(splitCreditRupees);
    const validNumbers = cash >= 0 && qr >= 0 && credit >= 0;
    const sum = validNumbers ? cash + qr + credit : -1;
    return {
      cash: Math.max(0, cash),
      qr: Math.max(0, qr),
      credit: Math.max(0, credit),
      validNumbers,
      remaining: cartTotal - (validNumbers ? sum : 0),
    };
  }, [splitCashRupees, splitQrRupees, splitCreditRupees, cartTotal]);

  const handleFillRemainingSplit = (target: "cash" | "qr" | "credit") => {
    const curCash = Math.max(0, parsePaisaSafe(splitCashRupees));
    const curQr = Math.max(0, parsePaisaSafe(splitQrRupees));
    const curCredit = Math.max(0, parsePaisaSafe(splitCreditRupees));
    if (target === "cash") {
      setSplitCashRupees(paisaToRupeesString(Math.max(0, cartTotal - curQr - curCredit)));
    } else if (target === "qr") {
      setSplitQrRupees(paisaToRupeesString(Math.max(0, cartTotal - curCash - curCredit)));
    } else {
      setSplitCreditRupees(paisaToRupeesString(Math.max(0, cartTotal - curCash - curQr)));
    }
  };

  const cashPayablePaisa = useMemo(() => {
    if (paymentMethod === "CASH") return cartTotal;
    if (paymentMethod === "SPLIT") return splitAmounts.cash;
    return 0;
  }, [paymentMethod, cartTotal, splitAmounts.cash]);

  const cashTenderedState = useMemo(() => {
    if (!cashTenderedRupees.trim()) {
      return { entered: false, valid: true, tenderedPaisa: 0, changePaisa: 0 };
    }
    try {
      const tendered = Math.max(0, rupeesToPaisa(cashTenderedRupees.trim()));
      return {
        entered: true,
        valid: true,
        tenderedPaisa: tendered,
        changePaisa: tendered - cashPayablePaisa,
      };
    } catch {
      return { entered: true, valid: false, tenderedPaisa: 0, changePaisa: 0 };
    }
  }, [cashTenderedRupees, cashPayablePaisa]);

  const hasBelowCostLine = useMemo(
    () => lines.some((l) => l.costPaisa !== undefined && l.unitPricePaisa < l.costPaisa),
    [lines],
  );

  const handleParkBill = () => {
    if (lines.length === 0) return;
    const parked: ParkedBill = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      parkedAt: nowDbDateTime(),
      customerId: selectedCustomerId,
      paymentMethod,
      splitCashRupees,
      splitQrRupees,
      splitCreditRupees,
      discountRupees,
      applyTax,
      lines,
    };
    const next = [parked, ...parkedBills];
    setParkedBills(next);
    saveParkedBills(next);
    setLines([]);
    setDiscountRupees("");
    setPaymentMethod("CASH");
    setSplitCashRupees("");
    setSplitQrRupees("");
    setSplitCreditRupees("");
    setCashTenderedRupees("");
    setSelectedCustomerId(null);
    setRuleError(null);
    toast.success("Bill parked. You can resume it anytime.");
  };

  const handleResumeParkedBill = (parked: ParkedBill) => {
    if (lines.length > 0) {
      setRuleError("Save or park the current items before resuming another parked bill.");
      return;
    }
    setLines(parked.lines);
    setSelectedCustomerId(parked.customerId);
    setPaymentMethod(parked.paymentMethod);
    setSplitCashRupees(parked.splitCashRupees);
    setSplitQrRupees(parked.splitQrRupees);
    setSplitCreditRupees(parked.splitCreditRupees);
    setDiscountRupees(parked.discountRupees);
    setApplyTax(parked.applyTax);
    setRuleError(null);
    const next = parkedBills.filter((b) => b.id !== parked.id);
    setParkedBills(next);
    saveParkedBills(next);
    toast.success("Resumed parked bill.");
  };

  const handleDiscardParkedBill = (id: string) => {
    const next = parkedBills.filter((b) => b.id !== id);
    setParkedBills(next);
    saveParkedBills(next);
  };

  const loadShiftData = useCallback(async () => {
    setShiftError(null);
    try {
      const [cur, hist] = await Promise.all([
        call("shifts:current", undefined),
        call("shifts:history", { limit: 15 }),
      ]);
      const active = cur ?? null;
      setCurrentShift(active);
      setShiftHistory(Array.isArray(hist) ? hist : []);
      setSelectedPrintShift(active ?? (Array.isArray(hist) && hist.length > 0 ? (hist[0] ?? null) : null));
      if (active) {
        setCountedCashRupees(paisaToRupeesString(active.expectedCash));
      }
    } catch (err) {
      setShiftError(err instanceof Error ? err.message : "Could not load shift drawer summary.");
    }
  }, []);

  const handleOpenShiftModal = () => {
    setShiftModalOpen(true);
    void loadShiftData();
  };

  const handleOpenShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (shiftBusy) return;
    setShiftError(null);
    let openingPaisa = 0;
    try {
      openingPaisa = openingCashRupees.trim() ? rupeesToPaisa(openingCashRupees.trim()) : 0;
    } catch {
      setShiftError("Enter a valid opening drawer amount.");
      return;
    }
    setShiftBusy(true);
    try {
      await call("shifts:open", { openingCash: openingPaisa });
      toast.success("Cash shift opened.");
      setOpeningCashRupees("0");
      await loadShiftData();
    } catch (err) {
      setShiftError(err instanceof Error ? err.message : "Could not open shift.");
    } finally {
      setShiftBusy(false);
    }
  };

  const handleCloseShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (shiftBusy || !currentShift) return;
    setShiftError(null);
    let countedPaisa = 0;
    try {
      countedPaisa = rupeesToPaisa(countedCashRupees.trim() || "0");
    } catch {
      setShiftError("Enter a valid counted cash amount.");
      return;
    }
    setShiftBusy(true);
    try {
      const closed = await call("shifts:close", {
        countedCash: countedPaisa,
        notes: shiftNotes.trim() || null,
      });
      toast.success("Shift closed and reconciled.");
      setShiftNotes("");
      await loadShiftData();
      setSelectedPrintShift(closed);
    } catch (err) {
      setShiftError(err instanceof Error ? err.message : "Could not close shift.");
    } finally {
      setShiftBusy(false);
    }
  };

  const [savingZReportPdf, setSavingZReportPdf] = useState(false);

  const handlePrintZReport = () => {
    const prevTitle = document.title;
    document.title = `Z-Report-${selectedPrintShift?.openedAt.slice(0, 10) ?? nowDbDateTime().slice(0, 10)}`;
    document.body.classList.add("printing-zreport");
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      document.body.classList.remove("printing-zreport");
      document.title = prevTitle;
      window.removeEventListener("afterprint", cleanup);
    };
    window.addEventListener("afterprint", cleanup);
    window.print();
    setTimeout(cleanup, 400);
  };

  const handleSaveZReportPdf = async () => {
    if (savingZReportPdf || !selectedPrintShift) return;
    setSavingZReportPdf(true);
    const dateTag = selectedPrintShift.openedAt.slice(0, 10) || nowDbDateTime().slice(0, 10);
    try {
      const res = await saveElementAsPdf({
        bodyClass: "printing-zreport",
        documentTitle: `Z-Report-${dateTag}`,
        defaultFilename: `Z-Report-${dateTag}.pdf`,
        pageSize: "A4",
      });
      if (!res.canceled && res.filePath) {
        toast.success(t("pdf.savedToast", { path: res.filePath }));
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("pdf.exportFailed"));
    } finally {
      setSavingZReportPdf(false);
    }
  };

  const executeSaveSales = async () => {
    if (lines.length === 0 || saving) return;
    setRuleError(null);
    setSaving(true);

    const soldAtDb = inputToDb(whenInput);
    const payloadLines = lines.map((l) => ({
      productId: l.productId,
      quantity: l.quantity,
      unitPrice: l.unitPricePaisa,
    }));

    const salePayload = {
      soldAt: soldAtDb,
      lines: payloadLines,
      customerId: selectedCustomerId,
      paymentMethod,
      cashAmount: paymentMethod === "SPLIT" ? splitAmounts.cash : undefined,
      qrAmount: paymentMethod === "SPLIT" ? splitAmounts.qr : undefined,
      creditAmount: paymentMethod === "SPLIT" ? splitAmounts.credit : undefined,
      discount: discountPaisa,
      applyTax,
      taxRate: applyTax ? shopSettings.defaultTaxRate : 0,
    };

    try {
      const savedDay = await call("sales:save", salePayload);

      const count = lines.length;
      const latestBill = savedDay?.bills?.[0] ?? null;
      if (latestBill) {
        setLastSavedBill(latestBill);
      }

      toast.success(`Saved ${count} item(s).`);
      setLines([]);
      setDiscountRupees("");
      setPaymentMethod("CASH");
      setSplitCashRupees("");
      setSplitQrRupees("");
      setSplitCreditRupees("");
      setCashTenderedRupees("");
      setSelectedCustomerId(null);
      await Promise.all([loadProducts(), loadDaySales(datePart)]);
      window.dispatchEvent(new CustomEvent("stockbill:inventory-updated"));
    } catch (err) {
      if (syncMode === "terminal" && isNetworkDisconnectError(err)) {
        if (isQueueEligibleSale(salePayload)) {
          enqueueOfflineBill({
            payload: salePayload,
            subtotal: cartSubtotal,
            total: cartTotal,
            itemCount: lines.length,
          });
          setOfflineQueue(loadOfflineBillQueue());
          toast.success(t("sync.billQueuedToast"));
          setLines([]);
          setDiscountRupees("");
          setPaymentMethod("CASH");
          setSplitCashRupees("");
          setSplitQrRupees("");
          setSplitCreditRupees("");
          setCashTenderedRupees("");
          setSelectedCustomerId(null);
          setRuleError(null);
        } else {
          setRuleError(t("sync.creditOfflineBlocked"));
        }
        return;
      }

      if (err instanceof ApiCallError) {
        if (err.code === "RULE" || err.code === "VALIDATION") {
          setRuleError(err.message);
        } else {
          toast.error(err.message);
        }
      } else {
        toast.error("Something went wrong. Please try again.");
      }
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSales = async () => {
    if (lines.length === 0 || saving) return;
    if (paymentMethod === "CREDIT" && !selectedCustomerId) {
      setRuleError("Select a customer to record a Credit (Khata) sale.");
      return;
    }
    if (paymentMethod === "SPLIT") {
      if (!splitAmounts.validNumbers || splitAmounts.remaining !== 0) {
        setRuleError("Split payment Cash + QR + Credit must equal the bill total.");
        return;
      }
      if (splitAmounts.credit > 0 && !selectedCustomerId) {
        setRuleError("Select a customer when part of a split payment is on Credit.");
        return;
      }
    }
    if (hasBelowCostLine) {
      setBelowCostConfirmOpen(true);
      return;
    }
    await executeSaveSales();
  };

  const hotkeyActionsRef = useRef<{ park: () => void; save: () => void }>({
    park: () => {},
    save: () => {},
  });
  hotkeyActionsRef.current = {
    park: handleParkBill,
    save: () => void handleSaveSales(),
  };

  const handleOpenCurrentInvoice = () => {
    if (lines.length === 0) return;
    let soldAtStr: string;
    try {
      soldAtStr = whenInput ? inputToDb(whenInput) : nowDbDateTime();
    } catch {
      soldAtStr = nowDbDateTime();
    }
    const customer = selectedCustomerId
      ? customers.find((c) => c.id === selectedCustomerId) ?? null
      : null;

    const draftBill: SaleBillDto = {
      id: 0,
      billNo: `PROFORMA-${soldAtStr.slice(0, 10).replaceAll("-", "")}`,
      soldAt: soldAtStr,
      customerId: selectedCustomerId,
      customerName: customer?.name ?? null,
      paymentMethod,
      cashAmount: paymentMethod === "SPLIT" ? splitAmounts.cash : undefined,
      qrAmount: paymentMethod === "SPLIT" ? splitAmounts.qr : undefined,
      creditAmount: paymentMethod === "SPLIT" ? splitAmounts.credit : undefined,
      subtotal: cartSubtotal,
      discount: discountPaisa,
      taxRate: applyTax ? shopSettings.defaultTaxRate : 0,
      taxAmount: taxAmountPaisa,
      total: cartTotal,
      items: lines.map((l) => ({
        productId: l.productId,
        productName: l.productName,
        unit: l.unit ?? "pcs",
        quantity: l.quantity,
        unitPrice: l.unitPricePaisa,
        lineTotal: lineAmount(l.quantity, l.unitPricePaisa),
      })),
    };

    setActiveCreditNote(null);
    setReceiptMode("invoice");
    setReceiptIsDraft(true);
    setActiveReceipt(draftBill);
  };

  const handleOpenReceiptByNo = useCallback(
    async (billNo: string, mode: PrintBillMode = "receipt") => {
      try {
        const bill = await call("sales:getBill", { billNo });
        setReceiptMode(mode);
        setReceiptIsDraft(false);
        setActiveReceipt(bill);
      } catch (err) {
        toastError(err instanceof Error ? err.message : "Could not load receipt.");
      }
    },
    [toastError],
  );

  const hourlyChartGroups: BarGroup[] = useMemo(() => {
    if (!daySales) return [];
    return daySales.hourly.map((val, hr) => ({
      label: hr.toString().padStart(2, "0"),
      values: [{ value: val, tone: "ink" }],
    }));
  }, [daySales]);

  const handleOpenVoidBill = useCallback(
    async (billOrNo: SaleBillDto | string) => {
      voidOpenerRef.current = document.activeElement as HTMLElement | null;
      setVoidReason("");
      setVoidError(null);
      if (typeof billOrNo !== "string") {
        setVoidingBill(billOrNo);
        return;
      }
      const cached = daySales?.bills?.find((b) => b.billNo === billOrNo);
      if (cached) {
        setVoidingBill(cached);
        return;
      }
      try {
        const fetched = await call("sales:getBill", { billNo: billOrNo });
        setVoidingBill(fetched);
      } catch (err) {
        toastError(err instanceof Error ? err.message : "Could not load bill.");
      }
    },
    [daySales, toastError],
  );

  const handleSubmitVoid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voidingBill || voidingBusy) return;
    const reason = voidReason.trim();
    if (reason.length < 3) {
      setVoidError(t("sales.voidReasonError"));
      return;
    }

    setVoidError(null);
    setVoidingBusy(true);
    try {
      const voided = await call("sales:voidBill", {
        billNo: voidingBill.billNo,
        reason,
      });
      toast.success(t("sales.voidSuccess", { billNo: voided.billNo }));
      if (lastSavedBill?.billNo === voided.billNo) {
        setLastSavedBill(voided);
      }
      closeVoidDialog();
      await Promise.all([
        loadProducts(),
        loadDaySales(datePart),
        call("customers:listActive", undefined)
          .then((res) => {
            if (Array.isArray(res)) setCustomers(res);
          })
          .catch(() => {}),
      ]);
      window.dispatchEvent(new CustomEvent("stockbill:inventory-updated"));
    } catch (err) {
      setVoidError(err instanceof Error ? err.message : "Could not void bill.");
    } finally {
      setVoidingBusy(false);
    }
  };

  const getReturnedQtyForItem = useCallback((bill: SaleBillDto, productId: number): number => {
    return (bill.returns ?? []).reduce(
      (sum, ret) =>
        sum +
        ret.items
          .filter((ri) => ri.productId === productId)
          .reduce((s, ri) => s + ri.quantity, 0),
      0,
    );
  }, []);

  const returnRefundPreview = useMemo(() => {
    if (!returningBill) return 0;
    const rawTotal = returningBill.items.reduce(
      (acc, item) => acc + lineAmount(returnQuantities[item.productId] ?? 0, item.unitPrice),
      0,
    );
    if (rawTotal <= 0) return 0;
    const maxRemaining = Math.max(0, returningBill.total - (returningBill.returnedAmount ?? 0));
    const isFullRemaining = returningBill.items.every((item) => {
      const avail = Math.max(0, roundQty(item.quantity - getReturnedQtyForItem(returningBill, item.productId)));
      const chosen = returnQuantities[item.productId] ?? 0;
      return Math.abs(chosen - avail) < 1e-9;
    });
    if (isFullRemaining) return maxRemaining;
    if (returningBill.subtotal <= 0 || returningBill.total === returningBill.subtotal) {
      return Math.min(maxRemaining, rawTotal);
    }
    const prorated = Math.round((rawTotal * returningBill.total) / returningBill.subtotal);
    return Math.max(0, Math.min(maxRemaining, prorated));
  }, [returningBill, returnQuantities, getReturnedQtyForItem]);

  const handleOpenReturnModal = (bill: SaleBillDto) => {
    if (bill.voidedAt) return;
    const initial: Record<number, number> = {};
    for (const item of bill.items) {
      initial[item.productId] = 0;
    }
    setReturningBill(bill);
    setReturnQuantities(initial);
    setRefundMethod(bill.paymentMethod === "CREDIT" && bill.customerId ? "CREDIT_NOTE" : bill.paymentMethod === "QR" ? "QR" : "CASH");
    setReturnReason("");
    setReturnError(null);
  };

  const handleSubmitReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!returningBill || savingReturn) return;
    const selectedItems = Object.entries(returnQuantities)
      .map(([productId, quantity]) => ({ productId: Number(productId), quantity }))
      .filter((it) => it.quantity > 0);
    if (selectedItems.length === 0) {
      setReturnError("Select at least 1 unit to return.");
      return;
    }

    setReturnError(null);
    setSavingReturn(true);
    try {
      const createdReturn = await call("sales:createReturn", {
        billNo: returningBill.billNo,
        returnedAt: nowDbDateTime(),
        refundMethod,
        reason: returnReason.trim() || null,
        items: selectedItems,
      });
      toast.success(`Return ${createdReturn.returnNo} recorded. Stock restored.`);
      setReturningBill(null);
      await Promise.all([loadProducts(), loadDaySales(datePart)]);
      window.dispatchEvent(new CustomEvent("stockbill:inventory-updated"));
      setActiveReceipt(null);
      setActiveCreditNote(createdReturn);
    } catch (err) {
      setReturnError(err instanceof Error ? err.message : "Could not process return.");
    } finally {
      setSavingReturn(false);
    }
  };

  const voidedBillNos = useMemo(() => {
    const set = new Set<string>();
    for (const b of daySales?.bills ?? []) {
      if (b.voidedAt) set.add(b.billNo);
    }
    return set;
  }, [daySales]);

  const daySaleColumns: Column<SaleRowDto>[] = useMemo(() => {
    const cols: Column<SaleRowDto>[] = [
      {
        header: t("sales.colTime"),
        mono: true,
        render: (r) => r.soldAt.slice(11, 16),
      },
      {
        header: t("sales.colProduct"),
        render: (r) => (
          <div>
            <span style={{ fontWeight: 600 }}>{r.productName}</span>
            {r.billNo && (
              <span
                style={{
                  marginLeft: "var(--space-2)",
                  fontSize: "var(--text-xs)",
                  fontFamily: "var(--font-mono)",
                  color: "var(--ink-soft)",
                }}
              >
                {r.billNo}
              </span>
            )}
          </div>
        ),
      },
      {
        header: t("sales.colQty"),
        align: "right",
        mono: true,
        render: (r) => `${formatQty(r.quantity)}${r.unit && isFractionalUnit(r.unit) ? ` ${r.unit}` : ""}`,
      },
      {
        header: t("sales.colUnitPrice"),
        align: "right",
        mono: true,
        render: (r) => formatTable(r.unitPrice),
      },
      {
        header: t("sales.colLineTotal"),
        align: "right",
        mono: true,
        render: (r) => formatTable(r.lineTotal),
      },
    ];

    if (userRole === "owner") {
      cols.push({
        header: t("sales.colProfit"),
        align: "right",
        mono: true,
        render: (r) => (
          <span
            style={{
              color: r.profit < 0 ? "var(--red)" : "var(--green)",
              fontWeight: 600,
            }}
          >
            {formatTable(r.profit)}
          </span>
        ),
      });
    }

    cols.push({
      header: "",
      align: "right",
      render: (r) => (
        <div style={{ display: "flex", gap: "var(--space-2)", justifyContent: "flex-end" }}>
          {r.billNo && (
            <Button
              variant="secondary"
              onClick={() => void handleOpenReceiptByNo(r.billNo!)}
              style={{ padding: "var(--space-1) var(--space-2)", fontSize: "var(--text-xs)" }}
            >
              {t("sales.receipt")}
            </Button>
          )}
          {userRole === "owner" && r.billNo && !voidedBillNos.has(r.billNo) && (
            <Button
              variant="secondary"
              onClick={() => void handleOpenVoidBill(r.billNo!)}
              style={{
                padding: "var(--space-1) var(--space-2)",
                fontSize: "var(--text-xs)",
                color: "var(--red)",
              }}
            >
              {t("sales.voidBtn")}
            </Button>
          )}
        </div>
      ),
    });

    return cols;
  }, [userRole, handleOpenReceiptByNo, handleOpenVoidBill, voidedBillNos, t]);

  const productColumns: Column<SalePickerProductDto>[] = [
    {
      header: t("sales.colProduct"),
      render: (p) => (
        <div>
          <div style={{ fontWeight: 600 }}>{p.name}</div>
          {p.code && (
            <div
              style={{
                fontSize: "var(--text-xs)",
                color: "var(--ink-soft)",
                fontFamily: "var(--font-mono)",
              }}
            >
              {p.code}
            </div>
          )}
        </div>
      ),
    },
    {
      header: t("sales.colStock"),
      align: "right",
      render: (p) => (
        <span
          style={{
            fontWeight: 700,
            fontFamily: "var(--font-mono)",
            color: p.quantity <= 0 ? "var(--red)" : "inherit",
          }}
        >
          {p.quantity <= 0 ? t("sales.outLabel") : `${formatQty(p.quantity)} ${p.unit ?? t("common.pcs")}`}
        </span>
      ),
    },
    {
      header: t("sales.colPrice"),
      align: "right",
      mono: true,
      render: (p) => formatTable(p.price),
    },
    {
      header: "",
      align: "right",
      render: (p) => (
        <Button
          variant="secondary"
          disabled={p.quantity <= 0}
          onClick={() => handleAddToCart(p)}
          style={{ padding: "var(--space-1) var(--space-3)", fontSize: "var(--text-sm)" }}
        >
          {t("sales.add")}
        </Button>
      ),
    },
  ];

  const dayBills = daySales?.bills ?? [];

  return (
    <>
      <NavBar />
      <PageFrame>
        <PageHeader
          title={t("sales.title")}
          subtitle={t("sales.subtitle")}
          right={
            <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap" }}>
              {lastSavedBill && (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setActiveCreditNote(null);
                    setReceiptMode("invoice");
                    setReceiptIsDraft(false);
                    setActiveReceipt(lastSavedBill);
                  }}
                >
                  {t("sales.lastInvoice", { billNo: lastSavedBill.billNo })}
                </Button>
              )}
              <Button variant="secondary" onClick={handleOpenShiftModal}>
                {t("sales.shiftBtn")}
              </Button>
            </div>
          }
        />

        {offlineQueue.length > 0 && (
          <div
            role="status"
            style={{
              border: "var(--border-thick) solid var(--ink)",
              background: "var(--amber-bg)",
              padding: "var(--space-3) var(--space-4)",
              marginBottom: "var(--space-5)",
              display: "flex",
              flexDirection: "column",
              gap: "var(--space-2)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "var(--space-3)", flexWrap: "wrap" }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: "var(--text-sm)" }}>
                  {t("sync.offlineQueueTitle", { count: offlineQueue.length })}
                </div>
                <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                  {t("sync.offlineQueueHint")}
                </div>
              </div>
              <Button
                type="button"
                variant="primary"
                disabled={flushingQueue}
                onClick={() => void handleFlushOfflineQueue()}
                style={{ minHeight: "34px" }}
              >
                {flushingQueue
                  ? t("sync.retryingQueue")
                  : t("sync.retryQueueBtn", { count: offlineQueue.length })}
              </Button>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-1)" }}>
              {offlineQueue.map((entry) => (
                <div
                  key={entry.id}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: "var(--space-2)",
                    padding: "var(--space-1) var(--space-2)",
                    background: "var(--paper-hi)",
                    border: "var(--border-thin) solid var(--rule)",
                    fontSize: "var(--text-xs)",
                  }}
                >
                  <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap", alignItems: "center" }}>
                    <span style={{ fontFamily: "var(--font-mono)", fontWeight: 700 }}>
                      {entry.payload.soldAt}
                    </span>
                    <span>· {entry.itemCount} item(s)</span>
                    <span>· {entry.payload.paymentMethod ?? "CASH"}</span>
                    <span style={{ fontFamily: "var(--font-mono)", fontWeight: 700 }}>
                      {getCurrencySymbol()} {formatTable(entry.total)}
                    </span>
                    {entry.lastError && (
                      <span style={{ color: "var(--red)" }}>· {entry.lastError}</span>
                    )}
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setOfflineQueue(removeOfflineBill(entry.id))}
                    style={{ minHeight: "28px", padding: "0 var(--space-2)", fontSize: "var(--text-xs)", color: "var(--red)" }}
                  >
                    {t("sales.discard")}
                  </Button>
                </div>
              ))}
            </div>
          </div>
        )}

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "minmax(0, 1.15fr) minmax(0, 1fr)",
            gap: "var(--space-6)",
            marginBottom: "var(--space-8)",
          }}
        >
          {/* Left column: Barcode scanner + Product picker */}
          <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)", minWidth: 0 }}>
            <form
              onSubmit={handleBarcodeFormSubmit}
              style={{
                border: "var(--border-thin) solid var(--ink)",
                background: "var(--paper-hi)",
                padding: "var(--space-3)",
                display: "flex",
                flexDirection: "column",
                gap: "var(--space-2)",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "var(--space-2)" }}>
                <label
                  htmlFor="sales-barcode-input"
                  style={{
                    fontSize: "var(--text-xs)",
                    textTransform: "uppercase",
                    letterSpacing: "0.06em",
                    fontWeight: 700,
                    color: "var(--ink-soft)",
                  }}
                >
                  {t("sales.scannerLabel")}
                </label>
                <span style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                  {t("sales.scannerHint")}
                </span>
              </div>
              <div style={{ display: "flex", gap: "var(--space-2)" }}>
                <TextInput
                  ref={barcodeInputRef}
                  id="sales-barcode-input"
                  aria-label={t("sales.scannerAria")}
                  mono
                  placeholder={t("sales.scannerPlaceholder")}
                  value={barcodeInput}
                  onChange={(e) => setBarcodeInput(e.target.value)}
                  style={{ flex: 1 }}
                />
                <Button type="submit" variant="primary" disabled={scanningBusy || !barcodeInput.trim()}>
                  {scanningBusy ? t("sales.scanAdding") : t("sales.scanAdd")}
                </Button>
              </div>
              {scanStatus && (
                <div
                  role={scanStatus.tone === "error" ? "alert" : "status"}
                  style={{
                    fontSize: "var(--text-xs)",
                    color: scanStatus.tone === "error" ? "var(--red)" : "var(--green)",
                    fontWeight: 600,
                  }}
                >
                  {scanStatus.text}
                </div>
              )}
            </form>

            <TextInput
              placeholder={t("sales.searchProductsPlaceholder")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={handleBarcodeEnter}
            />

            <div
              style={{
                display: "flex",
                gap: "var(--space-2)",
                flexWrap: "wrap",
                alignItems: "center",
              }}
            >
              <Chip selected={selectedCategory === null} onClick={() => setSelectedCategory(null)}>
                {t("common.all")}
              </Chip>
              {categories.map((cat) => (
                <Chip
                  key={cat}
                  selected={selectedCategory === cat}
                  onClick={() => setSelectedCategory(cat)}
                >
                  {cat}
                </Chip>
              ))}
            </div>

            <div
              style={{
                border: "var(--border-thin) solid var(--ink)",
                background: "var(--paper-hi)",
              }}
            >
              <DataTable
                columns={productColumns}
                rows={products}
                rowKey={(p) => p.id}
                emptyTitle={t("inv.emptyMatchTitle")}
                emptyHint={t("inv.emptyMatchHint")}
              />
            </div>
          </div>

          {/* Right column: Sale entry panel */}
          <Panel title={t("sales.saleEntry")}>
            <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
              {/* When field */}
              <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-1)" }}>
                <label
                  htmlFor="sales-when-input"
                  style={{
                    fontSize: "var(--text-xs)",
                    textTransform: "uppercase",
                    letterSpacing: "0.06em",
                    color: "var(--ink-soft)",
                    fontWeight: 600,
                  }}
                >
                  {t("sales.when")}
                </label>
                <div style={{ display: "flex", gap: "var(--space-2)" }}>
                  <input
                    id="sales-when-input"
                    type="datetime-local"
                    value={whenInput}
                    onChange={(e) => setWhenInput(e.target.value)}
                    style={{
                      flex: 1,
                      padding: "var(--space-2)",
                      border: "var(--border-thin) solid var(--ink)",
                      background: "var(--paper-hi)",
                      fontFamily: "var(--font-mono)",
                      fontSize: "var(--text-sm)",
                    }}
                  />
                  <Button variant="secondary" onClick={handleResetNow}>
                    {t("sales.now")}
                  </Button>
                </div>
              </div>

              {/* Customer & Payment row */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr 1fr",
                  gap: "var(--space-3)",
                }}
              >
                <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-1)" }}>
                  <label
                    htmlFor="sales-customer-select"
                    style={{
                      fontSize: "var(--text-xs)",
                      textTransform: "uppercase",
                      letterSpacing: "0.06em",
                      color: "var(--ink-soft)",
                      fontWeight: 600,
                    }}
                  >
                    {t("sales.customer")}
                  </label>
                  <Select
                    id="sales-customer-select"
                    value={selectedCustomerId ?? ""}
                    onChange={(e) =>
                      setSelectedCustomerId(e.target.value ? Number(e.target.value) : null)
                    }
                  >
                    <option value="">{t("sales.walkIn")}</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </Select>
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-1)" }}>
                  <span
                    style={{
                      fontSize: "var(--text-xs)",
                      textTransform: "uppercase",
                      letterSpacing: "0.06em",
                      color: "var(--ink-soft)",
                      fontWeight: 600,
                    }}
                  >
                    {t("sales.payment")}
                  </span>
                  <div style={{ display: "flex", gap: "var(--space-1)", flexWrap: "wrap" }}>
                    {(["CASH", "QR", "CREDIT", "SPLIT"] as const).map((method) => (
                      <Chip
                        key={method}
                        selected={paymentMethod === method}
                        onClick={() => {
                          setRuleError(null);
                          setPaymentMethod(method);
                        }}
                      >
                        {method === "QR"
                          ? t("sales.payQr")
                          : method === "CREDIT"
                            ? t("sales.payCredit")
                            : method === "SPLIT"
                              ? t("sales.paySplit")
                              : t("sales.payCash")}
                      </Chip>
                    ))}
                  </div>
                </div>
              </div>

              {paymentMethod === "SPLIT" && (
                <div
                  style={{
                    border: "var(--border-thin) solid var(--ink)",
                    background: "var(--paper)",
                    padding: "var(--space-3)",
                    display: "flex",
                    flexDirection: "column",
                    gap: "var(--space-2)",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "var(--text-xs)" }}>
                    <strong style={{ textTransform: "uppercase", letterSpacing: "0.05em" }}>
                      {t("sales.splitBreakdown")}
                    </strong>
                    <span
                      style={{
                        fontFamily: "var(--font-mono)",
                        fontWeight: 700,
                        color: splitAmounts.remaining === 0 ? "var(--green)" : "var(--red)",
                      }}
                    >
                      {splitAmounts.remaining === 0
                        ? t("sales.matched")
                        : t("sales.remaining", { amount: formatTable(splitAmounts.remaining) })}
                    </span>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "var(--space-2)" }}>
                    <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                      <label htmlFor="split-cash-input" style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                        {t("sales.splitCash")}
                      </label>
                      <div style={{ display: "flex", gap: "4px" }}>
                        <TextInput
                          id="split-cash-input"
                          value={splitCashRupees}
                          onChange={(e) => setSplitCashRupees(e.target.value)}
                          placeholder="0.00"
                        />
                        <Button type="button" variant="secondary" onClick={() => handleFillRemainingSplit("cash")} style={{ padding: "0 6px", fontSize: "var(--text-xs)" }}>
                          {t("sales.remBtn")}
                        </Button>
                      </div>
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                      <label htmlFor="split-qr-input" style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                        {t("sales.splitQr")}
                      </label>
                      <div style={{ display: "flex", gap: "4px" }}>
                        <TextInput
                          id="split-qr-input"
                          value={splitQrRupees}
                          onChange={(e) => setSplitQrRupees(e.target.value)}
                          placeholder="0.00"
                        />
                        <Button type="button" variant="secondary" onClick={() => handleFillRemainingSplit("qr")} style={{ padding: "0 6px", fontSize: "var(--text-xs)" }}>
                          {t("sales.remBtn")}
                        </Button>
                      </div>
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                      <label htmlFor="split-credit-input" style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                        {t("sales.splitCredit")}
                      </label>
                      <div style={{ display: "flex", gap: "4px" }}>
                        <TextInput
                          id="split-credit-input"
                          value={splitCreditRupees}
                          onChange={(e) => setSplitCreditRupees(e.target.value)}
                          placeholder="0.00"
                        />
                        <Button type="button" variant="secondary" onClick={() => handleFillRemainingSplit("credit")} style={{ padding: "0 6px", fontSize: "var(--text-xs)" }}>
                          {t("sales.remBtn")}
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {(paymentMethod === "QR" || (paymentMethod === "SPLIT" && splitAmounts.qr > 0)) &&
                shopSettings.paymentQrDataUrl && (
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "var(--space-3)",
                      border: "var(--border-thin) solid var(--ink)",
                      background: "var(--paper)",
                      padding: "var(--space-2) var(--space-3)",
                    }}
                  >
                    <img
                      src={shopSettings.paymentQrDataUrl}
                      alt={shopSettings.paymentQrLabel || t("set.paymentQrAlt")}
                      style={{
                        width: "76px",
                        height: "76px",
                        objectFit: "contain",
                        background: "#fff",
                        border: "1px solid var(--ink)",
                        padding: "3px",
                      }}
                    />
                    <div style={{ display: "flex", flexDirection: "column", gap: "2px", fontSize: "var(--text-xs)" }}>
                      <strong style={{ textTransform: "uppercase", letterSpacing: "0.05em" }}>
                        {t("sales.qrScanToPay")}
                      </strong>
                      <span style={{ color: "var(--ink-soft)" }}>
                        {shopSettings.paymentQrLabel || t("sales.qrDefaultLabel")}
                      </span>
                      <span style={{ fontFamily: "var(--font-mono)", fontWeight: 700, fontSize: "var(--text-sm)" }}>
                        {getCurrencySymbol()} {formatTable(paymentMethod === "SPLIT" ? splitAmounts.qr : cartTotal)}
                      </span>
                    </div>
                  </div>
                )}

              {parkedBills.length > 0 && (
                <div
                  style={{
                    border: "var(--border-thin) solid var(--ink)",
                    background: "var(--paper)",
                    padding: "var(--space-2) var(--space-3)",
                    display: "flex",
                    flexDirection: "column",
                    gap: "var(--space-2)",
                  }}
                >
                  <div style={{ fontSize: "var(--text-xs)", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em" }}>
                    {t("sales.parkedBillsCount", { count: parkedBills.length })}
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-1)" }}>
                    {parkedBills.map((pb, idx) => {
                      const pbTotal = pb.lines.reduce((s, l) => s + lineAmount(l.quantity, l.unitPricePaisa), 0);
                      const pbUnits = roundQty(pb.lines.reduce((s, l) => s + l.quantity, 0));
                      return (
                        <div
                          key={pb.id}
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            gap: "var(--space-2)",
                            fontSize: "var(--text-xs)",
                            borderTop: idx > 0 ? "var(--border-thin) solid var(--rule)" : "none",
                            paddingTop: idx > 0 ? "var(--space-1)" : 0,
                          }}
                        >
                          <span style={{ fontFamily: "var(--font-mono)" }}>
                            {t("sales.parkedLineSummary", { num: idx + 1, units: pbUnits, total: formatTable(pbTotal) })}
                          </span>
                          <div style={{ display: "flex", gap: "var(--space-1)" }}>
                            <Button
                              type="button"
                              variant="secondary"
                              onClick={() => handleResumeParkedBill(pb)}
                              style={{ minHeight: "32px", padding: "0 var(--space-2)", fontSize: "var(--text-xs)" }}
                            >
                              {t("sales.resume")}
                            </Button>
                            <Button
                              type="button"
                              variant="secondary"
                              onClick={() => handleDiscardParkedBill(pb.id)}
                              style={{ minHeight: "32px", padding: "0 var(--space-2)", fontSize: "var(--text-xs)", color: "var(--red)" }}
                            >
                              {t("sales.discard")}
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Line items */}
              <div
                style={{
                  minHeight: "140px",
                  display: "flex",
                  flexDirection: "column",
                  gap: "var(--space-2)",
                }}
              >
                {lines.length === 0 ? (
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      height: "140px",
                      color: "var(--ink-soft)",
                      fontSize: "var(--text-sm)",
                      border: "var(--border-thin) dashed var(--rule)",
                    }}
                  >
                    {t("sales.noCartItems")}
                  </div>
                ) : (
                  lines.map((l) => {
                    const lineTotal = lineAmount(l.quantity, l.unitPricePaisa);
                    const isBelowCost =
                      l.costPaisa !== undefined && l.unitPricePaisa < l.costPaisa;
                    const fractional = isFractionalUnit(l.unit);
                    const minQty = fractional ? Math.min(0.001, l.maxStock) : 1;
                    return (
                      <div
                        key={l.productId}
                        style={{
                          display: "grid",
                          gridTemplateColumns: "minmax(0, 1.4fr) 104px 78px 74px 28px",
                          gap: "var(--space-2)",
                          alignItems: "center",
                          padding: "var(--space-2) 0",
                          borderBottom: "var(--border-thin) solid var(--rule)",
                        }}
                      >
                        <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
                          <span style={{ fontWeight: 600, fontSize: "var(--text-sm)" }}>
                            {l.productName}
                          </span>
                          {fractional && (
                            <span style={{ fontSize: "11px", color: "var(--ink-soft)", fontFamily: "var(--font-mono)" }}>
                              {t("sales.maxStockHint", { unit: l.unit ?? "pcs", max: formatQty(l.maxStock) })}
                            </span>
                          )}
                          {isBelowCost && (
                            <span
                              role="status"
                              style={{
                                fontSize: "11px",
                                color: "var(--red)",
                                fontWeight: 600,
                              }}
                            >
                              {t("sales.belowCostWarning")}
                            </span>
                          )}
                        </div>

                        {/* Qty minus / input / plus */}
                        <div style={{ display: "flex", alignItems: "center", gap: "2px" }}>
                          <button
                            type="button"
                            onClick={() => handleQuantityChange(l.productId, roundQty(l.quantity - (fractional ? 0.5 : 1)))}
                            disabled={l.quantity <= minQty + 1e-9}
                            style={{
                              width: "24px",
                              height: "28px",
                              border: "var(--border-thin) solid var(--ink)",
                              background: "var(--paper)",
                              cursor: "pointer",
                            }}
                          >
                            -
                          </button>
                          <input
                            type="number"
                            min={fractional ? "0.001" : "1"}
                            step={fractional ? "0.001" : "1"}
                            max={l.maxStock}
                            value={l.quantity}
                            onChange={(e) => {
                              const raw = Number(e.target.value);
                              if (Number.isFinite(raw) && raw > 0) {
                                handleQuantityChange(l.productId, fractional ? roundQty(raw) : Math.floor(raw));
                              }
                            }}
                            style={{
                              width: "52px",
                              height: "28px",
                              textAlign: "center",
                              border: "var(--border-thin) solid var(--ink)",
                              background: "var(--paper-hi)",
                              fontFamily: "var(--font-mono)",
                            }}
                          />
                          <button
                            type="button"
                            onClick={() => handleQuantityChange(l.productId, roundQty(l.quantity + (fractional ? 0.5 : 1)))}
                            disabled={l.quantity >= l.maxStock - 1e-9}
                            style={{
                              width: "24px",
                              height: "28px",
                              border: "var(--border-thin) solid var(--ink)",
                              background: "var(--paper)",
                              cursor: "pointer",
                            }}
                          >
                            +
                          </button>
                        </div>

                        {/* Unit price input */}
                        <div>
                          <input
                            type="text"
                            value={l.unitPriceRupees}
                            onChange={(e) => handlePriceChange(l.productId, e.target.value)}
                            style={{
                              width: "100%",
                              height: "28px",
                              textAlign: "right",
                              paddingRight: "var(--space-1)",
                              border: "var(--border-thin) solid var(--ink)",
                              background: "var(--paper-hi)",
                              fontFamily: "var(--font-mono)",
                              fontSize: "var(--text-xs)",
                            }}
                          />
                        </div>

                        {/* Line total */}
                        <span
                          style={{
                            textAlign: "right",
                            fontFamily: "var(--font-mono)",
                            fontSize: "var(--text-sm)",
                            fontWeight: 600,
                          }}
                        >
                          {formatTable(lineTotal)}
                        </span>

                        {/* Remove button */}
                        <button
                          type="button"
                          onClick={() => handleRemoveLine(l.productId)}
                          style={{
                            border: "none",
                            background: "transparent",
                            color: "var(--red)",
                            cursor: "pointer",
                            fontSize: "var(--text-base)",
                            fontWeight: 700,
                          }}
                          title={t("sales.removeItemTitle")}
                        >
                          ×
                        </button>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Discount & Tax controls */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "var(--space-3)",
                  paddingTop: "var(--space-2)",
                  borderTop: "var(--border-thin) dashed var(--rule)",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
                  <label
                    htmlFor="sales-discount-input"
                    style={{
                      fontSize: "var(--text-xs)",
                      textTransform: "uppercase",
                      fontWeight: 600,
                      color: "var(--ink-soft)",
                    }}
                  >
                    {t("sales.discount")}
                  </label>
                  <input
                    id="sales-discount-input"
                    type="text"
                    placeholder="0.00"
                    value={discountRupees}
                    onChange={(e) => setDiscountRupees(e.target.value)}
                    style={{
                      width: "90px",
                      height: "32px",
                      padding: "0 var(--space-2)",
                      textAlign: "right",
                      border: "var(--border-thin) solid var(--ink)",
                      background: "var(--paper-hi)",
                      fontFamily: "var(--font-mono)",
                      fontSize: "var(--text-sm)",
                    }}
                  />
                </div>

                <label
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "var(--space-2)",
                    fontSize: "var(--text-sm)",
                    cursor: "pointer",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={applyTax}
                    onChange={(e) => setApplyTax(e.target.checked)}
                  />
                  <span>
                    {t("sales.addVat", {
                      rate: shopSettings.defaultTaxRate,
                      taxLabel: shopSettings.taxLabel?.trim() || getTaxLabel(),
                    })}
                  </span>
                </label>
              </div>

              {(paymentMethod === "CASH" || (paymentMethod === "SPLIT" && splitAmounts.cash > 0)) &&
                cashPayablePaisa > 0 && (
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: "var(--space-3)",
                      flexWrap: "wrap",
                      padding: "var(--space-2) var(--space-3)",
                      border: "var(--border-thin) solid var(--rule)",
                      background: "var(--paper)",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
                      <label
                        htmlFor="sales-cash-tendered-input"
                        style={{
                          fontSize: "var(--text-xs)",
                          textTransform: "uppercase",
                          fontWeight: 600,
                          color: "var(--ink-soft)",
                        }}
                      >
                        {t("sales.cashTendered")}
                      </label>
                      <input
                        id="sales-cash-tendered-input"
                        aria-label={t("sales.cashTendered")}
                        type="text"
                        placeholder={paisaToRupeesString(cashPayablePaisa)}
                        value={cashTenderedRupees}
                        onChange={(e) => setCashTenderedRupees(e.target.value)}
                        style={{
                          width: "96px",
                          height: "32px",
                          padding: "0 var(--space-2)",
                          textAlign: "right",
                          border: "var(--border-thin) solid var(--ink)",
                          background: "var(--paper-hi)",
                          fontFamily: "var(--font-mono)",
                          fontSize: "var(--text-sm)",
                        }}
                      />
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => setCashTenderedRupees(paisaToRupeesString(cashPayablePaisa))}
                        style={{ minHeight: "32px", padding: "0 8px", fontSize: "var(--text-xs)" }}
                      >
                        {t("sales.cashExact")}
                      </Button>
                    </div>
                    {cashTenderedState.entered && cashTenderedState.valid && (
                      <div
                        style={{
                          fontFamily: "var(--font-mono)",
                          fontSize: "var(--text-sm)",
                          fontWeight: 700,
                          color:
                            cashTenderedState.changePaisa < 0 ? "var(--red)" : "var(--green)",
                        }}
                      >
                        {cashTenderedState.changePaisa < 0
                          ? `${t("sales.cashShort")}: ${getCurrencySymbol()} ${formatTable(Math.abs(cashTenderedState.changePaisa))}`
                          : `${t("sales.changeDue")}: ${getCurrencySymbol()} ${formatTable(cashTenderedState.changePaisa)}`}
                      </div>
                    )}
                  </div>
                )}

              {/* Error message */}
              {ruleError && (
                <div
                  role="alert"
                  style={{
                    color: "var(--red)",
                    fontSize: "var(--text-sm)",
                    fontWeight: 600,
                    padding: "var(--space-2)",
                    background: "var(--paper)",
                    border: "var(--border-thin) solid var(--red)",
                  }}
                >
                  {ruleError}
                </div>
              )}

              {/* Panel Footer */}
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "flex-end",
                  paddingTop: "var(--space-4)",
                  borderTop: "var(--border-thin) solid var(--ink)",
                }}
              >
                <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
                  {(discountPaisa > 0 || taxAmountPaisa > 0) && (
                    <div
                      style={{
                        fontSize: "var(--text-xs)",
                        fontFamily: "var(--font-mono)",
                        color: "var(--ink-soft)",
                      }}
                    >
                      {t("sales.subShort")} {formatTable(cartSubtotal)}
                      {discountPaisa > 0 ? ` · ${t("sales.discShort")} -${formatTable(discountPaisa)}` : ""}
                      {taxAmountPaisa > 0 ? ` · ${t("sales.vatShort")} +${formatTable(taxAmountPaisa)}` : ""}
                    </div>
                  )}
                  <div
                    style={{
                      fontSize: "var(--text-xs)",
                      color: "var(--ink-soft)",
                      textTransform: "uppercase",
                    }}
                  >
                    {t("sales.totalLabel")}
                  </div>
                  <div
                    style={{
                      fontFamily: "var(--font-mono)",
                      fontSize: "var(--text-xl)",
                      fontWeight: 700,
                    }}
                  >
                    {getCurrencySymbol()} {formatTable(cartTotal)}
                  </div>
                </div>
                <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap" }}>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={lines.length === 0 || saving}
                    onClick={handleParkBill}
                  >
                    {t("sales.parkBill")}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={lines.length === 0 || saving}
                    onClick={handleOpenCurrentInvoice}
                  >
                    {t("sales.printPdfInvoice")}
                  </Button>
                  <Button
                    variant="primary"
                    disabled={lines.length === 0 || saving}
                    onClick={handleSaveSales}
                  >
                    {t("sales.saveSales")}
                  </Button>
                </div>
              </div>
              <div style={{ fontSize: "11px", color: "var(--ink-soft)", textAlign: "right" }}>
                {t("sales.hotkeysHint")}
              </div>
            </div>
          </Panel>
        </div>

        {/* Full-width panel below: Sales on {formatLong(date)} */}
        <div
          style={{
            border: "var(--border-thick) solid var(--ink)",
            background: "var(--paper-hi)",
            padding: "var(--space-6)",
            display: "flex",
            flexDirection: "column",
            gap: "var(--space-6)",
            marginBottom: "var(--space-8)",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              borderBottom: "var(--border-thin) solid var(--rule)",
              paddingBottom: "var(--space-3)",
            }}
          >
            <h2
              style={{ fontSize: "var(--text-xl)", margin: 0, fontFamily: "var(--font-display)" }}
            >
              {t("sales.daySalesHeading", { date: formatLong(datePart) })}
            </h2>
          </div>

          {/* Three stat cards (or two for cashier role) */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: userRole === "owner" ? "repeat(3, 1fr)" : "repeat(2, 1fr)",
              gap: "var(--space-4)",
            }}
          >
            <StatCard label={t("sales.totalSales")} value={formatCard(daySales?.total ?? 0)} tone="default" />
            {userRole === "owner" && (
              <StatCard
                label={t("sales.profitCard")}
                value={formatCard(daySales?.profit ?? 0)}
                tone={(daySales?.profit ?? 0) >= 0 ? "good" : "bad"}
              />
            )}
            <StatCard label={t("sales.saleRowsCard")} value={daySales?.count ?? 0} tone="default" />
          </div>

          {/* By hour bar chart */}
          <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
            <span
              style={{
                fontSize: "var(--text-xs)",
                textTransform: "uppercase",
                letterSpacing: "0.06em",
                color: "var(--ink-soft)",
                fontWeight: 600,
              }}
            >
              {t("sales.byHour")}
            </span>
            <div
              style={{
                background: "var(--paper)",
                padding: "var(--space-4)",
                border: "var(--border-thin) solid var(--rule)",
              }}
            >
              <BarChart
                groups={hourlyChartGroups}
                height={120}
                valueFormatter={(val) => `${getCurrencySymbol()} ${formatTable(val)}`}
              />
            </div>
          </div>

          {/* Bills summary on this day */}
          {dayBills.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
              <span
                style={{
                  fontSize: "var(--text-xs)",
                  textTransform: "uppercase",
                  letterSpacing: "0.06em",
                  color: "var(--ink-soft)",
                  fontWeight: 600,
                }}
              >
                {t("sales.billsAndReceipts")}
              </span>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))",
                  gap: "var(--space-3)",
                }}
              >
                {dayBills.map((b) => {
                  const isVoided = Boolean(b.voidedAt);
                  return (
                    <div
                      key={b.id}
                      style={{
                        border: "var(--border-thin) solid var(--ink)",
                        background: "var(--paper)",
                        padding: "var(--space-3)",
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: "var(--space-2)",
                        opacity: isVoided ? 0.72 : 1,
                      }}
                    >
                      <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
                        <div style={{ fontFamily: "var(--font-mono)", fontWeight: 700, fontSize: "var(--text-sm)" }}>
                          {b.billNo} · {b.soldAt.slice(11, 16)}
                        </div>
                        <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                          {b.customerName ?? t("sales.walkInShort")} · {b.paymentMethod}
                        </div>
                        <div
                          style={{
                            fontFamily: "var(--font-mono)",
                            fontWeight: 600,
                            fontSize: "var(--text-sm)",
                            textDecoration: isVoided ? "line-through" : "none",
                          }}
                        >
                          {getCurrencySymbol()} {formatTable(b.total)}
                          {(b.returnedAmount ?? 0) > 0 && (
                            <span style={{ marginLeft: "var(--space-2)", fontSize: "var(--text-xs)", color: "var(--red)" }}>
                              {t("sales.retPrefix", { amount: formatTable(b.returnedAmount ?? 0) })}
                            </span>
                          )}
                        </div>
                        {isVoided && b.voidReason && (
                          <div style={{ fontSize: "11px", color: "var(--red)", fontWeight: 600 }}>
                            {t("sales.voidedInfo", {
                              at: b.voidedAt ?? "",
                              by: b.voidedBy ?? "owner",
                              reason: b.voidReason,
                            })}
                          </div>
                        )}
                      </div>
                      <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: "var(--space-2)" }}>
                        <Stamp kind={isVoided ? "due" : b.paymentMethod === "CREDIT" ? "due" : "paid"}>
                          {isVoided ? t("sales.voidedBadge") : undefined}
                        </Stamp>
                        <div style={{ display: "flex", gap: "var(--space-1)", flexWrap: "wrap", justifyContent: "flex-end" }}>
                          <Button
                            variant="secondary"
                            onClick={() => {
                              setActiveCreditNote(null);
                              setReceiptMode("invoice");
                              setReceiptIsDraft(false);
                              setActiveReceipt(b);
                            }}
                            style={{ padding: "2px var(--space-2)", fontSize: "var(--text-xs)" }}
                          >
                            {t("sales.pdfBtn")}
                          </Button>
                          <Button
                            variant="secondary"
                            onClick={() => {
                              setActiveCreditNote(null);
                              setReceiptMode("receipt");
                              setReceiptIsDraft(false);
                              setActiveReceipt(b);
                            }}
                            style={{ padding: "2px var(--space-2)", fontSize: "var(--text-xs)" }}
                          >
                            {t("common.print")}
                          </Button>
                          <Button
                            variant="secondary"
                            disabled={isVoided}
                            onClick={() => handleOpenReturnModal(b)}
                            style={{ padding: "2px var(--space-2)", fontSize: "var(--text-xs)" }}
                          >
                            {t("sales.returnBtn")}
                          </Button>
                          {userRole === "owner" && !isVoided && (
                            <Button
                              variant="secondary"
                              onClick={() => void handleOpenVoidBill(b)}
                              style={{ padding: "2px var(--space-2)", fontSize: "var(--text-xs)", color: "var(--red)" }}
                            >
                              {t("sales.voidBtn")}
                            </Button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Table of the day's rows */}
          <div style={{ border: "var(--border-thin) solid var(--ink)" }}>
            {!daySales || daySales.rows.length === 0 ? (
              <EmptyState
                title={t("sales.noDaySales")}
                hint={t("sales.noDaySalesHint")}
              />
            ) : (
              <DataTable columns={daySaleColumns} rows={daySales.rows} rowKey={(r) => r.id} />
            )}
          </div>
        </div>

        {/* Receipt, PDF Invoice & Credit Note Modal */}
        <ReceiptModal
          bill={activeReceipt}
          creditNote={activeCreditNote}
          settings={shopSettings}
          initialMode={receiptMode}
          isDraft={receiptIsDraft}
          onClose={() => {
            setActiveReceipt(null);
            setActiveCreditNote(null);
          }}
        />

        {/* Sales Return / Credit Note Dialog */}
        {returningBill && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="return-dialog-title"
            style={{
              position: "fixed",
              inset: 0,
              background: "rgba(59, 42, 26, 0.45)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: "var(--space-6)",
              zIndex: 1000,
            }}
          >
            <form
              onSubmit={(e) => {
                void handleSubmitReturn(e);
              }}
              style={{
                background: "var(--paper-hi)",
                border: "var(--border-thick) solid var(--ink)",
                boxShadow: "var(--shadow-frame)",
                padding: "var(--space-6)",
                width: "600px",
                maxWidth: "95vw",
                maxHeight: "90vh",
                overflowY: "auto",
                display: "flex",
                flexDirection: "column",
                gap: "var(--space-4)",
              }}
            >
              <h3
                id="return-dialog-title"
                style={{
                  margin: 0,
                  fontSize: "var(--text-lg)",
                  borderBottom: "var(--border-thin) solid var(--rule)",
                  paddingBottom: "var(--space-2)",
                }}
              >
                {t("sales.returnTitle", { billNo: returningBill.billNo })}
              </h3>

              {returnError && (
                <div
                  role="alert"
                  style={{
                    color: "var(--red)",
                    fontSize: "var(--text-sm)",
                    fontWeight: 600,
                    padding: "var(--space-2)",
                    background: "var(--paper)",
                    border: "var(--border-thin) solid var(--red)",
                  }}
                >
                  {returnError}
                </div>
              )}

              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "var(--text-sm)" }}>
                <thead>
                  <tr style={{ borderBottom: "var(--border-thin) solid var(--ink)" }}>
                    <th style={{ textAlign: "left", padding: "6px 0" }}>{t("sales.colItem")}</th>
                    <th style={{ textAlign: "right", padding: "6px" }}>{t("sales.colAvailReturn")}</th>
                    <th style={{ textAlign: "right", padding: "6px" }}>{t("sales.colReturnQty")}</th>
                    <th style={{ textAlign: "right", padding: "6px 0" }}>{t("sales.colRefundRs")}</th>
                  </tr>
                </thead>
                <tbody>
                  {returningBill.items.map((item) => {
                    const alreadyReturned = getReturnedQtyForItem(returningBill, item.productId);
                    const remainingQty = Math.max(0, roundQty(item.quantity - alreadyReturned));
                    const chosen = returnQuantities[item.productId] ?? 0;
                    const fractional = isFractionalUnit(item.unit);
                    return (
                      <tr key={item.productId} style={{ borderBottom: "var(--border-thin) solid var(--rule)" }}>
                        <td style={{ padding: "8px 0", fontWeight: 600 }}>{item.productName}</td>
                        <td style={{ textAlign: "right", fontFamily: "var(--font-mono)", padding: "8px 6px" }}>
                          {formatQty(remainingQty)} / {formatQty(item.quantity)}
                        </td>
                        <td style={{ textAlign: "right", padding: "8px 6px" }}>
                          <input
                            type="number"
                            min={0}
                            step={fractional ? "0.001" : "1"}
                            max={remainingQty}
                            disabled={remainingQty <= 0}
                            value={chosen}
                            onChange={(e) => {
                              const raw = Number(e.target.value) || 0;
                              const clamped = Math.max(0, Math.min(remainingQty, raw));
                              const parsed = fractional ? roundQty(clamped) : Math.floor(clamped);
                              setReturnQuantities((prev) => ({ ...prev, [item.productId]: parsed }));
                            }}
                            style={{
                              width: "76px",
                              height: "32px",
                              textAlign: "right",
                              padding: "0 6px",
                              border: "var(--border-thin) solid var(--ink)",
                              background: "var(--paper-hi)",
                              fontFamily: "var(--font-mono)",
                            }}
                          />
                        </td>
                        <td style={{ textAlign: "right", fontFamily: "var(--font-mono)", padding: "8px 0" }}>
                          {formatTable(lineAmount(chosen, item.unitPrice))}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "var(--space-3)" }}>
                <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                  <label htmlFor="return-refund-method" style={{ fontSize: "var(--text-xs)", textTransform: "uppercase", fontWeight: 600, color: "var(--ink-soft)" }}>
                    {t("sales.refundMethod")}
                  </label>
                  <Select
                    id="return-refund-method"
                    value={refundMethod}
                    onChange={(e) => setRefundMethod(e.target.value as RefundMethod)}
                  >
                    <option value="CASH">{t("sales.refundCash")}</option>
                    <option value="QR">{t("sales.refundQr")}</option>
                    <option value="CREDIT_NOTE" disabled={!returningBill.customerId}>
                      {t("sales.refundCreditNote")}
                    </option>
                  </Select>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                  <label htmlFor="return-reason-input" style={{ fontSize: "var(--text-xs)", textTransform: "uppercase", fontWeight: 600, color: "var(--ink-soft)" }}>
                    {t("sales.returnReason")}
                  </label>
                  <TextInput
                    id="return-reason-input"
                    value={returnReason}
                    onChange={(e) => setReturnReason(e.target.value)}
                    placeholder={t("sales.returnReasonPlaceholder")}
                  />
                </div>
              </div>

              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderTop: "var(--border-thin) solid var(--ink)", paddingTop: "var(--space-3)" }}>
                <div>
                  <div style={{ fontFamily: "var(--font-mono)", fontWeight: 700 }}>
                    {t("sales.totalRefund")} {getCurrencySymbol()} {formatTable(returnRefundPreview)}
                  </div>
                  {(returningBill.discount > 0 || returningBill.taxAmount > 0) && (
                    <div style={{ fontSize: "11px", color: "var(--ink-soft)" }}>
                      {t("sales.proRataReturnNote")}
                    </div>
                  )}
                </div>
                <div style={{ display: "flex", gap: "var(--space-2)" }}>
                  <Button type="button" variant="secondary" disabled={savingReturn} onClick={() => setReturningBill(null)}>
                    {t("common.cancel")}
                  </Button>
                  <Button type="submit" variant="primary" disabled={savingReturn}>
                    {savingReturn ? t("sales.saving") : t("sales.confirmReturn")}
                  </Button>
                </div>
              </div>
            </form>
          </div>
        )}

        {/* Cash Shift / Z-Report Modal */}
        {shiftModalOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="shift-modal-title"
            className="print-modal-backdrop"
            style={{
              position: "fixed",
              inset: 0,
              background: "rgba(59, 42, 26, 0.45)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: "var(--space-6)",
              zIndex: 1000,
            }}
            onClick={() => !shiftBusy && setShiftModalOpen(false)}
          >
            <div
              className="print-sheet"
              onClick={(e) => e.stopPropagation()}
              style={{
                width: "760px",
                maxWidth: "96vw",
                maxHeight: "92vh",
                overflowY: "auto",
                background: "var(--paper-hi)",
                border: "var(--border-thick) solid var(--ink)",
                boxShadow: "var(--shadow-frame)",
                padding: "var(--space-6)",
                display: "flex",
                flexDirection: "column",
                gap: "var(--space-4)",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderBottom: "var(--border-thick) solid var(--ink)", paddingBottom: "var(--space-3)" }}>
                <div>
                  <h3 id="shift-modal-title" style={{ margin: 0, fontFamily: "var(--font-display)", fontSize: "var(--text-xl)" }}>
                    {t("sales.shiftTitle")}
                  </h3>
                  <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                    {t("sales.shiftSubtitle", { shopName: shopSettings.shopName })}
                  </div>
                </div>
                <div className="no-print" style={{ display: "flex", gap: "var(--space-2)" }}>
                  {selectedPrintShift && (
                    <>
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={savingZReportPdf}
                        onClick={() => void handleSaveZReportPdf()}
                      >
                        {savingZReportPdf ? t("pdf.saving") : t("pdf.saveBtn")}
                      </Button>
                      <Button type="button" variant="secondary" onClick={handlePrintZReport}>
                        {t("sales.printZReport")}
                      </Button>
                    </>
                  )}
                  <Button type="button" variant="secondary" disabled={shiftBusy} onClick={() => setShiftModalOpen(false)}>
                    {t("common.close")}
                  </Button>
                </div>
              </div>

              {shiftError && (
                <div
                  role="alert"
                  style={{
                    color: "var(--red)",
                    fontSize: "var(--text-sm)",
                    fontWeight: 600,
                    padding: "var(--space-2)",
                    border: "var(--border-thin) solid var(--red)",
                    background: "var(--paper)",
                  }}
                >
                  {shiftError}
                </div>
              )}

              {selectedPrintShift && (
                <div
                  className="print-avoid-break"
                  style={{
                    border: "var(--border-thin) solid var(--ink)",
                    background: "var(--paper)",
                    padding: "var(--space-4)",
                    display: "flex",
                    flexDirection: "column",
                    gap: "var(--space-3)",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <div style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-xs)" }}>
                      <strong>{t("sales.shiftNumber", { id: selectedPrintShift.id })}</strong> · {t("sales.openedBy", { at: selectedPrintShift.openedAt, user: selectedPrintShift.openedBy })}
                      {selectedPrintShift.closedAt && ` · ${t("sales.closedAt", { at: selectedPrintShift.closedAt })}`}
                    </div>
                    <Stamp kind={selectedPrintShift.status === "OPEN" ? "paid" : "neutral"}>
                      {selectedPrintShift.status}
                    </Stamp>
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "var(--space-3)" }}>
                    <div>
                      <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>{t("sales.openingFloat")}</div>
                      <div style={{ fontFamily: "var(--font-mono)", fontWeight: 700 }}>{getCurrencySymbol()} {formatTable(selectedPrintShift.openingCash)}</div>
                    </div>
                    <div>
                      <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>{t("sales.cashSales")}</div>
                      <div style={{ fontFamily: "var(--font-mono)", fontWeight: 700 }}>{getCurrencySymbol()} {formatTable(selectedPrintShift.cashSales)}</div>
                    </div>
                    <div>
                      <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>{t("sales.cashRefunds")}</div>
                      <div style={{ fontFamily: "var(--font-mono)", fontWeight: 700, color: "var(--red)" }}>
                        -{getCurrencySymbol()} {formatTable(selectedPrintShift.cashRefunds)}
                      </div>
                    </div>
                    <div>
                      <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>{t("sales.expectedCash")}</div>
                      <div style={{ fontFamily: "var(--font-mono)", fontWeight: 700 }}>{getCurrencySymbol()} {formatTable(selectedPrintShift.expectedCash)}</div>
                    </div>
                    <div>
                      <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>{t("sales.qrTotal")}</div>
                      <div style={{ fontFamily: "var(--font-mono)", fontWeight: 700 }}>{getCurrencySymbol()} {formatTable(selectedPrintShift.qrTotal)}</div>
                    </div>
                    <div>
                      <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>{t("sales.creditIssued")}</div>
                      <div style={{ fontFamily: "var(--font-mono)", fontWeight: 700 }}>{getCurrencySymbol()} {formatTable(selectedPrintShift.creditTotal)}</div>
                    </div>
                  </div>

                  {selectedPrintShift.status === "CLOSED" && selectedPrintShift.countedCash !== null && (
                    <div style={{ borderTop: "var(--border-thin) solid var(--rule)", paddingTop: "var(--space-2)", display: "flex", gap: "var(--space-6)", fontFamily: "var(--font-mono)", fontSize: "var(--text-sm)" }}>
                      <span>{t("sales.countedCashLabel")} <strong>{getCurrencySymbol()} {formatTable(selectedPrintShift.countedCash)}</strong></span>
                      <span style={{ color: (selectedPrintShift.variance ?? 0) === 0 ? "var(--green)" : "var(--red)" }}>
                        {t("sales.varianceLabel")} <strong>{(selectedPrintShift.variance ?? 0) >= 0 ? "+" : ""}{getCurrencySymbol()} {formatTable(selectedPrintShift.variance ?? 0)}</strong>
                        {(selectedPrintShift.variance ?? 0) > 0
                          ? t("sales.varianceOver")
                          : (selectedPrintShift.variance ?? 0) < 0
                            ? t("sales.varianceShort")
                            : t("sales.varianceBalanced")}
                      </span>
                    </div>
                  )}
                </div>
              )}

              {!currentShift ? (
                <form
                  className="no-print"
                  onSubmit={(e) => {
                    void handleOpenShift(e);
                  }}
                  style={{ display: "flex", gap: "var(--space-3)", alignItems: "flex-end", borderTop: "var(--border-thin) solid var(--rule)", paddingTop: "var(--space-3)" }}
                >
                  <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: "4px" }}>
                    <label htmlFor="shift-opening-cash" style={{ fontSize: "var(--text-xs)", textTransform: "uppercase", fontWeight: 600, color: "var(--ink-soft)" }}>
                      {t("sales.openingFloatInput")}
                    </label>
                    <TextInput
                      id="shift-opening-cash"
                      value={openingCashRupees}
                      onChange={(e) => setOpeningCashRupees(e.target.value)}
                      placeholder="0.00"
                    />
                  </div>
                  <Button type="submit" variant="primary" disabled={shiftBusy}>
                    {t("sales.openShift")}
                  </Button>
                </form>
              ) : (
                <form
                  className="no-print"
                  onSubmit={(e) => {
                    void handleCloseShift(e);
                  }}
                  style={{ display: "grid", gridTemplateColumns: "1fr 1.4fr auto", gap: "var(--space-3)", alignItems: "flex-end", borderTop: "var(--border-thin) solid var(--rule)", paddingTop: "var(--space-3)" }}
                >
                  <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                    <label htmlFor="shift-counted-cash" style={{ fontSize: "var(--text-xs)", textTransform: "uppercase", fontWeight: 600, color: "var(--ink-soft)" }}>
                      {t("sales.countedCashInput")}
                    </label>
                    <TextInput
                      id="shift-counted-cash"
                      value={countedCashRupees}
                      onChange={(e) => setCountedCashRupees(e.target.value)}
                      placeholder="0.00"
                    />
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                    <label htmlFor="shift-notes-input" style={{ fontSize: "var(--text-xs)", textTransform: "uppercase", fontWeight: 600, color: "var(--ink-soft)" }}>
                      {t("sales.closingNotesInput")}
                    </label>
                    <TextInput
                      id="shift-notes-input"
                      value={shiftNotes}
                      onChange={(e) => setShiftNotes(e.target.value)}
                      placeholder={t("sales.closingNotesPlaceholder")}
                    />
                  </div>
                  <Button type="submit" variant="primary" disabled={shiftBusy}>
                    {t("sales.closeShift")}
                  </Button>
                </form>
              )}

              {shiftHistory.length > 0 && (
                <div className="no-print" style={{ borderTop: "var(--border-thin) solid var(--rule)", paddingTop: "var(--space-3)" }}>
                  <div style={{ fontSize: "var(--text-xs)", fontWeight: 700, textTransform: "uppercase", marginBottom: "var(--space-2)", color: "var(--ink-soft)" }}>
                    {t("sales.recentShifts")}
                  </div>
                  <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "var(--text-xs)" }}>
                    <thead>
                      <tr style={{ borderBottom: "var(--border-thin) solid var(--ink)" }}>
                        <th style={{ textAlign: "left", padding: "6px 0" }}>{t("sales.colOpened")}</th>
                        <th style={{ textAlign: "left", padding: "6px" }}>{t("sales.colShiftStatus")}</th>
                        <th style={{ textAlign: "right", padding: "6px" }}>{t("sales.colExpectedCash")}</th>
                        <th style={{ textAlign: "right", padding: "6px" }}>{t("sales.colVariance")}</th>
                        <th style={{ textAlign: "right", padding: "6px 0" }}></th>
                      </tr>
                    </thead>
                    <tbody>
                      {shiftHistory.map((sh) => (
                        <tr key={sh.id} style={{ borderBottom: "var(--border-thin) solid var(--rule)" }}>
                          <td style={{ padding: "6px 0", fontFamily: "var(--font-mono)" }}>{sh.openedAt}</td>
                          <td style={{ padding: "6px" }}>{sh.status}</td>
                          <td style={{ padding: "6px", textAlign: "right", fontFamily: "var(--font-mono)" }}>{getCurrencySymbol()} {formatTable(sh.expectedCash)}</td>
                          <td style={{ padding: "6px", textAlign: "right", fontFamily: "var(--font-mono)" }}>
                            {sh.variance === null ? "-" : `${getCurrencySymbol()} ${formatTable(sh.variance)}`}
                          </td>
                          <td style={{ padding: "6px 0", textAlign: "right" }}>
                            <Button
                              type="button"
                              variant="secondary"
                              onClick={() => setSelectedPrintShift(sh)}
                              style={{ minHeight: "32px", padding: "0 var(--space-2)", fontSize: "var(--text-xs)" }}
                            >
                              {t("sales.viewBtn")}
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Void Finalized Bill Dialog */}
        {voidingBill && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="void-bill-dialog-title"
            style={{
              position: "fixed",
              inset: 0,
              background: "rgba(59, 42, 26, 0.45)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: "var(--space-6)",
              zIndex: 999,
            }}
            onClick={() => !voidingBusy && closeVoidDialog()}
          >
            <form
              onSubmit={(e) => {
                void handleSubmitVoid(e);
              }}
              onClick={(e) => e.stopPropagation()}
              style={{
                background: "var(--paper-hi)",
                border: "var(--border-thick) solid var(--ink)",
                boxShadow: "var(--shadow-frame)",
                padding: "var(--space-6)",
                width: "460px",
                maxWidth: "94vw",
                display: "flex",
                flexDirection: "column",
                gap: "var(--space-4)",
              }}
            >
              <h3
                id="void-bill-dialog-title"
                style={{
                  margin: 0,
                  fontSize: "var(--text-lg)",
                  borderBottom: "var(--border-thin) solid var(--rule)",
                  paddingBottom: "var(--space-2)",
                  color: "var(--red)",
                }}
              >
                {t("sales.voidBillTitle", { billNo: voidingBill.billNo })}
              </h3>

              <p style={{ margin: 0, fontSize: "var(--text-sm)", color: "var(--ink-soft)", lineHeight: 1.5 }}>
                {t("sales.voidBillDesc")}
              </p>

              {voidError && (
                <div
                  role="alert"
                  style={{
                    color: "var(--red)",
                    fontSize: "var(--text-sm)",
                    fontWeight: 600,
                    padding: "var(--space-2)",
                    background: "var(--paper)",
                    border: "var(--border-thin) solid var(--red)",
                  }}
                >
                  {voidError}
                </div>
              )}

              <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-1)" }}>
                <label
                  htmlFor="void-bill-reason"
                  style={{
                    fontSize: "var(--text-xs)",
                    textTransform: "uppercase",
                    fontWeight: 600,
                    color: "var(--ink-soft)",
                  }}
                >
                  {t("sales.voidReasonLabel")}
                </label>
                <TextInput
                  id="void-bill-reason"
                  autoFocus
                  value={voidReason}
                  onChange={(e) => setVoidReason(e.target.value)}
                  placeholder={t("sales.voidReasonPlaceholder")}
                />
              </div>

              <div
                style={{
                  display: "flex",
                  justifyContent: "flex-end",
                  gap: "var(--space-2)",
                  marginTop: "var(--space-2)",
                }}
              >
                <Button type="button" variant="secondary" disabled={voidingBusy} onClick={closeVoidDialog}>
                  {t("common.cancel")}
                </Button>
                <Button type="submit" variant="danger" disabled={voidingBusy}>
                  {voidingBusy ? t("sales.voiding") : t("sales.voidConfirmBtn")}
                </Button>
              </div>
            </form>
          </div>
        )}

        {/* Below-cost Confirmation Dialog */}
        <ConfirmDialog
          open={belowCostConfirmOpen}
          title={t("sales.belowCostWarning")}
          message={t("sales.belowCostConfirm")}
          confirmLabel={t("sales.saveSales")}
          busy={saving}
          onConfirm={() => {
            setBelowCostConfirmOpen(false);
            void executeSaveSales();
          }}
          onCancel={() => setBelowCostConfirmOpen(false)}
        />
      </PageFrame>
    </>
  );
}
