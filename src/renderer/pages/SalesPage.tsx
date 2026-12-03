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
import {
  formatTable,
  formatCard,
  paisaToRupeesString,
  rupeesToPaisa,
} from "../../main/domain/money";
import { nowDbDateTime, dbToInput, inputToDb, formatLong } from "../../main/domain/dates";
import type { UserRole } from "@shared/ipc/auth";
import type {
  SalePickerProductDto,
  DaySalesDto,
  SaleRowDto,
  SaleBillDto,
  PaymentMethod,
} from "@shared/ipc/sales";
import type { ShopSettingsDto } from "@shared/ipc/settings";

interface CartLine {
  productId: number;
  productName: string;
  quantity: number;
  maxStock: number;
  unitPricePaisa: number;
  unitPriceRupees: string;
}

interface CustomerOption {
  id: number;
  name: string;
  due: number;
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

  // Picker state
  const [products, setProducts] = useState<SalePickerProductDto[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);

  // Commercial POS checkout state
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [shopSettings, setShopSettings] = useState<ShopSettingsDto>(DEFAULT_SETTINGS);
  const [userRole, setUserRole] = useState<UserRole>("owner");
  const [selectedCustomerId, setSelectedCustomerId] = useState<number | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("CASH");
  const [discountRupees, setDiscountRupees] = useState<string>("");
  const [applyTax, setApplyTax] = useState<boolean>(false);

