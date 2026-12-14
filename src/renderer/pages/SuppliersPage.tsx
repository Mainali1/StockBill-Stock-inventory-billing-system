import React, { useEffect, useState, useMemo, useRef, useCallback } from "react";
import { useSearchParams } from "react-router-dom";
import type {
  SupplierSummaryDto,
  SupplierDetailDto,
  SupplierInput,
  InvoiceDto,
  InvoiceInput,
  LowStockReorderGroupDto,
  PurchaseOrderDto,
} from "@shared/ipc/suppliers";
import type { ShopSettingsDto } from "@shared/ipc/settings";
import { ApiCallError, call } from "../api";
import { DataTable, type Column } from "../components/DataTable";
import { Panel } from "../components/Panel";
import { Stamp } from "../components/Stamp";
import { Button, Field, TextInput, Select } from "../components/Controls";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Loading } from "../components/EmptyState";
import { useToast } from "../components/Toast";
import { PageHeader } from "../components/PageHeader";
import { PageFrame } from "../components/PageFrame";
import { NavBar } from "../components/NavBar";
import { useSyncRefresh } from "../sync/events";
import {
  paisaToRupeesString,
  rupeesToPaisa,
  formatCard,
  formatTable,
  getTaxIdLabel,
} from "../money";
import { todayDb, formatShort } from "../dates";
import { saveElementAsPdf } from "../printPdf";
import { useTranslation } from "../i18n";
import { formatQty, isFractionalUnit, isValidUnitQty, lineAmount, roundQty } from "@shared/units";
import { buildSupplierFifoLedger, sliceSupplierStatementPeriod } from "@shared/supplierLedger";

interface ProductOption {
  id: number;
  name: string;
  code: string | null;
  cost: number;
  unit?: string;
}

interface InvoiceFormItem {
  productId: number;
  quantity: string;
  unitCostRupees: string;
  batchNo: string;
  expiryDate: string;
}

