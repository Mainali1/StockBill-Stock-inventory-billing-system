# StockBill specification

Scope: single-shop, multi-user (`owner` and `cashier`/Desk Clerk), offline-first desktop stock-keeping and billing. Requirement IDs below are referenced by tests, commits and the tracker.

## 1. Data model

All money columns are INTEGER paisa. All `*_at`/`*_date` text columns follow the formats in AGENTS.md. Foreign keys are enforced (`PRAGMA foreign_keys = ON`). Provide the schema as numbered migrations and mirror it in `docs/schema.sql`.

| Table | Columns and constraints |
|---|---|
| `users` | id PK, username TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'owner' CHECK(role IN ('owner', 'cashier')), active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0, 1)), created_at TEXT NOT NULL |
| `settings` | key TEXT PK, value TEXT NOT NULL. Keys include `shop_name`, `low_stock_threshold`, `window_mode`, `app_language`, `currency_symbol`, `number_locale`, `tax_label`, `tax_id_label`, backup schedule/directory settings, and GitHub Releases updater settings |
| `suppliers` | id PK, name TEXT UNIQUE NOT NULL, contact_name TEXT, phone TEXT, address TEXT, supplies TEXT, archived INTEGER NOT NULL DEFAULT 0 |
| `products` | id PK, name TEXT NOT NULL, code TEXT UNIQUE NULL, category TEXT NOT NULL, supplier_id INTEGER NULL FK suppliers, cost INTEGER NOT NULL CHECK(cost>=0), price INTEGER NOT NULL CHECK(price>=0), quantity INTEGER NOT NULL CHECK(quantity>=0), reorder_level INTEGER NOT NULL CHECK(reorder_level>=0), batch_no TEXT NULL, expiry_date TEXT NULL, unit TEXT NOT NULL DEFAULT 'pcs', archived INTEGER NOT NULL DEFAULT 0 |
| `supplier_products` | supplier_id INTEGER NOT NULL FK suppliers ON DELETE CASCADE, product_id INTEGER NOT NULL FK products ON DELETE CASCADE, PRIMARY KEY (supplier_id, product_id) |
| `stock_adjustments` | id PK, product_id INTEGER NOT NULL FK products, delta INTEGER NOT NULL CHECK(delta<>0), reason TEXT NOT NULL CHECK(reason IN ('DAMAGED','EXPIRED','RETURN','COUNT_CORRECTION')), note TEXT NULL, actor_username TEXT NULL, created_at TEXT NOT NULL |
| `customers` | id PK, name TEXT NOT NULL, phone TEXT NULL, address TEXT NULL, notes TEXT NULL, archived INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL |
| `customer_payments` | id PK, customer_id INTEGER NOT NULL FK customers, amount INTEGER NOT NULL CHECK(amount>0), note TEXT NULL, paid_at TEXT NOT NULL |
| `sale_bills` | id PK, bill_no TEXT NOT NULL UNIQUE, sold_at TEXT NOT NULL, customer_id INTEGER NULL FK customers, payment_method TEXT NOT NULL CHECK(payment_method IN ('CASH','QR','CREDIT','SPLIT')), cash_amount INTEGER NOT NULL DEFAULT 0, qr_amount INTEGER NOT NULL DEFAULT 0, credit_amount INTEGER NOT NULL DEFAULT 0, subtotal INTEGER NOT NULL, discount INTEGER NOT NULL DEFAULT 0, tax_rate REAL NOT NULL DEFAULT 0, tax_amount INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL, voided_at TEXT NULL, voided_by TEXT NULL, void_reason TEXT NULL |
| `sale_bill_items` | id PK, bill_id INTEGER NOT NULL FK sale_bills, product_id INTEGER NOT NULL FK products, quantity INTEGER NOT NULL CHECK(quantity>0), unit_price INTEGER NOT NULL, unit_cost INTEGER NOT NULL |
| `sale_returns` | id PK, return_no TEXT NOT NULL UNIQUE, bill_id INTEGER NOT NULL FK sale_bills, bill_no TEXT NOT NULL, returned_at TEXT NOT NULL, refund_method TEXT NOT NULL CHECK(refund_method IN ('CASH','QR','CREDIT_NOTE')), total_refund INTEGER NOT NULL, reason TEXT NULL |
| `sale_return_items` | id PK, return_id INTEGER NOT NULL FK sale_returns, product_id INTEGER NOT NULL FK products, quantity INTEGER NOT NULL CHECK(quantity>0), unit_price INTEGER NOT NULL |
| `sales` | id PK, product_id FK products NOT NULL, quantity INTEGER NOT NULL CHECK(quantity>0), unit_price INTEGER NOT NULL, unit_cost INTEGER NOT NULL, sold_at TEXT NOT NULL, bill_no TEXT NULL |
| `supplier_invoices` | id PK, supplier_id FK NOT NULL, invoice_no TEXT NOT NULL, invoice_date TEXT NOT NULL (date only), total INTEGER NOT NULL, paid_amount INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, UNIQUE(supplier_id, invoice_no), CHECK(paid_amount<=total) |
| `supplier_invoice_items` | id PK, invoice_id FK NOT NULL, product_id FK NOT NULL, quantity INTEGER NOT NULL CHECK(quantity>0), unit_cost INTEGER NOT NULL, batch_no TEXT NULL, expiry_date TEXT NULL |
| `supplier_payments` | id PK, supplier_id FK NOT NULL, amount INTEGER NOT NULL CHECK(amount>0), paid_at TEXT NOT NULL |
| `supplier_payment_allocations` | id PK, payment_id INTEGER NOT NULL FK supplier_payments ON DELETE CASCADE, invoice_id INTEGER NOT NULL FK supplier_invoices ON DELETE CASCADE, amount INTEGER NOT NULL CHECK(amount>0) |
| `purchase_orders` | id PK, po_no TEXT NOT NULL UNIQUE, supplier_id INTEGER NOT NULL FK suppliers, order_date TEXT NOT NULL, expected_date TEXT NULL, status TEXT NOT NULL DEFAULT 'DRAFT' CHECK(status IN ('DRAFT','ORDERED','RECEIVED','CANCELLED')), notes TEXT NULL, received_invoice_id INTEGER NULL FK supplier_invoices, created_at TEXT NOT NULL |
| `purchase_order_items` | id PK, po_id INTEGER NOT NULL FK purchase_orders ON DELETE CASCADE, product_id INTEGER NOT NULL FK products, quantity REAL NOT NULL CHECK(quantity>0), unit_cost INTEGER NOT NULL CHECK(unit_cost>=0) |
| `expenses` | id PK, expense_date TEXT NOT NULL (YYYY-MM-DD), category TEXT NOT NULL, description TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount>0), created_by TEXT NULL, created_at TEXT NOT NULL |
| `cash_shifts` | id PK, opened_by TEXT NOT NULL, opened_at TEXT NOT NULL, opening_cash INTEGER NOT NULL, closed_by TEXT NULL, closed_at TEXT NULL, expected_cash INTEGER NULL, counted_cash INTEGER NULL, variance INTEGER NULL, qr_total INTEGER NULL, credit_total INTEGER NULL, cash_refunds INTEGER NULL, notes TEXT NULL, status TEXT NOT NULL DEFAULT 'OPEN' |
| `audit_logs` | id PK, actor_username TEXT NOT NULL, actor_role TEXT NOT NULL, action TEXT NOT NULL, entity_type TEXT NOT NULL, entity_id TEXT NULL, summary TEXT NOT NULL, created_at TEXT NOT NULL |

