# Use cases

StockBill has two actors: the **Shop owner** (full access) and the **Desk clerk** (`cashier` role with scoped access). Each use case below lists the requirement IDs from [`SPEC.md`](SPEC.md) that define it. [`requirements-trace.md`](requirements-trace.md) shows the test files behind each ID.

```mermaid
flowchart LR
    owner["Shop owner"]
    clerk["Desk clerk (cashier)"]

    uc1(["Set up shop (AUTH-1)"])
    uc2(["Sign in (AUTH-2, AUTH-3)"])
    uc3(["Manage products, barcodes, stocktake & decimal units (INV-1 to INV-12)"])
    uc4(["Manage suppliers & multi-item links (SUP-1, SUP-2, SUP-5, SUP-7)"])
    uc5(["Record supplier invoices & purchase orders (SUP-3, SUP-6, PO-1 to PO-3, DASH-7)"])
    uc6(["Record supplier payment (SUP-4)"])
    uc7(["Record sales, barcode scan, QR, shortcuts & native PDFs (SAL-1, SAL-2, SAL-6, SAL-7, SAL-9 to SAL-13)"])
    uc8(["Review, return & credit note sales (SAL-3, SAL-4, SAL-8)"])
    uc9(["Open/close cash shifts & print Z-Reports (ZREP-1)"])
    uc10(["Manage customer Khata, aging & statements (CUS-1)"])
    uc11(["View dashboard & low-stock monitor (DASH-1 to DASH-6)"])
    uc12(["View reports & operating net profit (REP-1 to REP-5, EXP-1)"])
    uc13(["Export and print reports (REP-6, REP-7)"])
    uc14(["Manage staff roles & view audit logs (RBAC-1 to RBAC-7, AUD-1)"])
    uc15(["Configure & restore automated SQLite backups (BKP-1 to BKP-8)"])
    uc16(["Check & install GitHub updates (UPD-1 to UPD-6)"])
    uc17(["Switch windowed, bordered & borderless display modes (WIN-1)"])
    uc18(["Choose English or Nepali language & print sheets (LANG-1, LANG-2)"])
    uc19(["Pair terminals, queue offline bills & sync live (SYNC-1 to SYNC-5)"])

    owner --- uc1
    owner --- uc2
    owner --- uc3
    owner --- uc4
    owner --- uc5
    owner --- uc6
    owner --- uc7
    owner --- uc8
    owner --- uc9
    owner --- uc10
    owner --- uc11
    owner --- uc12
    owner --- uc13
    owner --- uc14
    owner --- uc15
    owner --- uc16
    owner --- uc17
    owner --- uc18
    owner --- uc19

    clerk --- uc2
    clerk --- uc7
    clerk --- uc8
    clerk --- uc9
    clerk --- uc10
    clerk --- uc11
    clerk --- uc12
    clerk --- uc17
    clerk --- uc18
    clerk --- uc19
```

Mermaid has no native use-case notation, so this flowchart follows the standard layout: actors on
the left, linked by plain lines to rounded use-case nodes.

## How the use cases connect

- **Set up shop** runs once, on first launch, and signs the initial owner in. Every later start uses **Sign in**.
  Session, role, and audit checks across every screen and IPC channel are covered by AUTH-3, RBAC-1 to RBAC-7, and AUD-1.
- **Record supplier invoices & purchase orders** drafts multi-item Purchase Orders (`PO-1`), auto-groups low-stock reorder lists by supplier (`PO-2`), receives POs directly into stock (`PO-3`), and launches pre-filled restock invoices from Dashboard (`DASH-7`). **Record supplier payment** reduces dues oldest invoice first.
- **Manage products, barcodes & stocktake** encodes Code-128 Set B + `SB-<id>` barcodes (`INV-10`), supports batch/expiry filters and A4 SVG label sheets (`INV-6`, `INV-7`), runs transactional bulk physical stocktakes (`INV-11`), and allows decimal quantities for weight/volume units (`INV-12`).
- **Record sales, QR, shortcuts & native PDFs** supports local cart parking, Cash+QR+Credit split tenders (`SAL-7`), shop payment QR (`SAL-10`), cash change calculator, POS F-key hotkeys, below-cost warnings (`SAL-11`), decimal units (`SAL-12`), one-click native PDF saving & bilingual EN/NE print sheets (`SAL-13`, `LANG-2`), transactional returns (`SAL-8`), and Z-Reports (`ZREP-1`).
- **Manage customer Khata** tracks customer dues across single/split credit sales, overdue aging buckets, payments, and printable A4 account statements (`CUS-1`).
- **Pair terminals & offline resilience** lets Desk Clerk terminals sync live with the Admin Host (`SYNC-1` to `SYNC-4`) and safely queue Cash/QR sales locally when the Host is temporarily offline (`SYNC-5`).
- **Configure & restore automated SQLite backups** (`BKP-1` to `BKP-8`) and **Check & install GitHub updates** (`UPD-1` to `UPD-6`) keep shop data durable and recoverable in one click.
