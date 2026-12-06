import React, { useEffect, useState, useMemo, useRef, useCallback } from "react";
import { useSearchParams } from "react-router-dom";
import type { UserRole } from "@shared/ipc/auth";
import type {
  InventoryCsvRowInput,
  ProductDto,
  ProductInput,
  StockAdjustmentDto,
  StockAdjustmentReason,
} from "@shared/ipc/inventory";
import { ApiCallError, call } from "../api";
import { DataTable, type Column } from "../components/DataTable";
import { Panel } from "../components/Panel";
import { Stamp, type StampKind } from "../components/Stamp";
import { Button, Chip, Field, TextInput, Select } from "../components/Controls";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Loading } from "../components/EmptyState";
import { useToast } from "../components/Toast";
import { PageHeader } from "../components/PageHeader";
import { PageFrame } from "../components/PageFrame";
import { NavBar } from "../components/NavBar";
import { useSession } from "../session";
import { paisaToRupeesString, rupeesToPaisa, formatTable } from "../money";
import { todayDb } from "../dates";

interface SupplierOption {
  id: number;
  name: string;
}

interface ProductFormData {
  id?: number;
  name: string;
  code: string;
  category: string;
  supplierId: number | null;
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
  supplierId: null,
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

function encodeBarcodeBars(text: string): number[] {
  const input = text || "000000";
  const widths: number[] = [2, 1, 2];
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    for (let b = 0; b < 5; b++) {
      widths.push(((code >> b) & 1) === 1 ? 2.5 : 1.2);
    }
  }
  widths.push(2, 1, 2);
  return widths;
}

function BarcodeSvg({ value }: { value: string }): React.JSX.Element {
  const bars = encodeBarcodeBars(value);
  let x = 2;
  const rects: React.JSX.Element[] = [];
  bars.forEach((w, idx) => {
    if (idx % 2 === 0) {
      rects.push(<rect key={idx} x={x} y={2} width={w} height={32} fill="#111" />);
    }
    x += w + 1;
  });
  return (
    <svg
      viewBox={`0 0 ${Math.max(80, x + 2)} 36`}
      style={{ width: "100%", height: "34px", display: "block" }}
      aria-label={`Barcode ${value}`}
    >
      {rects}
    </svg>
  );
}