Indexes: `sales(sold_at)`, `sales(product_id)`, `products(name)`, `supplier_products(product_id)`, `supplier_invoices(supplier_id, invoice_date)`, `purchase_orders(supplier_id, order_date)`, `purchase_order_items(po_id)`, `sale_bills(sold_at)`, `sale_bills(customer_id)`, `sale_returns(bill_id)`, `stock_adjustments(product_id)`, `expenses(expense_date)`, `cash_shifts(status)`, `audit_logs(created_at)`.

Derived values (never stored): product status, supplier due, customer Khata due (`credit + split credit - payments - credit note returns`), invoice status (PAID when paid_amount = total, else DUE), live shift drawer balance, and net profit (`gross_profit - operating_expenses`).

## 2. Requirements

### Authentication
- **AUTH-1** On first launch (no user row) the app shows Setup: shop name, username, password (min 8 characters), confirm password. It creates the only user, stores `shop_name`, and signs in. Setup is unreachable once a user exists.
- **AUTH-2** Login takes username and password. Failure shows one generic message. After 5 consecutive failures the form is locked for 30 seconds (state kept in the main process).
- **AUTH-3** A session lives in the main process. Logout clears it. Every IPC handler except setup-status, setup, login and get-app-version rejects calls without a session.
- **AUTH-4** Passwords are stored only as bcrypt hashes. No handler returns a hash or password.
- **AUTH-5** Injection payloads in username or password never authenticate and never change data.

