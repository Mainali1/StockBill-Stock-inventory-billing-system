import React, { useEffect, useState, useMemo, useRef, useCallback } from "react";
import { useSearchParams } from "react-router-dom";
import type { UserRole } from "@shared/ipc/auth";
import type {
  InventoryAlertSummaryDto,
  InventoryCsvRowInput,
  ProductDto,
  ProductInput,
  StockAdjustmentDto,
  StockAdjustmentReason,
  StockAlertFilter,
  StockMovementDto,
} from "@shared/ipc/inventory";
import { encodeCode128B, formatFallbackBarcode, parseFallbackBarcodeId } from "@shared/barcode";
import { formatQty, isFractionalUnit, isValidUnitQty, lineAmount, roundQty } from "@shared/units";
import { isNearingReorder, stockAlertLevel } from "../../main/domain/stock";
import { ApiCallError, call } from "../api";
import { DataTable, type Column } from "../components/DataTable";
import { Panel } from "../components/Panel";
import { StatCard } from "../components/StatCard";
import { Stamp, type StampKind } from "../components/Stamp";
import { Button, Chip, Field, TextInput, Select } from "../components/Controls";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Loading } from "../components/EmptyState";
import { useToast } from "../components/Toast";
import { PageHeader } from "../components/PageHeader";
import { PageFrame } from "../components/PageFrame";
import { useSyncRefresh } from "../sync/events";
import { NavBar } from "../components/NavBar";
import { useSession } from "../session";
import { useTranslation } from "../i18n";
import { formatCard, getCurrencySymbol, paisaToRupeesString, rupeesToPaisa, formatTable } from "../money";
import { saveElementAsPdf } from "../printPdf";
import { todayDb } from "../dates";
import { toCsv } from "../../main/domain/reports";

const COMMON_UNITS = [
  "pcs",
  "kg",
  "g",
  "L",
  "ml",
  "box",
  "pack",
  "dozen",
  "bag",
  "bottle",
] as const;

interface SupplierOption {
  id: number;
  name: string;
}

interface ProductFormData {
  id?: number;
  name: string;
  code: string;
  category: string;
  unit: string;
  supplierId: number | null;
  supplierIds: number[];
  costRupees: string;
  priceRupees: string;
  quantity: string;
  reorderLevel: string;
  batchNo: string;
  expiryDate: string;
}

const emptyFormData: ProductFormData = {
  name: "",
  code: "",
  category: "",
  unit: "pcs",
  supplierId: null,
  supplierIds: [],
  costRupees: "",
  priceRupees: "",
  quantity: "0",
  reorderLevel: "0",
  batchNo: "",
  expiryDate: "",
};