export function InventoryPage(): React.JSX.Element {
  const [searchParams, setSearchParams] = useSearchParams();
  const { success, error: toastError } = useToast();
  const session = useSession();

  const [role, setRole] = useState<UserRole>(session?.role ?? "owner");
  const isOwner = role === "owner";

  const [products, setProducts] = useState<ProductDto[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [lowOnly, setLowOnly] = useState(false);
  const [expiringOnly, setExpiringOnly] = useState(false);

  const [selectedProduct, setSelectedProduct] = useState<ProductDto | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [formData, setFormData] = useState<ProductFormData>(emptyFormData);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [isDirty, setIsDirty] = useState(false);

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
  const [adjustments, setAdjustments] = useState<StockAdjustmentDto[]>([]);

  // CSV bulk import modal
  const [csvOpen, setCsvOpen] = useState(false);
  const [csvText, setCsvText] = useState("");
  const [csvError, setCsvError] = useState<string | null>(null);

  // Printable barcode label modal
  const [labelsOpen, setLabelsOpen] = useState(false);
  const [labelCounts, setLabelCounts] = useState<Record<number, number>>({});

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
    } catch (err: unknown) {
      if (err instanceof ApiCallError && err.code === "FORBIDDEN") {
        return;
      }
      toastError(err instanceof Error ? err.message : "Failed to load suppliers.");
    }
  }, [toastError]);

  const loadProducts = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const list = await call("inventory:list", {
        search: debouncedSearch,
        category: selectedCategory,
        lowOnly,
        ...(expiringOnly ? { expiringOnly: true } : {}),
      });
      setProducts(list);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Failed to load inventory";
      setError(message);
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, selectedCategory, lowOnly, expiringOnly]);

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

  const loadAdjustments = useCallback((productId: number) => {
    call("inventory:adjustments", { productId })
      .then((res) => {
        if (Array.isArray(res)) setAdjustments(res);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (selectedProduct && !isNew) {
      loadAdjustments(selectedProduct.id);
    } else {
      setAdjustments([]);
    }
  }, [selectedProduct, isNew, loadAdjustments]);

  const selectProductInternal = useCallback(
    (prod: ProductDto | null, brandNew: boolean) => {
      setSelectedProduct(prod);
      setIsNew(brandNew);
      setFieldErrors({});
      setIsDirty(false);
      if (brandNew) {
        setFormData({
          ...emptyFormData,
          category: selectedCategory ?? (categories.length > 0 ? (categories[0] ?? "") : ""),
        });
      } else if (prod) {
        setFormData({
          id: prod.id,
          name: prod.name,
          code: prod.code ?? "",
          category: prod.category,
          supplierId: prod.supplierId,
          costRupees: paisaToRupeesString(prod.cost),
          priceRupees: paisaToRupeesString(prod.price),
          quantity: String(prod.quantity),
          reorderLevel: String(prod.reorderLevel),
          batchNo: prod.batchNo ?? "",
          expiryDate: prod.expiryDate ?? "",
        });
      }
    },
    [categories, selectedCategory]
  );

  useEffect(() => {
    if (!adjustOpen && !csvOpen && !labelsOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      if (adjustOpen) setAdjustOpen(false);
      if (csvOpen) setCsvOpen(false);
      if (labelsOpen) setLabelsOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [adjustOpen, csvOpen, labelsOpen]);

  // Handle URL query parameter ?product=<id>
  useEffect(() => {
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

  const handleFieldChange = (field: keyof ProductFormData, value: string | number | null) => {
    setIsDirty(true);
    setFormData((prev) => ({ ...prev, [field]: value }));
    if (fieldErrors[field]) {
      setFieldErrors((prev) => {
        const next = { ...prev };
        delete next[field];
        return next;
      });
    }
  };

  // Warning when price < cost
  const priceBelowCostWarning = useMemo(() => {
    try {
      const c = rupeesToPaisa(formData.costRupees);
      const p = rupeesToPaisa(formData.priceRupees);
      if (p < c) {
        return "Price is lower than cost. You will lose money on each sale.";
      }
    } catch {
      // Input is being edited or invalid
    }
    return null;
  }, [formData.costRupees, formData.priceRupees]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFieldErrors({});

    let costPaisa: number;
    let pricePaisa: number;
    let qty: number;
    let reorder: number;

    const errors: Record<string, string> = {};

    if (!formData.name.trim()) {
      errors["name"] = "Name is required.";
    }
    if (!formData.category.trim()) {
      errors["category"] = "Category is required.";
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
    if (!Number.isInteger(qtyNum) || qtyNum < 0 || formData.quantity.trim() === "") {
      errors["quantity"] = "Enter a whole number of 0 or more.";
      qty = 0;
    } else {
      qty = qtyNum;
    }

    const reorderNum = Number(formData.reorderLevel);
    if (!Number.isInteger(reorderNum) || reorderNum < 0 || formData.reorderLevel.trim() === "") {
      errors["reorderLevel"] = "Enter a whole number of 0 or more.";
      reorder = 0;
    } else {
      reorder = reorderNum;
    }

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }

    const payload: ProductInput = {
      id: isNew ? undefined : formData.id,
      name: formData.name.trim(),
      code: formData.code.trim() ? formData.code.trim() : null,
      category: formData.category.trim(),
      supplierId: formData.supplierId || null,
      cost: costPaisa,
      price: pricePaisa,
      quantity: qty,
      reorderLevel: reorder,
      batchNo: formData.batchNo.trim() ? formData.batchNo.trim() : null,
      expiryDate: formData.expiryDate.trim() ? formData.expiryDate.trim() : null,
    };

    try {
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
      selectProductInternal(res.product, false);
      setSearchParams({ product: String(res.product.id) });
    } catch (err: unknown) {
      if (err instanceof ApiCallError && err.fields) {
        setFieldErrors(err.fields);
      } else {
        const msg = err instanceof Error ? err.message : "Failed to save product.";
        toastError(msg);
      }
    }
  };

  const handleDelete = async () => {
    if (!selectedProduct) return;
    try {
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
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to delete product.";
      toastError(msg);
    }
  };

  const handleAdjustStock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProduct) return;
    setAdjustError(null);
    const delta = Number(adjustDelta);
    if (!Number.isInteger(delta) || delta === 0) {
      setAdjustError("Enter a non-zero whole number (e.g. -2 or 5).");
      return;
    }
    try {
      const res = await call("inventory:adjustStock", {
        productId: selectedProduct.id,
        delta,
        reason: adjustReason,
        note: adjustNote.trim() || null,
      });
      setAdjustOpen(false);
      setAdjustDelta("-1");
      setAdjustNote("");
      success("Stock adjusted.");
      await loadProducts();
      selectProductInternal(res.product, false);
      loadAdjustments(res.product.id);
    } catch (err) {
      setAdjustError(err instanceof Error ? err.message : "Failed to adjust stock.");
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
      const quantity = Math.max(0, Math.floor(Number(cols[5] || "0")));
      const reorderLevel = Math.max(0, Math.floor(Number(cols[6] || "5")));
      rows.push({ name, code, category, cost, price, quantity, reorderLevel });
    }
    return rows;
  };

  const handleCsvImport = async (e: React.FormEvent) => {
    e.preventDefault();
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
    try {
      const res = await call("inventory:importCsv", { rows });
      setCsvOpen(false);
      setCsvText("");
      success(`Imported ${res.created} new and updated ${res.updated} existing product(s).`);
      await Promise.all([loadCategories(), loadProducts()]);
    } catch (err) {
      setCsvError(err instanceof Error ? err.message : "Import failed.");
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

  const today = todayDb();

  const columns: Column<ProductDto>[] = [
    {
      header: "Product",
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
                {p.batchNo ? `Batch ${p.batchNo}` : ""}
                {p.batchNo && p.expiryDate ? " · " : ""}
                {p.expiryDate ? `Exp ${p.expiryDate}` : ""}
                {expState === "EXPIRED" && " · EXPIRED"}
                {expState === "EXPIRING_SOON" && " · EXPIRING SOON"}
              </div>
            )}
          </div>
        );
      },
    },
    {
      header: "Category",
      render: (p) => <span style={{ color: "var(--ink-soft)" }}>{p.category}</span>,
    },
    {
      header: "Qty",
      align: "right",
      mono: true,
      render: (p) => {
        const isAlert = p.status === "LOW" || p.status === "OUT";
        return (
          <span
            style={{
              fontWeight: 700,
              color: isAlert ? "var(--red)" : "var(--ink)",
            }}
          >
            {p.quantity}
          </span>
        );
      },
    },
    ...(isOwner
      ? [
          {
            header: "Cost",
            align: "right" as const,
            mono: true,
            render: (p: ProductDto) => formatTable(p.cost),
          },
        ]
      : []),
    {
      header: "Price",
      align: "right",
      mono: true,
      render: (p) => formatTable(p.price),
    },
    {
      header: "Status",
      render: (p) => {
        const kind: StampKind =
          p.status === "IN_STOCK" ? "in-stock" : p.status === "LOW" ? "low" : "out";
        const label = p.status === "IN_STOCK" ? "IN STOCK" : p.status;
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
                Edit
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
          title="Inventory"
          subtitle={
            isOwner
              ? "Products, stock levels and prices"
              : "Stock availability and selling prices (read-only)"
          }
          right={
            <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap" }}>
              <Button
                variant="secondary"
                onClick={handleOpenLabels}
                disabled={products.length === 0}
                style={{ minHeight: "40px" }}
              >
                Print labels
              </Button>
              {isOwner && (
                <>
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setCsvError(null);
                      setCsvOpen(true);
                    }}
                    style={{ minHeight: "40px" }}
                  >
                    Import CSV
                  </Button>
                  <Button
                    variant="primary"
                    onClick={() => requestSelectProduct(null, true)}
                    style={{ minHeight: "40px" }}
                  >
                    Add product
                  </Button>
                </>
              )}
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
              <TextInput
                aria-label="Search inventory"
                placeholder="Search by name or code"
                value={search}
                onChange={(e) => handleSearchChange(e.target.value)}
                style={{ width: "100%", minHeight: "40px" }}
              />

              <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap" }}>
                <Chip
                  selected={selectedCategory === null && !lowOnly && !expiringOnly}
                  onClick={() => {
                    setSelectedCategory(null);
                    setLowOnly(false);
                    setExpiringOnly(false);
                  }}
                >
                  All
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
                  selected={lowOnly}
                  onClick={() => {
                    setLowOnly((prev) => !prev);
                  }}
                >
                  Low stock only
                </Chip>
                <Chip
                  selected={expiringOnly}
                  onClick={() => {
                    setExpiringOnly((prev) => !prev);
                  }}
                >
                  Expiring / expired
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
                onRowClick={isOwner ? (p) => requestSelectProduct(p, false) : undefined}
                emptyTitle={
                  products.length === 0 && !debouncedSearch && !selectedCategory && !lowOnly
                    ? "No products yet"
                    : "No products match"
                }
                emptyHint={
                  products.length === 0 && !debouncedSearch && !selectedCategory && !lowOnly
                    ? isOwner
                      ? "Add your first product with the button above."
                      : "Ask the shop owner to add products."
                    : "Try a different search or filter."
                }
              />
            )}
          </section>

          {/* Right section: Panel */}
          {isOwner && (selectedProduct || isNew) && (
            <div style={{ flex: "2 1 320px", minWidth: "300px" }}>
              <Panel title={isNew ? "New product" : "Edit product"}>
                <form
                  onSubmit={handleSave}
                  style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}
                >
                  <Field label="Name" error={fieldErrors["name"]}>
                    <TextInput
                      value={formData.name}
                      onChange={(e) => handleFieldChange("name", e.target.value)}
                      placeholder="e.g. Basmati Rice 5kg"
                    />
                  </Field>

                  <Field label="Code (optional)" error={fieldErrors["code"]}>
                    <TextInput
                      mono
                      value={formData.code}
                      onChange={(e) => handleFieldChange("code", e.target.value)}
                      placeholder="e.g. RICE5"
                    />
                  </Field>

                  <div style={{ display: "flex", gap: "var(--space-3)" }}>
                    <div style={{ flex: 1 }}>
                      <Field label="Category" error={fieldErrors["category"]}>
                        <TextInput
                          list="categories-datalist"
                          value={formData.category}
                          onChange={(e) => handleFieldChange("category", e.target.value)}
                          placeholder="Category"
                        />
                        <datalist id="categories-datalist">
                          {categories.map((cat) => (
                            <option key={cat} value={cat} />
                          ))}
                        </datalist>
                      </Field>
                    </div>

                    <div style={{ flex: 1 }}>
                      <Field label="Supplier" error={fieldErrors["supplierId"]}>
                        <Select
                          value={formData.supplierId ?? ""}
                          onChange={(e) =>
                            handleFieldChange(
                              "supplierId",
                              e.target.value ? Number(e.target.value) : null
                            )
                          }
                        >
                          <option value="">No supplier</option>
                          {suppliers.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name}
                            </option>
                          ))}
                        </Select>
                      </Field>
                    </div>
                  </div>

                  <div style={{ display: "flex", gap: "var(--space-3)" }}>
                    <div style={{ flex: 1 }}>
                      <Field label="Cost (Rs.)" error={fieldErrors["cost"]}>
                        <TextInput
                          mono
                          value={formData.costRupees}
                          onChange={(e) => handleFieldChange("costRupees", e.target.value)}
                          placeholder="0.00"
                        />
                      </Field>
                    </div>

                    <div style={{ flex: 1 }}>
                      <Field label="Price (Rs.)" error={fieldErrors["price"]}>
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

                  <div style={{ display: "flex", gap: "var(--space-3)" }}>
                    <div style={{ flex: 1 }}>
                      <Field label="Quantity" error={fieldErrors["quantity"]}>
                        <TextInput
                          mono
                          type="number"
                          min="0"
                          step="1"
                          value={formData.quantity}
                          onChange={(e) => handleFieldChange("quantity", e.target.value)}
                        />
                      </Field>
                    </div>

                    <div style={{ flex: 1 }}>
                      <Field label="Reorder at" error={fieldErrors["reorderLevel"]}>
                        <TextInput
                          mono
                          type="number"
                          min="0"
                          step="1"
                          value={formData.reorderLevel}
                          onChange={(e) => handleFieldChange("reorderLevel", e.target.value)}
                        />
                      </Field>
                    </div>
                  </div>

                  <div style={{ display: "flex", gap: "var(--space-3)" }}>
                    <div style={{ flex: 1 }}>
                      <Field label="Batch no. (optional)" error={fieldErrors["batchNo"]}>
                        <TextInput
                          mono
                          value={formData.batchNo}
                          onChange={(e) => handleFieldChange("batchNo", e.target.value)}
                          placeholder="e.g. B-2611"
                        />
                      </Field>
                    </div>
                    <div style={{ flex: 1 }}>
                      <Field label="Expiry date (optional)" error={fieldErrors["expiryDate"]}>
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
                          onClick={() => setDeleteConfirmOpen(true)}
                          style={{ flex: 1 }}
                        >
                          Delete
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => {
                            setAdjustError(null);
                            setAdjustOpen(true);
                          }}
                          style={{ flex: 1 }}
                        >
                          Adjust stock
                        </Button>
                      </>
                    )}
                    <Button type="submit" variant="primary" style={{ flex: 2 }}>
                      Save changes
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
                      Recent stock adjustments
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
              </Panel>
            </div>
          )}
        </div>

        {/* Confirm discard changes dialog */}
        <ConfirmDialog
          open={pendingSelection !== null}
          title="Discard unsaved changes?"
          message="You have unsaved changes in this form. If you continue, your changes will be lost."
          confirmLabel="Discard changes"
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
          title="Delete product"
          message={`Are you sure you want to delete ${selectedProduct?.name}?`}
          confirmLabel="Delete"
          destructive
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
                Adjust stock: {selectedProduct.name}
              </h3>
              <div style={{ fontSize: "var(--text-sm)", color: "var(--ink-soft)" }}>
                Current stock: <strong>{selectedProduct.quantity}</strong>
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
              <Field label="Reason">
                <Select
                  value={adjustReason}
                  onChange={(e) => setAdjustReason(e.target.value as StockAdjustmentReason)}
                >
                  <option value="DAMAGED">Damaged</option>
                  <option value="EXPIRED">Expired</option>
                  <option value="RETURN">Customer return (+)</option>
                  <option value="COUNT_CORRECTION">Physical count correction</option>
                </Select>
              </Field>
              <Field label="Quantity change (+/-)">
                <TextInput
                  mono
                  type="number"
                  step="1"
                  value={adjustDelta}
                  onChange={(e) => setAdjustDelta(e.target.value)}
                />
              </Field>
              <Field label="Note (optional)">
                <TextInput
                  value={adjustNote}
                  onChange={(e) => setAdjustNote(e.target.value)}
                  placeholder="Reason details"
                />
              </Field>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: "var(--space-2)" }}>
                <Button type="button" variant="secondary" onClick={() => setAdjustOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary">
                  Apply adjustment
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
                  Bulk import products (CSV)
                </h3>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() =>
                    setCsvText(
                      "name,code,category,cost,price,quantity,reorder_level\nMustard Oil 1L,MUST1,Grocery,280.00,330.00,25,8\nExercise Book,EXB1,Stationery,45.00,60.00,50,15",
                    )
                  }
                  style={{ fontSize: "var(--text-xs)", padding: "4px 8px" }}
                >
                  Fill sample
                </Button>
              </div>

              <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                Format: <code>name,code,category,cost,price,quantity,reorder_level</code> (costs/prices in Rs.). Matching codes or names update existing stock.
              </div>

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
                <Button type="button" variant="secondary" onClick={() => setCsvOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary">
                  Import rows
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
                      Barcode &amp; Price Labels (A4 Sheet)
                    </h3>
                    <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                      Choose label copies per product and print onto sticker sheets ({labelsToPrint.length} labels queued)
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: "var(--space-2)" }}>
                    <Button type="button" variant="secondary" onClick={() => setLabelsOpen(false)}>
                      Close
                    </Button>
                    <Button
                      type="button"
                      variant="primary"
                      disabled={labelsToPrint.length === 0}
                      onClick={handlePrintLabels}
                    >
                      Print labels sheet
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
                        aria-label={`Label copies for ${p.name}`}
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
                    Set label count &gt; 0 on any product above to preview and print.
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
                      const barcodeVal = p.code || `SB-${String(p.id).padStart(4, "0")}`;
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
                            <strong style={{ fontSize: "13px" }}>Rs. {formatTable(p.price)}</strong>
                          </div>
                          {(p.batchNo || p.expiryDate) && (
                            <div style={{ fontSize: "10px", fontFamily: "var(--font-mono)", color: "#444" }}>
                              {p.batchNo ? `B:${p.batchNo}` : ""} {p.expiryDate ? `Exp:${p.expiryDate}` : ""}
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
      </PageFrame>
    </>
  );
}