### Inventory
- **INV-1** List products (not archived) with search by name or code (case-insensitive, substring), category chips derived from data, and a "Low stock only" chip.
- **INV-2** Create and edit a product: name required; code optional but unique; category required (free text, suggest existing ones); an active primary supplier is required before adding or importing new items; cost, price, quantity, reorder level are non-negative integers or decimals as appropriate (money in rupees with up to 2 decimals, quantities whole numbers). Validation errors show inline.
- **INV-3** Status: OUT when quantity = 0; LOW when 0 < quantity <= reorder_level; otherwise IN STOCK.
- **INV-4** Delete: if the product has any sales or supplier invoice items, it is archived instead and the user is told; otherwise it is removed. Archived products never appear in lists or pickers.
- **INV-5** Saving a price lower than cost shows a non-blocking warning.
- **INV-6** Track optional batch numbers and expiry dates (`batch_no`, `expiry_date`), filter expiring/expired stock (`EXPIRED` / `EXPIRING SOON`), and persist SQLite stock adjustments and bulk CSV product imports.
- **INV-7** Generate and print A4 sticker sheets with SVG barcodes, SKUs, retail prices, and batch/expiry metadata via `window.print()`.
- **INV-8** Track product units of measure (`unit`), view unified chronological stock movement ledgers (`inventory:movements` across purchases, sales, returns, adjustments with cost redaction for Desk Clerks), preview margin/profit metrics, export active inventory CSVs, and create new suppliers inline without leaving the product form.
- **INV-9** Display a live low-stock alert notification badge on `NavBar` and summary alert banner on `InventoryPage`, highlight items nearing their reorder threshold (`0 < quantity - reorder_level <= max(2, ceil(reorder_level * 0.25))`), and provide dedicated threshold filter chips (`All alerts`, `Out of stock`, `Low stock only`, `Nearing reorder`).
- **INV-10** Encode real ISO/GS1 Code-128 Set B SVG barcodes (with Start B, modulo-103 checksum, and STOP patterns) alongside automatic `SB-<id>` fallback labels when an item has no custom SKU.
- **INV-11** Support bulk physical stocktake sheets (`inventory:applyStocktake`) in Inventory that compute variance live and commit all changed counts atomically in one SQLite transaction (`COUNT_CORRECTION`).
- **INV-12** Support fractional quantities up to 3 decimals for weight/volume units (`kg`, `g`, `L`, `ml`, `lb`, `oz`, `m`, `cm`) across Inventory, Suppliers, and Sales while keeping whole-integer validation for piece units.

### Suppliers and supplier invoices
- **SUP-1** Create and edit suppliers (name required and unique). Archive instead of delete when invoices exist.
- **SUP-2** Supplier list shows name, supplies (with supplied item count), last invoice date, and due (sum of total minus paid_amount over its invoices). A footer shows total dues across suppliers. Search by supplier name or supplies text.
- **SUP-3** Create a supplier invoice: supplier, supplier's own invoice number (typed, required, unique per supplier), invoice date, at least one item (product, quantity > 0, unit cost >= 0), and an optional amount paid now (0 to total). Total is computed from the items. In one transaction: insert the invoice and items, add each quantity to the product's stock, set each product's cost to that item's unit cost, and set paid_amount.
- **SUP-4** Record a payment against a supplier: amount > 0 and <= its total due. It is applied to the oldest unpaid invoices first (by invoice_date, then id), possibly part-paying the last one, and a `supplier_payments` row is written, all in one transaction.
- **SUP-5** The supplier detail panel shows contact info, balance due, total billed/paid, supplied items, invoice history (invoice number, date, total, PAID/PARTIAL/DUE stamp) where each row expands to its items, payment history with FIFO invoice allocations, and a date-range printable/PDF Ledger & Account Statement view.
- **SUP-6** Allow quick-creating products for a chosen supplier directly inside supplier purchase invoices (`New invoice`), capture optional line batch numbers and expiry dates that update product records transactionally, and print supplier purchase invoices via `window.print()`.
- **SUP-7** Support many-to-many supplier-product assignments (`supplier_products`) so a supplier can supply multiple inventory items and items can link to additional suppliers, with assignment checklists in Suppliers/Inventory, automatic invoice linking, and orphan protection preventing unlinking a product's last supplier.
- **PO-1** Create and track multi-item Purchase Orders (`purchase_orders`, `purchase_order_items`) through `DRAFT`, `ORDERED`, `RECEIVED`, and `CANCELLED` states with printable PO previews.
- **PO-2** Group low and out-of-stock products by their primary supplier (`po:suggestLowStock`) with suggested order quantities for one-click Draft or Ordered PO creation.
- **PO-3** Convert an active Purchase Order into a supplier invoice (`po:convertToInvoice`) in one SQLite transaction, atomically receiving stock into Inventory and marking the PO `RECEIVED`.