  // Cart / Entry state
  const [whenInput, setWhenInput] = useState<string>(() => dbToInput(nowDbDateTime()));
  const [lines, setLines] = useState<CartLine[]>([]);
  const [ruleError, setRuleError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Receipt / PDF invoice modal state
  const [activeReceipt, setActiveReceipt] = useState<SaleBillDto | null>(null);
  const [receiptMode, setReceiptMode] = useState<PrintBillMode>("receipt");
  const [receiptIsDraft, setReceiptIsDraft] = useState(false);
  const [lastSavedBill, setLastSavedBill] = useState<SaleBillDto | null>(null);

  // Day sales state
  const datePart = useMemo(() => {
    return whenInput ? whenInput.slice(0, 10) : nowDbDateTime().slice(0, 10);
  }, [whenInput]);

  const [daySales, setDaySales] = useState<DaySalesDto | null>(null);

  // Edit dialog state
  const [editingSale, setEditingSale] = useState<SaleRowDto | null>(null);
  const [editQty, setEditQty] = useState<number>(1);
  const [editPriceRupees, setEditPriceRupees] = useState<string>("");
  const [editWhen, setEditWhen] = useState<string>("");
  const [editError, setEditError] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  const editOpenerRef = useRef<HTMLElement | null>(null);

  const closeEditDialog = useCallback(() => {
    setEditingSale(null);
    editOpenerRef.current?.focus();
  }, []);

  // Escape closes the edit dialog and returns focus to the button that opened it.
  useEffect(() => {
    if (!editingSale) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !savingEdit) {
        e.preventDefault();
        closeEditDialog();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [editingSale, savingEdit, closeEditDialog]);

  // Delete dialog state
  const [deletingSaleId, setDeletingSaleId] = useState<number | null>(null);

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
    return () => {
      cancelled = true;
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

  const handleResetNow = () => {
    setWhenInput(dbToInput(nowDbDateTime()));
  };

  const handleAddToCart = (product: SalePickerProductDto) => {
    if (product.quantity <= 0) return;
    setRuleError(null);
    setLines((prev) => {
      const existing = prev.find((l) => l.productId === product.id);
      if (existing) {
        if (existing.quantity >= product.quantity) return prev;
        return prev.map((l) =>
          l.productId === product.id ? { ...l, quantity: l.quantity + 1 } : l,
        );
      }
      return [
        ...prev,
        {
          productId: product.id,
          productName: product.name,
          quantity: 1,
          maxStock: product.quantity,
          unitPricePaisa: product.price,
          unitPriceRupees: paisaToRupeesString(product.price),
        },
      ];
    });
  };

  const handleBarcodeEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    const query = search.trim().toLowerCase();
    if (!query) return;

    const exactCode = products.find(
      (p) => p.code && p.code.toLowerCase() === query && p.quantity > 0,
    );
    const inStockMatches = products.filter((p) => p.quantity > 0);
    const target = exactCode ?? (inStockMatches.length === 1 ? inStockMatches[0] : undefined);

    if (target) {
      e.preventDefault();
      handleAddToCart(target);
      setSearch("");
      toast.success(`Added ${target.name}`);
    }
  };

  const handleQuantityChange = (productId: number, qty: number) => {
    setRuleError(null);
    setLines((prev) =>
      prev.map((l) => {
        if (l.productId !== productId) return l;
        const validQty = Math.max(1, Math.min(l.maxStock, qty));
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
    return lines.reduce((acc, l) => acc + l.quantity * l.unitPricePaisa, 0);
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

  const handleSaveSales = async () => {
    if (lines.length === 0 || saving) return;
    if (paymentMethod === "CREDIT" && !selectedCustomerId) {
      setRuleError("Select a customer to record a Credit (Khata) sale.");
      return;
    }

    setRuleError(null);
    setSaving(true);

    try {
      const soldAtDb = inputToDb(whenInput);
      const payloadLines = lines.map((l) => ({
        productId: l.productId,
        quantity: l.quantity,
        unitPrice: l.unitPricePaisa,
      }));

      const savedDay = await call("sales:save", {
        soldAt: soldAtDb,
        lines: payloadLines,
        customerId: selectedCustomerId,
        paymentMethod,
        discount: discountPaisa,
        applyTax,
        taxRate: applyTax ? shopSettings.defaultTaxRate : 0,
      });

      const count = lines.length;
      const latestBill = savedDay?.bills?.[0] ?? null;
      if (latestBill) {
        setLastSavedBill(latestBill);
      }

      toast.success(`Saved ${count} item(s).`);
      setLines([]);
      setDiscountRupees("");
      setPaymentMethod("CASH");
      setSelectedCustomerId(null);
      await Promise.all([loadProducts(), loadDaySales(datePart)]);
    } catch (err) {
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
      subtotal: cartSubtotal,
      discount: discountPaisa,
      taxRate: applyTax ? shopSettings.defaultTaxRate : 0,
      taxAmount: taxAmountPaisa,
      total: cartTotal,
      items: lines.map((l) => ({
        productId: l.productId,
        productName: l.productName,
        quantity: l.quantity,
        unitPrice: l.unitPricePaisa,
        lineTotal: l.quantity * l.unitPricePaisa,
      })),
    };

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

  const handleOpenEdit = (r: SaleRowDto) => {
    editOpenerRef.current = document.activeElement as HTMLElement | null;
    setEditingSale(r);
    setEditQty(r.quantity);
    setEditPriceRupees(paisaToRupeesString(r.unitPrice));
    setEditWhen(dbToInput(r.soldAt));
    setEditError(null);
  };

  const handleSaveEdit = async () => {
    if (!editingSale || savingEdit) return;
    setEditError(null);
    setSavingEdit(true);

    try {
      const paisa = rupeesToPaisa(editPriceRupees);
      const soldAtDb = inputToDb(editWhen);

      await call("sales:update", {
        id: editingSale.id,
        quantity: editQty,
        unitPrice: paisa,
        soldAt: soldAtDb,
      });

      toast.success("Sale updated.");
      setEditingSale(null);
      await Promise.all([loadProducts(), loadDaySales(datePart)]);
    } catch (err) {
      if (err instanceof ApiCallError) {
        setEditError(err.message);
      } else {
        setEditError("Something went wrong. Please try again.");
      }
    } finally {
      setSavingEdit(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (deletingSaleId === null) return;
    try {
      await call("sales:delete", { id: deletingSaleId });
      toast.success("Sale deleted. Stock restored.");
      setDeletingSaleId(null);
      await Promise.all([loadProducts(), loadDaySales(datePart)]);
    } catch (err) {
      if (err instanceof ApiCallError) {
        toast.error(err.message);
      } else {
        toast.error("Something went wrong. Please try again.");
      }
    }
  };

  const daySaleColumns: Column<SaleRowDto>[] = useMemo(() => {
    const cols: Column<SaleRowDto>[] = [
      {
        header: "Time",
        mono: true,
        render: (r) => r.soldAt.slice(11, 16),
      },
      {
        header: "Product",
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
        header: "Qty",
        align: "right",
        mono: true,
        render: (r) => r.quantity,
      },
      {
        header: "Unit price",
        align: "right",
        mono: true,
        render: (r) => formatTable(r.unitPrice),
      },
      {
        header: "Line total",
        align: "right",
        mono: true,
        render: (r) => formatTable(r.lineTotal),
      },
    ];

    if (userRole === "owner") {
      cols.push({
        header: "Profit",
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
              Receipt
            </Button>
          )}
          {userRole === "owner" && (
            <>
              <Button
                variant="secondary"
                onClick={() => handleOpenEdit(r)}
                style={{ padding: "var(--space-1) var(--space-2)", fontSize: "var(--text-xs)" }}
              >
                Edit
              </Button>
              <Button
                variant="secondary"
                onClick={() => setDeletingSaleId(r.id)}
                style={{
                  padding: "var(--space-1) var(--space-2)",
                  fontSize: "var(--text-xs)",
                  color: "var(--red)",
                }}
              >
                Delete
              </Button>
            </>
          )}
        </div>
      ),
    });

    return cols;
  }, [userRole, handleOpenReceiptByNo]);

  const productColumns: Column<SalePickerProductDto>[] = [
    {
      header: "Product",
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
      header: "Stock",
      align: "right",
      render: (p) => (
        <span
          style={{
            fontWeight: 700,
            fontFamily: "var(--font-mono)",
            color: p.quantity <= 0 ? "var(--red)" : "inherit",
          }}
        >
          {p.quantity <= 0 ? "Out" : p.quantity}
        </span>
      ),
    },
    {
      header: "Price",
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
          Add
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
          title="Sales"
          subtitle="Scan barcode or pick items, apply discount/VAT, and print PDF invoices"
          right={
            lastSavedBill ? (
              <div style={{ display: "flex", gap: "var(--space-2)" }}>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setReceiptMode("invoice");
                    setReceiptIsDraft(false);
                    setActiveReceipt(lastSavedBill);
                  }}
                >
                  Last invoice ({lastSavedBill.billNo})
                </Button>
              </div>
            ) : undefined
          }
        />

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1.15fr 1fr",
            gap: "var(--space-6)",
            marginBottom: "var(--space-8)",
          }}
        >
          {/* Left column: Product picker */}
          <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
            <TextInput
              placeholder="Scan barcode or search product / code (Enter to quick-add)"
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
                All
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
                emptyTitle="No products match"
                emptyHint="Try a different search or filter."
              />
            </div>
          </div>

          {/* Right column: Sale entry panel */}
          <Panel title="Sale entry">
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
                  When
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
                    Now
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
                    Customer
                  </label>
                  <Select
                    id="sales-customer-select"
                    value={selectedCustomerId ?? ""}
                    onChange={(e) =>
                      setSelectedCustomerId(e.target.value ? Number(e.target.value) : null)
                    }
                  >
                    <option value="">Walk-in customer</option>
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
                    Payment
                  </span>
                  <div style={{ display: "flex", gap: "var(--space-1)" }}>
                    {(["CASH", "QR", "CREDIT"] as const).map((method) => (
                      <Chip
                        key={method}
                        selected={paymentMethod === method}
                        onClick={() => {
                          setRuleError(null);
                          setPaymentMethod(method);
                        }}
                      >
                        {method === "QR" ? "QR" : method === "CREDIT" ? "Credit" : "Cash"}
                      </Chip>
                    ))}
                  </div>
                </div>
              </div>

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
                    No items added yet. Pick products from the left.
                  </div>
                ) : (
                  lines.map((l) => {
                    const lineTotal = l.quantity * l.unitPricePaisa;
                    return (
                      <div
                        key={l.productId}
                        style={{
                          display: "grid",
                          gridTemplateColumns: "1.5fr 100px 90px 80px 32px",
                          gap: "var(--space-2)",
                          alignItems: "center",
                          padding: "var(--space-2) 0",
                          borderBottom: "var(--border-thin) solid var(--rule)",
                        }}
                      >
                        <span style={{ fontWeight: 600, fontSize: "var(--text-sm)" }}>
                          {l.productName}
                        </span>

                        {/* Qty minus / input / plus */}
                        <div style={{ display: "flex", alignItems: "center", gap: "2px" }}>
                          <button
                            type="button"
                            onClick={() => handleQuantityChange(l.productId, l.quantity - 1)}
                            disabled={l.quantity <= 1}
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
                            min="1"
                            max={l.maxStock}
                            value={l.quantity}
                            onChange={(e) =>
                              handleQuantityChange(l.productId, parseInt(e.target.value, 10) || 1)
                            }
                            style={{
                              width: "40px",
                              height: "28px",
                              textAlign: "center",
                              border: "var(--border-thin) solid var(--ink)",
                              background: "var(--paper-hi)",
                              fontFamily: "var(--font-mono)",
                            }}
                          />
                          <button
                            type="button"
                            onClick={() => handleQuantityChange(l.productId, l.quantity + 1)}
                            disabled={l.quantity >= l.maxStock}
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
                          title="Remove item"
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
                    Discount (Rs.)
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
                  <span>Add VAT ({shopSettings.defaultTaxRate}%)</span>
                </label>
              </div>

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
                      Sub {formatTable(cartSubtotal)}
                      {discountPaisa > 0 ? ` · Disc -${formatTable(discountPaisa)}` : ""}
                      {taxAmountPaisa > 0 ? ` · VAT +${formatTable(taxAmountPaisa)}` : ""}
                    </div>
                  )}
                  <div
                    style={{
                      fontSize: "var(--text-xs)",
                      color: "var(--ink-soft)",
                      textTransform: "uppercase",
                    }}
                  >
                    Total
                  </div>
                  <div
                    style={{
                      fontFamily: "var(--font-mono)",
                      fontSize: "var(--text-xl)",
                      fontWeight: 700,
                    }}
                  >
                    Rs. {formatTable(cartTotal)}
                  </div>
                </div>
                <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap" }}>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={lines.length === 0 || saving}
                    onClick={handleOpenCurrentInvoice}
                  >
                    Print PDF invoice
                  </Button>
                  <Button
                    variant="primary"
                    disabled={lines.length === 0 || saving}
                    onClick={handleSaveSales}
                  >
                    Save sales
                  </Button>
                </div>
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
              Sales on {formatLong(datePart)}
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
            <StatCard label="Total sales" value={formatCard(daySales?.total ?? 0)} tone="default" />
            {userRole === "owner" && (
              <StatCard
                label="Profit"
                value={formatCard(daySales?.profit ?? 0)}
                tone={(daySales?.profit ?? 0) >= 0 ? "good" : "bad"}
              />
            )}
            <StatCard label="Sale rows" value={daySales?.count ?? 0} tone="default" />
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
              By hour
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
                valueFormatter={(val) => `Rs. ${formatTable(val)}`}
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
                Bills & Receipts
              </span>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))",
                  gap: "var(--space-3)",
                }}
              >
                {dayBills.map((b) => (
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
                    }}
                  >
                    <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
                      <div style={{ fontFamily: "var(--font-mono)", fontWeight: 700, fontSize: "var(--text-sm)" }}>
                        {b.billNo} · {b.soldAt.slice(11, 16)}
                      </div>
                      <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-soft)" }}>
                        {b.customerName ?? "Walk-in"} · {b.paymentMethod}
                      </div>
                      <div style={{ fontFamily: "var(--font-mono)", fontWeight: 600, fontSize: "var(--text-sm)" }}>
                        Rs. {formatTable(b.total)}
                      </div>
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: "var(--space-2)" }}>
                      <Stamp kind={b.paymentMethod === "CREDIT" ? "due" : "paid"} />
                      <div style={{ display: "flex", gap: "var(--space-1)" }}>
                        <Button
                          variant="secondary"
                          onClick={() => {
                            setReceiptMode("invoice");
                            setReceiptIsDraft(false);
                            setActiveReceipt(b);
                          }}
                          style={{ padding: "2px var(--space-2)", fontSize: "var(--text-xs)" }}
                        >
                          PDF
                        </Button>
                        <Button
                          variant="secondary"
                          onClick={() => {
                            setReceiptMode("receipt");
                            setReceiptIsDraft(false);
                            setActiveReceipt(b);
                          }}
                          style={{ padding: "2px var(--space-2)", fontSize: "var(--text-xs)" }}
                        >
                          Print
                        </Button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Table of the day's rows */}
          <div style={{ border: "var(--border-thin) solid var(--ink)" }}>
            {!daySales || daySales.rows.length === 0 ? (
              <EmptyState
                title="No sales on this day"
                hint="Pick products above and save to record some."
              />
            ) : (
              <DataTable columns={daySaleColumns} rows={daySales.rows} rowKey={(r) => r.id} />
            )}
          </div>
        </div>