function getExpiryState(expiryDate: string | null | undefined, today: string): "EXPIRED" | "EXPIRING_SOON" | null {
  if (!expiryDate) return null;
  if (expiryDate <= today) return "EXPIRED";
  const dt = new Date(`${today}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + 30);
  const cutoff = dt.toISOString().slice(0, 10);
  return expiryDate <= cutoff ? "EXPIRING_SOON" : null;
}

function BarcodeSvg({ value }: { value: string }): React.JSX.Element {
  const encoded = encodeCode128B(value);
  const quietZone = 10;
  let x = quietZone;
  const rects: React.JSX.Element[] = [];
  encoded.modules.forEach((w, idx) => {
    if (idx % 2 === 0) {
      rects.push(<rect key={idx} x={x} y={2} width={w} height={32} fill="#111" />);
    }
    x += w;
  });
  const totalWidth = encoded.totalModules + quietZone * 2;
  return (
    <svg
      viewBox={`0 0 ${totalWidth} 36`}
      shapeRendering="crispEdges"
      style={{ width: "100%", height: "34px", display: "block", background: "#fff" }}
      aria-label={`Code 128 barcode ${encoded.value}`}
    >
      <rect x={0} y={0} width={totalWidth} height={36} fill="#fff" />
      {rects}
    </svg>
  );
}

export function InventoryPage(): React.JSX.Element {
  const [searchParams, setSearchParams] = useSearchParams();
  const { success, error: toastError } = useToast();
  const session = useSession();
  const { t } = useTranslation();

  const [role, setRole] = useState<UserRole>(session?.role ?? "owner");
  const isOwner = role === "owner";

  const [products, setProducts] = useState<ProductDto[]>([]);
  const [alertSummary, setAlertSummary] = useState<InventoryAlertSummaryDto | null>(null);
  const [categories, setCategories] = useState<string[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const initialFilterParam = searchParams.get("filter");
  const initialStockAlert: StockAlertFilter =
    initialFilterParam === "alerts" ||
    initialFilterParam === "out" ||
    initialFilterParam === "low" ||
    initialFilterParam === "nearing"
      ? initialFilterParam
      : "all";

  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [selectedSupplierFilter, setSelectedSupplierFilter] = useState<number | null>(null);
  const [stockAlertFilter, setStockAlertFilter] = useState<StockAlertFilter>(initialStockAlert);
  const [expiringOnly, setExpiringOnly] = useState(false);

  const [selectedProduct, setSelectedProduct] = useState<ProductDto | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [formData, setFormData] = useState<ProductFormData>(emptyFormData);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [isDirty, setIsDirty] = useState(false);
  const [savingProduct, setSavingProduct] = useState(false);
  const [deletingProduct, setDeletingProduct] = useState(false);

  // Confirmation dialogs
  const [pendingSelection, setPendingSelection] = useState<{
    prod: ProductDto | null;
    isNew: boolean;
  } | null>(null);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);

  // Stock adjustment modal & history
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [adjustDelta, setAdjustDelta] = useState("-1");
  const [adjustReason, setAdjustReason] = useState<StockAdjustmentReason>("DAMAGED");
  const [adjustNote, setAdjustNote] = useState("");
  const [adjustError, setAdjustError] = useState<string | null>(null);
  const [adjustSaving, setAdjustSaving] = useState(false);
  const [adjustments, setAdjustments] = useState<StockAdjustmentDto[]>([]);
  const [movements, setMovements] = useState<StockMovementDto[]>([]);

  // Quick-create supplier modal
  const [quickSupplierOpen, setQuickSupplierOpen] = useState(false);
  const [quickSupplierName, setQuickSupplierName] = useState("");
  const [quickSupplierPhone, setQuickSupplierPhone] = useState("");
  const [quickSupplierSupplies, setQuickSupplierSupplies] = useState("");
  const [quickSupplierError, setQuickSupplierError] = useState<string | null>(null);
  const [quickSupplierSaving, setQuickSupplierSaving] = useState(false);

  // CSV bulk import modal
  const [csvOpen, setCsvOpen] = useState(false);
  const [csvText, setCsvText] = useState("");
  const [csvDefaultSupplierId, setCsvDefaultSupplierId] = useState<number | null>(null);
  const [csvError, setCsvError] = useState<string | null>(null);
  const [csvImporting, setCsvImporting] = useState(false);

  // Printable barcode label modal
  const [labelsOpen, setLabelsOpen] = useState(false);
  const [labelCounts, setLabelCounts] = useState<Record<number, number>>({});

  // Bulk physical stocktake modal
  const [stocktakeOpen, setStocktakeOpen] = useState(false);
  const [stocktakeCounts, setStocktakeCounts] = useState<Record<number, string>>({});
  const [stocktakeFilter, setStocktakeFilter] = useState("");
  const [stocktakeNote, setStocktakeNote] = useState("");
  const [stocktakeError, setStocktakeError] = useState<string | null>(null);
  const [stocktakeSaving, setStocktakeSaving] = useState(false);
  const stocktakeRowInputRefs = useRef<Record<number, HTMLInputElement | null>>({});

  // Debounce search 200ms
  const searchTimerRef = useRef<NodeJS.Timeout | null>(null);
  const handleSearchChange = (val: string) => {
    setSearch(val);
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    searchTimerRef.current = setTimeout(() => {
      setDebouncedSearch(val);
    }, 200);
  };

  const loadCategories = useCallback(async () => {
    try {
      const cats = await call("inventory:categories", undefined);
      setCategories(cats);
    } catch (err: unknown) {
      toastError(err instanceof Error ? err.message : "Failed to load categories.");
    }
  }, [toastError]);

  const loadSuppliers = useCallback(async () => {
    try {
      const supps = await call("suppliers:listActive", undefined);
      setSuppliers(supps);
      setCsvDefaultSupplierId((prev) => prev ?? (supps.length > 0 ? supps[0]!.id : null));
    } catch (err: unknown) {
      if (err instanceof ApiCallError && err.code === "FORBIDDEN") {
        return;
      }
      toastError(err instanceof Error ? err.message : "Failed to load suppliers.");
    }
  }, [toastError]);

  const loadAlertSummary = useCallback(async () => {
    try {
      const summary = await call("inventory:alertSummary", undefined);
      if (summary && typeof summary.totalAlerts === "number") {
        setAlertSummary(summary);
      }
    } catch {
      // Ignore alert summary fetch errors in partial mocks
    }
  }, []);

  const loadProducts = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const list = await call("inventory:list", {
        search: debouncedSearch,
        category: selectedCategory,
        ...(selectedSupplierFilter !== null ? { supplierId: selectedSupplierFilter } : {}),
        ...(stockAlertFilter !== "all" ? { stockAlert: stockAlertFilter } : {}),
        ...(expiringOnly ? { expiringOnly: true } : {}),
      });
      setProducts(list);
      void loadAlertSummary();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Failed to load inventory";
      setError(message);
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, selectedCategory, selectedSupplierFilter, stockAlertFilter, expiringOnly, loadAlertSummary]);

  useEffect(() => {
    loadCategories();
    let cancelled = false;
    call("auth:status", undefined)
      .then((status) => {
        if (cancelled) return;
        const resolvedRole: UserRole = status?.role ?? session?.role ?? "owner";
        setRole(resolvedRole);
        if (resolvedRole === "owner") {
          void loadSuppliers();
        }
      })
      .catch(() => {
        if (!cancelled && (session?.role ?? "owner") === "owner") {
          void loadSuppliers();
        }
      });
    return () => {
      cancelled = true;
    };
  }, [loadCategories, loadSuppliers, session?.role]);

  useEffect(() => {
    loadProducts();
  }, [loadProducts]);

  useSyncRefresh(["all", "inventory", "sales", "suppliers"], () => {
    void loadProducts();
    void loadCategories();
  });

  const loadAdjustments = useCallback((productId: number) => {
    call("inventory:adjustments", { productId })
      .then((res) => {
        if (Array.isArray(res)) setAdjustments(res);
      })
      .catch(() => {});
  }, []);

  const loadMovements = useCallback((productId: number) => {
    call("inventory:movements", { productId })
      .then((res) => {
        if (Array.isArray(res)) {
          setMovements(res);
        } else {
          setMovements([]);
        }
      })
      .catch(() => {
        setMovements([]);
      });
  }, []);

  useEffect(() => {
    if (selectedProduct && !isNew) {
      loadAdjustments(selectedProduct.id);
      loadMovements(selectedProduct.id);
    } else {
      setAdjustments([]);
      setMovements([]);
    }
  }, [selectedProduct, isNew, loadAdjustments, loadMovements]);

  const selectProductInternal = useCallback(
    (prod: ProductDto | null, brandNew: boolean) => {
      setSelectedProduct(prod);
      setIsNew(brandNew);
      setFieldErrors({});
      setIsDirty(false);
      if (brandNew) {
        const defaultSupId = suppliers.length === 1 ? suppliers[0]!.id : null;
        setFormData({
          ...emptyFormData,
          category: selectedCategory ?? (categories.length > 0 ? (categories[0] ?? "") : ""),
          unit: "pcs",
          supplierId: defaultSupId,
          supplierIds: defaultSupId ? [defaultSupId] : [],
        });
      } else if (prod) {
        const initialSupplierIds =
          Array.isArray(prod.supplierIds) && prod.supplierIds.length > 0
            ? prod.supplierIds
            : prod.supplierId
              ? [prod.supplierId]
              : [];
        setFormData({
          id: prod.id,
          name: prod.name,
          code: prod.code ?? "",
          category: prod.category,
          unit: prod.unit ?? "pcs",
          supplierId: prod.supplierId,
          supplierIds: initialSupplierIds,
          costRupees: paisaToRupeesString(prod.cost),
          priceRupees: paisaToRupeesString(prod.price),
          quantity: String(prod.quantity),
          reorderLevel: String(prod.reorderLevel),
          batchNo: prod.batchNo ?? "",
          expiryDate: prod.expiryDate ?? "",
        });
      }
    },
    [categories, selectedCategory, suppliers]
  );

  useEffect(() => {
    if (!adjustOpen && !csvOpen && !labelsOpen && !quickSupplierOpen && !stocktakeOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      if (quickSupplierOpen && !quickSupplierSaving) setQuickSupplierOpen(false);
      if (adjustOpen && !adjustSaving) setAdjustOpen(false);
      if (csvOpen && !csvImporting) setCsvOpen(false);
      if (labelsOpen) setLabelsOpen(false);
      if (stocktakeOpen && !stocktakeSaving) setStocktakeOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    adjustOpen,
    adjustSaving,
    csvOpen,
    csvImporting,
    labelsOpen,
    quickSupplierOpen,
    quickSupplierSaving,
    stocktakeOpen,
    stocktakeSaving,
  ]);

  // Handle URL query parameter ?product=<id> or ?filter=<stockAlert>
  useEffect(() => {
    const filterParam = searchParams.get("filter");
    if (
      filterParam === "alerts" ||
      filterParam === "out" ||
      filterParam === "low" ||
      filterParam === "nearing"
    ) {
      setStockAlertFilter(filterParam);
    }
    if (!isOwner) return;
    const prodIdParam = searchParams.get("product");
    if (prodIdParam && products.length > 0) {
      const targetId = Number(prodIdParam);
      const target = products.find((p) => p.id === targetId);
      if (target) {
        selectProductInternal(target, false);
      }
    }
  }, [isOwner, searchParams, products, selectProductInternal]);

  const requestSelectProduct = (prod: ProductDto | null, brandNew: boolean) => {
    if (isDirty) {
      setPendingSelection({ prod, isNew: brandNew });
      return;
    }
    selectProductInternal(prod, brandNew);
  };

  const handleFieldChange = (
    field: keyof ProductFormData,
    value: string | number | number[] | null,
  ) => {
    setIsDirty(true);
    setFormData((prev) => {
      const next = { ...prev, [field]: value };
      if (field === "supplierId" && typeof value === "number" && value > 0) {
        next.supplierIds = Array.from(new Set([value, ...prev.supplierIds]));
      }
      return next;
    });
    if (fieldErrors[field]) {
      setFieldErrors((prev) => {
        const next = { ...prev };
        delete next[field];
        return next;
      });
    }
  };

  const toggleExtraSupplier = (sid: number) => {
    setIsDirty(true);
    setFormData((prev) => {
      if (sid === prev.supplierId) return prev;
      const exists = prev.supplierIds.includes(sid);
      const nextIds = exists
        ? prev.supplierIds.filter((id) => id !== sid)
        : [...prev.supplierIds, sid];
      return { ...prev, supplierIds: nextIds };
    });
  };

  // Warning when price < cost & live profit/margin preview
  const marginStats = useMemo(() => {
    try {
      const c = rupeesToPaisa(formData.costRupees);
      const p = rupeesToPaisa(formData.priceRupees);
      const profitPaisa = p - c;
      const marginPct = p > 0 ? (profitPaisa / p) * 100 : null;
      const markupPct = c > 0 ? (profitPaisa / c) * 100 : null;
      return { cost: c, price: p, profitPaisa, marginPct, markupPct };
    } catch {
      return null;
    }
  }, [formData.costRupees, formData.priceRupees]);

  const priceBelowCostWarning =
    marginStats && marginStats.price < marginStats.cost
      ? t("inv.priceBelowCost")
      : null;

  const handleAutoGenerateCode = () => {
    const baseSource = (formData.name || formData.category || "SB")
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, "");
    const prefix = (baseSource.slice(0, 4) || "ITEM").padEnd(3, "X");
    const suffix = String(Math.floor(100 + Math.random() * 900));
    handleFieldChange("code", `${prefix}-${suffix}`);
  };

  const handleSaveQuickSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    setQuickSupplierError(null);
    const trimmedName = quickSupplierName.trim();
    if (!trimmedName) {
      setQuickSupplierError("Supplier name is required.");
      return;
    }
    try {
      setQuickSupplierSaving(true);
      const saved = await call("suppliers:save", {
        name: trimmedName,
        contactName: null,
        phone: quickSupplierPhone.trim() || null,
        address: null,
        supplies: quickSupplierSupplies.trim() || null,
      });
      await loadSuppliers();
      handleFieldChange("supplierId", saved.id);
      setQuickSupplierOpen(false);
      setQuickSupplierName("");
      setQuickSupplierPhone("");
      setQuickSupplierSupplies("");
      success(`Supplier "${saved.name}" created and selected.`);
    } catch (err: unknown) {
      setQuickSupplierError(err instanceof Error ? err.message : "Failed to save supplier.");
    } finally {
      setQuickSupplierSaving(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingProduct) return;
    setFieldErrors({});

    let costPaisa: number;
    let pricePaisa: number;
    let qty: number;
    let reorder: number;

    const errors: Record<string, string> = {};

    if (!formData.name.trim()) {
      errors["name"] = t("inv.errNameRequired");
    }
    if (!formData.category.trim()) {
      errors["category"] = t("inv.errCategoryRequired");
    }
    if (!formData.supplierId || formData.supplierId <= 0) {
      errors["supplierId"] = t("inv.errSupplierRequired");
    }

    try {
      costPaisa = rupeesToPaisa(formData.costRupees);
    } catch (err: unknown) {
      errors["cost"] = err instanceof Error ? err.message : "Enter an amount of 0 or more, with at most 2 decimals.";
      costPaisa = 0;
    }

    try {
      pricePaisa = rupeesToPaisa(formData.priceRupees);
    } catch (err: unknown) {
      errors["price"] = err instanceof Error ? err.message : "Enter an amount of 0 or more, with at most 2 decimals.";
      pricePaisa = 0;
    }

    const qtyNum = Number(formData.quantity);
    if (formData.quantity.trim() === "" || !isValidUnitQty(qtyNum, formData.unit, { min: 0 })) {
      errors["quantity"] = isFractionalUnit(formData.unit)
        ? t("inv.errFractionalQty")
        : t("inv.errWholeNumber");
      qty = 0;
    } else {
      qty = roundQty(qtyNum);
    }

    const reorderNum = Number(formData.reorderLevel);
    if (formData.reorderLevel.trim() === "" || !isValidUnitQty(reorderNum, formData.unit, { min: 0 })) {
      errors["reorderLevel"] = isFractionalUnit(formData.unit)
        ? t("inv.errFractionalQty")
        : t("inv.errWholeNumber");
      reorder = 0;
    } else {
      reorder = roundQty(reorderNum);
    }

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }

    const supplierIds = formData.supplierId
      ? Array.from(new Set([formData.supplierId, ...formData.supplierIds]))
      : [];

    const payload: ProductInput = {
      id: isNew ? undefined : formData.id,
      name: formData.name.trim(),
      code: formData.code.trim() ? formData.code.trim() : null,
      category: formData.category.trim(),
      unit: formData.unit.trim() || "pcs",
      supplierId: formData.supplierId,
      supplierIds,
      cost: costPaisa,
      price: pricePaisa,
      quantity: qty,
      reorderLevel: reorder,
      batchNo: formData.batchNo.trim() ? formData.batchNo.trim() : null,
      expiryDate: formData.expiryDate.trim() ? formData.expiryDate.trim() : null,
    };

    try {
      setSavingProduct(true);
      const res = await call("inventory:save", payload);
      success(isNew ? "Product created." : "Product saved.");
      if (res.warnings && res.warnings.length > 0) {
        for (const w of res.warnings) {
          toastError(w);
        }
      }
      setIsDirty(false);
      await loadCategories();
      await loadProducts();
      window.dispatchEvent(new CustomEvent("stockbill:inventory-updated"));
      selectProductInternal(res.product, false);
      loadMovements(res.product.id);
      setSearchParams({ product: String(res.product.id) });
    } catch (err: unknown) {
      if (err instanceof ApiCallError && err.fields) {
        setFieldErrors(err.fields);
      } else {
        const msg = err instanceof Error ? err.message : "Failed to save product.";
        toastError(msg);
      }
    } finally {
      setSavingProduct(false);
    }
  };

  const handleDelete = async () => {
    if (!selectedProduct || deletingProduct) return;
    try {
      setDeletingProduct(true);
      const res = await call("inventory:delete", { id: selectedProduct.id });
      setDeleteConfirmOpen(false);
      if (res.result === "archived") {
        success("This product has sales or invoices, so it was archived instead of deleted.");
      } else {
        success("Product deleted.");
      }
      setIsDirty(false);
      selectProductInternal(null, false);
      setSearchParams({});
      await loadCategories();
      await loadProducts();
      window.dispatchEvent(new CustomEvent("stockbill:inventory-updated"));
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to delete product.";
      toastError(msg);
    } finally {
      setDeletingProduct(false);
    }
  };

  const handleAdjustStock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProduct || adjustSaving) return;
    setAdjustError(null);
    const delta = Number(adjustDelta);
    if (
      !Number.isFinite(delta) ||
      delta === 0 ||
      !isValidUnitQty(Math.abs(delta), selectedProduct.unit, { positive: true })
    ) {
      setAdjustError(
        isFractionalUnit(selectedProduct.unit)
          ? "Enter a non-zero number with up to 3 decimals (e.g. -0.5 or 2.25)."
          : "Enter a non-zero whole number (e.g. -2 or 5).",
      );
      return;
    }
    const cleanDelta = delta < 0 ? -roundQty(Math.abs(delta)) : roundQty(delta);
    try {
      setAdjustSaving(true);
      const res = await call("inventory:adjustStock", {
        productId: selectedProduct.id,
        delta: cleanDelta,
        reason: adjustReason,
        note: adjustNote.trim() || null,
      });
      setAdjustOpen(false);
      setAdjustDelta("-1");
      setAdjustNote("");
      success("Stock adjusted.");
      await loadProducts();
      window.dispatchEvent(new CustomEvent("stockbill:inventory-updated"));
      selectProductInternal(res.product, false);
      loadAdjustments(res.product.id);
      loadMovements(res.product.id);
    } catch (err) {
      setAdjustError(err instanceof Error ? err.message : "Failed to adjust stock.");
    } finally {
      setAdjustSaving(false);
    }
  };

  const handleOpenStocktake = () => {
    const initial: Record<number, string> = {};
    for (const p of products) {
      initial[p.id] = formatQty(p.quantity, p.unit);
    }
    setStocktakeCounts(initial);
    setStocktakeFilter("");
    setStocktakeNote("");
    setStocktakeError(null);
    setStocktakeOpen(true);
  };

  const handleApplyStocktake = async (e: React.FormEvent) => {
    e.preventDefault();
    if (stocktakeSaving) return;
    setStocktakeError(null);

    const changedEntries: { productId: number; countedQty: number }[] = [];
    for (const p of products) {
      const raw = (stocktakeCounts[p.id] ?? String(p.quantity)).trim();
      const num = Number(raw);
      if (raw === "" || !isValidUnitQty(num, p.unit, { min: 0 })) {
        setStocktakeError(
          isFractionalUnit(p.unit)
            ? `${p.name}: ${t("inv.errFractionalQty")}`
            : `${p.name}: ${t("inv.errWholeNumber")}`,
        );
        return;
      }
      const clean = roundQty(num);
      if (Math.abs(clean - p.quantity) > 1e-9) {
        changedEntries.push({ productId: p.id, countedQty: clean });
      }
    }

    if (changedEntries.length === 0) {
      setStocktakeError(t("inv.stocktakeNoChanges"));
      return;
    }

    setStocktakeSaving(true);
    try {
      const res = await call("inventory:applyStocktake", {
        entries: changedEntries,
        note: stocktakeNote.trim() || null,
      });
      setStocktakeOpen(false);
      success(t("inv.stocktakeDoneToast", { count: res.adjustedCount }));
      await loadProducts();
      window.dispatchEvent(new CustomEvent("stockbill:inventory-updated"));
      if (selectedProduct && !isNew) {
        const refreshed = res.products.find((pr) => pr.id === selectedProduct.id);
        if (refreshed) {
          selectProductInternal(refreshed, false);
          loadAdjustments(refreshed.id);
          loadMovements(refreshed.id);
        }
      }
    } catch (err) {
      setStocktakeError(err instanceof Error ? err.message : "Failed to apply stocktake.");
    } finally {
      setStocktakeSaving(false);
    }
  };

  const parseCsvRows = (raw: string): InventoryCsvRowInput[] => {
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    if (lines.length === 0) return [];
    const startIdx = lines[0]?.toLowerCase().startsWith("name,") ? 1 : 0;
    const rows: InventoryCsvRowInput[] = [];
    for (let i = startIdx; i < lines.length; i++) {
      const cols = (lines[i] ?? "").split(",").map((c) => c.trim());
      const name = cols[0] ?? "";
      if (!name) continue;
      const code = cols[1] || null;
      const category = cols[2] || "General";
      const cost = rupeesToPaisa(cols[3] || "0");
      const price = rupeesToPaisa(cols[4] || "0");
      const unit = cols[7]?.trim() || "pcs";
      const rawQty = Number(cols[5] || "0");
      const rawReorder = Number(cols[6] || "5");
      const quantity = isFractionalUnit(unit)
        ? Math.max(0, roundQty(Number.isFinite(rawQty) ? rawQty : 0))
        : Math.max(0, Math.floor(Number.isFinite(rawQty) ? rawQty : 0));
      const reorderLevel = isFractionalUnit(unit)
        ? Math.max(0, roundQty(Number.isFinite(rawReorder) ? rawReorder : 5))
        : Math.max(0, Math.floor(Number.isFinite(rawReorder) ? rawReorder : 5));
      const supplierName = cols[8]?.trim() || null;
      rows.push({
        name,
        code,
        category,
        cost,
        price,
        quantity,
        reorderLevel,
        unit,
        ...(supplierName ? { supplierName } : {}),
      });
    }
    return rows;
  };

  const handleCsvImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (csvImporting) return;
    setCsvError(null);
    let rows: InventoryCsvRowInput[] = [];
    try {
      rows = parseCsvRows(csvText);
    } catch (err) {
      setCsvError(err instanceof Error ? err.message : "Check CSV number formatting.");
      return;
    }
    if (rows.length === 0) {
      setCsvError("Paste at least one product row to import.");
      return;
    }
    if (!csvDefaultSupplierId && rows.some((r) => !r.supplierName)) {
      setCsvError("Choose a default supplier for new products.");
      return;
    }
    try {
      setCsvImporting(true);
      const res = await call("inventory:importCsv", {
        rows,
        defaultSupplierId: csvDefaultSupplierId,
      });
      setCsvOpen(false);
      setCsvText("");
      success(`Imported ${res.created} new and updated ${res.updated} existing product(s).`);
      await Promise.all([loadCategories(), loadProducts()]);
      window.dispatchEvent(new CustomEvent("stockbill:inventory-updated"));
    } catch (err) {
      setCsvError(err instanceof Error ? err.message : "Import failed.");
    } finally {
      setCsvImporting(false);
    }
  };

  const handleOpenLabels = () => {
    const initial: Record<number, number> = {};
    if (selectedProduct) {
      initial[selectedProduct.id] = 4;
    } else {
      for (const p of products.slice(0, 6)) {
        initial[p.id] = 2;
      }
    }
    setLabelCounts(initial);
    setLabelsOpen(true);
  };

  const [savingLabelsPdf, setSavingLabelsPdf] = useState(false);

  const handlePrintLabels = () => {
    const prevTitle = document.title;
    document.title = "StockBill-Labels";
    document.body.classList.add("printing-labels");
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      document.body.classList.remove("printing-labels");
      document.title = prevTitle;
      window.removeEventListener("afterprint", cleanup);
    };
    window.addEventListener("afterprint", cleanup);
    window.print();
    setTimeout(cleanup, 400);
  };

  const handleSaveLabelsPdf = async () => {
    if (savingLabelsPdf) return;
    setSavingLabelsPdf(true);
    try {
      const res = await saveElementAsPdf({
        bodyClass: "printing-labels",
        documentTitle: "StockBill-Labels",
        defaultFilename: `StockBill-Labels-${todayDb()}.pdf`,
        pageSize: "A4",
      });
      if (!res.canceled && res.filePath) {
        success(t("pdf.savedToast", { path: res.filePath }));
      }
    } catch (err) {
      toastError(err instanceof Error ? err.message : t("pdf.exportFailed"));
    } finally {
      setSavingLabelsPdf(false);
    }
  };

  const today = todayDb();

  const kpiSummary = useMemo(() => {
    let totalUnits = 0;
    let costValue = 0;
    let retailValue = 0;
    let lowOrOut = 0;
    let nearingCount = 0;
    let expiringCount = 0;
    for (const p of products) {
      totalUnits = roundQty(totalUnits + p.quantity);
      costValue += lineAmount(p.quantity, p.cost);
      retailValue += lineAmount(p.quantity, p.price);
      if (p.status === "LOW" || p.status === "OUT") {
        lowOrOut += 1;
      } else if (isNearingReorder(p.quantity, p.reorderLevel)) {
        nearingCount += 1;
      }
      if (getExpiryState(p.expiryDate, today) !== null) {
        expiringCount += 1;
      }
    }
    return {
      skuCount: products.length,
      totalUnits,
      costValue,
      retailValue,
      lowOrOut,
      nearingCount,
      expiringCount,
    };
  }, [products, today]);

  const effectiveAlerts = alertSummary ?? {
    outCount: products.filter((p) => p.quantity <= 0).length,
    lowCount: products.filter((p) => p.quantity > 0 && p.quantity <= p.reorderLevel).length,
    nearingCount: kpiSummary.nearingCount,
    totalAlerts: kpiSummary.lowOrOut + kpiSummary.nearingCount,
  };

  const handleExportCsv = () => {
    const currency = getCurrencySymbol();
    const headers = isOwner
      ? ["Name", "Code", "Category", "Unit", "Quantity", "Reorder level", `Cost (${currency})`, `Price (${currency})`, "Status", "Supplier", "Batch", "Expiry"]
      : ["Name", "Code", "Category", "Unit", "Quantity", "Reorder level", `Price (${currency})`, "Status", "Batch", "Expiry"];
    const rows = products.map((p) => {
      const base = [
        p.name,
        p.code ?? "",
        p.category,
        p.unit ?? "pcs",
        p.quantity,
        p.reorderLevel,
      ];
      if (isOwner) {
        base.push(
          paisaToRupeesString(p.cost),
          paisaToRupeesString(p.price),
          p.status,
          p.supplierName ?? "",
          p.batchNo ?? "",
          p.expiryDate ?? "",
        );
      } else {
        base.push(
          paisaToRupeesString(p.price),
          p.status,
          p.batchNo ?? "",
          p.expiryDate ?? "",
        );
      }
      return base;
    });
    const csv = toCsv(headers, rows);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `stockbill-inventory-${today}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    success(`Exported ${products.length} item(s) to CSV.`);
  };

  const columns: Column<ProductDto>[] = [
    {
      header: t("inv.colProduct"),
      render: (p) => {
        const expState = getExpiryState(p.expiryDate, today);
        return (
          <div>
            <span style={{ fontWeight: 600 }}>{p.name}</span>
            {p.code && (
              <span
                style={{
                  marginLeft: "var(--space-2)",
                  fontFamily: "var(--font-mono)",
                  color: "var(--ink-soft)",
                  fontSize: "var(--text-xs)",
                }}
              >
                [{p.code}]
              </span>
            )}
            {(p.batchNo || p.expiryDate) && (
              <div style={{ fontSize: "var(--text-xs)", color: expState === "EXPIRED" ? "var(--red)" : "var(--ink-soft)", fontFamily: "var(--font-mono)" }}>
                {p.batchNo ? t("inv.batchPrefix", { batch: p.batchNo }) : ""}
                {p.batchNo && p.expiryDate ? " · " : ""}
                {p.expiryDate ? t("inv.expPrefix", { date: p.expiryDate }) : ""}
                {expState === "EXPIRED" && ` · ${t("inv.expiredTag")}`}
                {expState === "EXPIRING_SOON" && ` · ${t("inv.expiringSoonTag")}`}
              </div>
            )}
          </div>
        );
      },
    },
    {
      header: t("inv.colCategory"),
      render: (p) => <span style={{ color: "var(--ink-soft)" }}>{p.category}</span>,
    },
    ...(isOwner
      ? [
          {
            header: t("inv.colSupplier"),
            render: (p: ProductDto) => {
              const allNames =
                p.supplierNames && p.supplierNames.length > 0
                  ? p.supplierNames
                  : p.supplierName
                    ? [p.supplierName]
                    : [];
              if (allNames.length === 0) {
                return <span style={{ color: "var(--ink-soft)" }}>{t("common.none")}</span>;
              }
              return (
                <span style={{ color: "var(--ink-soft)" }} title={allNames.join(", ")}>
                  {allNames[0]}
                  {allNames.length > 1 ? ` (+${allNames.length - 1})` : ""}
                </span>
              );
            },
          },
        ]
      : []),
    {
      header: t("inv.colQty"),
      align: "right",
      mono: true,
      render: (p) => {
        const level = p.alertLevel ?? stockAlertLevel(p.quantity, p.reorderLevel);
        const isCritical = level === "LOW" || level === "OUT";
        const isNearing = level === "NEARING";
        const deltaToReorder = roundQty(p.quantity - p.reorderLevel);
        return (
          <div>
            <span
              style={{
                fontWeight: 700,
                color: isCritical ? "var(--red)" : isNearing ? "var(--amber)" : "var(--ink)",
              }}
            >
              {formatQty(p.quantity, p.unit)} {p.unit ?? t("common.pcs")}
            </span>
            {isNearing && (
              <div style={{ fontSize: "var(--text-xs)", color: "var(--amber)" }}>
                {t("inv.aboveReorder", { delta: deltaToReorder, level: formatQty(p.reorderLevel, p.unit) })}
              </div>
            )}
          </div>
        );
      },
    },
    ...(isOwner
      ? [
          {
            header: t("inv.colCost"),
            align: "right" as const,
            mono: true,
            render: (p: ProductDto) => formatTable(p.cost),
          },
        ]
      : []),
    {
      header: t("inv.colPrice"),
      align: "right",
      mono: true,
      render: (p) => formatTable(p.price),
    },
    {
      header: t("inv.colStatus"),
      render: (p) => {
        const level = p.alertLevel ?? stockAlertLevel(p.quantity, p.reorderLevel);
        if (level === "NEARING") {
          return <Stamp kind="nearing">{t("stamp.nearReorder")}</Stamp>;
        }
        const kind: StampKind =
          p.status === "IN_STOCK" ? "in-stock" : p.status === "LOW" ? "low" : "out";
        const label =
          p.status === "IN_STOCK"
            ? t("stamp.inStock")
            : p.status === "LOW"
              ? t("stamp.low")
              : t("stamp.out");
        return <Stamp kind={kind}>{label}</Stamp>;
      },
    },
    ...(isOwner
      ? [
          {
            header: "",
            align: "right" as const,
            render: (p: ProductDto) => (
              <Button
                variant="secondary"
                onClick={(e) => {
                  e.stopPropagation();
                  requestSelectProduct(p, false);
                }}
                style={{ minHeight: "32px", padding: "0 var(--space-3)" }}
              >
                {t("common.edit")}
              </Button>
            ),
          },
        ]
      : []),
  ];

  return (
    <>
      <NavBar />
      <PageFrame>
        <PageHeader
          title={t("inv.title")}
          subtitle={
            isOwner
              ? t("inv.subtitleOwner")
              : t("inv.subtitleClerk")
          }
          right={
            <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap" }}>
              <Button
                variant="secondary"
                onClick={handleExportCsv}
                disabled={products.length === 0}
                style={{ minHeight: "40px" }}
              >
                {t("inv.exportCsv")}
              </Button>
              <Button
                variant="secondary"
                onClick={handleOpenLabels}
                disabled={products.length === 0}
                style={{ minHeight: "40px" }}
              >
                {t("inv.printLabels")}
              </Button>
              {isOwner && (
                <>
                  <Button
                    variant="secondary"
                    onClick={handleOpenStocktake}
                    disabled={products.length === 0}
                    style={{ minHeight: "40px" }}
                  >
                    {t("inv.stocktakeBtn")}
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setCsvError(null);
                      setCsvOpen(true);
                    }}
                    style={{ minHeight: "40px" }}
                  >
                    {t("inv.importCsv")}
                  </Button>
                  <Button
                    variant="primary"
                    onClick={() => requestSelectProduct(null, true)}
                    style={{ minHeight: "40px" }}
                  >
                    {t("inv.addProduct")}
                  </Button>
                </>
              )}
            </div>
          }
        />

        {!loading && !error && effectiveAlerts.totalAlerts > 0 && (
          <div
            role="status"
            aria-label={t("inv.alertBannerLabel")}
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "var(--space-4)",
              flexWrap: "wrap",
              padding: "var(--space-3) var(--space-4)",
              marginBottom: "var(--space-4)",
              border: "var(--border-thin) solid var(--ink)",
              background:
                effectiveAlerts.outCount + effectiveAlerts.lowCount > 0
                  ? "var(--paper-hi)"
                  : "var(--amber-bg)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "var(--space-3)", flexWrap: "wrap" }}>
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  minWidth: "24px",
                  height: "24px",
                  padding: "0 8px",
                  background:
                    effectiveAlerts.outCount + effectiveAlerts.lowCount > 0
                      ? "var(--red)"
                      : "var(--amber)",
                  color: "var(--paper-hi)",
                  fontFamily: "var(--font-mono)",
                  fontWeight: 700,
                  fontSize: "var(--text-xs)",
                }}
              >
                {effectiveAlerts.totalAlerts}
              </span>
              <span style={{ fontSize: "var(--text-sm)" }}>
                <strong>{t("inv.attentionNeeded")}</strong>{" "}
                {t("inv.alertCounts", {
                  out: effectiveAlerts.outCount,
                  low: effectiveAlerts.lowCount,
                  nearing: effectiveAlerts.nearingCount,
                })}
              </span>
            </div>
            <Button
              type="button"
              variant={stockAlertFilter === "alerts" ? "primary" : "secondary"}
              onClick={() =>
                setStockAlertFilter((prev) => (prev === "alerts" ? "all" : "alerts"))
              }
              style={{ minHeight: "34px" }}
            >
              {stockAlertFilter === "alerts" ? t("inv.showingAlerts") : t("inv.showAlerts")}
            </Button>
          </div>
        )}

        {!loading && !error && (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))",
              gap: "var(--space-3)",
              marginBottom: "var(--space-5)",
            }}
          >
            <StatCard label={t("inv.statSkus")} value={kpiSummary.skuCount} />
            <StatCard label={t("inv.statUnits")} value={kpiSummary.totalUnits} />
            {isOwner && (
              <StatCard label={t("inv.statCostVal")} value={formatCard(kpiSummary.costValue)} />
            )}
            <StatCard label={t("inv.statRetailVal")} value={formatCard(kpiSummary.retailValue)} />
            <StatCard
              label={t("inv.statLowOut")}
              value={effectiveAlerts.outCount + effectiveAlerts.lowCount}
              tone={effectiveAlerts.outCount + effectiveAlerts.lowCount > 0 ? "bad" : "good"}
            />
            <StatCard
              label={t("inv.statNearing")}
              value={effectiveAlerts.nearingCount}
              tone={effectiveAlerts.nearingCount > 0 ? "bad" : "good"}
            />
            <StatCard
              label={t("inv.statExpiring")}
              value={kpiSummary.expiringCount}
              tone={kpiSummary.expiringCount > 0 ? "bad" : "default"}
            />
          </div>
        )}

        <div
          style={{
            display: "flex",
            gap: "var(--space-6)",
            alignItems: "flex-start",
            flexWrap: "wrap",
            width: "100%",
          }}
        >
          {/* Left section: Search, chips, and Table */}
          <section
            style={{
              flex: "3 1 500px",
              minWidth: "320px",
              display: "flex",
              flexDirection: "column",
              gap: "var(--space-3)",
            }}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
              <div style={{ display: "flex", gap: "var(--space-2)", alignItems: "center", flexWrap: "wrap" }}>
                <TextInput
                  aria-label={t("inv.searchLabel")}
                  placeholder={t("inv.searchPlaceholder")}
                  value={search}
                  onChange={(e) => handleSearchChange(e.target.value)}
                  style={{ flex: "2 1 220px", minHeight: "40px" }}
                />
                {isOwner && (
                  <Select
                    aria-label={t("inv.filterSupplierLabel")}
                    value={selectedSupplierFilter ?? ""}
                    onChange={(e) =>
                      setSelectedSupplierFilter(e.target.value ? Number(e.target.value) : null)
                    }
                    style={{ flex: "1 1 170px", minHeight: "40px" }}
                  >
                    <option value="">{t("inv.allSuppliers")}</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </Select>
                )}
              </div>

              <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap" }}>
                <Chip
                  selected={
                    selectedCategory === null &&
                    selectedSupplierFilter === null &&
                    stockAlertFilter === "all" &&
                    !expiringOnly
                  }
                  onClick={() => {
                    setSelectedCategory(null);
                    setSelectedSupplierFilter(null);
                    setStockAlertFilter("all");
                    setExpiringOnly(false);
                  }}
                >
                  {t("common.all")}
                </Chip>
                {categories.map((cat) => (
                  <Chip
                    key={cat}
                    selected={selectedCategory === cat}
                    onClick={() => {
                      setSelectedCategory(selectedCategory === cat ? null : cat);
                    }}
                  >
                    {cat}
                  </Chip>
                ))}
                <Chip
                  selected={stockAlertFilter === "alerts"}
                  onClick={() => {
                    setStockAlertFilter((prev) => (prev === "alerts" ? "all" : "alerts"));
                  }}
                >
                  {t("inv.chipAllAlerts", { count: effectiveAlerts.totalAlerts })}
                </Chip>
                <Chip
                  selected={stockAlertFilter === "out"}
                  onClick={() => {
                    setStockAlertFilter((prev) => (prev === "out" ? "all" : "out"));
                  }}
                >
                  {t("inv.chipOut", { count: effectiveAlerts.outCount })}
                </Chip>
                <Chip
                  selected={stockAlertFilter === "low"}
                  onClick={() => {
                    setStockAlertFilter((prev) => (prev === "low" ? "all" : "low"));
                  }}
                >
                  {t("inv.chipLowOnly")}
                </Chip>
                <Chip
                  selected={stockAlertFilter === "nearing"}
                  onClick={() => {
                    setStockAlertFilter((prev) => (prev === "nearing" ? "all" : "nearing"));
                  }}
                >
                  {t("inv.chipNearing", { count: effectiveAlerts.nearingCount })}
                </Chip>
                <Chip
                  selected={expiringOnly}
                  onClick={() => {
                    setExpiringOnly((prev) => !prev);
                  }}
                >
                  {t("inv.chipExpiring")}
                </Chip>
              </div>
            </div>

            {loading ? (
              <Loading />
            ) : error ? (
              <div style={{ color: "var(--red)", padding: "var(--space-4)" }}>{error}</div>
            ) : (
              <DataTable
                columns={columns}
                rows={products}
                rowKey={(p) => p.id}
                selectedKey={isOwner ? selectedProduct?.id : undefined}
                rowStyle={(p) => {
                  const isSelected = isOwner && selectedProduct?.id === p.id;
                  if (isSelected) return undefined;
                  const level = p.alertLevel ?? stockAlertLevel(p.quantity, p.reorderLevel);
                  if (level === "OUT" || level === "LOW") {
                    return { background: "rgba(142, 36, 24, 0.06)" };
                  }
                  if (level === "NEARING") {
                    return { background: "var(--amber-bg)" };
                  }
                  return undefined;
                }}
                onRowClick={isOwner ? (p) => requestSelectProduct(p, false) : undefined}
                emptyTitle={
                  products.length === 0 &&
                  !debouncedSearch &&
                  !selectedCategory &&
                  stockAlertFilter === "all"
                    ? t("inv.emptyTitle")
                    : t("inv.emptyMatchTitle")
                }
                emptyHint={
                  products.length === 0 &&
                  !debouncedSearch &&
                  !selectedCategory &&
                  stockAlertFilter === "all"
                    ? isOwner
                      ? t("inv.emptyHintOwner")
                      : t("inv.emptyHintClerk")
                    : t("inv.emptyMatchHint")
                }
              />
            )}
          </section>

          {/* Right section: Panel */}
          {isOwner && (selectedProduct || isNew) && (
            <div style={{ flex: "2 1 320px", minWidth: "300px" }}>
              <Panel title={isNew ? t("inv.panelNew") : t("inv.panelEdit")}>
                <form
                  onSubmit={handleSave}
                  style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}
                >
                  <Field label={t("inv.fieldName")} error={fieldErrors["name"]}>
                    <TextInput
                      value={formData.name}
                      onChange={(e) => handleFieldChange("name", e.target.value)}
                      placeholder={t("inv.placeholderName")}
                    />
                  </Field>

                  <Field label={t("inv.fieldCode")} error={fieldErrors["code"]}>
                    <div style={{ display: "flex", gap: "var(--space-2)" }}>
                      <TextInput
                        mono
                        value={formData.code}
                        onChange={(e) => handleFieldChange("code", e.target.value)}
                        placeholder={t("inv.placeholderCode")}
                        style={{ flex: 1 }}
                      />
                      <Button
                        type="button"
                        variant="secondary"
                        aria-label={t("inv.autoCodeAria")}
                        onClick={handleAutoGenerateCode}
                        style={{ minHeight: "36px", padding: "0 var(--space-3)" }}
                      >
                        {t("inv.autoCode")}
                      </Button>
                    </div>
                  </Field>

                  <div style={{ display: "flex", gap: "var(--space-3)" }}>
                    <div style={{ flex: 2 }}>
                      <Field label={t("common.category")} error={fieldErrors["category"]}>
                        <TextInput
                          list="categories-datalist"
                          value={formData.category}
                          onChange={(e) => handleFieldChange("category", e.target.value)}
                          placeholder={t("inv.placeholderCategory")}
                        />
                        <datalist id="categories-datalist">
                          {categories.map((cat) => (
                            <option key={cat} value={cat} />
                          ))}
                        </datalist>
                      </Field>
                    </div>

                    <div style={{ flex: 1 }}>
                      <Field label={t("inv.fieldUnit")} error={fieldErrors["unit"]}>
                        <TextInput
                          list="units-datalist"
                          value={formData.unit}
                          onChange={(e) => handleFieldChange("unit", e.target.value)}
                          placeholder="pcs"
                        />
                        <datalist id="units-datalist">
                          {COMMON_UNITS.map((u) => (
                            <option key={u} value={u} />
                          ))}
                        </datalist>
                      </Field>
                    </div>
                  </div>

                  <Field label={t("inv.fieldPrimarySupplier")} error={fieldErrors["supplierId"]}>
                    <div style={{ display: "flex", gap: "var(--space-2)" }}>
                      <Select
                        aria-label={t("inv.primarySupplierAria")}
                        value={formData.supplierId ?? ""}
                        onChange={(e) =>
                          handleFieldChange(
                            "supplierId",
                            e.target.value ? Number(e.target.value) : null
                          )
                        }
                        style={{ flex: 1 }}
                      >
                        <option value="">{t("inv.selectSupplierOption")}</option>
                        {suppliers.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </Select>
                      <Button
                        type="button"
                        variant="secondary"
                        aria-label={t("inv.addNewSupplierAria")}
                        onClick={() => {
                          setQuickSupplierError(null);
                          setQuickSupplierOpen(true);
                        }}
                        style={{ minHeight: "36px", padding: "0 var(--space-3)" }}
                      >
                        {t("inv.quickNewSupplier")}
                      </Button>
                    </div>
                    {suppliers.length === 0 && (
                      <div
                        style={{
                          marginTop: "var(--space-1)",
                          fontSize: "var(--text-xs)",
                          color: "var(--red)",
                        }}
                      >
                        {t("inv.noSupplierWarning")}
                      </div>
                    )}
                    {suppliers.length > 1 && formData.supplierId !== null && (
                      <div style={{ marginTop: "var(--space-2)" }}>
                        <div
                          style={{
                            fontSize: "var(--text-xs)",
                            color: "var(--ink-soft)",
                            marginBottom: "4px",
                          }}
                        >
                          {t("inv.additionalSuppliers")}
                        </div>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-2)" }}>
                          {suppliers
                            .filter((s) => s.id !== formData.supplierId)
                            .map((s) => (
                              <label
                                key={s.id}
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: "4px",
                                  fontSize: "var(--text-xs)",
                                  padding: "2px 6px",
                                  border: "var(--border-thin) solid var(--rule)",
                                  background: formData.supplierIds.includes(s.id)
                                    ? "var(--paper-hi)"
                                    : "transparent",
                                  cursor: "pointer",
                                }}
                              >
                                <input
                                  type="checkbox"
                                  checked={formData.supplierIds.includes(s.id)}
                                  onChange={() => toggleExtraSupplier(s.id)}
                                />
                                {s.name}
                              </label>
                            ))}
                        </div>
                      </div>
                    )}
                  </Field>

                  <div style={{ display: "flex", gap: "var(--space-3)" }}>
                    <div style={{ flex: 1 }}>
                      <Field label={t("inv.fieldCost")} error={fieldErrors["cost"]}>
                        <TextInput
                          mono
                          value={formData.costRupees}
                          onChange={(e) => handleFieldChange("costRupees", e.target.value)}
                          placeholder="0.00"
                        />
                      </Field>
                    </div>

                    <div style={{ flex: 1 }}>
                      <Field label={t("inv.fieldPrice")} error={fieldErrors["price"]}>
                        <TextInput
                          mono
                          value={formData.priceRupees}
                          onChange={(e) => handleFieldChange("priceRupees", e.target.value)}
                          placeholder="0.00"
                        />
                        {priceBelowCostWarning && (
                          <span
                            style={{
                              fontSize: "var(--text-xs)",
                              color: "var(--red)",
                              marginTop: "var(--space-1)",
                              display: "block",
                            }}
                          >
                            {priceBelowCostWarning}
                          </span>
                        )}
                      </Field>
                    </div>
                  </div>

                  {marginStats && (
                    <div
                      style={{
                        border: "var(--border-thin) dashed var(--rule)",
                        padding: "var(--space-2) var(--space-3)",
                        fontSize: "var(--text-xs)",
                        fontFamily: "var(--font-mono)",
                        display: "flex",
                        justifyContent: "space-between",
                        gap: "var(--space-2)",
                        flexWrap: "wrap",
                        color: marginStats.profitPaisa < 0 ? "var(--red)" : "var(--green)",
                      }}
                    >
                      <span>
                        {t("inv.profitPerUnit", { val: formatTable(marginStats.profitPaisa) })}
                      </span>
                      <span>
                        {t("inv.marginLabel")} {marginStats.marginPct !== null ? `${marginStats.marginPct.toFixed(1)}%` : t("common.none")}
                        {" · "}
                        {t("inv.markupLabel")} {marginStats.markupPct !== null ? `${marginStats.markupPct.toFixed(1)}%` : t("common.none")}
                      </span>
                    </div>
                  )}

                  <div style={{ display: "flex", gap: "var(--space-3)" }}>
                    <div style={{ flex: 1 }}>
                      <Field label={t("inv.fieldQty")} error={fieldErrors["quantity"]}>
                        <TextInput
                          mono
                          type="number"
                          min="0"
                          step={isFractionalUnit(formData.unit) ? "0.001" : "1"}
                          value={formData.quantity}
                          onChange={(e) => handleFieldChange("quantity", e.target.value)}
                        />
                        {isFractionalUnit(formData.unit) && (
                          <span style={{ fontSize: "11px", color: "var(--ink-soft)", marginTop: "2px", display: "block" }}>
                            {t("inv.fractionalHint")}
                          </span>
                        )}
                      </Field>
                    </div>

                    <div style={{ flex: 1 }}>
                      <Field label={t("inv.fieldReorder")} error={fieldErrors["reorderLevel"]}>
                        <TextInput
                          mono
                          type="number"
                          min="0"
                          step={isFractionalUnit(formData.unit) ? "0.001" : "1"}
                          value={formData.reorderLevel}
                          onChange={(e) => handleFieldChange("reorderLevel", e.target.value)}
                        />
                      </Field>
                    </div>
                  </div>

                  <div style={{ display: "flex", gap: "var(--space-3)" }}>
                    <div style={{ flex: 1 }}>
                      <Field label={t("inv.fieldBatch")} error={fieldErrors["batchNo"]}>
                        <TextInput
                          mono
                          value={formData.batchNo}
                          onChange={(e) => handleFieldChange("batchNo", e.target.value)}
                          placeholder={t("inv.placeholderBatch")}
                        />
                      </Field>
                    </div>
                    <div style={{ flex: 1 }}>
                      <Field label={t("inv.fieldExpiry")} error={fieldErrors["expiryDate"]}>
                        <TextInput
                          mono
                          type="date"
                          value={formData.expiryDate}
                          onChange={(e) => handleFieldChange("expiryDate", e.target.value)}
                        />
                      </Field>
                    </div>
                  </div>

                  <div
                    style={{
                      display: "flex",
                      gap: "var(--space-2)",
                      marginTop: "var(--space-4)",
                      paddingTop: "var(--space-3)",
                      borderTop: "var(--border-thin) solid var(--rule)",
                    }}
                  >
                    {!isNew && (
                      <>
                        <Button
                          type="button"
                          variant="danger"
                          disabled={savingProduct || deletingProduct}
                          onClick={() => setDeleteConfirmOpen(true)}
                          style={{ flex: 1 }}
                        >
                          {t("common.delete")}
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={savingProduct}
                          onClick={() => {
                            setAdjustError(null);
                            setAdjustOpen(true);
                          }}
                          style={{ flex: 1 }}
                        >
                          {t("inv.adjustStockBtn")}
                        </Button>
                      </>
                    )}
                    <Button type="submit" variant="primary" disabled={savingProduct} style={{ flex: 2 }}>
                      {savingProduct ? t("inv.saving") : t("common.saveChanges")}
                    </Button>
                  </div>
                </form>

                {!isNew && adjustments.length > 0 && (
                  <div
                    style={{
                      marginTop: "var(--space-4)",
                      paddingTop: "var(--space-3)",
                      borderTop: "var(--border-thin) solid var(--rule)",
                    }}
                  >
                    <div
                      style={{
                        fontSize: "var(--text-xs)",
                        textTransform: "uppercase",
                        letterSpacing: "0.06em",
                        color: "var(--ink-soft)",
                        fontWeight: 600,
                        marginBottom: "var(--space-2)",
                      }}
                    >
                      {t("inv.recentAdjustments")}
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                      {adjustments.slice(0, 5).map((adj) => (
                        <div
                          key={adj.id}
                          style={{
                            fontSize: "var(--text-xs)",
                            display: "flex",
                            justifyContent: "space-between",
                            padding: "4px 0",
                            borderBottom: "1px dotted var(--rule)",
                          }}
                        >
                          <span>
                            <strong>{adj.reason.replace("_", " ")}</strong>
                            {adj.note ? ` — ${adj.note}` : ""}
                          </span>
                          <span
                            style={{
                              fontFamily: "var(--font-mono)",
                              fontWeight: 700,
                              color: adj.delta < 0 ? "var(--red)" : "var(--green)",
                            }}
                          >
                            {adj.delta > 0 ? `+${adj.delta}` : adj.delta}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {!isNew && (
                  <div
                    style={{
                      marginTop: "var(--space-4)",
                      paddingTop: "var(--space-3)",
                      borderTop: "var(--border-thin) solid var(--rule)",
                    }}
                  >
                    <div
                      style={{
                        fontSize: "var(--text-xs)",
                        textTransform: "uppercase",
                        letterSpacing: "0.06em",
                        color: "var(--ink-soft)",
                        fontWeight: 600,
                        marginBottom: "var(--space-2)",
                      }}
                    >
                      {t("inv.movementLedger")}
                    </div>
                    {movements.length === 0 ? (
                      <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                        {t("inv.noMovements")}
                      </div>
                    ) : (
                      <div style={{ display: "flex", flexDirection: "column", gap: "4px", maxHeight: "220px", overflowY: "auto" }}>
                        {movements.slice(0, 12).map((mv) => (
                          <div
                            key={mv.id}
                            style={{
                              fontSize: "var(--text-xs)",
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              gap: "var(--space-2)",
                              padding: "4px 0",
                              borderBottom: "1px dotted var(--rule)",
                            }}
                          >
                            <div style={{ minWidth: 0 }}>
                              <div>
                                <strong>{mv.type}</strong> · <span style={{ fontFamily: "var(--font-mono)" }}>{mv.reference}</span>
                              </div>
                              <div style={{ color: "var(--ink-soft)", fontFamily: "var(--font-mono)" }}>
                                {mv.occurredAt}
                                {mv.unitCostOrPrice !== null ? ` · ${getCurrencySymbol()} ${formatTable(mv.unitCostOrPrice)}` : ""}
                                {mv.note ? ` · ${mv.note}` : ""}
                              </div>
                            </div>
                            <span
                              style={{
                                fontFamily: "var(--font-mono)",
                                fontWeight: 700,
                                color: mv.delta < 0 ? "var(--red)" : "var(--green)",
                                whiteSpace: "nowrap",
                              }}
                            >
                              {mv.delta > 0 ? `+${mv.delta}` : mv.delta} {formData.unit || t("common.pcs")}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </Panel>
            </div>
          )}
        </div>

        {/* Confirm discard changes dialog */}
        <ConfirmDialog
          open={pendingSelection !== null}
          title={t("inv.discardTitle")}
          message={t("inv.discardMsg")}
          confirmLabel={t("inv.discardBtn")}
          destructive
          onConfirm={() => {
            if (pendingSelection) {
              selectProductInternal(pendingSelection.prod, pendingSelection.isNew);
              setPendingSelection(null);
            }
          }}
          onCancel={() => setPendingSelection(null)}
        />

        {/* Confirm delete product dialog */}
        <ConfirmDialog
          open={deleteConfirmOpen}
          title={t("inv.deleteTitle")}
          message={t("inv.deleteMsg", { name: selectedProduct?.name ?? "" })}
          confirmLabel={t("common.delete")}
          destructive
          busy={deletingProduct}
          onConfirm={handleDelete}
          onCancel={() => setDeleteConfirmOpen(false)}
        />

        {/* Stock Adjustment Modal */}
        {adjustOpen && selectedProduct && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="adjust-stock-title"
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
              onSubmit={handleAdjustStock}
              style={{
                background: "var(--paper-hi)",
                border: "var(--border-thick) solid var(--ink)",
                padding: "var(--space-6)",
                width: "400px",
                maxWidth: "92vw",
                display: "flex",
                flexDirection: "column",
                gap: "var(--space-4)",
              }}
            >
              <h3 id="adjust-stock-title" style={{ margin: 0, fontSize: "var(--text-lg)" }}>
                {t("inv.adjustTitle", { name: selectedProduct.name })}
              </h3>
              <div style={{ fontSize: "var(--text-sm)", color: "var(--ink-soft)" }}>
                {t("inv.currentStock")} <strong>{selectedProduct.quantity}</strong>
              </div>
              {adjustError && (
                <div
                  role="alert"
                  style={{
                    padding: "var(--space-2)",
                    border: "var(--border-thin) solid var(--red)",
                    color: "var(--red)",
                    fontSize: "var(--text-sm)",
                  }}
                >
                  {adjustError}
                </div>
              )}
              <Field label={t("inv.reason")}>
                <Select
                  value={adjustReason}
                  onChange={(e) => setAdjustReason(e.target.value as StockAdjustmentReason)}
                >
                  <option value="DAMAGED">{t("inv.reasonDamaged")}</option>
                  <option value="EXPIRED">{t("inv.reasonExpired")}</option>
                  <option value="RETURN">{t("inv.reasonReturn")}</option>
                  <option value="COUNT_CORRECTION">{t("inv.reasonCount")}</option>
                </Select>
              </Field>
              <Field label={t("inv.qtyChange")}>
                <TextInput
                  mono
                  type="number"
                  step={isFractionalUnit(selectedProduct.unit) ? "0.001" : "1"}
                  value={adjustDelta}
                  onChange={(e) => setAdjustDelta(e.target.value)}
                />
              </Field>
              <Field label={t("inv.noteOptional")}>
                <TextInput
                  value={adjustNote}
                  onChange={(e) => setAdjustNote(e.target.value)}
                  placeholder={t("inv.notePlaceholder")}
                />
              </Field>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: "var(--space-2)" }}>
                <Button type="button" variant="secondary" disabled={adjustSaving} onClick={() => setAdjustOpen(false)}>
                  {t("common.cancel")}
                </Button>
                <Button type="submit" variant="primary" disabled={adjustSaving}>
                  {adjustSaving ? t("inv.saving") : t("inv.applyAdjustment")}
                </Button>
              </div>
            </form>
          </div>
        )}

        {/* Quick-create supplier modal */}
        {quickSupplierOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="quick-supplier-title"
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
              onSubmit={handleSaveQuickSupplier}
              style={{
                background: "var(--paper-hi)",
                border: "var(--border-thick) solid var(--ink)",
                padding: "var(--space-6)",
                width: "400px",
                maxWidth: "92vw",
                display: "flex",
                flexDirection: "column",
                gap: "var(--space-3)",
              }}
            >
              <h3 id="quick-supplier-title" style={{ margin: 0, fontSize: "var(--text-lg)" }}>
                {t("inv.quickSupplierTitle")}
              </h3>
              {quickSupplierError && (
                <div
                  role="alert"
                  style={{
                    padding: "var(--space-2)",
                    border: "var(--border-thin) solid var(--red)",
                    color: "var(--red)",
                    fontSize: "var(--text-sm)",
                  }}
                >
                  {quickSupplierError}
                </div>
              )}
              <Field label={t("inv.supplierName")}>
                <TextInput
                  autoFocus
                  value={quickSupplierName}
                  onChange={(e) => setQuickSupplierName(e.target.value)}
                  placeholder={t("sup.namePlaceholder")}
                />
              </Field>
              <Field label={t("inv.phoneOptional")}>
                <TextInput
                  mono
                  value={quickSupplierPhone}
                  onChange={(e) => setQuickSupplierPhone(e.target.value)}
                  placeholder={t("sup.phonePlaceholder")}
                />
              </Field>
              <Field label={t("inv.suppliesOptional")}>
                <TextInput
                  value={quickSupplierSupplies}
                  onChange={(e) => setQuickSupplierSupplies(e.target.value)}
                  placeholder={t("sup.suppliesPlaceholder")}
                />
              </Field>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: "var(--space-2)", marginTop: "var(--space-2)" }}>
                <Button type="button" variant="secondary" onClick={() => setQuickSupplierOpen(false)}>
                  {t("common.cancel")}
                </Button>
                <Button type="submit" variant="primary" disabled={quickSupplierSaving}>
                  {quickSupplierSaving ? t("inv.saving") : t("inv.createSupplier")}
                </Button>
              </div>
            </form>
          </div>
        )}

        {/* CSV Import Modal */}
        {csvOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="csv-import-title"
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
              onSubmit={handleCsvImport}
              style={{
                background: "var(--paper-hi)",
                border: "var(--border-thick) solid var(--ink)",
                padding: "var(--space-6)",
                width: "540px",
                maxWidth: "94vw",
                display: "flex",
                flexDirection: "column",
                gap: "var(--space-4)",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <h3 id="csv-import-title" style={{ margin: 0, fontSize: "var(--text-lg)" }}>
                  {t("inv.csvTitle")}
                </h3>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() =>
                    setCsvText(
                      "name,code,category,cost,price,quantity,reorder_level,unit\nMustard Oil 1L,MUST1,Grocery,280.00,330.00,25,8,bottle\nExercise Book,EXB1,Stationery,45.00,60.00,50,15,pcs",
                    )
                  }
                  style={{ fontSize: "var(--text-xs)", padding: "4px 8px" }}
                >
                  {t("inv.fillSample")}
                </Button>
              </div>

              <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                {t("inv.csvFormatHint")}
              </div>

              <Field label={t("inv.defaultCsvSupplier")}>
                <Select
                  aria-label={t("inv.defaultCsvSupplier")}
                  value={csvDefaultSupplierId ?? ""}
                  onChange={(e) =>
                    setCsvDefaultSupplierId(e.target.value ? Number(e.target.value) : null)
                  }
                >
                  <option value="">{t("inv.selectDefaultSupplier")}</option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              </Field>

              <div>
                <input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onload = () => {
                      if (typeof reader.result === "string") setCsvText(reader.result);
                    };
                    reader.readAsText(file);
                  }}
                />
              </div>

              {csvError && (
                <div
                  role="alert"
                  style={{
                    padding: "var(--space-2)",
                    border: "var(--border-thin) solid var(--red)",
                    color: "var(--red)",
                    fontSize: "var(--text-sm)",
                  }}
                >
                  {csvError}
                </div>
              )}

              <textarea
                rows={7}
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
                placeholder="name,code,category,cost,price,quantity,reorder_level"
                style={{
                  width: "100%",
                  padding: "var(--space-2)",
                  border: "var(--border-thin) solid var(--ink)",
                  background: "var(--paper)",
                  fontFamily: "var(--font-mono)",
                  fontSize: "var(--text-xs)",
                }}
              />

              <div style={{ display: "flex", justifyContent: "flex-end", gap: "var(--space-2)" }}>
                <Button type="button" variant="secondary" disabled={csvImporting} onClick={() => setCsvOpen(false)}>
                  {t("common.cancel")}
                </Button>
                <Button type="submit" variant="primary" disabled={csvImporting}>
                  {csvImporting ? t("inv.saving") : t("inv.importRows")}
                </Button>
              </div>
            </form>
          </div>
        )}
        {/* Printable Barcode & Price Labels Sheet Modal */}
        {labelsOpen && (() => {
          const labelsToPrint: ProductDto[] = [];
          for (const p of products) {
            const count = labelCounts[p.id] ?? 0;
            for (let i = 0; i < count; i++) {
              labelsToPrint.push(p);
            }
          }

          return (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="barcode-labels-title"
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
              onClick={() => setLabelsOpen(false)}
            >
              <div
                className="print-sheet"
                onClick={(e) => e.stopPropagation()}
                style={{
                  width: "800px",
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
                  <div>
                    <h3 id="barcode-labels-title" style={{ margin: 0, fontFamily: "var(--font-display)", fontSize: "var(--text-xl)" }}>
                      {t("inv.labelsTitle")}
                    </h3>
                    <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                      {t("inv.labelsHint", { count: labelsToPrint.length })}
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: "var(--space-2)" }}>
                    <Button type="button" variant="secondary" onClick={() => setLabelsOpen(false)}>
                      {t("common.close")}
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={labelsToPrint.length === 0 || savingLabelsPdf}
                      onClick={() => void handleSaveLabelsPdf()}
                    >
                      {savingLabelsPdf ? t("pdf.saving") : t("pdf.saveBtn")}
                    </Button>
                    <Button
                      type="button"
                      variant="primary"
                      disabled={labelsToPrint.length === 0}
                      onClick={handlePrintLabels}
                    >
                      {t("inv.printLabelsSheet")}
                    </Button>
                  </div>
                </div>

                <div
                  className="no-print"
                  style={{
                    maxHeight: "180px",
                    overflowY: "auto",
                    border: "var(--border-thin) solid var(--rule)",
                    background: "var(--paper)",
                    padding: "var(--space-2)",
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))",
                    gap: "var(--space-2)",
                  }}
                >
                  {products.map((p) => (
                    <div key={p.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "6px", fontSize: "var(--text-xs)" }}>
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {p.name}
                      </span>
                      <input
                        type="number"
                        min={0}
                        max={40}
                        aria-label={t("inv.labelCopiesAria", { name: p.name })}
                        value={labelCounts[p.id] ?? 0}
                        onChange={(e) => {
                          const qty = Math.max(0, Math.min(40, parseInt(e.target.value, 10) || 0));
                          setLabelCounts((prev) => ({ ...prev, [p.id]: qty }));
                        }}
                        style={{
                          width: "52px",
                          height: "28px",
                          textAlign: "right",
                          border: "var(--border-thin) solid var(--ink)",
                          background: "var(--paper-hi)",
                          fontFamily: "var(--font-mono)",
                        }}
                      />
                    </div>
                  ))}
                </div>

                {labelsToPrint.length === 0 ? (
                  <div style={{ textAlign: "center", padding: "var(--space-6)", color: "var(--ink-soft)", fontSize: "var(--text-sm)" }}>
                    {t("inv.labelsEmptyHint")}
                  </div>
                ) : (
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(3, 1fr)",
                      gap: "10px",
                    }}
                  >
                    {labelsToPrint.map((p, idx) => {
                      const barcodeVal = p.code || formatFallbackBarcode(p.id);
                      return (
                        <div
                          key={`${p.id}-${idx}`}
                          style={{
                            border: "1px solid #000",
                            padding: "8px 10px",
                            background: "#fff",
                            color: "#000",
                            display: "flex",
                            flexDirection: "column",
                            gap: "4px",
                            breakInside: "avoid",
                          }}
                        >
                          <div style={{ fontWeight: 700, fontSize: "12px", lineHeight: 1.2 }}>{p.name}</div>
                          <BarcodeSvg value={barcodeVal} />
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", fontFamily: "var(--font-mono)", fontSize: "11px" }}>
                            <span>{barcodeVal}</span>
                            <strong style={{ fontSize: "13px" }}>{getCurrencySymbol()} {formatTable(p.price)}</strong>
                          </div>
                          {(p.batchNo || p.expiryDate) && (
                            <div style={{ fontSize: "10px", fontFamily: "var(--font-mono)", color: "#444" }}>
                              {p.batchNo ? t("inv.labelBatchShort", { batch: p.batchNo }) : ""}{" "}
                              {p.expiryDate ? t("inv.labelExpShort", { date: p.expiryDate }) : ""}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          );
        })()}
        {/* Bulk Physical Stocktake Modal */}
        {stocktakeOpen && (() => {
          const needle = stocktakeFilter.trim().toLowerCase();
          const fallbackId = parseFallbackBarcodeId(stocktakeFilter.trim());
          const visibleRows = products.filter((p) => {
            if (!needle) return true;
            return (
              p.name.toLowerCase().includes(needle) ||
              (p.code && p.code.toLowerCase().includes(needle)) ||
              (fallbackId !== null && p.id === fallbackId)
            );
          });

          let changedCount = 0;
          for (const p of products) {
            const raw = (stocktakeCounts[p.id] ?? String(p.quantity)).trim();
            const parsed = Number(raw);
            if (raw !== "" && Number.isFinite(parsed) && Math.abs(roundQty(parsed) - p.quantity) > 1e-9) {
              changedCount += 1;
            }
          }

          return (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="stocktake-modal-title"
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
              onClick={() => !stocktakeSaving && setStocktakeOpen(false)}
            >
              <form
                onSubmit={(e) => {
                  void handleApplyStocktake(e);
                }}
                onClick={(e) => e.stopPropagation()}
                style={{
                  background: "var(--paper-hi)",
                  border: "var(--border-thick) solid var(--ink)",
                  boxShadow: "var(--shadow-frame)",
                  padding: "var(--space-6)",
                  width: "760px",
                  maxWidth: "96vw",
                  maxHeight: "90vh",
                  display: "flex",
                  flexDirection: "column",
                  gap: "var(--space-4)",
                }}
              >
                <div style={{ borderBottom: "var(--border-thin) solid var(--rule)", paddingBottom: "var(--space-3)" }}>
                  <h3 id="stocktake-modal-title" style={{ margin: 0, fontFamily: "var(--font-display)", fontSize: "var(--text-xl)" }}>
                    {t("inv.stocktakeTitle")}
                  </h3>
                  <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)", marginTop: "4px" }}>
                    {t("inv.stocktakeHint")}
                  </div>
                </div>

                {stocktakeError && (
                  <div
                    role="alert"
                    style={{
                      padding: "var(--space-2)",
                      border: "var(--border-thin) solid var(--red)",
                      color: "var(--red)",
                      fontSize: "var(--text-sm)",
                    }}
                  >
                    {stocktakeError}
                  </div>
                )}

                <TextInput
                  aria-label={t("inv.stocktakeScanPlaceholder")}
                  placeholder={t("inv.stocktakeScanPlaceholder")}
                  value={stocktakeFilter}
                  onChange={(e) => setStocktakeFilter(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && visibleRows.length > 0) {
                      e.preventDefault();
                      const first = visibleRows[0]!;
                      const el = stocktakeRowInputRefs.current[first.id];
                      el?.focus();
                      el?.select();
                    }
                  }}
                />

                <div style={{ maxHeight: "340px", overflowY: "auto", border: "var(--border-thin) solid var(--ink)", background: "var(--paper)" }}>
                  <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "var(--text-sm)" }}>
                    <thead>
                      <tr style={{ borderBottom: "var(--border-thin) solid var(--ink)", background: "var(--paper-hi)" }}>
                        <th style={{ textAlign: "left", padding: "8px 10px" }}>{t("inv.colProduct")}</th>
                        <th style={{ textAlign: "right", padding: "8px 10px" }}>{t("inv.stocktakeSystemCol")}</th>
                        <th style={{ textAlign: "right", padding: "8px 10px" }}>{t("inv.stocktakeCountedCol")}</th>
                        <th style={{ textAlign: "right", padding: "8px 10px" }}>{t("inv.stocktakeVarianceCol")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibleRows.map((p) => {
                        const rawVal = stocktakeCounts[p.id] ?? formatQty(p.quantity, p.unit);
                        const numVal = Number(rawVal);
                        const valid = rawVal.trim() !== "" && Number.isFinite(numVal) && numVal >= 0;
                        const variance = valid ? roundQty(roundQty(numVal) - p.quantity) : 0;
                        return (
                          <tr key={p.id} style={{ borderBottom: "var(--border-thin) solid var(--rule)" }}>
                            <td style={{ padding: "8px 10px" }}>
                              <div style={{ fontWeight: 600 }}>{p.name}</div>
                              <div style={{ fontSize: "var(--text-xs)", fontFamily: "var(--font-mono)", color: "var(--ink-soft)" }}>
                                {p.code || formatFallbackBarcode(p.id)} · {p.unit ?? "pcs"}
                              </div>
                            </td>
                            <td style={{ textAlign: "right", padding: "8px 10px", fontFamily: "var(--font-mono)" }}>
                              {formatQty(p.quantity, p.unit)} {p.unit ?? "pcs"}
                            </td>
                            <td style={{ textAlign: "right", padding: "8px 10px" }}>
                              <input
                                ref={(el) => {
                                  stocktakeRowInputRefs.current[p.id] = el;
                                }}
                                type="number"
                                min="0"
                                step={isFractionalUnit(p.unit) ? "0.001" : "1"}
                                aria-label={`${t("inv.stocktakeCountedCol")} ${p.name}`}
                                value={rawVal}
                                onChange={(e) => {
                                  setStocktakeError(null);
                                  const nextVal = e.target.value;
                                  setStocktakeCounts((prev) => ({ ...prev, [p.id]: nextVal }));
                                }}
                                style={{
                                  width: "88px",
                                  height: "32px",
                                  textAlign: "right",
                                  padding: "0 6px",
                                  border: "var(--border-thin) solid var(--ink)",
                                  background: "var(--paper-hi)",
                                  fontFamily: "var(--font-mono)",
                                }}
                              />
                            </td>
                            <td
                              style={{
                                textAlign: "right",
                                padding: "8px 10px",
                                fontFamily: "var(--font-mono)",
                                fontWeight: 700,
                                color:
                                  variance > 0
                                    ? "var(--green)"
                                    : variance < 0
                                      ? "var(--red)"
                                      : "var(--ink-soft)",
                              }}
                            >
                              {variance > 0
                                ? `+${formatQty(variance, p.unit)}`
                                : variance < 0
                                  ? formatQty(variance, p.unit)
                                  : "0"}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <Field label={t("inv.stocktakeNoteLabel")}>
                  <TextInput
                    value={stocktakeNote}
                    onChange={(e) => setStocktakeNote(e.target.value)}
                    placeholder={t("inv.stocktakeNotePlaceholder")}
                  />
                </Field>

                <div style={{ display: "flex", justifyContent: "flex-end", gap: "var(--space-2)" }}>
                  <Button type="button" variant="secondary" disabled={stocktakeSaving} onClick={() => setStocktakeOpen(false)}>
                    {t("common.cancel")}
                  </Button>
                  <Button type="submit" variant="primary" disabled={stocktakeSaving || changedCount === 0}>
                    {changedCount > 0
                      ? t("inv.stocktakeApplyBtn", { count: changedCount })
                      : t("inv.stocktakeApplyBtnNone")}
                  </Button>
                </div>
              </form>
            </div>
          );
        })()}
      </PageFrame>
    </>
  );
}