### Sales
- **SAL-1** The Sales screen has a date-time field (HTML `datetime-local`, local time) that defaults to the current moment and can be set to any past or future moment. Product picker with search by name or code and category chips. Adding a product creates an entry line with quantity (default 1, adjustable with minus/plus and typing) and unit price (defaults to the product price, editable).
- **SAL-2** "Save sales" writes one `sales` row per line using the chosen date-time, snapshotting `unit_price` and the product's current `cost` as `unit_cost`, and decrements stock, in one transaction. A line whose quantity exceeds available stock is rejected with a clear message and nothing is saved.
- **SAL-3** A "Sales on <date>" panel always reflects the date part of the date-time field: total sales, profit, number of sale rows, an hour-by-hour bar chart (00 to 23), and the day's rows sorted by time. It refreshes immediately after a save and when the date changes. This is the viva demonstration of totals changing as sales occur at different times and days.
- **SAL-4** Finalized sales bills are immutable: silent row editing (`sales:update`) and hard deletion (`sales:delete`) are refused. Instead, owners can void a finalized bill (`sales:voidBill`) with an audited reason, atomically restoring unreturned stock, reversing Khata credit exposure, and excluding voided bills from totals, shifts, and reports.
- **SAL-5** Profit of a row is quantity x (unit_price - unit_cost) from the snapshots; later cost or price changes never change old rows.
- **SAL-6** Generate and print a professional A4 PDF invoice (and switchable 80mm thermal receipt) via `window.print()` for the current transaction (`PROFORMA INVOICE`) or any saved bill (`TAX INVOICE`), showing shop letterhead, PAN/VAT, customer details, itemized ledger, discount/VAT totals, and signatory lines.
- **SAL-7** Park and resume incomplete bills locally (`localStorage`) and accept split tender payments (`SPLIT`) combining Cash, QR, and Credit amounts validated against the bill total.
- **SAL-8** Process partial or full sales returns against saved bills in one SQLite transaction, restocking returned items, guarding against returning more than sold, reducing Khata due for credit notes, and printing Credit Notes.
- **SAL-9** Provide a dedicated barcode scanner input handler (`F2`) and USB HID keyboard-wedge burst listener on Sales that immediately resolves scanned barcodes/SKUs or `SB-<id>` fallback labels via `sales:picker`, increments the active bill line, and surfaces clear in-stock, out-of-stock, or unknown-code status feedback.
- **SAL-10** Store an optional shop payment QR image (`payment_qr_data_url`, `payment_qr_label`) in `settings` and display it live on QR/Split checkout and on printed A4 invoices and 80mm thermal receipts.
- **SAL-11** Provide a POS cash tendered & change-due calculator, F-key checkout shortcuts (`F2` Scan, `F4` Park, `F8` Cash, `F9` QR, `F12` Save), and a non-blocking below-cost selling price guard with confirmation.
- **SAL-12** Support fractional quantities in sales and returns for weight/volume items (`kg`, `g`, `L`, `ml`, etc.) with exact paisa rounding while enforcing integer quantities for piece items.
- **SAL-13** Provide one-click native PDF saving (`pdf:saveCurrent`) via Electron `webContents.printToPDF` with sanitized filenames and `@media print` isolation across invoices, receipts, credit notes, Khata statements, barcode labels, supplier invoices, purchase orders, and Z-reports.