        {/* Receipt & PDF Invoice Modal */}
        <ReceiptModal
          bill={activeReceipt}
          settings={shopSettings}
          initialMode={receiptMode}
          isDraft={receiptIsDraft}
          onClose={() => setActiveReceipt(null)}
        />

        {/* Edit Sale Dialog */}
        {editingSale && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-sale-dialog-title"
            style={{
              position: "fixed",
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              background: "rgba(59, 42, 26, 0.4)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              zIndex: 999,
            }}
          >
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSaveEdit();
              }}
              style={{
                background: "var(--paper-hi)",
                border: "var(--border-thick) solid var(--ink)",
                padding: "var(--space-6)",
                width: "420px",
                maxWidth: "90vw",
                display: "flex",
                flexDirection: "column",
                gap: "var(--space-4)",
              }}
            >
              <h3
                id="edit-sale-dialog-title"
                style={{
                  margin: 0,
                  fontSize: "var(--text-lg)",
                  borderBottom: "var(--border-thin) solid var(--rule)",
                  paddingBottom: "var(--space-2)",
                }}
              >
                Edit sale: {editingSale.productName}
              </h3>

              {editError && (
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
                  {editError}
                </div>
              )}

              <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-1)" }}>
                <label
                  htmlFor="edit-sale-qty"
                  style={{
                    fontSize: "var(--text-xs)",
                    textTransform: "uppercase",
                    fontWeight: 600,
                    color: "var(--ink-soft)",
                  }}
                >
                  Quantity
                </label>
                <TextInput
                  id="edit-sale-qty"
                  type="number"
                  min="1"
                  value={editQty}
                  onChange={(e) => setEditQty(parseInt(e.target.value, 10) || 1)}
                />
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-1)" }}>
                <label
                  htmlFor="edit-sale-price"
                  style={{
                    fontSize: "var(--text-xs)",
                    textTransform: "uppercase",
                    fontWeight: 600,
                    color: "var(--ink-soft)",
                  }}
                >
                  Unit price (Rs.)
                </label>
                <TextInput
                  id="edit-sale-price"
                  type="text"
                  value={editPriceRupees}
                  onChange={(e) => setEditPriceRupees(e.target.value)}
                />
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-1)" }}>
                <label
                  htmlFor="edit-sale-when"
                  style={{
                    fontSize: "var(--text-xs)",
                    textTransform: "uppercase",
                    fontWeight: 600,
                    color: "var(--ink-soft)",
                  }}
                >
                  When
                </label>
                <TextInput
                  id="edit-sale-when"
                  type="datetime-local"
                  value={editWhen}
                  onChange={(e) => setEditWhen(e.target.value)}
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
                <Button type="button" variant="secondary" onClick={closeEditDialog}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" disabled={savingEdit}>
                  Save changes
                </Button>
              </div>
            </form>
          </div>
        )}

        {/* Delete Sale Confirm Dialog */}
        <ConfirmDialog
          open={deletingSaleId !== null}
          title="Delete sale"
          message="Delete this sale? The stock will be put back."
          confirmLabel="Delete"
          destructive
          onConfirm={handleConfirmDelete}
          onCancel={() => setDeletingSaleId(null)}
        />
      </PageFrame>
    </>
  );
}