export function SuppliersPage(): React.JSX.Element {
  const [searchParams, setSearchParams] = useSearchParams();
  const { success, error: toastError } = useToast();
  const { t } = useTranslation();

  const [suppliers, setSuppliers] = useState<SupplierSummaryDto[]>([]);
  const [totalDue, setTotalDue] = useState(0);
  const [selectedSupplierDetail, setSelectedSupplierDetail] = useState<SupplierDetailDto | null>(null);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");

  const [mode, setMode] = useState<"detail" | "supplierForm" | "invoiceForm" | "poForm">("detail");
  const [isNewSupplier, setIsNewSupplier] = useState(false);

  const [supplierFormData, setSupplierFormData] = useState<SupplierInput>({
    name: "",
    contactName: "",
    phone: "",
    address: "",
    supplies: "",
  });
  const [supplierFieldErrors, setSupplierFieldErrors] = useState<Record<string, string>>({});
  const [savingSupplier, setSavingSupplier] = useState(false);
  const [deletingSupplier, setDeletingSupplier] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);

  const [productOptions, setProductOptions] = useState<ProductOption[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [shopSettings, setShopSettings] = useState<ShopSettingsDto | null>(null);

  const [invoiceNo, setInvoiceNo] = useState("");
  const [invoiceDate, setInvoiceDate] = useState(todayDb());
  const [invoiceItems, setInvoiceItems] = useState<InvoiceFormItem[]>([]);
  const [paidNowRupees, setPaidNowRupees] = useState("0");
  const [invoiceFieldErrors, setInvoiceFieldErrors] = useState<Record<string, string>>({});
  const [savingInvoice, setSavingInvoice] = useState(false);

  // Quick-create product modal inside New invoice
  const [quickProdOpen, setQuickProdOpen] = useState(false);
  const [quickProdName, setQuickProdName] = useState("");
  const [quickProdCode, setQuickProdCode] = useState("");
  const [quickProdCategory, setQuickProdCategory] = useState("General");
  const [quickProdUnit, setQuickProdUnit] = useState("pcs");
  const [quickProdCostRupees, setQuickProdCostRupees] = useState("");
  const [quickProdPriceRupees, setQuickProdPriceRupees] = useState("");
  const [quickProdReorder, setQuickProdReorder] = useState("5");
  const [quickProdError, setQuickProdError] = useState<string | null>(null);
  const [quickProdSaving, setQuickProdSaving] = useState(false);

  const [paymentDialogOpen, setPaymentDialogOpen] = useState(false);
  const [paymentAmountRupees, setPaymentAmountRupees] = useState("");
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [savingPayment, setSavingPayment] = useState(false);
  const [updatingPoId, setUpdatingPoId] = useState<number | null>(null);

  const [expandedInvoiceIds, setExpandedInvoiceIds] = useState<Set<number>>(new Set());
  const [printingInvoice, setPrintingInvoice] = useState<InvoiceDto | null>(null);
  const [statementOpen, setStatementOpen] = useState(false);
  const [statementFrom, setStatementFrom] = useState(() => `${todayDb().slice(0, 7)}-01`);
  const [statementTo, setStatementTo] = useState(() => todayDb());
  const [savingStatementPdf, setSavingStatementPdf] = useState(false);

  const [assignItemsOpen, setAssignItemsOpen] = useState(false);
  const [assignSelectedIds, setAssignSelectedIds] = useState<number[]>([]);
  const [assignSearch, setAssignSearch] = useState("");
  const [assignSaving, setAssignSaving] = useState(false);
  const [assignError, setAssignError] = useState<string | null>(null);

  // Purchase Orders & Reorder state
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrderDto[]>([]);
  const [expandedPoIds, setExpandedPoIds] = useState<Set<number>>(new Set());
  const [printingPo, setPrintingPo] = useState<PurchaseOrderDto | null>(null);

  const [poOrderDate, setPoOrderDate] = useState(todayDb());
  const [poExpectedDate, setPoExpectedDate] = useState("");
  const [poNotes, setPoNotes] = useState("");
  const [poStatusChoice, setPoStatusChoice] = useState<"DRAFT" | "ORDERED">("ORDERED");
  const [poItems, setPoItems] = useState<{ productId: number; quantity: string; unitCostRupees: string }[]>([]);
  const [poFieldErrors, setPoFieldErrors] = useState<Record<string, string>>({});
  const [poSaving, setPoSaving] = useState(false);

  const [receivePoTarget, setReceivePoTarget] = useState<PurchaseOrderDto | null>(null);
  const [receiveInvNo, setReceiveInvNo] = useState("");
  const [receiveInvDate, setReceiveInvDate] = useState(todayDb());
  const [receivePaidRupees, setReceivePaidRupees] = useState("0");
  const [receiveError, setReceiveError] = useState<string | null>(null);
  const [receiveSaving, setReceiveSaving] = useState(false);

  const [reorderOpen, setReorderOpen] = useState(false);
  const [reorderLoading, setReorderLoading] = useState(false);
  const [reorderGroups, setReorderGroups] = useState<LowStockReorderGroupDto[]>([]);
  const [reorderQtyMap, setReorderQtyMap] = useState<Record<number, string>>({});
  const [reorderCreatingSuppId, setReorderCreatingSuppId] = useState<number | null>(null);

  const newInvoiceOpenerRef = useRef<HTMLElement | null>(null);
  const recordPaymentOpenerRef = useRef<HTMLElement | null>(null);

  const supplierFifoLedger = useMemo(() => {
    if (!selectedSupplierDetail) return null;
    return buildSupplierFifoLedger(
      selectedSupplierDetail.invoices ?? [],
      selectedSupplierDetail.payments ?? [],
      todayDb(),
    );
  }, [selectedSupplierDetail]);

  const supplierAllDatesRange = useMemo(() => {
    const today = todayDb();
    if (!supplierFifoLedger || supplierFifoLedger.entries.length === 0) {
      return { from: `${today.slice(0, 7)}-01`, to: today };
    }
    const from = supplierFifoLedger.entries[0]!.date;
    const lastDate = supplierFifoLedger.entries[supplierFifoLedger.entries.length - 1]!.date;
    return {
      from,
      to: today > lastDate ? today : lastDate,
    };
  }, [supplierFifoLedger]);

  const searchTimerRef = useRef<NodeJS.Timeout | null>(null);
  const handleSearchChange = (val: string) => {
    setSearch(val);
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    searchTimerRef.current = setTimeout(() => {
      setDebouncedSearch(val);
    }, 200);
  };

  const loadSupplierPurchaseOrders = useCallback(async (supplierId: number) => {
    try {
      const list = await call("po:list", { supplierId });
      if (Array.isArray(list)) {
        setPurchaseOrders(list);
      }
    } catch {
      // Ignore in partial test mocks
    }
  }, []);

  const loadSupplierDetail = useCallback(async (id: number, preserveRestock = false) => {
    try {
      setLoadingDetail(true);
      const detail = await call("suppliers:get", { id });
      setSelectedSupplierDetail(detail);
      void loadSupplierPurchaseOrders(id);
      if (!preserveRestock) {
        setSearchParams({ supplier: String(id) });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to load supplier detail";
      toastError(msg);
    } finally {
      setLoadingDetail(false);
    }
  }, [loadSupplierPurchaseOrders, setSearchParams, toastError]);

  const searchParamsRef = useRef(searchParams);
  searchParamsRef.current = searchParams;

  const loadSuppliersList = useCallback(async (selectId?: number) => {
    try {
      setLoadingList(true);
      setError(null);
      const res = await call("suppliers:list", { search: debouncedSearch });
      setSuppliers(res.suppliers);
      setTotalDue(res.totalDue);

      const urlSuppId = Number(searchParamsRef.current.get("supplier"));
      const hasRestock = Boolean(searchParamsRef.current.get("restockProduct"));

      if (selectId) {
        loadSupplierDetail(selectId, hasRestock);
      } else if (res.suppliers.length > 0 && !selectedSupplierDetail && mode === "detail") {
        const initialId =
          urlSuppId && res.suppliers.some((s) => s.id === urlSuppId)
            ? urlSuppId
            : res.suppliers[0]!.id;
        loadSupplierDetail(initialId, hasRestock);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to load suppliers";
      setError(msg);
    } finally {
      setLoadingList(false);
    }
  }, [debouncedSearch, loadSupplierDetail, mode, selectedSupplierDetail]);

  const loadProductOptions = useCallback(async () => {
    try {
      const prods = await call("suppliers:productOptions", undefined);
      if (Array.isArray(prods)) {
        setProductOptions(prods);
      }
    } catch (err: unknown) {
      toastError(err instanceof Error ? err.message : "Failed to load products.");
    }
  }, [toastError]);

  useEffect(() => {
    loadSuppliersList();
    loadProductOptions();
    call("inventory:categories", undefined)
      .then((cats) => {
        if (Array.isArray(cats)) setCategories(cats);
      })
      .catch(() => {});
    call("settings:get", undefined)
      .then((s) => {
        if (s) setShopSettings(s);
      })
      .catch(() => {});
  }, [loadSuppliersList, loadProductOptions]);

  useSyncRefresh(["all", "suppliers", "inventory"], () => {
    void loadSuppliersList();
    void loadProductOptions();
    if (selectedSupplierDetail?.id) {
      void loadSupplierDetail(selectedSupplierDetail.id, true);
    }
  });

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (statementOpen) {
          if (savingStatementPdf) return;
          e.preventDefault();
          setStatementOpen(false);
        } else if (reorderOpen) {
          if (reorderCreatingSuppId !== null) return;
          e.preventDefault();
          setReorderOpen(false);
        } else if (receivePoTarget) {
          if (receiveSaving) return;
          e.preventDefault();
          setReceivePoTarget(null);
        } else if (printingPo) {
          e.preventDefault();
          setPrintingPo(null);
        } else if (assignItemsOpen) {
          if (assignSaving) return;
          e.preventDefault();
          setAssignItemsOpen(false);
        } else if (quickProdOpen) {
          if (quickProdSaving) return;
          e.preventDefault();
          setQuickProdOpen(false);
        } else if (printingInvoice) {
          e.preventDefault();
          setPrintingInvoice(null);
        } else if (paymentDialogOpen) {
          if (savingPayment) return;
          e.preventDefault();
          setPaymentDialogOpen(false);
          recordPaymentOpenerRef.current?.focus();
        } else if (mode === "invoiceForm" || mode === "poForm") {
          if (savingInvoice || poSaving) return;
          e.preventDefault();
          setMode("detail");
          newInvoiceOpenerRef.current?.focus();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    statementOpen,
    savingStatementPdf,
    reorderOpen,
    reorderCreatingSuppId,
    receivePoTarget,
    receiveSaving,
    printingPo,
    assignItemsOpen,
    assignSaving,
    quickProdOpen,
    quickProdSaving,
    printingInvoice,
    paymentDialogOpen,
    savingPayment,
    mode,
    savingInvoice,
    poSaving,
  ]);

  useEffect(() => {
    const suppIdParam = searchParams.get("supplier");
    const hasRestock = Boolean(searchParams.get("restockProduct"));
    if (suppIdParam && suppliers.length > 0) {
      const targetId = Number(suppIdParam);
      if (selectedSupplierDetail?.id !== targetId) {
        void loadSupplierDetail(targetId, hasRestock);
      }
    }
  }, [searchParams, suppliers, loadSupplierDetail, selectedSupplierDetail?.id]);

  useEffect(() => {
    const restockProdParam = searchParams.get("restockProduct");
    const restockQtyParam = searchParams.get("qty");
    const suppIdParam = searchParams.get("supplier");
    if (!restockProdParam || !selectedSupplierDetail || productOptions.length === 0) return;
    if (suppIdParam && selectedSupplierDetail.id !== Number(suppIdParam)) return;

    const prodId = Number(restockProdParam);
    const prod = productOptions.find((p) => p.id === prodId);
    if (!prod) return;

    const qtyNum = Math.max(1, parseInt(restockQtyParam ?? "1", 10) || 1);
    setInvoiceNo("");
    setInvoiceDate(todayDb());
    setInvoiceItems([
      {
        productId: prod.id,
        quantity: String(qtyNum),
        unitCostRupees: paisaToRupeesString(prod.cost),
        batchNo: "",
        expiryDate: "",
      },
    ]);
    setPaidNowRupees("0");
    setInvoiceFieldErrors({});
    setMode("invoiceForm");
    setSearchParams({ supplier: String(selectedSupplierDetail.id) });
  }, [searchParams, selectedSupplierDetail, productOptions, setSearchParams]);

  const toggleInvoiceExpanded = (invId: number) => {
    setExpandedInvoiceIds((prev) => {
      const next = new Set(prev);
      if (next.has(invId)) {
        next.delete(invId);
      } else {
        next.add(invId);
      }
      return next;
    });
  };

  const handleOpenAddSupplier = () => {
    setIsNewSupplier(true);
    setSupplierFormData({
      name: "",
      contactName: "",
      phone: "",
      address: "",
      supplies: "",
    });
    setSupplierFieldErrors({});
    setMode("supplierForm");
  };

  const handleOpenEditSupplier = () => {
    if (!selectedSupplierDetail) return;
    setIsNewSupplier(false);
    setSupplierFormData({
      id: selectedSupplierDetail.id,
      name: selectedSupplierDetail.name,
      contactName: selectedSupplierDetail.contactName ?? "",
      phone: selectedSupplierDetail.phone ?? "",
      address: selectedSupplierDetail.address ?? "",
      supplies: selectedSupplierDetail.supplies ?? "",
    });
    setSupplierFieldErrors({});
    setMode("supplierForm");
  };

  const handleSaveSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingSupplier) return;
    setSupplierFieldErrors({});
    if (!supplierFormData.name?.trim()) {
      setSupplierFieldErrors({ name: "Name is required." });
      return;
    }

    try {
      setSavingSupplier(true);
      const saved = await call("suppliers:save", {
        id: isNewSupplier ? undefined : supplierFormData.id,
        name: supplierFormData.name.trim(),
        contactName: supplierFormData.contactName?.trim() || null,
        phone: supplierFormData.phone?.trim() || null,
        address: supplierFormData.address?.trim() || null,
        supplies: supplierFormData.supplies?.trim() || null,
      });

      success(isNewSupplier ? "Supplier created." : "Supplier saved.");
      setMode("detail");
      setSelectedSupplierDetail(saved);
      await loadSuppliersList(saved.id);
    } catch (err: unknown) {
      if (err instanceof ApiCallError && err.fields) {
        setSupplierFieldErrors(err.fields);
      } else {
        const msg = err instanceof Error ? err.message : "Failed to save supplier.";
        toastError(msg);
      }
    } finally {
      setSavingSupplier(false);
    }
  };

  const handleDeleteSupplier = async () => {
    if (!selectedSupplierDetail || deletingSupplier) return;
    try {
      setDeletingSupplier(true);
      const res = await call("suppliers:delete", { id: selectedSupplierDetail.id });
      setDeleteConfirmOpen(false);
      if (res.result === "archived") {
        success("This supplier has invoices, so it was archived instead of deleted.");
      } else {
        success("Supplier deleted.");
      }
      setSelectedSupplierDetail(null);
      setMode("detail");
      setSearchParams({});
      await loadSuppliersList();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to delete supplier.";
      toastError(msg);
    } finally {
      setDeletingSupplier(false);
    }
  };

  const handleOpenNewInvoice = () => {
    if (!selectedSupplierDetail) return;
    newInvoiceOpenerRef.current = document.activeElement as HTMLElement | null;
    setInvoiceNo("");
    setInvoiceDate(todayDb());
    if (productOptions.length > 0) {
      const first = productOptions[0]!;
      setInvoiceItems([
        {
          productId: first.id,
          quantity: "1",
          unitCostRupees: paisaToRupeesString(first.cost),
          batchNo: "",
          expiryDate: "",
        },
      ]);
    } else {
      setInvoiceItems([]);
    }
    setPaidNowRupees("0");
    setInvoiceFieldErrors({});
    setMode("invoiceForm");
  };

  const handleOpenQuickCreateProduct = () => {
    setQuickProdError(null);
    setQuickProdName("");
    setQuickProdCode("");
    setQuickProdCategory(categories[0] ?? "General");
    setQuickProdUnit("pcs");
    setQuickProdCostRupees("");
    setQuickProdPriceRupees("");
    setQuickProdReorder("5");
    setQuickProdOpen(true);
  };

  const handleSaveQuickProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSupplierDetail) return;
    setQuickProdError(null);

    if (!quickProdName.trim()) {
      setQuickProdError("Product name is required.");
      return;
    }
    if (!quickProdCategory.trim()) {
      setQuickProdError("Category is required.");
      return;
    }

    let costPaisa = 0;
    let pricePaisa = 0;
    try {
      costPaisa = rupeesToPaisa(quickProdCostRupees || "0");
      pricePaisa = rupeesToPaisa(quickProdPriceRupees || "0");
    } catch (err: unknown) {
      setQuickProdError(
        err instanceof Error ? err.message : "Enter valid rupee amounts with up to 2 decimals.",
      );
      return;
    }

    const reorderNum = Number(quickProdReorder || "0");
    if (!Number.isInteger(reorderNum) || reorderNum < 0) {
      setQuickProdError("Reorder level must be a whole number of 0 or more.");
      return;
    }

    try {
      setQuickProdSaving(true);
      const saved = await call("inventory:save", {
        name: quickProdName.trim(),
        code: quickProdCode.trim() || null,
        category: quickProdCategory.trim(),
        unit: quickProdUnit.trim() || "pcs",
        supplierId: selectedSupplierDetail.id,
        cost: costPaisa,
        price: pricePaisa,
        quantity: 0,
        reorderLevel: reorderNum,
      });
      await Promise.all([
        loadProductOptions(),
        loadSuppliersList(selectedSupplierDetail.id),
        loadSupplierDetail(selectedSupplierDetail.id, true),
      ]);
      window.dispatchEvent(new CustomEvent("stockbill:inventory-updated"));
      setInvoiceItems((prev) => [
        ...prev,
        {
          productId: saved.product.id,
          quantity: "1",
          unitCostRupees: paisaToRupeesString(saved.product.cost),
          batchNo: "",
          expiryDate: "",
        },
      ]);
      setQuickProdOpen(false);
      success(`Added "${saved.product.name}" to inventory and this invoice.`);
    } catch (err: unknown) {
      setQuickProdError(err instanceof Error ? err.message : "Failed to create product.");
    } finally {
      setQuickProdSaving(false);
    }
  };

  const handleAddInvoiceItem = () => {
    if (productOptions.length === 0) return;
    const existingIds = new Set(invoiceItems.map((it) => it.productId));
    const nextProd = productOptions.find((p) => !existingIds.has(p.id)) || productOptions[0]!;
    setInvoiceItems((prev) => [
      ...prev,
      {
        productId: nextProd.id,
        quantity: "1",
        unitCostRupees: paisaToRupeesString(nextProd.cost),
        batchNo: "",
        expiryDate: "",
      },
    ]);
  };

  const handleRemoveInvoiceItem = (index: number) => {
    setInvoiceItems((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleInvoiceItemChange = (
    index: number,
    field: keyof InvoiceFormItem,
    val: string | number
  ) => {
    setInvoiceItems((prev) => {
      const next = [...prev];
      const item = { ...next[index]! };
      if (field === "productId") {
        const prodId = Number(val);
        item.productId = prodId;
        const prod = productOptions.find((p) => p.id === prodId);
        if (prod) {
          item.unitCostRupees = paisaToRupeesString(prod.cost);
        }
      } else if (field === "quantity") {
        item.quantity = String(val);
      } else if (field === "unitCostRupees") {
        item.unitCostRupees = String(val);
      } else if (field === "batchNo") {
        item.batchNo = String(val);
      } else if (field === "expiryDate") {
        item.expiryDate = String(val);
      }
      next[index] = item;
      return next;
    });
  };

  const computedInvoiceTotal = useMemo(() => {
    let tot = 0;
    for (const item of invoiceItems) {
      const prod = productOptions.find((p) => p.id === item.productId);
      const q = Number(item.quantity);
      if (isValidUnitQty(q, prod?.unit, { positive: true })) {
        try {
          const costPaisa = rupeesToPaisa(item.unitCostRupees);
          tot += lineAmount(roundQty(q), costPaisa);
        } catch {
          // ignore parsing error while typing
        }
      }
    }
    return tot;
  }, [invoiceItems, productOptions]);

  const handleSaveInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSupplierDetail || savingInvoice) return;
    setInvoiceFieldErrors({});

    const errors: Record<string, string> = {};
    if (!invoiceNo.trim()) {
      errors["invoiceNo"] = "Invoice number is required.";
    }
    if (!invoiceDate.trim()) {
      errors["invoiceDate"] = "Enter a valid date.";
    }
    if (invoiceItems.length === 0) {
      errors["items"] = "Add at least one item.";
    }

    const itemsPayload: InvoiceInput["items"] = [];
    const seenProds = new Set<number>();
    for (const it of invoiceItems) {
      if (seenProds.has(it.productId)) {
        errors["items"] = "Each product can appear only once per invoice.";
      }
      seenProds.add(it.productId);

      const prod = productOptions.find((p) => p.id === it.productId);
      const rawQty = Number(it.quantity);
      if (!isValidUnitQty(rawQty, prod?.unit, { positive: true })) {
        errors["quantity"] = isFractionalUnit(prod?.unit)
          ? "Enter a quantity greater than 0 (up to 3 decimals)."
          : "Enter a whole number of 1 or more.";
      }
      const q = Number.isFinite(rawQty) ? roundQty(rawQty) : 0;

      let costP = 0;
      try {
        costP = rupeesToPaisa(it.unitCostRupees);
      } catch {
        errors["unitCost"] = "Enter an amount of 0 or more, with at most 2 decimals.";
      }

      const trimmedExpiry = it.expiryDate.trim();
      if (trimmedExpiry && !/^\d{4}-\d{2}-\d{2}$/.test(trimmedExpiry)) {
        errors["items"] = "Expiry date must use YYYY-MM-DD format.";
      }

      itemsPayload.push({
        productId: it.productId,
        quantity: q,
        unitCost: costP,
        batchNo: it.batchNo.trim() || null,
        expiryDate: trimmedExpiry || null,
      });
    }

    let paidNowPaisa = 0;
    try {
      paidNowPaisa = rupeesToPaisa(paidNowRupees);
      if (paidNowPaisa > computedInvoiceTotal) {
        errors["paidNow"] = "Amount paid cannot be more than the invoice total.";
      }
    } catch {
      errors["paidNow"] = "Enter an amount of 0 or more, with at most 2 decimals.";
    }

    if (Object.keys(errors).length > 0) {
      setInvoiceFieldErrors(errors);
      return;
    }

    const payload: InvoiceInput = {
      supplierId: selectedSupplierDetail.id,
      invoiceNo: invoiceNo.trim(),
      invoiceDate: invoiceDate.trim(),
      items: itemsPayload,
      paidNow: paidNowPaisa,
    };

    try {
      setSavingInvoice(true);
      await call("invoices:create", payload);
      success("Invoice created.");
      setMode("detail");
      await Promise.all([
        loadSuppliersList(selectedSupplierDetail.id),
        loadSupplierDetail(selectedSupplierDetail.id),
        loadProductOptions(),
      ]);
      window.dispatchEvent(new CustomEvent("stockbill:inventory-updated"));
    } catch (err: unknown) {
      if (err instanceof ApiCallError && err.fields) {
        setInvoiceFieldErrors(err.fields);
      } else {
        const msg = err instanceof Error ? err.message : "Failed to create invoice.";
        toastError(msg);
      }
    } finally {
      setSavingInvoice(false);
    }
  };

  const handleOpenAssignItems = () => {
    if (!selectedSupplierDetail) return;
    setAssignSelectedIds(
      (selectedSupplierDetail.suppliedProducts ?? []).map((p) => p.id),
    );
    setAssignSearch("");
    setAssignError(null);
    setAssignItemsOpen(true);
    void loadProductOptions();
  };

  const handleToggleAssignProduct = (productId: number) => {
    setAssignError(null);
    setAssignSelectedIds((prev) =>
      prev.includes(productId)
        ? prev.filter((id) => id !== productId)
        : [...prev, productId],
    );
  };

  const handleSaveAssignedItems = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSupplierDetail || assignSaving) return;
    setAssignSaving(true);
    setAssignError(null);
    try {
      const updatedDetail = await call("suppliers:setProducts", {
        supplierId: selectedSupplierDetail.id,
        productIds: assignSelectedIds,
      });
      setSelectedSupplierDetail(updatedDetail);
      setAssignItemsOpen(false);
      await loadSuppliersList(selectedSupplierDetail.id);
      window.dispatchEvent(new CustomEvent("stockbill:inventory-updated"));
      success(
        `Updated supplied items for ${selectedSupplierDetail.name} (${updatedDetail.suppliedProducts?.length ?? 0}).`,
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Could not update supplied items.";
      setAssignError(msg);
    } finally {
      setAssignSaving(false);
    }
  };

  const handleOpenRecordPayment = () => {
    if (!selectedSupplierDetail || selectedSupplierDetail.due <= 0) return;
    recordPaymentOpenerRef.current = document.activeElement as HTMLElement | null;
    setPaymentAmountRupees("");
    setPaymentError(null);
    setPaymentDialogOpen(true);
  };

  const handlePayFullBalance = () => {
    if (!selectedSupplierDetail) return;
    setPaymentAmountRupees(paisaToRupeesString(selectedSupplierDetail.due));
    setPaymentError(null);
  };

  const handleConfirmPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSupplierDetail || savingPayment) return;
    setPaymentError(null);

    let amountPaisa = 0;
    try {
      amountPaisa = rupeesToPaisa(paymentAmountRupees);
      if (amountPaisa <= 0) {
        setPaymentError("Enter an amount greater than 0.");
        return;
      }
      if (amountPaisa > selectedSupplierDetail.due) {
        setPaymentError(`Payment is more than the balance due (${formatCard(selectedSupplierDetail.due)}).`);
        return;
      }
    } catch {
      setPaymentError("Enter an amount greater than 0.");
      return;
    }

    try {
      setSavingPayment(true);
      const refreshed = await call("payments:record", {
        supplierId: selectedSupplierDetail.id,
        amount: amountPaisa,
      });
      success("Payment recorded.");
      setPaymentDialogOpen(false);
      setSelectedSupplierDetail(refreshed);
      await loadSuppliersList(selectedSupplierDetail.id);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to record payment.";
      setPaymentError(msg);
    } finally {
      setSavingPayment(false);
    }
  };

  const handleOpenStatement = () => {
    if (!selectedSupplierDetail) return;
    setStatementFrom(supplierAllDatesRange.from);
    setStatementTo(supplierAllDatesRange.to);
    setStatementOpen(true);
  };

  const handlePrintStatement = () => {
    if (!selectedSupplierDetail) return;
    const prevTitle = document.title;
    document.title = `Supplier-Ledger-${selectedSupplierDetail.name}`;
    document.body.classList.add("printing-statement");
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      document.body.classList.remove("printing-statement");
      document.title = prevTitle;
      window.removeEventListener("afterprint", cleanup);
    };
    window.addEventListener("afterprint", cleanup);
    window.print();
    setTimeout(cleanup, 400);
  };

  const handleSaveStatementPdf = async () => {
    if (!selectedSupplierDetail || savingStatementPdf) return;
    setSavingStatementPdf(true);
    try {
      const safeName = selectedSupplierDetail.name
        .trim()
        .replace(/[^a-zA-Z0-9_-]+/g, "-")
        .replace(/^-+|-+$/g, "");
      const res = await saveElementAsPdf({
        bodyClass: "printing-statement",
        documentTitle: `Supplier-Ledger-${selectedSupplierDetail.name}`,
        defaultFilename: `Supplier-Ledger-${safeName || selectedSupplierDetail.id}-${statementFrom}-to-${statementTo}.pdf`,
        pageSize: "A4",
      });
      if (!res.canceled && res.filePath) {
        success(t("pdf.savedToast", { path: res.filePath }));
      }
    } catch (err: unknown) {
      toastError(err instanceof Error ? err.message : t("pdf.exportFailed"));
    } finally {
      setSavingStatementPdf(false);
    }
  };

  // --- Purchase Orders & Reorder handlers ---
  const togglePoExpanded = (poId: number) => {
    setExpandedPoIds((prev) => {
      const next = new Set(prev);
      if (next.has(poId)) next.delete(poId);
      else next.add(poId);
      return next;
    });
  };

  const handleOpenNewPo = () => {
    if (!selectedSupplierDetail) return;
    setPoOrderDate(todayDb());
    setPoExpectedDate("");
    setPoNotes("");
    setPoStatusChoice("ORDERED");
    const supplied = selectedSupplierDetail.suppliedProducts ?? [];
    const defaultProd =
      supplied[0]
        ? productOptions.find((p) => p.id === supplied[0]!.id) ?? productOptions[0]
        : productOptions[0];
    setPoItems(
      defaultProd
        ? [
            {
              productId: defaultProd.id,
              quantity: "1",
              unitCostRupees: paisaToRupeesString(defaultProd.cost),
            },
          ]
        : [],
    );
    setPoFieldErrors({});
    setMode("poForm");
  };

  const handleAddPoItem = () => {
    if (productOptions.length === 0) return;
    const used = new Set(poItems.map((it) => it.productId));
    const nextProd = productOptions.find((p) => !used.has(p.id)) ?? productOptions[0]!;
    setPoItems((prev) => [
      ...prev,
      {
        productId: nextProd.id,
        quantity: "1",
        unitCostRupees: paisaToRupeesString(nextProd.cost),
      },
    ]);
  };

  const handlePoItemChange = (
    idx: number,
    field: "productId" | "quantity" | "unitCostRupees",
    value: string,
  ) => {
    setPoItems((prev) => {
      const next = [...prev];
      const item = { ...next[idx]! };
      if (field === "productId") {
        const pid = Number(value);
        item.productId = pid;
        const found = productOptions.find((p) => p.id === pid);
        if (found) item.unitCostRupees = paisaToRupeesString(found.cost);
      } else if (field === "quantity") {
        item.quantity = value;
      } else {
        item.unitCostRupees = value;
      }
      next[idx] = item;
      return next;
    });
  };

  const computedPoTotal = useMemo(() => {
    let total = 0;
    for (const item of poItems) {
      const prod = productOptions.find((p) => p.id === item.productId);
      const q = Number(item.quantity);
      if (isValidUnitQty(q, prod?.unit, { positive: true })) {
        try {
          total += lineAmount(roundQty(q), rupeesToPaisa(item.unitCostRupees));
        } catch {
          // ignore typing error
        }
      }
    }
    return total;
  }, [poItems, productOptions]);

  const handleSavePo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSupplierDetail || poSaving) return;
    setPoFieldErrors({});
    const errs: Record<string, string> = {};
    if (!poOrderDate.trim()) errs["orderDate"] = "Enter a valid date.";
    if (poItems.length === 0) errs["items"] = "Add at least one item.";
    const seen = new Set<number>();
    const payloadItems: { productId: number; quantity: number; unitCost: number }[] = [];
    for (const it of poItems) {
      if (seen.has(it.productId)) {
        errs["items"] = "Each product can appear only once per purchase order.";
      }
      seen.add(it.productId);
      const prod = productOptions.find((p) => p.id === it.productId);
      const q = Number(it.quantity);
      if (!isValidUnitQty(q, prod?.unit, { positive: true })) {
        errs["quantity"] = isFractionalUnit(prod?.unit)
          ? "Enter a quantity greater than 0 (up to 3 decimals)."
          : "Enter a whole number of 1 or more.";
      }
      let costP = 0;
      try {
        costP = rupeesToPaisa(it.unitCostRupees);
      } catch {
        errs["unitCost"] = "Enter an amount of 0 or more, with at most 2 decimals.";
      }
      payloadItems.push({ productId: it.productId, quantity: roundQty(q), unitCost: costP });
    }
    if (Object.keys(errs).length > 0) {
      setPoFieldErrors(errs);
      return;
    }

    try {
      setPoSaving(true);
      const created = await call("po:create", {
        supplierId: selectedSupplierDetail.id,
        orderDate: poOrderDate.trim(),
        expectedDate: poExpectedDate.trim() || null,
        notes: poNotes.trim() || null,
        status: poStatusChoice,
        items: payloadItems,
      });
      success(`Created ${created.poNo}.`);
      setMode("detail");
      await loadSupplierPurchaseOrders(selectedSupplierDetail.id);
    } catch (err: unknown) {
      if (err instanceof ApiCallError && err.fields) {
        setPoFieldErrors(err.fields);
      } else {
        toastError(err instanceof Error ? err.message : "Failed to create purchase order.");
      }
    } finally {
      setPoSaving(false);
    }
  };

  const handleUpdatePoStatus = async (poId: number, status: "ORDERED" | "CANCELLED") => {
    if (!selectedSupplierDetail || updatingPoId !== null) return;
    try {
      setUpdatingPoId(poId);
      await call("po:updateStatus", { id: poId, status });
      await loadSupplierPurchaseOrders(selectedSupplierDetail.id);
      success(`Purchase order marked ${status}.`);
    } catch (err: unknown) {
      toastError(err instanceof Error ? err.message : "Could not update purchase order.");
    } finally {
      setUpdatingPoId(null);
    }
  };

  const handleOpenReceivePo = (po: PurchaseOrderDto) => {
    setReceivePoTarget(po);
    setReceiveInvNo(po.poNo.replace("PO-", "INV-"));
    setReceiveInvDate(todayDb());
    setReceivePaidRupees("0");
    setReceiveError(null);
  };

  const handleConfirmReceivePo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!receivePoTarget || !selectedSupplierDetail || receiveSaving) return;
    setReceiveError(null);
    if (!receiveInvNo.trim()) {
      setReceiveError("Invoice number is required.");
      return;
    }
    let paidNow = 0;
    try {
      paidNow = rupeesToPaisa(receivePaidRupees || "0");
    } catch {
      setReceiveError("Enter a valid paid amount (up to 2 decimals).");
      return;
    }
    try {
      setReceiveSaving(true);
      const res = await call("po:convertToInvoice", {
        poId: receivePoTarget.id,
        invoiceNo: receiveInvNo.trim(),
        invoiceDate: receiveInvDate.trim(),
        paidNow,
      });
      setReceivePoTarget(null);
      success(`Received ${res.po.poNo} as invoice ${res.invoice.invoiceNo}.`);
      await Promise.all([
        loadSuppliersList(selectedSupplierDetail.id),
        loadSupplierDetail(selectedSupplierDetail.id, true),
        loadProductOptions(),
      ]);
      window.dispatchEvent(new CustomEvent("stockbill:inventory-updated"));
    } catch (err: unknown) {
      setReceiveError(err instanceof Error ? err.message : "Failed to receive purchase order.");
    } finally {
      setReceiveSaving(false);
    }
  };

  const handleOpenReorderModal = async () => {
    setReorderOpen(true);
    setReorderLoading(true);
    try {
      const groups = await call("po:suggestLowStock", undefined);
      if (Array.isArray(groups)) {
        setReorderGroups(groups);
        const qtyMap: Record<number, string> = {};
        for (const g of groups) {
          for (const it of g.items) {
            qtyMap[it.productId] = String(it.suggestedQty);
          }
        }
        setReorderQtyMap(qtyMap);
      }
    } catch (err: unknown) {
      toastError(err instanceof Error ? err.message : "Failed to load reorder suggestions.");
    } finally {
      setReorderLoading(false);
    }
  };

  const handleCreatePoFromReorder = async (
    group: LowStockReorderGroupDto,
    status: "DRAFT" | "ORDERED",
  ) => {
    if (reorderCreatingSuppId !== null) return;
    const items = group.items
      .map((it) => {
        const qty = Number(reorderQtyMap[it.productId] ?? it.suggestedQty);
        return {
          productId: it.productId,
          quantity: Number.isFinite(qty) && qty > 0 ? qty : 0,
          unitCost: it.unitCost,
        };
      })
      .filter((it) => it.quantity > 0);
    if (items.length === 0) {
      toastError("Set at least one item quantity above 0.");
      return;
    }

    try {
      setReorderCreatingSuppId(group.supplierId);
      const created = await call("po:create", {
        supplierId: group.supplierId,
        orderDate: todayDb(),
        status,
        items,
      });
      success(t("po.reorderCreatedToast", { poNo: created.poNo, supplier: group.supplierName }));
      setReorderGroups((prev) => prev.filter((g) => g.supplierId !== group.supplierId));
      if (selectedSupplierDetail?.id === group.supplierId) {
        void loadSupplierPurchaseOrders(group.supplierId);
      }
    } catch (err: unknown) {
      toastError(err instanceof Error ? err.message : "Failed to create purchase order.");
    } finally {
      setReorderCreatingSuppId(null);
    }
  };

  const columns: Column<SupplierSummaryDto>[] = [
    {
      header: t("sup.colSupplier"),
      render: (s) => <span style={{ fontWeight: 600 }}>{s.name}</span>,
    },
    {
      header: t("sup.colSupplies"),
      render: (s) => (
        <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
          <span style={{ color: "var(--ink-soft)" }}>{s.supplies ?? t("common.none")}</span>
          {typeof s.suppliedCount === "number" && (
            <span
              style={{
                fontFamily: "var(--font-mono)",
                fontSize: "var(--text-xs)",
                color: "var(--ink-soft)",
              }}
            >
              {s.suppliedCount === 1
                ? t("sup.itemCountOne", { count: s.suppliedCount })
                : t("sup.itemCountMany", { count: s.suppliedCount })}
            </span>
          )}
        </div>
      ),
    },
    {
      header: t("sup.colLastOrder"),
      render: (s) => (
        <span style={{ color: "var(--ink-soft)" }}>
          {s.lastInvoiceDate ? formatShort(s.lastInvoiceDate) : t("common.none")}
        </span>
      ),
    },
    {
      header: t("sup.colDue"),
      align: "right",
      mono: true,
      render: (s) => {
        const hasDue = s.due > 0;
        return (
          <span
            style={{
              fontWeight: 700,
              color: hasDue ? "var(--red)" : "var(--ink)",
            }}
          >
            {formatTable(s.due)}
          </span>
        );
      },
    },
    {
      header: "",
      align: "right",
      render: (s) => (
        <Button
          variant="secondary"
          onClick={(e) => {
            e.stopPropagation();
            setMode("detail");
            loadSupplierDetail(s.id);
          }}
          style={{ minHeight: "32px", padding: "0 var(--space-3)" }}
        >
          {t("sup.view")}
        </Button>
      ),
    },
  ];

  return (
    <>
      <NavBar />
      <PageFrame>
        <PageHeader
          title={t("sup.title")}
          subtitle={t("sup.subtitleAlt")}
          right={
            <div style={{ display: "flex", gap: "var(--space-2)" }}>
              <Button
                variant="secondary"
                onClick={handleOpenReorderModal}
                style={{ minHeight: "40px" }}
              >
                {t("po.reorderLowStockBtn")}
              </Button>
              <Button
                variant="primary"
                onClick={handleOpenAddSupplier}
                style={{ minHeight: "40px" }}
              >
                {t("sup.addSupplier")}
              </Button>
            </div>
          }
        />

        <div
          style={{
            display: "flex",
            gap: "var(--space-6)",
            alignItems: "flex-start",
            flexWrap: "wrap",
            width: "100%",
          }}
        >
          {/* Left section: Suppliers list table */}
          <section
            style={{
              flex: "3 1 500px",
              minWidth: "320px",
              display: "flex",
              flexDirection: "column",
              gap: "var(--space-3)",
            }}
          >
            <TextInput
              aria-label={t("sup.searchAria")}
              placeholder={t("sup.searchAlt")}
              value={search}
              onChange={(e) => handleSearchChange(e.target.value)}
              style={{ width: "100%", minHeight: "40px" }}
            />

            {loadingList ? (
              <Loading />
            ) : error ? (
              <div style={{ color: "var(--red)", padding: "var(--space-4)" }}>{error}</div>
            ) : (
              <>
                <DataTable
                  columns={columns}
                  rows={suppliers}
                  rowKey={(s) => s.id}
                  selectedKey={selectedSupplierDetail?.id}
                  onRowClick={(s) => {
                    setMode("detail");
                    loadSupplierDetail(s.id);
                  }}
                  emptyTitle={
                    suppliers.length === 0 && !debouncedSearch
                      ? t("sup.emptyListTitle")
                      : t("sup.emptyMatchTitle")
                  }
                  emptyHint={
                    suppliers.length === 0 && !debouncedSearch
                      ? t("sup.emptyListHint")
                      : t("sup.emptyMatchHint")
                  }
                />

                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    borderTop: "var(--border-thick) solid var(--ink)",
                    paddingTop: "var(--space-2)",
                    fontSize: "var(--text-lg)",
                    fontWeight: 700,
                  }}
                >
                  <span>{t("sup.totalDuesFooter")}</span>
                  <span
                    style={{
                      fontFamily: "var(--font-mono)",
                      color: totalDue > 0 ? "var(--red)" : "var(--ink)",
                    }}
                  >
                    {formatCard(totalDue)}
                  </span>
                </div>
              </>
            )}
          </section>

          {/* Right section: Detail / Supplier Form / Invoice Form Panel */}
          <div style={{ flex: "2 1 360px", minWidth: "320px" }}>
            {mode === "supplierForm" && (
              <Panel title={isNewSupplier ? t("sup.newSupplierPanel") : t("sup.editSupplierPanel")}>
                <form
                  onSubmit={handleSaveSupplier}
                  style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}
                >
                  <Field label={t("common.name")} error={supplierFieldErrors["name"]}>
                    <TextInput
                      value={supplierFormData.name}
                      onChange={(e) =>
                        setSupplierFormData((prev) => ({ ...prev, name: e.target.value }))
                      }
                      placeholder={t("sup.namePlaceholder")}
                    />
                  </Field>

                  <Field label={t("sup.contactName")} error={supplierFieldErrors["contactName"]}>
                    <TextInput
                      value={supplierFormData.contactName ?? ""}
                      onChange={(e) =>
                        setSupplierFormData((prev) => ({ ...prev, contactName: e.target.value }))
                      }
                      placeholder={t("sup.contactPlaceholder")}
                    />
                  </Field>

                  <Field label={t("common.phone")} error={supplierFieldErrors["phone"]}>
                    <TextInput
                      mono
                      value={supplierFormData.phone ?? ""}
                      onChange={(e) =>
                        setSupplierFormData((prev) => ({ ...prev, phone: e.target.value }))
                      }
                      placeholder={t("sup.phonePlaceholder")}
                    />
                  </Field>

                  <Field label={t("common.address")} error={supplierFieldErrors["address"]}>
                    <TextInput
                      value={supplierFormData.address ?? ""}
                      onChange={(e) =>
                        setSupplierFormData((prev) => ({ ...prev, address: e.target.value }))
                      }
                      placeholder={t("sup.addressPlaceholder")}
                    />
                  </Field>

                  <Field label={t("sup.colSupplies")} error={supplierFieldErrors["supplies"]}>
                    <TextInput
                      value={supplierFormData.supplies ?? ""}
                      onChange={(e) =>
                        setSupplierFormData((prev) => ({ ...prev, supplies: e.target.value }))
                      }
                      placeholder={t("sup.suppliesPlaceholder")}
                    />
                  </Field>

                  <div
                    style={{
                      display: "flex",
                      gap: "var(--space-2)",
                      marginTop: "var(--space-4)",
                      paddingTop: "var(--space-3)",
                      borderTop: "var(--border-thin) solid var(--rule)",
                    }}
                  >
                    {!isNewSupplier && (
                      <Button
                        type="button"
                        variant="danger"
                        disabled={savingSupplier || deletingSupplier}
                        onClick={() => setDeleteConfirmOpen(true)}
                        style={{ flex: 1 }}
                      >
                        {t("common.delete")}
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={savingSupplier}
                      onClick={() => setMode("detail")}
                      style={{ flex: 1 }}
                    >
                      {t("common.cancel")}
                    </Button>
                    <Button type="submit" variant="primary" disabled={savingSupplier} style={{ flex: 2 }}>
                      {savingSupplier ? t("inv.saving") : t("sup.saveSupplier")}
                    </Button>
                  </div>
                </form>
              </Panel>
            )}

            {mode === "invoiceForm" && selectedSupplierDetail && (
              <Panel title={t("sup.newInvoice")}>
                <form
                  onSubmit={handleSaveInvoice}
                  style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}
                >
                  <Field label={t("sup.invoiceNumber")} error={invoiceFieldErrors["invoiceNo"]}>
                    <TextInput
                      mono
                      value={invoiceNo}
                      onChange={(e) => setInvoiceNo(e.target.value)}
                      placeholder={t("sup.invoiceNoPlaceholder")}
                    />
                  </Field>

                  <Field label={t("sup.invoiceDate")} error={invoiceFieldErrors["invoiceDate"]}>
                    <TextInput
                      mono
                      type="date"
                      value={invoiceDate}
                      onChange={(e) => setInvoiceDate(e.target.value)}
                    />
                  </Field>

                  <div>
                    <div
                      style={{
                        fontSize: "var(--text-xs)",
                        fontWeight: 600,
                        letterSpacing: "0.08em",
                        textTransform: "uppercase",
                        color: "var(--ink-soft)",
                        marginBottom: "var(--space-2)",
                      }}
                    >
                      {t("sup.itemsHeading")}
                    </div>

                    {productOptions.length === 0 && (
                      <div
                        style={{
                          border: "var(--border-thin) dashed var(--rule)",
                          padding: "var(--space-3)",
                          marginBottom: "var(--space-2)",
                          fontSize: "var(--text-xs)",
                          color: "var(--ink-soft)",
                          background: "var(--paper)",
                        }}
                      >
                        {t("sup.noProductsForInvoice")}
                      </div>
                    )}

                    {invoiceItems.map((item, idx) => {
                      const prodOpt = productOptions.find((p) => p.id === item.productId);
                      const unitLabel = prodOpt?.unit ?? "pcs";
                      return (
                        <div
                          key={idx}
                          style={{
                            display: "flex",
                            flexDirection: "column",
                            gap: "var(--space-1)",
                            padding: "var(--space-2)",
                            border: "var(--border-thin) solid var(--rule)",
                            marginBottom: "var(--space-2)",
                            background: "var(--paper)",
                          }}
                        >
                          <div style={{ display: "flex", gap: "var(--space-2)" }}>
                            <Select
                              value={item.productId}
                              onChange={(e) =>
                                handleInvoiceItemChange(idx, "productId", e.target.value)
                              }
                              style={{ flex: 2 }}
                            >
                              {productOptions.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.name} {p.code ? `[${p.code}]` : ""} ({p.unit ?? "pcs"})
                                </option>
                              ))}
                            </Select>
                            <Button
                              type="button"
                              variant="danger"
                              onClick={() => handleRemoveInvoiceItem(idx)}
                              style={{ padding: "0 var(--space-2)", minHeight: "32px" }}
                            >
                              ✕
                            </Button>
                          </div>

                          <div style={{ display: "flex", gap: "var(--space-2)" }}>
                            <div style={{ flex: 1 }}>
                              <TextInput
                                mono
                                type="number"
                                min={isFractionalUnit(prodOpt?.unit) ? "0.001" : "1"}
                                step={isFractionalUnit(prodOpt?.unit) ? "0.001" : "1"}
                                value={item.quantity}
                                onChange={(e) =>
                                  handleInvoiceItemChange(idx, "quantity", e.target.value)
                                }
                                placeholder={t("sup.qtyWithUnit", { unit: unitLabel })}
                              />
                            </div>
                            <div style={{ flex: 1 }}>
                              <TextInput
                                mono
                                value={item.unitCostRupees}
                                onChange={(e) =>
                                  handleInvoiceItemChange(idx, "unitCostRupees", e.target.value)
                                }
                                placeholder={t("sup.unitCostRsPlaceholder")}
                              />
                            </div>
                          </div>

                          <div style={{ display: "flex", gap: "var(--space-2)" }}>
                            <div style={{ flex: 1 }}>
                              <TextInput
                                mono
                                value={item.batchNo}
                                onChange={(e) =>
                                  handleInvoiceItemChange(idx, "batchNo", e.target.value)
                                }
                                placeholder={t("inv.fieldBatch")}
                              />
                            </div>
                            <div style={{ flex: 1 }}>
                              <TextInput
                                mono
                                type="date"
                                aria-label={t("sup.expiryAria")}
                                value={item.expiryDate}
                                onChange={(e) =>
                                  handleInvoiceItemChange(idx, "expiryDate", e.target.value)
                                }
                              />
                            </div>
                          </div>
                        </div>
                      );
                    })}

                    {invoiceFieldErrors["items"] && (
                      <div style={{ color: "var(--red)", fontSize: "var(--text-xs)" }}>
                        {invoiceFieldErrors["items"]}
                      </div>
                    )}
                    {invoiceFieldErrors["quantity"] && (
                      <div style={{ color: "var(--red)", fontSize: "var(--text-xs)" }}>
                        {invoiceFieldErrors["quantity"]}
                      </div>
                    )}
                    {invoiceFieldErrors["unitCost"] && (
                      <div style={{ color: "var(--red)", fontSize: "var(--text-xs)" }}>
                        {invoiceFieldErrors["unitCost"]}
                      </div>
                    )}

                    <div style={{ display: "flex", gap: "var(--space-2)", marginTop: "var(--space-1)", flexWrap: "wrap" }}>
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={productOptions.length === 0}
                        onClick={handleAddInvoiceItem}
                        style={{ flex: 1 }}
                      >
                        {t("sup.addItemBtn")}
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={handleOpenQuickCreateProduct}
                        style={{ flex: 1 }}
                      >
                        {t("sup.createNewProductBtn")}
                      </Button>
                    </div>
                  </div>

                  <div
                    style={{
                      border: "var(--border-thin) dashed var(--ink-soft)",
                      padding: "var(--space-2) var(--space-3)",
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      marginTop: "var(--space-2)",
                    }}
                  >
                    <span
                      style={{
                        fontSize: "var(--text-xs)",
                        fontWeight: 600,
                        letterSpacing: "0.08em",
                        textTransform: "uppercase",
                        color: "var(--ink-soft)",
                      }}
                    >
                      {t("sup.totalComputed")}
                    </span>
                    <span
                      style={{
                        fontFamily: "var(--font-mono)",
                        fontWeight: 700,
                        fontSize: "var(--text-lg)",
                      }}
                    >
                      {formatCard(computedInvoiceTotal)}
                    </span>
                  </div>

                  <Field label={t("sup.paidNow")} error={invoiceFieldErrors["paidNow"]}>
                    <TextInput
                      mono
                      value={paidNowRupees}
                      onChange={(e) => setPaidNowRupees(e.target.value)}
                      placeholder="0.00"
                    />
                  </Field>

                  <div
                    style={{
                      display: "flex",
                      gap: "var(--space-2)",
                      marginTop: "var(--space-4)",
                      paddingTop: "var(--space-3)",
                      borderTop: "var(--border-thin) solid var(--rule)",
                    }}
                  >
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={savingInvoice}
                      onClick={() => setMode("detail")}
                      style={{ flex: 1 }}
                    >
                      {t("common.cancel")}
                    </Button>
                    <Button type="submit" variant="primary" disabled={savingInvoice} style={{ flex: 2 }}>
                      {savingInvoice ? t("inv.saving") : t("sup.saveInvoice")}
                    </Button>
                  </div>
                </form>
              </Panel>
            )}

            {mode === "poForm" && selectedSupplierDetail && (
              <Panel title={t("po.formTitle")}>
                <form
                  onSubmit={handleSavePo}
                  style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}
                >
                  <div style={{ display: "flex", gap: "var(--space-2)" }}>
                    <div style={{ flex: 1 }}>
                      <Field label={t("po.orderDate")} error={poFieldErrors["orderDate"]}>
                        <TextInput
                          mono
                          type="date"
                          value={poOrderDate}
                          onChange={(e) => setPoOrderDate(e.target.value)}
                        />
                      </Field>
                    </div>
                    <div style={{ flex: 1 }}>
                      <Field label={t("po.expectedDate")} error={poFieldErrors["expectedDate"]}>
                        <TextInput
                          mono
                          type="date"
                          value={poExpectedDate}
                          onChange={(e) => setPoExpectedDate(e.target.value)}
                        />
                      </Field>
                    </div>
                  </div>

                  <Field label={t("po.initialStatus")}>
                    <Select
                      value={poStatusChoice}
                      onChange={(e) => setPoStatusChoice(e.target.value as "DRAFT" | "ORDERED")}
                    >
                      <option value="ORDERED">{t("po.statusOrdered")}</option>
                      <option value="DRAFT">{t("po.statusDraft")}</option>
                    </Select>
                  </Field>

                  <div>
                    <div
                      style={{
                        fontSize: "var(--text-xs)",
                        fontWeight: 600,
                        letterSpacing: "0.08em",
                        textTransform: "uppercase",
                        color: "var(--ink-soft)",
                        marginBottom: "var(--space-2)",
                      }}
                    >
                      {t("sup.itemsHeading")}
                    </div>

                    {poItems.map((item, idx) => {
                      const prodOpt = productOptions.find((p) => p.id === item.productId);
                      const fractional = isFractionalUnit(prodOpt?.unit);
                      return (
                      <div
                        key={idx}
                        style={{
                          display: "flex",
                          flexDirection: "column",
                          gap: "var(--space-1)",
                          padding: "var(--space-2)",
                          border: "var(--border-thin) solid var(--rule)",
                          marginBottom: "var(--space-2)",
                          background: "var(--paper)",
                        }}
                      >
                        <div style={{ display: "flex", gap: "var(--space-2)" }}>
                          <Select
                            value={item.productId}
                            onChange={(e) => handlePoItemChange(idx, "productId", e.target.value)}
                            style={{ flex: 2 }}
                          >
                            {productOptions.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name} {p.code ? `[${p.code}]` : ""} ({p.unit ?? "pcs"})
                              </option>
                            ))}
                          </Select>
                          <Button
                            type="button"
                            variant="danger"
                            onClick={() => setPoItems((prev) => prev.filter((_, i) => i !== idx))}
                            style={{ padding: "0 var(--space-2)", minHeight: "32px" }}
                          >
                            ✕
                          </Button>
                        </div>
                        <div style={{ display: "flex", gap: "var(--space-2)" }}>
                          <TextInput
                            mono
                            type="number"
                            min={fractional ? "0.001" : "1"}
                            step={fractional ? "0.001" : "1"}
                            value={item.quantity}
                            onChange={(e) => handlePoItemChange(idx, "quantity", e.target.value)}
                            placeholder={t("sup.colQty")}
                          />
                          <TextInput
                            mono
                            value={item.unitCostRupees}
                            onChange={(e) => handlePoItemChange(idx, "unitCostRupees", e.target.value)}
                            placeholder={t("sup.unitCostRsPlaceholder")}
                          />
                        </div>
                      </div>
                      );
                    })}

                    {poFieldErrors["items"] && (
                      <div style={{ color: "var(--red)", fontSize: "var(--text-xs)" }}>
                        {poFieldErrors["items"]}
                      </div>
                    )}
                    {poFieldErrors["quantity"] && (
                      <div style={{ color: "var(--red)", fontSize: "var(--text-xs)" }}>
                        {poFieldErrors["quantity"]}
                      </div>
                    )}
                    {poFieldErrors["unitCost"] && (
                      <div style={{ color: "var(--red)", fontSize: "var(--text-xs)" }}>
                        {poFieldErrors["unitCost"]}
                      </div>
                    )}

                    <Button
                      type="button"
                      variant="secondary"
                      disabled={productOptions.length === 0}
                      onClick={handleAddPoItem}
                      style={{ width: "100%" }}
                    >
                      {t("sup.addItemBtn")}
                    </Button>
                  </div>

                  <Field label={t("common.notes")}>
                    <TextInput
                      value={poNotes}
                      onChange={(e) => setPoNotes(e.target.value)}
                      placeholder={t("inv.notePlaceholder")}
                    />
                  </Field>

                  <div
                    style={{
                      border: "var(--border-thin) dashed var(--ink-soft)",
                      padding: "var(--space-2) var(--space-3)",
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                    }}
                  >
                    <span
                      style={{
                        fontSize: "var(--text-xs)",
                        fontWeight: 600,
                        letterSpacing: "0.08em",
                        textTransform: "uppercase",
                        color: "var(--ink-soft)",
                      }}
                    >
                      {t("po.estimatedTotal")}
                    </span>
                    <span style={{ fontFamily: "var(--font-mono)", fontWeight: 700, fontSize: "var(--text-lg)" }}>
                      {formatCard(computedPoTotal)}
                    </span>
                  </div>

                  <div
                    style={{
                      display: "flex",
                      gap: "var(--space-2)",
                      marginTop: "var(--space-3)",
                      paddingTop: "var(--space-3)",
                      borderTop: "var(--border-thin) solid var(--rule)",
                    }}
                  >
                    <Button type="button" variant="secondary" disabled={poSaving} onClick={() => setMode("detail")} style={{ flex: 1 }}>
                      {t("common.cancel")}
                    </Button>
                    <Button type="submit" variant="primary" disabled={poSaving} style={{ flex: 2 }}>
                      {poSaving ? t("inv.saving") : t("po.savePo")}
                    </Button>
                  </div>
                </form>
              </Panel>
            )}

            {mode === "detail" && selectedSupplierDetail && (
              <Panel
                title={
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "var(--space-2)", flexWrap: "wrap", width: "100%" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
                      <span>{selectedSupplierDetail.name}</span>
                      <Button
                        variant="secondary"
                        onClick={handleOpenEditSupplier}
                        style={{ minHeight: "32px", padding: "0 var(--space-2)", fontSize: "var(--text-xs)" }}
                      >
                        {t("common.edit")}
                      </Button>
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={handleOpenStatement}
                      style={{ minHeight: "32px", padding: "0 var(--space-3)", fontSize: "var(--text-xs)" }}
                    >
                      {t("sup.ledgerStatementBtn")}
                    </Button>
                  </div>
                }
              >
                {loadingDetail ? (
                  <Loading />
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: "var(--space-2)",
                        fontSize: "var(--text-sm)",
                      }}
                    >
                      <div style={{ display: "flex", gap: "var(--space-4)" }}>
                        <div style={{ flex: 1 }}>
                          <div
                            style={{
                              fontSize: "var(--text-xs)",
                              fontWeight: 600,
                              letterSpacing: "0.08em",
                              textTransform: "uppercase",
                              color: "var(--ink-soft)",
                            }}
                          >
                            {t("sup.contactShort")}
                          </div>
                          <div>{selectedSupplierDetail.contactName ?? <span style={{ color: "var(--ink-soft)" }}>{t("sup.notProvided")}</span>}</div>
                        </div>
                        <div style={{ flex: 1 }}>
                          <div
                            style={{
                              fontSize: "var(--text-xs)",
                              fontWeight: 600,
                              letterSpacing: "0.08em",
                              textTransform: "uppercase",
                              color: "var(--ink-soft)",
                            }}
                          >
                            {t("common.phone")}
                          </div>
                          <span style={{ fontFamily: "var(--font-mono)" }}>
                            {selectedSupplierDetail.phone ?? <span style={{ color: "var(--ink-soft)" }}>{t("sup.notProvided")}</span>}
                          </span>
                        </div>
                      </div>

                      <div>
                        <div
                          style={{
                            fontSize: "var(--text-xs)",
                            fontWeight: 600,
                            letterSpacing: "0.08em",
                            textTransform: "uppercase",
                            color: "var(--ink-soft)",
                          }}
                        >
                          {t("common.address")}
                        </div>
                        <div>{selectedSupplierDetail.address ?? <span style={{ color: "var(--ink-soft)" }}>{t("sup.notProvided")}</span>}</div>
                      </div>
                    </div>

                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
                        gap: "var(--space-2)",
                      }}
                    >
                      <div
                        style={{
                          border: "var(--border-thin) dashed var(--rule)",
                          padding: "var(--space-2) var(--space-3)",
                          background: "var(--paper)",
                        }}
                      >
                        <div
                          style={{
                            fontSize: "var(--text-xs)",
                            fontWeight: 600,
                            letterSpacing: "0.06em",
                            textTransform: "uppercase",
                            color: "var(--ink-soft)",
                          }}
                        >
                          {t("sup.totalBilled")}
                        </div>
                        <div style={{ fontFamily: "var(--font-mono)", fontWeight: 700, fontSize: "var(--text-base)", fontVariantNumeric: "tabular-nums" }}>
                          {formatCard(supplierFifoLedger?.totalBilled ?? 0)}
                        </div>
                      </div>
                      <div
                        style={{
                          border: "var(--border-thin) dashed var(--rule)",
                          padding: "var(--space-2) var(--space-3)",
                          background: "var(--paper)",
                        }}
                      >
                        <div
                          style={{
                            fontSize: "var(--text-xs)",
                            fontWeight: 600,
                            letterSpacing: "0.06em",
                            textTransform: "uppercase",
                            color: "var(--ink-soft)",
                          }}
                        >
                          {t("sup.totalPaid")}
                        </div>
                        <div
                          style={{
                            fontFamily: "var(--font-mono)",
                            fontWeight: 700,
                            fontSize: "var(--text-base)",
                            fontVariantNumeric: "tabular-nums",
                            color: (supplierFifoLedger?.totalPaid ?? 0) > 0 ? "var(--green)" : "var(--ink)",
                          }}
                        >
                          {formatCard(supplierFifoLedger?.totalPaid ?? 0)}
                        </div>
                      </div>
                      <div
                        style={{
                          border: "var(--border-thin) dashed var(--ink-soft)",
                          padding: "var(--space-2) var(--space-3)",
                          background: "var(--paper-hi)",
                        }}
                      >
                        <div
                          style={{
                            fontSize: "var(--text-xs)",
                            fontWeight: 600,
                            letterSpacing: "0.06em",
                            textTransform: "uppercase",
                            color: "var(--ink-soft)",
                          }}
                        >
                          {t("sup.balanceDue")}
                        </div>
                        <div
                          style={{
                            fontFamily: "var(--font-mono)",
                            fontSize: "var(--text-base)",
                            fontWeight: 700,
                            fontVariantNumeric: "tabular-nums",
                            color: selectedSupplierDetail.due > 0 ? "var(--red)" : "var(--ink)",
                          }}
                        >
                          {formatCard(selectedSupplierDetail.due)}
                        </div>
                      </div>
                    </div>

                    <div style={{ borderTop: "var(--border-thin) solid var(--rule)", paddingTop: "var(--space-3)" }}>
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: "var(--space-2)",
                          marginBottom: "var(--space-2)",
                        }}
                      >
                        <div
                          style={{
                            fontFamily: "var(--font-display)",
                            fontWeight: 600,
                            fontSize: "var(--text-base)",
                          }}
                        >
                          {t("sup.suppliedItemsHeading", { count: selectedSupplierDetail.suppliedProducts?.length ?? 0 })}
                        </div>
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={handleOpenAssignItems}
                          style={{ minHeight: "32px", padding: "0 var(--space-3)", fontSize: "var(--text-xs)" }}
                        >
                          {t("sup.assignItems")}
                        </Button>
                      </div>

                      {!selectedSupplierDetail.suppliedProducts ||
                      selectedSupplierDetail.suppliedProducts.length === 0 ? (
                        <div
                          style={{
                            padding: "var(--space-3)",
                            color: "var(--ink-soft)",
                            border: "var(--border-thin) dashed var(--rule)",
                            fontSize: "var(--text-xs)",
                          }}
                        >
                          {t("sup.noSuppliedItemsHint")}
                        </div>
                      ) : (
                        <div
                          style={{
                            display: "flex",
                            flexDirection: "column",
                            border: "var(--border-thin) solid var(--rule)",
                            background: "var(--paper)",
                            maxHeight: "220px",
                            overflowY: "auto",
                          }}
                        >
                          {selectedSupplierDetail.suppliedProducts.map((prod, idx) => (
                            <div
                              key={prod.id}
                              style={{
                                display: "flex",
                                justifyContent: "space-between",
                                alignItems: "center",
                                gap: "var(--space-2)",
                                padding: "var(--space-2) var(--space-3)",
                                borderBottom:
                                  idx < selectedSupplierDetail.suppliedProducts!.length - 1
                                    ? "var(--border-thin) solid var(--rule)"
                                    : "none",
                                fontSize: "var(--text-xs)",
                              }}
                            >
                              <div style={{ minWidth: 0 }}>
                                <div style={{ fontWeight: 600, display: "flex", alignItems: "center", gap: "var(--space-2)", flexWrap: "wrap" }}>
                                  <span>{prod.name}</span>
                                  {prod.code && (
                                    <span style={{ fontFamily: "var(--font-mono)", color: "var(--ink-soft)" }}>
                                      [{prod.code}]
                                    </span>
                                  )}
                                  {prod.isPrimary && (
                                    <Stamp kind="neutral">{t("sup.primaryStamp")}</Stamp>
                                  )}
                                </div>
                                <div style={{ color: "var(--ink-soft)" }}>
                                  {prod.category} · {t("sup.costShort")} {formatTable(prod.cost)} · {t("sup.priceShort")} {formatTable(prod.price)}
                                </div>
                              </div>
                              <div style={{ fontFamily: "var(--font-mono)", fontWeight: 700, whiteSpace: "nowrap" }}>
                                {prod.quantity} {prod.unit}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div>
                      <div
                        style={{
                          fontFamily: "var(--font-display)",
                          fontWeight: 600,
                          fontSize: "var(--text-base)",
                          marginBottom: "var(--space-2)",
                        }}
                      >
                        {t("sup.invoiceHistory")}
                      </div>

                      {selectedSupplierDetail.invoices.length === 0 ? (
                        <div
                          style={{
                            padding: "var(--space-4)",
                            textAlign: "center",
                            color: "var(--ink-soft)",
                            border: "var(--border-thin) solid var(--rule)",
                          }}
                        >
                          <div style={{ fontWeight: 600 }}>{t("sup.noInvoicesYet")}</div>
                          <div style={{ fontSize: "var(--text-xs)", marginTop: "var(--space-1)" }}>
                            {t("sup.noInvoicesHint")}
                          </div>
                        </div>
                      ) : (
                        <div style={{ display: "flex", flexDirection: "column" }}>
                          {selectedSupplierDetail.invoices.map((inv) => {
                            const isExpanded = expandedInvoiceIds.has(inv.id);
                            const invSummary = supplierFifoLedger?.invoiceSummaries.find(
                              (s) => s.invoiceId === inv.id,
                            );
                            const isPartial =
                              inv.status !== "PAID" &&
                              inv.paidAmount > 0 &&
                              inv.paidAmount < inv.total;
                            return (
                              <div
                                key={inv.id}
                                style={{
                                  borderBottom: "var(--border-thin) solid var(--rule)",
                                  padding: "var(--space-2) 0",
                                }}
                              >
                                <div
                                  style={{
                                    display: "flex",
                                    justifyContent: "space-between",
                                    alignItems: "center",
                                  }}
                                >
                                  <div>
                                    <span
                                      style={{
                                        fontFamily: "var(--font-mono)",
                                        fontWeight: 700,
                                        fontSize: "var(--text-sm)",
                                      }}
                                    >
                                      {inv.invoiceNo}
                                    </span>
                                    <div
                                      style={{
                                        fontSize: "var(--text-xs)",
                                        color: "var(--ink-soft)",
                                      }}
                                    >
                                      {formatShort(inv.invoiceDate)}
                                      {invSummary &&
                                        invSummary.remainingDue > 0 &&
                                        invSummary.ageDays > 0 && (
                                          <span
                                            style={{
                                              fontFamily: "var(--font-mono)",
                                              marginLeft: "var(--space-2)",
                                              color:
                                                invSummary.ageDays > 15
                                                  ? "var(--red)"
                                                  : "var(--ink-soft)",
                                              fontWeight: invSummary.ageDays > 15 ? 600 : 400,
                                            }}
                                          >
                                            ·{" "}
                                            {invSummary.ageDays > 15
                                              ? t("sup.agingOverdueDays", {
                                                  days: invSummary.ageDays,
                                                })
                                              : t("sup.agingDays", { days: invSummary.ageDays })}
                                          </span>
                                        )}
                                      {inv.status === "DUE" && inv.paidAmount > 0 && inv.paidAmount < inv.total && (
                                        <span style={{ fontFamily: "var(--font-mono)", marginLeft: "var(--space-2)" }}>
                                          · {t("sup.paidPrefix")} {formatCard(inv.paidAmount)} · {t("sup.balPrefix")} {formatCard(inv.total - inv.paidAmount)}
                                        </span>
                                      )}
                                    </div>
                                  </div>

                                  <div
                                    style={{
                                      display: "flex",
                                      alignItems: "center",
                                      gap: "var(--space-3)",
                                    }}
                                  >
                                    <span
                                      style={{
                                        fontFamily: "var(--font-mono)",
                                        fontSize: "var(--text-sm)",
                                      }}
                                    >
                                      {formatTable(inv.total)}
                                    </span>
                                    <Stamp kind={inv.status === "PAID" ? "paid" : "due"}>
                                      {inv.status === "PAID"
                                        ? t("stamp.paid")
                                        : isPartial
                                          ? t("sup.partialStamp")
                                          : t("stamp.due")}
                                    </Stamp>
                                    <Button
                                      variant="secondary"
                                      aria-label={t("sup.toggleDetailsAria", { invoiceNo: inv.invoiceNo })}
                                      onClick={() => toggleInvoiceExpanded(inv.id)}
                                      style={{
                                        minHeight: "32px",
                                        padding: "0 var(--space-2)",
                                        fontSize: "var(--text-xs)",
                                      }}
                                    >
                                      {isExpanded ? "▲" : "▼"}
                                    </Button>
                                  </div>
                                </div>

                                {isExpanded && (
                                  <div
                                    style={{
                                      marginTop: "var(--space-2)",
                                      padding: "var(--space-2)",
                                      background: "var(--paper-hi)",
                                      border: "var(--border-thin) solid var(--rule)",
                                    }}
                                  >
                                    <table
                                      style={{
                                        width: "100%",
                                        borderCollapse: "collapse",
                                        fontSize: "var(--text-xs)",
                                      }}
                                    >
                                      <thead>
                                        <tr
                                          style={{
                                            color: "var(--ink-soft)",
                                            textTransform: "uppercase",
                                            letterSpacing: "0.08em",
                                            textAlign: "left",
                                          }}
                                        >
                                          <th>{t("sup.colItem")}</th>
                                          <th style={{ textAlign: "right" }}>{t("sup.colQty")}</th>
                                          <th style={{ textAlign: "right" }}>{t("sup.colUnitCost")}</th>
                                          <th style={{ textAlign: "right" }}>{t("sup.colTotal")}</th>
                                        </tr>
                                      </thead>
                                      <tbody>
                                        {inv.items.map((it, idx) => (
                                          <tr key={idx}>
                                            <td style={{ padding: "4px 0" }}>
                                              <div>{it.productName}</div>
                                              {(it.batchNo || it.expiryDate) && (
                                                <div style={{ color: "var(--ink-soft)", fontFamily: "var(--font-mono)" }}>
                                                  {it.batchNo ? t("inv.batchPrefix", { batch: it.batchNo }) : ""}
                                                  {it.batchNo && it.expiryDate ? " · " : ""}
                                                  {it.expiryDate ? t("inv.expPrefix", { date: it.expiryDate }) : ""}
                                                </div>
                                              )}
                                            </td>
                                            <td
                                              style={{
                                                textAlign: "right",
                                                fontFamily: "var(--font-mono)",
                                              }}
                                            >
                                              {formatQty(it.quantity)} {it.unit ?? "pcs"}
                                            </td>
                                            <td
                                              style={{
                                                textAlign: "right",
                                                fontFamily: "var(--font-mono)",
                                              }}
                                            >
                                              {formatTable(it.unitCost)}
                                            </td>
                                            <td
                                              style={{
                                                textAlign: "right",
                                                fontFamily: "var(--font-mono)",
                                                fontWeight: 600,
                                              }}
                                            >
                                              {formatTable(lineAmount(it.quantity, it.unitCost))}
                                            </td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                    <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "var(--space-2)" }}>
                                      <Button
                                        type="button"
                                        variant="secondary"
                                        onClick={() => setPrintingInvoice(inv)}
                                        style={{ minHeight: "32px", padding: "0 var(--space-3)", fontSize: "var(--text-xs)" }}
                                      >
                                        {t("sup.printInvoice")}
                                      </Button>
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <div style={{ borderTop: "var(--border-thin) solid var(--rule)", paddingTop: "var(--space-3)" }}>
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: "var(--space-2)",
                          marginBottom: "var(--space-2)",
                        }}
                      >
                        <div
                          style={{
                            fontFamily: "var(--font-display)",
                            fontWeight: 600,
                            fontSize: "var(--text-base)",
                          }}
                        >
                          {t("sup.paymentHistory", {
                            count: supplierFifoLedger?.paymentsWithFifo.length ?? 0,
                          })}
                        </div>
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={handleOpenStatement}
                          style={{ minHeight: "32px", padding: "0 var(--space-3)", fontSize: "var(--text-xs)" }}
                        >
                          {t("sup.ledgerStatementBtn")}
                        </Button>
                      </div>

                      {!supplierFifoLedger || supplierFifoLedger.paymentsWithFifo.length === 0 ? (
                        <div
                          style={{
                            padding: "var(--space-3)",
                            color: "var(--ink-soft)",
                            border: "var(--border-thin) dashed var(--rule)",
                            fontSize: "var(--text-xs)",
                          }}
                        >
                          <div style={{ fontWeight: 600 }}>{t("sup.noPaymentsYet")}</div>
                          <div>{t("sup.noPaymentsHint")}</div>
                        </div>
                      ) : (
                        <div
                          style={{
                            display: "flex",
                            flexDirection: "column",
                            border: "var(--border-thin) solid var(--rule)",
                            background: "var(--paper)",
                            maxHeight: "220px",
                            overflowY: "auto",
                          }}
                        >
                          {supplierFifoLedger.paymentsWithFifo.map((pay, idx) => (
                            <div
                              key={pay.id}
                              style={{
                                padding: "var(--space-2) var(--space-3)",
                                borderBottom:
                                  idx < supplierFifoLedger.paymentsWithFifo.length - 1
                                    ? "var(--border-thin) solid var(--rule)"
                                    : "none",
                                fontSize: "var(--text-xs)",
                                display: "flex",
                                flexDirection: "column",
                                gap: "3px",
                              }}
                            >
                              <div
                                style={{
                                  display: "flex",
                                  justifyContent: "space-between",
                                  alignItems: "center",
                                  gap: "var(--space-2)",
                                }}
                              >
                                <span>
                                  <strong style={{ fontFamily: "var(--font-mono)" }}>PAY-{pay.id}</strong>{" "}
                                  <span style={{ color: "var(--ink-soft)", fontFamily: "var(--font-mono)" }}>
                                    {pay.paidAt}
                                  </span>
                                </span>
                                <span
                                  style={{
                                    fontFamily: "var(--font-mono)",
                                    fontWeight: 700,
                                    fontVariantNumeric: "tabular-nums",
                                    color: "var(--green)",
                                  }}
                                >
                                  {formatCard(pay.amount)}
                                </span>
                              </div>
                              {pay.allocations.length > 0 && (
                                <div
                                  style={{
                                    fontFamily: "var(--font-mono)",
                                    color: "var(--ink-soft)",
                                    display: "flex",
                                    flexWrap: "wrap",
                                    gap: "var(--space-2)",
                                  }}
                                >
                                  <span>{t("sup.fifoAllocatedPrefix")}</span>
                                  {pay.allocations.map((alloc) => (
                                    <span
                                      key={`${pay.id}-${alloc.invoiceId}`}
                                      style={{
                                        background: "var(--paper-hi)",
                                        border: "var(--border-thin) solid var(--rule)",
                                        padding: "1px 6px",
                                      }}
                                    >
                                      {alloc.invoiceNo} ({formatTable(alloc.amount)})
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div style={{ borderTop: "var(--border-thin) solid var(--rule)", paddingTop: "var(--space-3)" }}>
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: "var(--space-2)",
                          marginBottom: "var(--space-2)",
                        }}
                      >
                        <div
                          style={{
                            fontFamily: "var(--font-display)",
                            fontWeight: 600,
                            fontSize: "var(--text-base)",
                          }}
                        >
                          {t("po.sectionHeading", { count: purchaseOrders.length })}
                        </div>
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={handleOpenNewPo}
                          style={{ minHeight: "32px", padding: "0 var(--space-3)", fontSize: "var(--text-xs)" }}
                        >
                          {t("po.newPoBtn")}
                        </Button>
                      </div>

                      {purchaseOrders.length === 0 ? (
                        <div
                          style={{
                            padding: "var(--space-3)",
                            color: "var(--ink-soft)",
                            border: "var(--border-thin) dashed var(--rule)",
                            fontSize: "var(--text-xs)",
                          }}
                        >
                          <div style={{ fontWeight: 600 }}>{t("po.noPosYet")}</div>
                          <div>{t("po.noPosHint")}</div>
                        </div>
                      ) : (
                        <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
                          {purchaseOrders.map((po) => {
                            const expanded = expandedPoIds.has(po.id);
                            const stampKind =
                              po.status === "RECEIVED"
                                ? "paid"
                                : po.status === "CANCELLED"
                                  ? "out"
                                  : po.status === "ORDERED"
                                    ? "due"
                                    : "neutral";
                            const statusLabel =
                              po.status === "RECEIVED"
                                ? t("po.statusReceived")
                                : po.status === "CANCELLED"
                                  ? t("po.statusCancelled")
                                  : po.status === "ORDERED"
                                    ? t("po.statusOrdered")
                                    : t("po.statusDraft");
                            return (
                              <div
                                key={po.id}
                                style={{
                                  border: "var(--border-thin) solid var(--rule)",
                                  background: "var(--paper)",
                                  padding: "var(--space-2) var(--space-3)",
                                }}
                              >
                                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "var(--space-2)" }}>
                                  <div>
                                    <span style={{ fontFamily: "var(--font-mono)", fontWeight: 700, fontSize: "var(--text-sm)" }}>
                                      {po.poNo}
                                    </span>
                                    <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                                      {formatShort(po.orderDate)}
                                      {po.expectedDate ? ` · ${t("po.expectedPrefix", { date: formatShort(po.expectedDate) })}` : ""}
                                      {po.receivedInvoiceNo ? ` · ${t("po.receivedInvoiceLink", { invoiceNo: po.receivedInvoiceNo })}` : ""}
                                    </div>
                                  </div>
                                  <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
                                    <span style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-sm)" }}>
                                      {formatTable(po.total)}
                                    </span>
                                    <Stamp kind={stampKind}>{statusLabel}</Stamp>
                                    <Button
                                      type="button"
                                      variant="secondary"
                                      onClick={() => togglePoExpanded(po.id)}
                                      style={{ minHeight: "32px", padding: "0 var(--space-2)", fontSize: "var(--text-xs)" }}
                                    >
                                      {expanded ? "▲" : "▼"}
                                    </Button>
                                  </div>
                                </div>

                                {expanded && (
                                  <div style={{ marginTop: "var(--space-2)", paddingTop: "var(--space-2)", borderTop: "var(--border-thin) solid var(--rule)", overflowX: "auto" }}>
                                    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "var(--text-xs)" }}>
                                      <tbody>
                                        {po.items.map((it, idx) => (
                                          <tr key={idx}>
                                            <td style={{ padding: "2px 0" }}>{it.productName}</td>
                                            <td style={{ textAlign: "right", fontFamily: "var(--font-mono)" }}>
                                              {it.quantity} {it.unit}
                                            </td>
                                            <td style={{ textAlign: "right", fontFamily: "var(--font-mono)" }}>
                                              {formatTable(it.unitCost)}
                                            </td>
                                            <td style={{ textAlign: "right", fontFamily: "var(--font-mono)", fontWeight: 600 }}>
                                              {formatTable(lineAmount(it.quantity, it.unitCost))}
                                            </td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                    {po.notes && (
                                      <div style={{ marginTop: "4px", fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                                        {po.notes}
                                      </div>
                                    )}
                                    <div style={{ display: "flex", gap: "var(--space-2)", justifyContent: "flex-end", marginTop: "var(--space-2)", flexWrap: "wrap" }}>
                                      <Button
                                        type="button"
                                        variant="secondary"
                                        onClick={() => setPrintingPo(po)}
                                        style={{ minHeight: "32px", padding: "0 var(--space-2)", fontSize: "var(--text-xs)" }}
                                      >
                                        {t("po.printPo")}
                                      </Button>
                                      {po.status === "DRAFT" && (
                                        <Button
                                          type="button"
                                          variant="secondary"
                                          disabled={updatingPoId === po.id}
                                          onClick={() => handleUpdatePoStatus(po.id, "ORDERED")}
                                          style={{ minHeight: "32px", padding: "0 var(--space-2)", fontSize: "var(--text-xs)" }}
                                        >
                                          {t("po.markOrdered")}
                                        </Button>
                                      )}
                                      {(po.status === "DRAFT" || po.status === "ORDERED") && (
                                        <>
                                          <Button
                                            type="button"
                                            variant="secondary"
                                            disabled={updatingPoId === po.id}
                                            onClick={() => handleUpdatePoStatus(po.id, "CANCELLED")}
                                            style={{ minHeight: "32px", padding: "0 var(--space-2)", fontSize: "var(--text-xs)" }}
                                          >
                                            {t("po.cancelPo")}
                                          </Button>
                                          <Button
                                            type="button"
                                            variant="primary"
                                            disabled={updatingPoId === po.id}
                                            onClick={() => handleOpenReceivePo(po)}
                                            style={{ minHeight: "32px", padding: "0 var(--space-3)", fontSize: "var(--text-xs)" }}
                                          >
                                            {t("po.receiveAsInvoice")}
                                          </Button>
                                        </>
                                      )}
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <div
                      style={{
                        display: "flex",
                        gap: "var(--space-2)",
                        marginTop: "var(--space-2)",
                        paddingTop: "var(--space-3)",
                        borderTop: "var(--border-thin) solid var(--rule)",
                        flexWrap: "wrap",
                      }}
                    >
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={handleOpenNewInvoice}
                        style={{ flex: 1, minHeight: "44px" }}
                      >
                        {t("sup.newInvoice")}
                      </Button>
                      <Button
                        type="button"
                        variant="primary"
                        onClick={handleOpenRecordPayment}
                        disabled={selectedSupplierDetail.due <= 0}
                        title={selectedSupplierDetail.due <= 0 ? t("sup.nothingDueTitle") : undefined}
                        style={{ flex: 1, minHeight: "44px" }}
                      >
                        {t("sup.recordPayment")}
                      </Button>
                    </div>
                  </div>
                )}
              </Panel>
            )}
          </div>
        </div>

        {paymentDialogOpen && selectedSupplierDetail && (
          <div
            style={{
              position: "fixed",
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              background: "rgba(59, 42, 26, 0.45)",
              display: "flex",
              justifyContent: "center",
              alignItems: "center",
              zIndex: 100,
            }}
          >
            <div
              style={{
                background: "var(--paper-hi)",
                border: "var(--border-thick) solid var(--ink)",
                padding: "var(--space-6)",
                width: "380px",
                maxWidth: "90%",
                boxShadow: "var(--shadow-frame)",
              }}
            >
              <h2
                style={{
                  fontFamily: "var(--font-display)",
                  margin: "0 0 var(--space-2) 0",
                  fontSize: "var(--text-xl)",
                }}
              >
                {t("sup.recordPayment")}
              </h2>
              <div
                style={{
                  fontSize: "var(--text-sm)",
                  color: "var(--ink-soft)",
                  marginBottom: "var(--space-3)",
                }}
              >
                {t("sup.balanceDueLabel")} {formatCard(selectedSupplierDetail.due)}
              </div>

              <form onSubmit={handleConfirmPayment}>
                <Field label={t("sup.amountToPay")} error={paymentError ?? undefined}>
                  <TextInput
                    mono
                    value={paymentAmountRupees}
                    onChange={(e) => {
                      setPaymentAmountRupees(e.target.value);
                      setPaymentError(null);
                    }}
                    placeholder="0.00"
                    autoFocus
                  />
                </Field>

                <div style={{ marginTop: "var(--space-2)" }}>
                  <button
                    type="button"
                    onClick={handlePayFullBalance}
                    style={{
                      background: "none",
                      border: "none",
                      color: "var(--red)",
                      textDecoration: "underline",
                      fontSize: "var(--text-xs)",
                      cursor: "pointer",
                      padding: 0,
                      fontWeight: 600,
                    }}
                  >
                    {t("sup.payFullBalance")}
                  </button>
                </div>

                <div
                  style={{
                    display: "flex",
                    gap: "var(--space-2)",
                    marginTop: "var(--space-5)",
                  }}
                >
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={savingPayment}
                    onClick={() => setPaymentDialogOpen(false)}
                    style={{ flex: 1 }}
                  >
                    {t("common.cancel")}
                  </Button>
                  <Button type="submit" variant="primary" disabled={savingPayment} style={{ flex: 2 }}>
                    {savingPayment ? t("inv.saving") : t("sup.recordPayment")}
                  </Button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Quick-create product modal from New invoice */}
        {quickProdOpen && selectedSupplierDetail && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="quick-product-title"
            style={{
              position: "fixed",
              inset: 0,
              background: "rgba(59, 42, 26, 0.45)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              zIndex: 1000,
            }}
          >
            <form
              onSubmit={handleSaveQuickProduct}
              style={{
                background: "var(--paper-hi)",
                border: "var(--border-thick) solid var(--ink)",
                padding: "var(--space-6)",
                width: "440px",
                maxWidth: "94vw",
                display: "flex",
                flexDirection: "column",
                gap: "var(--space-3)",
              }}
            >
              <h3 id="quick-product-title" style={{ margin: 0, fontSize: "var(--text-lg)" }}>
                {t("sup.createProductTitle")}
              </h3>
              <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                {t("sup.quickProdIntro", { name: selectedSupplierDetail.name })}
              </div>
              {quickProdError && (
                <div
                  role="alert"
                  style={{
                    padding: "var(--space-2)",
                    border: "var(--border-thin) solid var(--red)",
                    color: "var(--red)",
                    fontSize: "var(--text-sm)",
                  }}
                >
                  {quickProdError}
                </div>
              )}
              <Field label={t("sup.quickProdName")}>
                <TextInput
                  autoFocus
                  value={quickProdName}
                  onChange={(e) => setQuickProdName(e.target.value)}
                  placeholder={t("inv.placeholderName")}
                />
              </Field>
              <div style={{ display: "flex", gap: "var(--space-2)" }}>
                <div style={{ flex: 1 }}>
                  <Field label={t("inv.fieldCode")}>
                    <TextInput
                      mono
                      value={quickProdCode}
                      onChange={(e) => setQuickProdCode(e.target.value)}
                      placeholder={t("inv.placeholderCode")}
                    />
                  </Field>
                </div>
                <div style={{ flex: 1 }}>
                  <Field label={t("inv.fieldUnit")}>
                    <TextInput
                      value={quickProdUnit}
                      onChange={(e) => setQuickProdUnit(e.target.value)}
                      placeholder={t("common.pcs")}
                    />
                  </Field>
                </div>
              </div>
              <div style={{ display: "flex", gap: "var(--space-2)" }}>
                <div style={{ flex: 2 }}>
                  <Field label={t("common.category")}>
                    <TextInput
                      list="supplier-quick-categories"
                      value={quickProdCategory}
                      onChange={(e) => setQuickProdCategory(e.target.value)}
                      placeholder={t("inv.placeholderCategory")}
                    />
                    <datalist id="supplier-quick-categories">
                      {categories.map((cat) => (
                        <option key={cat} value={cat} />
                      ))}
                    </datalist>
                  </Field>
                </div>
                <div style={{ flex: 1 }}>
                  <Field label={t("inv.fieldReorder")}>
                    <TextInput
                      mono
                      type="number"
                      min="0"
                      step="1"
                      value={quickProdReorder}
                      onChange={(e) => setQuickProdReorder(e.target.value)}
                    />
                  </Field>
                </div>
              </div>
              <div style={{ display: "flex", gap: "var(--space-2)" }}>
                <div style={{ flex: 1 }}>
                  <Field label={t("inv.fieldCost")}>
                    <TextInput
                      mono
                      value={quickProdCostRupees}
                      onChange={(e) => setQuickProdCostRupees(e.target.value)}
                      placeholder="0.00"
                    />
                  </Field>
                </div>
                <div style={{ flex: 1 }}>
                  <Field label={t("sup.quickProdSellingPrice")}>
                    <TextInput
                      mono
                      value={quickProdPriceRupees}
                      onChange={(e) => setQuickProdPriceRupees(e.target.value)}
                      placeholder="0.00"
                    />
                  </Field>
                </div>
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: "var(--space-2)", marginTop: "var(--space-2)" }}>
                <Button type="button" variant="secondary" onClick={() => setQuickProdOpen(false)}>
                  {t("common.cancel")}
                </Button>
                <Button type="submit" variant="primary" disabled={quickProdSaving}>
                  {quickProdSaving ? t("sup.quickProdCreating") : t("sup.quickProdSubmit")}
                </Button>
              </div>
            </form>
          </div>
        )}

        {/* Printable Purchase Invoice Modal */}
        {printingInvoice && selectedSupplierDetail && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="purchase-invoice-print-title"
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
            onClick={() => setPrintingInvoice(null)}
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
              <div className="no-print" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderBottom: "var(--border-thin) solid var(--ink)", paddingBottom: "var(--space-3)" }}>
                <h3 id="purchase-invoice-print-title" style={{ margin: 0, fontFamily: "var(--font-display)", fontSize: "var(--text-xl)" }}>
                  {t("sup.purchasePreviewTitle")}
                </h3>
                <div style={{ display: "flex", gap: "var(--space-2)" }}>
                  <Button type="button" variant="secondary" onClick={() => setPrintingInvoice(null)}>
                    {t("common.close")}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={async () => {
                      try {
                        const res = await saveElementAsPdf({
                          bodyClass: "printing-supplier-invoice",
                          documentTitle: `Purchase-${printingInvoice.invoiceNo}`,
                          defaultFilename: `Purchase-${printingInvoice.invoiceNo}.pdf`,
                          pageSize: "A4",
                        });
                        if (!res.canceled && res.filePath) {
                          success(t("pdf.savedToast", { path: res.filePath }));
                        }
                      } catch (err) {
                        toastError(err instanceof Error ? err.message : t("pdf.exportFailed"));
                      }
                    }}
                  >
                    {t("pdf.saveBtn")}
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    onClick={() => {
                      const prevTitle = document.title;
                      document.title = `Purchase-${printingInvoice.invoiceNo}`;
                      document.body.classList.add("printing-supplier-invoice");
                      let cleaned = false;
                      const cleanup = () => {
                        if (cleaned) return;
                        cleaned = true;
                        document.body.classList.remove("printing-supplier-invoice");
                        document.title = prevTitle;
                        window.removeEventListener("afterprint", cleanup);
                      };
                      window.addEventListener("afterprint", cleanup);
                      window.print();
                      setTimeout(cleanup, 400);
                    }}
                  >
                    {t("sup.printSavePdf")}
                  </Button>
                </div>
              </div>

              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "var(--space-4)", borderBottom: "var(--border-thin) solid var(--ink)", paddingBottom: "var(--space-3)" }}>
                <div>
                  <div style={{ fontFamily: "var(--font-display)", fontSize: "var(--text-2xl)", fontWeight: 700 }}>
                    {shopSettings?.shopName || "StockBill"}
                  </div>
                  {shopSettings?.address && <div style={{ fontSize: "var(--text-xs)" }}>{shopSettings.address}</div>}
                  {shopSettings?.phone && (
                    <div style={{ fontSize: "var(--text-xs)", fontFamily: "var(--font-mono)" }}>
                      {t("receipt.telPrefix")} {shopSettings.phone}
                    </div>
                  )}
                  {shopSettings?.panVatNo && (
                    <div style={{ fontSize: "var(--text-xs)", fontFamily: "var(--font-mono)" }}>
                      {t("receipt.panVatShort", {
                        taxIdLabel: shopSettings.taxIdLabel?.trim() || getTaxIdLabel(),
                      })}{" "}
                      {shopSettings.panVatNo}
                    </div>
                  )}
                </div>
                <div style={{ textAlign: "right" }}>
                  <div style={{ fontWeight: 700, fontSize: "var(--text-lg)", letterSpacing: "0.06em" }}>
                    {t("sup.purchaseInvoiceBanner")}
                  </div>
                  <div style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-sm)" }}>
                    #{printingInvoice.invoiceNo}
                  </div>
                  <div style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                    {t("common.date")}: {printingInvoice.invoiceDate} · {printingInvoice.status === "PAID" ? t("stamp.paid") : t("stamp.due")}
                  </div>
                </div>
              </div>

              <div style={{ fontSize: "var(--text-sm)", padding: "var(--space-2) var(--space-3)", border: "var(--border-thin) solid var(--rule)", background: "var(--paper)" }}>
                <strong>{t("sup.supplierLabel")}</strong> {selectedSupplierDetail.name}
                {selectedSupplierDetail.contactName ? ` · ${t("sup.attnPrefix")} ${selectedSupplierDetail.contactName}` : ""}
                {selectedSupplierDetail.phone ? ` · ${selectedSupplierDetail.phone}` : ""}
                {selectedSupplierDetail.address ? ` · ${selectedSupplierDetail.address}` : ""}
              </div>

              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "var(--text-sm)" }}>
                <thead>
                  <tr style={{ borderBottom: "var(--border-thin) solid var(--ink)", textAlign: "left", fontSize: "var(--text-xs)", textTransform: "uppercase" }}>
                    <th style={{ padding: "6px 0" }}>{t("sup.colItem")}</th>
                    <th>{t("sup.colBatchExpiry")}</th>
                    <th style={{ textAlign: "right" }}>{t("sup.colQty")}</th>
                    <th style={{ textAlign: "right" }}>{t("sup.colUnitCost")}</th>
                    <th style={{ textAlign: "right" }}>{t("sup.colAmount")}</th>
                  </tr>
                </thead>
                <tbody>
                  {printingInvoice.items.map((it, idx) => (
                    <tr key={idx} style={{ borderBottom: "var(--border-thin) solid var(--rule)" }}>
                      <td style={{ padding: "6px 0" }}>{it.productName}</td>
                      <td style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-xs)" }}>
                        {it.batchNo || it.expiryDate
                          ? `${it.batchNo ?? ""}${it.batchNo && it.expiryDate ? " / " : ""}${it.expiryDate ?? ""}`
                          : "—"}
                      </td>
                      <td style={{ textAlign: "right", fontFamily: "var(--font-mono)" }}>
                        {it.quantity} {it.unit ?? "pcs"}
                      </td>
                      <td style={{ textAlign: "right", fontFamily: "var(--font-mono)" }}>
                        {formatTable(it.unitCost)}
                      </td>
                      <td style={{ textAlign: "right", fontFamily: "var(--font-mono)", fontWeight: 600 }}>
                        {formatTable(lineAmount(it.quantity, it.unitCost))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="print-avoid-break" style={{ display: "flex", justifyContent: "flex-end" }}>
                <div style={{ minWidth: "240px", fontFamily: "var(--font-mono)", fontSize: "var(--text-sm)", display: "flex", flexDirection: "column", gap: "4px" }}>
                  <div style={{ display: "flex", justifyContent: "space-between" }}>
                    <span>{t("sup.totalColon")}</span>
                    <strong>{formatCard(printingInvoice.total)}</strong>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between" }}>
                    <span>{t("sup.paidColon")}</span>
                    <span>{formatCard(printingInvoice.paidAmount)}</span>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", borderTop: "var(--border-thin) solid var(--ink)", paddingTop: "4px" }}>
                    <span>{t("sup.balanceDueLabel")}</span>
                    <strong>{formatCard(Math.max(0, printingInvoice.total - printingInvoice.paidAmount))}</strong>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Assign supplied items modal (multi-item supplier assignment) */}
        {assignItemsOpen && selectedSupplierDetail && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="assign-supplied-items-title"
            style={{
              position: "fixed",
              inset: 0,
              background: "rgba(59, 42, 26, 0.45)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              zIndex: 1000,
            }}
          >
            <form
              onSubmit={handleSaveAssignedItems}
              style={{
                background: "var(--paper-hi)",
                border: "var(--border-thick) solid var(--ink)",
                boxShadow: "var(--shadow-frame)",
                padding: "var(--space-6)",
                width: "520px",
                maxWidth: "94vw",
                maxHeight: "88vh",
                display: "flex",
                flexDirection: "column",
                gap: "var(--space-3)",
              }}
            >
              <h3 id="assign-supplied-items-title" style={{ margin: 0, fontSize: "var(--text-lg)" }}>
                {t("sup.assignModalTitle", { name: selectedSupplierDetail.name })}
              </h3>
              <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                {t("sup.assignHint", { name: selectedSupplierDetail.name })}
              </div>

              {assignError && (
                <div
                  role="alert"
                  style={{
                    padding: "var(--space-2) var(--space-3)",
                    border: "var(--border-thin) solid var(--red)",
                    color: "var(--red)",
                    fontSize: "var(--text-xs)",
                  }}
                >
                  {assignError}
                </div>
              )}

              <TextInput
                aria-label={t("sup.assignFilterAria")}
                placeholder={t("sup.assignFilterPlaceholder")}
                value={assignSearch}
                onChange={(e) => setAssignSearch(e.target.value)}
                autoFocus
              />

              <div
                style={{
                  border: "var(--border-thin) solid var(--rule)",
                  background: "var(--paper)",
                  maxHeight: "320px",
                  overflowY: "auto",
                  display: "flex",
                  flexDirection: "column",
                }}
              >
                {productOptions.length === 0 ? (
                  <div style={{ padding: "var(--space-4)", fontSize: "var(--text-xs)", color: "var(--ink-soft)", textAlign: "center" }}>
                    {t("sup.assignEmpty")}
                  </div>
                ) : (
                  productOptions
                    .filter((p) => {
                      const q = assignSearch.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        p.name.toLowerCase().includes(q) ||
                        (p.code ?? "").toLowerCase().includes(q)
                      );
                    })
                    .map((p) => {
                      const checked = assignSelectedIds.includes(p.id);
                      return (
                        <label
                          key={p.id}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: "var(--space-2)",
                            padding: "var(--space-2) var(--space-3)",
                            minHeight: "36px",
                            borderBottom: "var(--border-thin) solid var(--rule)",
                            cursor: "pointer",
                            background: checked ? "var(--paper-hi)" : "transparent",
                            fontSize: "var(--text-sm)",
                          }}
                        >
                          <span style={{ display: "inline-flex", alignItems: "center", gap: "var(--space-2)" }}>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => handleToggleAssignProduct(p.id)}
                              style={{ width: "16px", height: "16px", accentColor: "var(--red)" }}
                            />
                            <span style={{ fontWeight: checked ? 600 : 400 }}>{p.name}</span>
                            {p.code && (
                              <span style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                                [{p.code}]
                              </span>
                            )}
                          </span>
                          <span style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                            {t("sup.costShort")} {formatTable(p.cost)}
                          </span>
                        </label>
                      );
                    })
                )}
              </div>

              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginTop: "var(--space-1)",
                }}
              >
                <span style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                  {t("sup.assignSelectedCount", { count: assignSelectedIds.length })}
                </span>
                <div style={{ display: "flex", gap: "var(--space-2)" }}>
                  <Button type="button" variant="secondary" onClick={() => setAssignItemsOpen(false)}>
                    {t("common.cancel")}
                  </Button>
                  <Button type="submit" variant="primary" disabled={assignSaving}>
                    {assignSaving ? t("inv.saving") : t("sup.saveAssigned")}
                  </Button>
                </div>
              </div>
            </form>
          </div>
        )}

        {/* Receive Purchase Order as Supplier Invoice Modal */}
        {receivePoTarget && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="receive-po-title"
            style={{
              position: "fixed",
              inset: 0,
              background: "rgba(59, 42, 26, 0.45)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              zIndex: 1000,
            }}
          >
            <form
              onSubmit={handleConfirmReceivePo}
              style={{
                background: "var(--paper-hi)",
                border: "var(--border-thick) solid var(--ink)",
                boxShadow: "var(--shadow-frame)",
                padding: "var(--space-6)",
                width: "420px",
                maxWidth: "94vw",
                display: "flex",
                flexDirection: "column",
                gap: "var(--space-3)",
              }}
            >
              <h3 id="receive-po-title" style={{ margin: 0, fontFamily: "var(--font-display)" }}>
                {t("po.receiveDialogTitle", { poNo: receivePoTarget.poNo })}
              </h3>
              <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                {t("po.receiveDialogDesc")}
              </div>
              {receiveError && (
                <div
                  role="alert"
                  style={{
                    padding: "var(--space-2)",
                    border: "var(--border-thin) solid var(--red)",
                    color: "var(--red)",
                    fontSize: "var(--text-xs)",
                  }}
                >
                  {receiveError}
                </div>
              )}
              <Field label={t("sup.invoiceNumber")}>
                <TextInput
                  mono
                  value={receiveInvNo}
                  onChange={(e) => setReceiveInvNo(e.target.value)}
                  autoFocus
                />
              </Field>
              <Field label={t("sup.invoiceDate")}>
                <TextInput
                  mono
                  type="date"
                  value={receiveInvDate}
                  onChange={(e) => setReceiveInvDate(e.target.value)}
                />
              </Field>
              <Field label={t("sup.paidNow")}>
                <TextInput
                  mono
                  value={receivePaidRupees}
                  onChange={(e) => setReceivePaidRupees(e.target.value)}
                  placeholder="0.00"
                />
              </Field>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: "var(--space-2)", marginTop: "var(--space-2)" }}>
                <Button type="button" variant="secondary" onClick={() => setReceivePoTarget(null)}>
                  {t("common.cancel")}
                </Button>
                <Button type="submit" variant="primary" disabled={receiveSaving}>
                  {receiveSaving ? t("inv.saving") : t("po.confirmReceive")}
                </Button>
              </div>
            </form>
          </div>
        )}

        {/* Grouped Low-Stock Reorder Modal */}
        {reorderOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="reorder-modal-title"
            style={{
              position: "fixed",
              inset: 0,
              background: "rgba(59, 42, 26, 0.45)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: "var(--space-4)",
              zIndex: 1000,
            }}
            onClick={() => setReorderOpen(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                background: "var(--paper-hi)",
                border: "var(--border-thick) solid var(--ink)",
                boxShadow: "var(--shadow-frame)",
                padding: "var(--space-6)",
                width: "720px",
                maxWidth: "96vw",
                maxHeight: "88vh",
                overflowY: "auto",
                display: "flex",
                flexDirection: "column",
                gap: "var(--space-4)",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "var(--space-3)" }}>
                <div>
                  <h3 id="reorder-modal-title" style={{ margin: 0, fontFamily: "var(--font-display)", fontSize: "var(--text-xl)" }}>
                    {t("po.reorderModalTitle")}
                  </h3>
                  <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)", marginTop: "4px" }}>
                    {t("po.reorderModalDesc")}
                  </div>
                </div>
                <Button type="button" variant="secondary" onClick={() => setReorderOpen(false)}>
                  {t("common.close")}
                </Button>
              </div>

              {reorderLoading ? (
                <Loading />
              ) : reorderGroups.length === 0 ? (
                <div style={{ padding: "var(--space-5)", textAlign: "center", border: "var(--border-thin) dashed var(--rule)", color: "var(--ink-soft)" }}>
                  {t("po.reorderEmpty")}
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
                  {reorderGroups.map((group) => (
                    <div
                      key={group.supplierId}
                      style={{
                        border: "var(--border-thin) solid var(--ink)",
                        background: "var(--paper)",
                        padding: "var(--space-3)",
                        display: "flex",
                        flexDirection: "column",
                        gap: "var(--space-2)",
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "var(--space-2)" }}>
                        <div>
                          <strong style={{ fontSize: "var(--text-base)" }}>{group.supplierName}</strong>
                          {group.supplierPhone && (
                            <span style={{ marginLeft: "var(--space-2)", fontFamily: "var(--font-mono)", fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                              {group.supplierPhone}
                            </span>
                          )}
                        </div>
                        <div style={{ display: "flex", gap: "var(--space-2)" }}>
                          <Button
                            type="button"
                            variant="secondary"
                            disabled={reorderCreatingSuppId === group.supplierId}
                            onClick={() => handleCreatePoFromReorder(group, "DRAFT")}
                            style={{ minHeight: "32px", fontSize: "var(--text-xs)" }}
                          >
                            {t("po.reorderCreateDraft")}
                          </Button>
                          <Button
                            type="button"
                            variant="primary"
                            disabled={reorderCreatingSuppId === group.supplierId}
                            onClick={() => handleCreatePoFromReorder(group, "ORDERED")}
                            style={{ minHeight: "32px", fontSize: "var(--text-xs)" }}
                          >
                            {t("po.reorderCreateOrdered")}
                          </Button>
                        </div>
                      </div>
                      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "var(--text-xs)" }}>
                        <thead>
                          <tr style={{ borderBottom: "var(--border-thin) solid var(--rule)", textAlign: "left", color: "var(--ink-soft)" }}>
                            <th style={{ padding: "4px 0" }}>{t("sup.colItem")}</th>
                            <th>{t("inv.colStatus")}</th>
                            <th style={{ textAlign: "right", width: "100px" }}>{t("sup.colQty")}</th>
                            <th style={{ textAlign: "right" }}>{t("sup.colUnitCost")}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {group.items.map((it) => (
                            <tr key={it.productId} style={{ borderBottom: "var(--border-thin) solid var(--rule)" }}>
                              <td style={{ padding: "4px 0" }}>{it.productName}</td>
                              <td style={{ fontFamily: "var(--font-mono)", color: it.onHand <= 0 ? "var(--red)" : "var(--ink-soft)" }}>
                                {t("po.reorderOnHand", { qty: it.onHand, level: it.reorderLevel })}
                              </td>
                              <td style={{ textAlign: "right" }}>
                                <TextInput
                                  mono
                                  type="number"
                                  min="0.001"
                                  step="any"
                                  aria-label={`${it.productName} order quantity`}
                                  value={reorderQtyMap[it.productId] ?? String(it.suggestedQty)}
                                  onChange={(e) =>
                                    setReorderQtyMap((prev) => ({
                                      ...prev,
                                      [it.productId]: e.target.value,
                                    }))
                                  }
                                  style={{ width: "84px", minHeight: "30px", textAlign: "right" }}
                                />
                              </td>
                              <td style={{ textAlign: "right", fontFamily: "var(--font-mono)" }}>
                                {formatTable(it.unitCost)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Printable Purchase Order Modal */}
        {printingPo && selectedSupplierDetail && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="po-print-title"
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
            onClick={() => setPrintingPo(null)}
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
              <div className="no-print" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderBottom: "var(--border-thin) solid var(--ink)", paddingBottom: "var(--space-3)" }}>
                <h3 id="po-print-title" style={{ margin: 0, fontFamily: "var(--font-display)", fontSize: "var(--text-xl)" }}>
                  {t("po.printTitle")}
                </h3>
                <div style={{ display: "flex", gap: "var(--space-2)" }}>
                  <Button type="button" variant="secondary" onClick={() => setPrintingPo(null)}>
                    {t("common.close")}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={async () => {
                      try {
                        const res = await saveElementAsPdf({
                          bodyClass: "printing-purchase-order",
                          documentTitle: `PO-${printingPo.poNo}`,
                          defaultFilename: `PO-${printingPo.poNo}.pdf`,
                          pageSize: "A4",
                        });
                        if (!res.canceled && res.filePath) {
                          success(t("pdf.savedToast", { path: res.filePath }));
                        }
                      } catch (err) {
                        toastError(err instanceof Error ? err.message : t("pdf.exportFailed"));
                      }
                    }}
                  >
                    {t("pdf.saveBtn")}
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    onClick={() => {
                      const prevTitle = document.title;
                      document.title = `PO-${printingPo.poNo}`;
                      document.body.classList.add("printing-purchase-order");
                      let cleaned = false;
                      const cleanup = () => {
                        if (cleaned) return;
                        cleaned = true;
                        document.body.classList.remove("printing-purchase-order");
                        document.title = prevTitle;
                        window.removeEventListener("afterprint", cleanup);
                      };
                      window.addEventListener("afterprint", cleanup);
                      window.print();
                      setTimeout(cleanup, 400);
                    }}
                  >
                    {t("sup.printSavePdf")}
                  </Button>
                </div>
              </div>

              <div style={{ display: "flex", justifyContent: "space-between", borderBottom: "var(--border-thin) solid var(--ink)", paddingBottom: "var(--space-3)" }}>
                <div>
                  <div style={{ fontFamily: "var(--font-display)", fontSize: "var(--text-2xl)", fontWeight: 700 }}>
                    {shopSettings?.shopName || "StockBill"}
                  </div>
                  {shopSettings?.address && <div style={{ fontSize: "var(--text-xs)" }}>{shopSettings.address}</div>}
                  {shopSettings?.phone && (
                    <div style={{ fontSize: "var(--text-xs)", fontFamily: "var(--font-mono)" }}>
                      {t("receipt.telPrefix")} {shopSettings.phone}
                    </div>
                  )}
                  {shopSettings?.panVatNo && (
                    <div style={{ fontSize: "var(--text-xs)", fontFamily: "var(--font-mono)" }}>
                      {t("receipt.panVatShort", {
                        taxIdLabel: shopSettings.taxIdLabel?.trim() || getTaxIdLabel(),
                      })}{" "}
                      {shopSettings.panVatNo}
                    </div>
                  )}
                </div>
                <div style={{ textAlign: "right" }}>
                  <div style={{ fontWeight: 700, fontSize: "var(--text-lg)", letterSpacing: "0.06em" }}>
                    {t("po.printBanner")}
                  </div>
                  <div style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-sm)" }}>#{printingPo.poNo}</div>
                  <div style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                    {t("common.date")}: {printingPo.orderDate} · {printingPo.status}
                  </div>
                </div>
              </div>

              <div style={{ fontSize: "var(--text-sm)", padding: "var(--space-2) var(--space-3)", border: "var(--border-thin) solid var(--rule)", background: "var(--paper)" }}>
                <strong>{t("sup.supplierLabel")}</strong> {selectedSupplierDetail.name}
                {selectedSupplierDetail.phone ? ` · ${selectedSupplierDetail.phone}` : ""}
                {selectedSupplierDetail.address ? ` · ${selectedSupplierDetail.address}` : ""}
              </div>

              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "var(--text-sm)" }}>
                <thead>
                  <tr style={{ borderBottom: "var(--border-thin) solid var(--ink)", textAlign: "left", fontSize: "var(--text-xs)", textTransform: "uppercase" }}>
                    <th style={{ padding: "6px 0" }}>{t("sup.colItem")}</th>
                    <th style={{ textAlign: "right" }}>{t("sup.colQty")}</th>
                    <th style={{ textAlign: "right" }}>{t("sup.colUnitCost")}</th>
                    <th style={{ textAlign: "right" }}>{t("sup.colAmount")}</th>
                  </tr>
                </thead>
                <tbody>
                  {printingPo.items.map((it, idx) => (
                    <tr key={idx} style={{ borderBottom: "var(--border-thin) solid var(--rule)" }}>
                      <td style={{ padding: "6px 0" }}>{it.productName}</td>
                      <td style={{ textAlign: "right", fontFamily: "var(--font-mono)" }}>{formatQty(it.quantity)} {it.unit}</td>
                      <td style={{ textAlign: "right", fontFamily: "var(--font-mono)" }}>{formatTable(it.unitCost)}</td>
                      <td style={{ textAlign: "right", fontFamily: "var(--font-mono)", fontWeight: 600 }}>
                        {formatTable(lineAmount(it.quantity, it.unitCost))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="print-avoid-break" style={{ display: "flex", justifyContent: "flex-end", fontFamily: "var(--font-mono)", fontSize: "var(--text-base)", fontWeight: 700 }}>
                {t("po.estimatedTotal")}: {formatCard(printingPo.total)}
              </div>
            </div>
          </div>
        )}

        {/* Printable / PDF Supplier Ledger & FIFO Account Statement Modal */}
        {statementOpen && selectedSupplierDetail && supplierFifoLedger && (() => {
          const period = sliceSupplierStatementPeriod(
            supplierFifoLedger.entries,
            statementFrom,
            statementTo,
          );
          return (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="supplier-statement-title"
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
              onClick={() => {
                if (!savingStatementPdf) setStatementOpen(false);
              }}
            >
              <div
                className="print-sheet"
                onClick={(e) => e.stopPropagation()}
                style={{
                  width: "820px",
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
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "flex-start",
                    gap: "var(--space-4)",
                    borderBottom: "var(--border-thick) solid var(--ink)",
                    paddingBottom: "var(--space-3)",
                  }}
                >
                  <div>
                    <div
                      style={{
                        fontFamily: "var(--font-display)",
                        fontSize: "var(--text-lg)",
                        fontWeight: 700,
                      }}
                    >
                      {shopSettings?.shopName || "StockBill"}
                    </div>
                    {(shopSettings?.address || shopSettings?.phone || shopSettings?.panVatNo) && (
                      <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                        {shopSettings.address ?? ""}
                        {shopSettings.address && shopSettings.phone ? " · " : ""}
                        {shopSettings.phone ? `${t("receipt.telPrefix")} ${shopSettings.phone}` : ""}
                        {shopSettings.panVatNo
                          ? ` · ${t("receipt.panVatShort", {
                              taxIdLabel: shopSettings.taxIdLabel?.trim() || getTaxIdLabel(),
                            })} ${shopSettings.panVatNo}`
                          : ""}
                      </div>
                    )}
                    <h3
                      id="supplier-statement-title"
                      style={{
                        margin: "var(--space-2) 0 0 0",
                        fontFamily: "var(--font-display)",
                        fontSize: "var(--text-xl)",
                      }}
                    >
                      {t("sup.statementTitle")}
                    </h3>
                    <div style={{ fontSize: "var(--text-sm)", fontWeight: 600 }}>
                      {selectedSupplierDetail.name}
                    </div>
                    <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                      {selectedSupplierDetail.contactName
                        ? `${t("sup.attnPrefix")} ${selectedSupplierDetail.contactName}`
                        : ""}
                      {selectedSupplierDetail.phone
                        ? `${selectedSupplierDetail.contactName ? " · " : ""}${t("cus.stmtTel")} ${selectedSupplierDetail.phone}`
                        : ""}
                      {selectedSupplierDetail.address
                        ? ` · ${selectedSupplierDetail.address}`
                        : ""}
                    </div>
                  </div>
                  <div
                    style={{
                      textAlign: "right",
                      fontSize: "var(--text-xs)",
                      fontFamily: "var(--font-mono)",
                      whiteSpace: "nowrap",
                    }}
                  >
                    <div>
                      {statementFrom} — {statementTo}
                    </div>
                    <div style={{ marginTop: "4px" }}>
                      {t("sup.balanceDueLabel")}{" "}
                      <strong style={{ color: selectedSupplierDetail.due > 0 ? "var(--red)" : "var(--ink)" }}>
                        {formatCard(selectedSupplierDetail.due)}
                      </strong>
                    </div>
                  </div>
                </div>

                <div
                  className="no-print"
                  style={{ display: "flex", gap: "var(--space-3)", alignItems: "flex-end", flexWrap: "wrap" }}
                >
                  <label style={{ display: "flex", flexDirection: "column", gap: "4px", fontSize: "var(--text-xs)" }}>
                    <span>{t("rep.from")}</span>
                    <TextInput
                      type="date"
                      value={statementFrom}
                      onChange={(e) => setStatementFrom(e.target.value)}
                    />
                  </label>
                  <label style={{ display: "flex", flexDirection: "column", gap: "4px", fontSize: "var(--text-xs)" }}>
                    <span>{t("rep.to")}</span>
                    <TextInput
                      type="date"
                      value={statementTo}
                      onChange={(e) => setStatementTo(e.target.value)}
                    />
                  </label>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => {
                      setStatementFrom(supplierAllDatesRange.from);
                      setStatementTo(supplierAllDatesRange.to);
                    }}
                  >
                    {t("sup.stmtAllDates")}
                  </Button>
                  <div style={{ marginLeft: "auto", display: "flex", gap: "var(--space-2)", flexWrap: "wrap" }}>
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={savingStatementPdf}
                      onClick={() => setStatementOpen(false)}
                    >
                      {t("common.close")}
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={savingStatementPdf}
                      onClick={() => void handleSaveStatementPdf()}
                    >
                      {savingStatementPdf ? t("pdf.saving") : t("pdf.saveBtn")}
                    </Button>
                    <Button type="button" variant="primary" onClick={handlePrintStatement}>
                      {t("sup.printSavePdf")}
                    </Button>
                  </div>
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
                    gap: "var(--space-2)",
                  }}
                >
                  <div style={{ border: "var(--border-thin) solid var(--rule)", padding: "var(--space-2)", background: "var(--paper)" }}>
                    <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)", textTransform: "uppercase" }}>
                      {t("sup.stmtOpeningBalance")}
                    </div>
                    <div style={{ fontFamily: "var(--font-mono)", fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                      {formatCard(period.openingBalance)}
                    </div>
                  </div>
                  <div style={{ border: "var(--border-thin) solid var(--rule)", padding: "var(--space-2)", background: "var(--paper)" }}>
                    <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)", textTransform: "uppercase" }}>
                      {t("sup.stmtPeriodBilled")}
                    </div>
                    <div style={{ fontFamily: "var(--font-mono)", fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                      {formatCard(period.periodDebits)}
                    </div>
                  </div>
                  <div style={{ border: "var(--border-thin) solid var(--rule)", padding: "var(--space-2)", background: "var(--paper)" }}>
                    <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)", textTransform: "uppercase" }}>
                      {t("sup.stmtPeriodPaid")}
                    </div>
                    <div style={{ fontFamily: "var(--font-mono)", fontWeight: 700, fontVariantNumeric: "tabular-nums", color: period.periodCredits > 0 ? "var(--green)" : "var(--ink)" }}>
                      {formatCard(period.periodCredits)}
                    </div>
                  </div>
                  <div style={{ border: "var(--border-thin) solid var(--ink)", padding: "var(--space-2)", background: "var(--paper-hi)" }}>
                    <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)", textTransform: "uppercase" }}>
                      {t("sup.balanceDue")}
                    </div>
                    <div style={{ fontFamily: "var(--font-mono)", fontWeight: 700, fontVariantNumeric: "tabular-nums", color: period.closingBalance > 0 ? "var(--red)" : "var(--ink)" }}>
                      {formatCard(period.closingBalance)}
                    </div>
                  </div>
                </div>

                <table
                  style={{
                    width: "100%",
                    borderCollapse: "collapse",
                    fontSize: "var(--text-xs)",
                    border: "var(--border-thin) solid var(--ink)",
                  }}
                >
                  <thead>
                    <tr style={{ background: "var(--paper)", borderBottom: "var(--border-thin) solid var(--ink)" }}>
                      <th style={{ textAlign: "left", padding: "8px" }}>{t("common.date")}</th>
                      <th style={{ textAlign: "left", padding: "8px" }}>{t("cus.stmtColRef")}</th>
                      <th style={{ textAlign: "left", padding: "8px" }}>{t("cus.stmtColParticulars")}</th>
                      <th style={{ textAlign: "right", padding: "8px" }}>{t("cus.stmtColDebit")}</th>
                      <th style={{ textAlign: "right", padding: "8px" }}>{t("cus.stmtColCredit")}</th>
                      <th style={{ textAlign: "right", padding: "8px" }}>{t("cus.stmtColBalance")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr style={{ borderBottom: "var(--border-thin) solid var(--rule)", fontStyle: "italic" }}>
                      <td style={{ padding: "6px 8px", fontFamily: "var(--font-mono)" }}>{statementFrom}</td>
                      <td style={{ padding: "6px 8px" }}>—</td>
                      <td style={{ padding: "6px 8px" }}>{t("sup.stmtOpeningBalance")}</td>
                      <td style={{ padding: "6px 8px", textAlign: "right" }}>—</td>
                      <td style={{ padding: "6px 8px", textAlign: "right" }}>—</td>
                      <td style={{ padding: "6px 8px", textAlign: "right", fontFamily: "var(--font-mono)", fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                        {formatTable(period.openingBalance)}
                      </td>
                    </tr>
                    {period.rows.length === 0 ? (
                      <tr style={{ borderBottom: "var(--border-thin) solid var(--rule)" }}>
                        <td colSpan={6} style={{ padding: "12px 8px", textAlign: "center", color: "var(--ink-soft)", fontStyle: "italic" }}>
                          {t("sup.stmtNoPeriodEntries")}
                        </td>
                      </tr>
                    ) : (
                      period.rows.map((row) => (
                        <tr key={row.id} style={{ borderBottom: "var(--border-thin) solid var(--rule)", verticalAlign: "top" }}>
                          <td style={{ padding: "6px 8px", fontFamily: "var(--font-mono)", whiteSpace: "nowrap" }}>
                            {row.date}
                          </td>
                          <td style={{ padding: "6px 8px", fontFamily: "var(--font-mono)", fontWeight: 600, whiteSpace: "nowrap" }}>
                            {row.ref}
                          </td>
                          <td style={{ padding: "6px 8px" }}>
                            <div>
                              {row.kind === "INVOICE"
                                ? t("sup.stmtInvoiceParticulars", {
                                    invoiceNo: row.ref,
                                    count: row.itemCount ?? 0,
                                  })
                                : row.kind === "INVOICE_PAYMENT"
                                  ? t("sup.paidAtInvoiceNote", { invoiceNo: row.ref })
                                  : t("sup.stmtPaymentParticulars", { ref: row.ref })}
                            </div>
                            {row.kind === "PAYMENT" && row.allocations && row.allocations.length > 0 && (
                              <div style={{ fontFamily: "var(--font-mono)", color: "var(--ink-soft)", marginTop: "2px" }}>
                                {t("sup.fifoAllocatedPrefix")}{" "}
                                {row.allocations
                                  .map((a) => `${a.invoiceNo} (${formatTable(a.amount)})`)
                                  .join(" · ")}
                              </div>
                            )}
                          </td>
                          <td style={{ padding: "6px 8px", textAlign: "right", fontFamily: "var(--font-mono)", fontVariantNumeric: "tabular-nums" }}>
                            {row.debit > 0 ? formatTable(row.debit) : "—"}
                          </td>
                          <td style={{ padding: "6px 8px", textAlign: "right", fontFamily: "var(--font-mono)", fontVariantNumeric: "tabular-nums", color: row.credit > 0 ? "var(--green)" : undefined }}>
                            {row.credit > 0 ? formatTable(row.credit) : "—"}
                          </td>
                          <td style={{ padding: "6px 8px", textAlign: "right", fontFamily: "var(--font-mono)", fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
                            {formatTable(row.runningBalance)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>

                {supplierFifoLedger.invoiceSummaries.length > 0 && (
                  <div className="print-avoid-break" style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
                    <div
                      style={{
                        fontFamily: "var(--font-display)",
                        fontSize: "var(--text-base)",
                        fontWeight: 600,
                      }}
                    >
                      {t("sup.stmtInvoiceBreakdownTitle")}
                    </div>
                    <table
                      style={{
                        width: "100%",
                        borderCollapse: "collapse",
                        fontSize: "var(--text-xs)",
                        border: "var(--border-thin) solid var(--rule)",
                      }}
                    >
                      <thead>
                        <tr style={{ background: "var(--paper)", borderBottom: "var(--border-thin) solid var(--rule)" }}>
                          <th style={{ textAlign: "left", padding: "6px 8px" }}>{t("sup.stmtColInvoiceNo")}</th>
                          <th style={{ textAlign: "left", padding: "6px 8px" }}>{t("common.date")}</th>
                          <th style={{ textAlign: "right", padding: "6px 8px" }}>{t("sup.stmtColBilled")}</th>
                          <th style={{ textAlign: "right", padding: "6px 8px" }}>{t("sup.stmtColSettled")}</th>
                          <th style={{ textAlign: "right", padding: "6px 8px" }}>{t("sup.stmtColRemaining")}</th>
                          <th style={{ textAlign: "right", padding: "6px 8px" }}>{t("sup.stmtColStatus")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {supplierFifoLedger.invoiceSummaries.map((invSum) => (
                          <tr key={invSum.invoiceId} style={{ borderBottom: "var(--border-thin) solid var(--rule)" }}>
                            <td style={{ padding: "5px 8px", fontFamily: "var(--font-mono)", fontWeight: 600 }}>
                              {invSum.invoiceNo}
                            </td>
                            <td style={{ padding: "5px 8px", fontFamily: "var(--font-mono)" }}>
                              {invSum.invoiceDate}
                            </td>
                            <td style={{ padding: "5px 8px", textAlign: "right", fontFamily: "var(--font-mono)", fontVariantNumeric: "tabular-nums" }}>
                              {formatTable(invSum.total)}
                            </td>
                            <td style={{ padding: "5px 8px", textAlign: "right", fontFamily: "var(--font-mono)", fontVariantNumeric: "tabular-nums", color: invSum.paidAmount > 0 ? "var(--green)" : undefined }}>
                              {formatTable(invSum.paidAmount)}
                            </td>
                            <td style={{ padding: "5px 8px", textAlign: "right", fontFamily: "var(--font-mono)", fontVariantNumeric: "tabular-nums", color: invSum.remainingDue > 0 ? "var(--red)" : undefined, fontWeight: invSum.remainingDue > 0 ? 700 : 400 }}>
                              {formatTable(invSum.remainingDue)}
                            </td>
                            <td style={{ padding: "5px 8px", textAlign: "right", fontFamily: "var(--font-mono)", fontWeight: 700 }}>
                              {invSum.status === "PAID"
                                ? t("stamp.paid")
                                : invSum.status === "PARTIAL"
                                  ? t("sup.partialStamp")
                                  : t("stamp.due")}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <div
                  className="print-avoid-break"
                  style={{
                    display: "flex",
                    justifyContent: "flex-end",
                    fontFamily: "var(--font-mono)",
                    fontWeight: 700,
                    fontSize: "var(--text-base)",
                  }}
                >
                  {t("sup.stmtClosingBalance")} {formatCard(period.closingBalance)}
                </div>
              </div>
            </div>
          );
        })()}

        <ConfirmDialog
          open={deleteConfirmOpen}
          title={t("sup.deleteTitle")}
          message={t("sup.deleteMsg", { name: selectedSupplierDetail?.name ?? "" })}
          confirmLabel={t("common.delete")}
          destructive
          busy={deletingSupplier}
          onConfirm={handleDeleteSupplier}
          onCancel={() => setDeleteConfirmOpen(false)}
        />
      </PageFrame>
    </>
  );
}