### Customers (Khata)
- **CUS-1** Manage customer credit ledgers (`customers`, `customer_payments`), track overdue aging buckets (`0-15d`, `16-30d`, `30+d`) on unpaid bills, and print date-range A4 Khata account statements via `window.print()`.

### Cash Shift & Z-Report
- **ZREP-1** Open and close cash register shifts (`cash_shifts`) with opening drawer float, live Cash/QR/Credit/cash-refund reconciliation across single and split bills, counted cash over/short variance, shift history, and printable Z-Reports via `window.print()`.

### Dashboard
- **DASH-1** A date field (default today, any date allowed) controls the cards and chart. Cards: Sales on that date, Profit on that date, Low-stock items (count of products with quantity <= reorder_level and not archived), Supplier dues.
- **DASH-2** "Sales this week": Sunday to Saturday bars for the week containing the selected date.
- **DASH-3** "Needs restock": up to 4 lowest-quantity products at or below reorder level, with `N left` in red; clicking one opens it in Inventory.
- **DASH-4** "Recent supplier invoices": last 4 by creation, with number, supplier, amount, PAID/DUE stamp.
- **DASH-5** A "New sale" button goes to Sales.
- **DASH-6** Low inventory alert widget filters active products at or below a user-defined minimum threshold (default 10, quick preset chips, owner-persisted preference), displays shortfall (`Need +N`) and supplier name for owners, and links directly to restock in Inventory.
- **DASH-7** Provide owner-only "Order restock" deep links from Dashboard low-stock rows directly into Suppliers to open a pre-filled supplier invoice with the low-stock item and shortfall quantity.

### Reports and Operating Expenses
- **REP-1** Tabs: Sales, Profit, Stock, Supplier dues. Range chips: Today, This week, This month, Custom (from and to dates, inclusive). Ranges are relative to the real current date.
- **REP-2** Sales tab: total sales, number of sale rows, by-day bar chart and table. When the range is a single day, also an hour-by-hour chart.
- **REP-3** Profit tab: total sales, cost of goods, gross profit, sale rows; paired sales/profit bars by day; top selling products (sold quantity, sales, profit).
- **REP-4** Stock tab: stock valuation (sum quantity x cost), product count, and the low-stock list.
- **REP-5** Supplier dues tab: due per supplier and the total.
- **REP-6** Export CSV for the tab and range shown. Escape commas, quotes and newlines properly.
- **REP-7** Print report uses print CSS: hide nav and controls, black on white.
- **EXP-1** Record and delete categorized shop operating expenses (`expenses`) for owners and subtract period operating expenses from Gross Profit to report true Net Profit and expense breakdown.

### Release and versioning
- **REL-1** Every pull request runs typecheck, lint and tests on Ubuntu and Windows through `.github/workflows/ci.yml`.
- **REL-2** Every push to `main` that changes source files computes the next semantic version from the Conventional Commit messages since the last tag (`feat` minor, `fix` patch, breaking change major, anything else patch), creates the tag `vX.Y.Z`, and stamps that version into the build. The repository's `package.json` version stays `0.0.0`.
- **REL-3** Each release builds an installer for Windows (NSIS `.exe`), Linux (`.AppImage`) and macOS (`.dmg`) and attaches them to a GitHub Release named after the tag, with generated release notes. File names follow `StockBill-<version>-<os>-<arch>.<ext>`.
- **REL-4** The Setup and Login cards show `Version <x.y.z>` in monospace, read through the unauthenticated get-app-version handler from `app.getVersion()`. In development the value comes from `package.json`.
- **REL-5** The README has a Download section that links to the Releases page and explains the unsigned-installer warning on Windows (More info, then Run anyway) and macOS (right-click, Open).
- **REL-6** A repository test fails when any `npm run <script>` used in `.github/workflows/*.yml` is missing from `package.json`, or when `electron-builder.yml` is missing or lacks `asarUnpack`.
- **REL-7** `docs/release-process.md` explains the pipeline with a Mermaid flowchart from pull request to published release.

### Multi-user Role-Based Access Control
- **RBAC-1** Enforce `owner` vs `cashier` (Desk Clerk) permissions on every IPC handler in the main process, returning `FORBIDDEN` when a cashier invokes owner-only actions.
- **RBAC-2** Manage staff accounts in the main process: create staff (`owner` or `cashier`), change roles, reset passwords, and disable/enable accounts while preventing disabling or demoting the last active owner.
- **RBAC-3** Manage user accounts, roles, and password resets from the owner-only Settings screen.
- **RBAC-4** NavBar displays the active role label (`Owner` or `Desk Clerk`) and hides owner-only navigation links (`Suppliers`, `Settings`) from cashiers.
- **RBAC-5** Dashboard hides owner-only financial figures (`Today's Profit`, `Supplier Dues`, recent supplier invoices, and supplier columns) when signed in as a Desk Clerk.
- **RBAC-6** Inventory hides the Cost column, Add/Import controls, and edit/delete controls from Desk Clerks while preserving stock lookup.
- **RBAC-7** Reports defaults to the Sales tab and hides Profit and Supplier dues tabs when signed in as a Desk Clerk.

### Automated SQLite Backup
- **BKP-1** Build timestamped `stockbill-auto-YYYY-MM-DD-HHMMSS.db` backup filenames and distinguish managed auto-backup files from unrelated user files.
- **BKP-2** Evaluate daily backup schedule state so at most one automatic daily backup runs per calendar day when scheduled.
- **BKP-3** Prune the oldest automated backup files beyond the configured retention count while preserving newest backups and unrelated files.
- **BKP-4** Require an authenticated owner session for all automated backup IPC channels.
- **BKP-5** Validate and persist automated backup configuration (enabled flag, target directory, daily/on-close/both schedule, retention count) in `settings`.
- **BKP-6** Execute verified SQLite file backups via `better-sqlite3` online backup API, enforce daily scheduling, and record verified backup history.
- **BKP-7** Provide Settings UI to browse/choose the backup directory, save the automated schedule, run an immediate backup, and view verified backup history.
- **BKP-8** Restore the live SQLite database from a verified automated backup snapshot after path-traversal and `PRAGMA integrity_check` validation, saving a pre-restore safety snapshot first and reopening the active connection.

### Staff Activity Audit Log
- **AUD-1** Persist immutable audit log entries (`audit_logs`) across sales, returns, inventory adjustments, customers, suppliers, expenses, cash shifts, staff, settings, and backup restores, exposed exclusively to owners in Settings.

### GitHub Releases Auto-Updater
- **UPD-1** Normalize semantic version strings by trimming whitespace and leading `v` prefixes.
- **UPD-2** Compare semantic versions accurately across major, minor, patch, and prerelease segments.
- **UPD-3** Validate GitHub owner and repository identifiers before saving or querying release feeds.
- **UPD-4** Enforce authentication and owner role for updater configuration, check, download, and install IPC handlers.
- **UPD-5** Query GitHub Releases (`electron-updater` / GitHub API), detect newer versions, handle up-to-date states, and handle 404 or network failures cleanly.
- **UPD-6** Provide Settings UI (and in-app update banner) for owners to configure the GitHub Releases feed, check for updates, download installers, and trigger restart-and-install.

### Window & Display Mode
- **WIN-1** Support switching between Windowed, Bordered maximized, and Borderless fullscreen (`F11`) display modes via `NavBar`, `Settings`, and authenticated main-process IPC (`window:getMode`, `window:setMode`), persisting the selection in `settings`.

### Language & Localization
- **LANG-1** Support switching the interface language between English (`en`) and Nepali (`ne`) on the startup Setup and Login cards and in Settings, translating all screen labels, navigation, dialogs, and validation messages contextually while persisting `app_language` in `settings` via `language:get` and `language:set`.
- **LANG-2** Translate printable A4 Tax/Proforma Invoices, 80mm Thermal Receipts, Credit Notes, Customer Khata Account Statements, Barcode Label sheets, and Sales cart summaries across English (`en`) and Nepali (`ne`) with full dictionary key parity.

### Multi-User Live Synchronization
- **SYNC-1** Configure multi-user shop sync modes (`standalone`, `host`, `terminal`) in `settings`, generate and regenerate timing-safe Pairing Keys (`SB-XXXX-XXXX-XXXX`), normalize Host LAN URLs, and verify Host reachability via `/api/pair-check`.
- **SYNC-2** Run an embedded LAN HTTP Host Shop Server (`SyncHostServer`) with isolated per-terminal authentication sessions so Admin (`owner`) and Desk Clerk (`cashier`) terminals share one authoritative SQLite ledger and staff directory while preserving RBAC rules and preventing concurrent overselling.
- **SYNC-3** Push real-time Server-Sent Events (`sync:event` / `/api/events`) whenever any user or terminal commits a domain mutation (`sales`, `inventory`, `customers`, `suppliers`, `expenses`, `shifts`, `staff`, `settings`) and synchronize multi-tab browser preview via `BroadcastChannel` + `localStorage`.
- **SYNC-4** Provide Setup/Login terminal pairing controls, live NavBar sync badge + manual Sync button, Settings host/terminal configuration + live connected terminals monitor, and automatic background screen refresh across all views.
- **SYNC-5** Queue Cash and QR bills locally FIFO (`localStorage`) on Desk Clerk terminals whenever the Host Shop Server is temporarily unreachable, block offline Khata credit sales with a clear alert, surface a queued counter badge in `NavBar`, and flush queued bills automatically upon reconnection or manual `Sync`.

## 3. Screens and visual language

Navigation: Dashboard, Sales, Inventory, Customers, Suppliers (Owner only), Reports, Settings (Owner only). Right side of the bar shows the username, role badge (`Owner` or `Desk Clerk`), and a Sign out button. Setup and Login are centered cards on the page background; the bottom-right of each card shows the version text (REL-4) in the position the earlier mock used for "Version 1.0".

Palette (sample exact values from `design/`; these are approximations):
`--bg-center #ead9b0`, `--bg-edge #d3b98a` (radial page gradient), `--paper #f3e8cd`, `--paper-hi #fbf4e1`, `--ink #3b2a1a`, `--ink-soft #6b5a45`, `--rule #d9c49a`, `--red #8e2418`, `--green #2c5233`.

Rules:
- Zero border radius everywhere. 1px ink borders on inputs and secondary buttons. The main page frame has a 2px ink border and a soft shadow, about 32px from the window edge.
- Titles in Fraunces bold about 34px with a muted subtitle and a 1px ink rule below. UI text in Inter. All money, quantities and numbers in Courier Prime, right-aligned in tables. Field labels small uppercase letter-spaced `--ink-soft`.
- Stat cards: `--paper-hi`, 1px dashed border, small uppercase label, large monospace value.
- Stamp component: small uppercase bold text, 1px colored border, slight deterministic rotation. PAID, IN STOCK green; DUE, LOW, OUT red.
- Buttons: primary solid red with cream text; secondary transparent with ink border; selected chip solid ink with cream text; destructive secondary red text and border.
- Bars: solid ink-brown with a small cream triangle in the bottom-left corner; profit bars green.
- Tables: small uppercase muted headers, 1px `--rule` row dividers, no zebra.
- Layouts: Inventory and Suppliers are a list on the left with a detail/edit panel on the right. Sales is a product picker on the left and the entry panel on the right (date-time field at the top of the entry panel, line items with minus/plus, total, red Save sales button), with the full-width "Sales on <date>" panel beneath. Dashboard is four stat cards, then chart and restock list side by side, then recent invoices.
- Window design target 1280x900, minimum 1100x700.
- Every list has an empty state. Every IPC failure shows an inline or toast message. Destructive actions ask for confirmation.

## 4. Demo seed

`npm run seed:demo` creates a fresh database containing: user `admin` / `admin12345` with shop name "Demo Mart"; about 12 products across at least 3 categories with at least 2 LOW and 1 OUT; 5 suppliers; 6 supplier invoices (some DUE, some PAID, one partly paid); and sales rows for each of the last 10 days relative to the run date, spread across different hours with different volumes per day so charts show variation. Deterministic (fixed pseudo-random seed). The seed uses the same repositories or SQL as the app so stock numbers are consistent with the sales and invoices it creates.

## 5. Documentation deliverables

Maintained under `docs/` and kept consistent with the migrations: `schema.sql`; `er-diagram.md` (Mermaid `erDiagram`); `use-case.md` (Mermaid diagram of the owner's use cases mapped to requirement IDs); `architecture.md` (Mermaid diagram of renderer, preload, IPC, main, domain, SQLite); `requirements-trace.md` (table mapping each requirement ID to its test file and screen); `release-process.md` (REL-7).
