# StockBill tracker

Agents: work only on the phase you are assigned. Tick tasks when their tests pass. Update the Status column, and append to the agent log. Do not edit other phases' task lists except to tick completed items.

## Status

| Phase | Name | Depends on | Status |
|---|---|---|---|
| S | Skeleton (plumbing, configs, contracts) | none | done |
| P0 | UI kit, domain helpers, seed, mock mode | S | done |
| P1 | Authentication | S, P0 | done |
| P2 | Inventory | P0, P1 | done |
| P3 | Suppliers and supplier invoices | P0, P1 | done |
| P4 | Sales | P0, P1 | done |
| P5 | Dashboard and reports | P2, P3, P4 | done |
| P6 | Documentation, polish, demo readiness | P5 | done |
| P7 | Release pipeline | P0, P1 | done |
| P8 | Commercial extensions, PDF invoices, low-stock monitor | P6, P7 | done |
| P9 | Full commercial suite (restore, audit, returns, Z-report, labels, expenses) | P8 | done |

P7 is independent of P2 to P6 and may run at any time after P1. It touches only `.github/`, `electron-builder.yml`, `tests/`, `docs/release-process.md` and the README Download section.

P2, P3 and P4 are independent of each other and may run in parallel. They must not edit each other's files. Shared files (router, nav, tokens, shared components) are finished in P0 so these phases only add feature files.

## P0 Foundation
- [x] electron-vite project, TypeScript strict, ESLint, Prettier, Vitest, `npm run verify`
- [x] `rebuild:node` / `rebuild:electron` scripts; tests rebuild for Node automatically
- [x] Local fonts, `tokens.css`, `base.css`, `print.css`
- [x] Shared components: PageFrame, NavBar, PageHeader, Stamp, StatCard, DataTable, Button, Chip, Field, BarChart (CSS bars, supports paired series and the corner-triangle style), Panel, ConfirmDialog, ToastProvider, useToast, EmptyState, Loading
- [x] Router with all routes registered (Setup, Login, Dashboard, Sales, Inventory, Suppliers, Reports) rendering placeholder pages inside the frame; route guard redirects based on session state
- [x] Preload bridge and IPC pattern (zod validation, session check helper) with one example handler and test
- [x] Migrations for every table in SPEC section 1; `docs/schema.sql` generated or mirrored
- [x] Domain helpers with tests: money (rupees to paisa, formatting en-IN), date helpers (day, hour, Sunday-start week, month range), product status
- [x] Shared repositories: products (get by id, list, change stock with non-negative guard), suppliers (get by id, listActive), settings, users
- [x] IPC contract files in `src/shared/ipc/` exactly as in `JULES_TASK.md`
- [x] Browser mock mode (`npm run dev:web`) with the mock API layer and auth/version/suppliers mocks
- [x] `seed:demo` runner, `scripts/seed/plan.ts` and `scripts/seed/10-core.ts` (later phases add `30-invoices.ts` and `40-sales.ts`)
- [x] README: install, rebuild scripts, dev, test, seed
- [x] All required npm scripts from AGENTS.md exist (`build`, `dist`, `verify`, `rebuild:node`, `rebuild:electron`, `seed:demo`, and the rest), `"version": "0.0.0"`, `"engines"` set, `package-lock.json` committed
- [x] Migrations bundled with Vite `?raw` imports; database path uses `app.getPath('userData')` in the packaged app
- [x] `npm run verify` passes on Windows and Linux (no shell-specific script syntax)

## P1 Authentication (AUTH-1 to AUTH-5, REL-4)
- [x] Setup, login, logout, session, lockout in main process with tests
- [x] bcrypt hashing test and injection tests
- [x] Setup and Login screens in the visual language
- [x] get-app-version handler exists from P0: cover it with a test and show the version text on Setup and Login cards (REL-4)

## P2 Inventory (INV-1 to INV-5)
- [x] Repository and IPC with tests
- [x] Inventory screen: list, search, chips, edit panel, add, delete/archive, status stamps, price warning

## P3 Suppliers and supplier invoices (SUP-1 to SUP-5)
- [x] Repositories and IPC with tests (invoice save, payment allocation, due calculation)
- [x] Seed file `scripts/seed/30-invoices.ts` with the stock-consistency test
- [x] Suppliers screen: list, detail panel, add and edit supplier, New invoice flow, Record payment flow, expandable history

## P4 Sales (SAL-1 to SAL-5)
- [x] Repository and IPC with tests (save, oversell refusal, edit, delete, snapshots)
- [x] Seed file `scripts/seed/40-sales.ts` that ends with every product at its target stock
- [x] Sales screen: picker, entry panel with date-time field, Sales on date panel with hourly chart, edit and delete rows
- [x] Screen test (jsdom): changing the date-time field changes the day panel; saving a sale updates totals

## P5 Dashboard and reports (DASH-1 to DASH-5, REP-1 to REP-7)
- [x] Aggregation functions in `domain` with tests (by day, by hour, week range, top products, valuation)
- [x] Dashboard screen
- [x] Reports screen with four tabs, ranges, CSV export, print CSS

## P6 Documentation, polish, demo readiness
- [x] `docs/er-diagram.md`, `docs/use-case.md`, `docs/architecture.md`, `docs/requirements-trace.md` (generated by `npm run trace`), `docs/gantt.md`, `docs/demo-script.md`
- [x] `tests/docs.test.ts` (schema matches migrations; every requirement ID has a test)
- [x] Empty states, error messages and confirmations on every screen
- [x] Verify at 1280x900 and 1100x700
- [x] Final `seed:demo` produces data that makes every dashboard and report view non-empty
- [x] README final

## P7 Release pipeline (REL-1 to REL-7)
The workflow files and `electron-builder.yml` already exist. This phase proves they work with the real project and documents them.
- [x] Test `tests/release-config.test.ts` (REL-6): every `npm run <script>` named in `.github/workflows/*.yml` exists in `package.json`; `electron-builder.yml` exists and contains `asarUnpack`
- [x] Run `npm run dist` locally; confirm an installer file appears in `dist/` and that the packaged app can open its database (migrations bundled, path under userData); fix packaging problems by changing `electron-builder.yml` or app code, not by weakening tests
- [x] Fix any workflow step that cannot succeed with this project's actual scripts, keeping the structure (verify, version, build matrix, release) intact; record each change in the agent log
- [x] README Download section (REL-5) and a status badge for the Release workflow
- [x] `docs/release-process.md` with a Mermaid flowchart (REL-7)

## P8 Commercial extensions, PDF invoices & low-stock monitor (BKP-1 to BKP-7, UPD-1 to UPD-6, RBAC-1 to RBAC-7, SAL-6, DASH-6)
- [x] Automated SQLite database backup (daily/on-close schedule, retention pruning, verified online backup, Settings UI)
- [x] GitHub Releases auto-updater (`electron-updater`, Settings feed/check/download/install UI, update banner)
- [x] Multi-user Role-Based Access Control (`owner` vs `cashier`/Desk Clerk migration, IPC `FORBIDDEN` guards, staff management UI, scoped Dashboard/Inventory/Reports/NavBar)
- [x] SalesPage professional A4 PDF invoice & 80mm thermal receipt preview/print for current and saved bills (`SAL-6`)
- [x] Dashboard Low Inventory Alert widget with user-defined minimum threshold, quick presets, shortfall indicators, and Restock links (`DASH-6`)
- [x] Documentation and `requirements-trace.md` synchronized with `tests/docs.test.ts`

## P9 Full commercial suite (BKP-8, AUD-1, SAL-7, SAL-8, CUS-1, DASH-7, INV-6, INV-7, EXP-1, ZREP-1)
- [x] One-click SQLite auto-backup restore with integrity verification & safety snapshot (`BKP-8`)
- [x] Staff activity audit log across mutations and owner-only Settings audit viewer (`AUD-1`)
- [x] Local cart parking and Cash+QR+Credit split tender checkout (`SAL-7`)
- [x] Transactional sales returns, stock restoration, Khata credit notes, and printable Credit Note (`SAL-8`)
- [x] Customer Khata aging buckets (`0-15d`, `16-30d`, `30+d`) and printable date-range A4 Account Statements (`CUS-1`)
- [x] One-click "Order restock" deep-link from Dashboard into Suppliers pre-filled invoice form (`DASH-7`)
- [x] Inventory batch/expiry tracking, expiring filter, SQLite stock adjustments/CSV import (`INV-6`) and printable SVG barcode sticker sheet (`INV-7`)
- [x] Operating expenses ledger & Net Profit computation (`Gross Profit - Operating Expenses`) (`EXP-1`)
- [x] Cash shift opening/closing, live drawer reconciliation, variance tracking & printable Z-Report (`ZREP-1`)
- [x] Custom desktop icons (`/build/icon.png`, `/build/icon.ico`, `/public/favicon.svg`), tests, and documentation sync

## Agent log
- 2026-11-05, phase S (skeleton). Built the application frame only: repo hygiene files, `package.json`
  with the exact dependency list and scripts, `electron.vite.config.ts`, the three tsconfigs,
  `vitest.config.ts`, `vite.web.config.ts`, `eslint.config.js`, the SQLite connection/migrations and
  `escapeLike`, the `src/shared/ipc/*` contract copied verbatim, the IPC wrapper (`createHandler`/`handle`),
  `registerAllHandlers` with fallbacks, `core.ts` (`app:getVersion`, `auth:status`), the preload bridge,
  the renderer shell (router, guard, `PageFrame`, `PageHeader`, `NavBar`, tokens/base/print styles) and
  the browser mock layer. Also `scripts/dump-schema.ts`, `scripts/seed-demo.ts` (prints a notice) and the
  skeleton tests.
  - Decisions: `eslint.config.js` is written as ESM and relies on Node 22's automatic module-syntax
    detection (no `"type": "module"`, because the sandboxed preload must stay CommonJS).
  - Versions chosen for `package.json` (not yet verified against prebuilt binaries, since npm was not
    run): Electron `^34.3.3`, `better-sqlite3` `^11.10.0`. If `better-sqlite3` tries to compile from
    source for this Electron, lower Electron one major version until a prebuilt binary is used and record
    the final pair here.
  - Done: `package-lock.json` generated and committed to fix GitHub Action failure.
  - Not done / to confirm on a machine with Node: the S12 checks (`verify`, `build`, rebuilds, `dev:web`, `dev`, `electron-builder --dir`).
  - `design/` screenshots are not present in the repository; the skeleton does not depend on them.
- 2026-11-05, phase S (skeleton). Fixed GitHub Action "Dependencies lock file is not found" error by
  generating `package-lock.json` using `npm install --package-lock-only`. Node 26 is present in the
  environment, so lockfile generation succeeded.
- 2026-11-05, phase P0. Completed UI kit, domain helpers, seed runner, shared repositories, and mock mode:
  - Domain helpers: `src/main/domain/money.ts` (Indian formatting, paisa arithmetic), `dates.ts` (UTC calendar helpers), `stock.ts` (status rules), `src/main/auth/password.ts` (bcryptjs cost 10).
  - Repositories: `products`, `suppliers`, `settings`, `users` with prepared SQL statements, plus `suppliers:listActive` IPC handler.
  - Shared UI components: `Panel`, `Stamp`, `StatCard`, `DataTable`, `Button`, `Chip`, `Field`, `TextInput`, `Select`, `BarChart`, `ConfirmDialog`, `ToastProvider` / `useToast`, `EmptyState`, `Loading`.
  - Migration loading decoupled to support both standalone tsx scripts (`scripts/seed-demo.ts`, `scripts/dump-schema.ts` via `scripts/lib/migrations.ts` reading disk migrations) and Vite/Electron (`bundledMigrations.ts` using `import.meta.glob`). Test added: `DB: disk migrations equal bundled migrations`.
  - Seed demo runner and sales plan: `scripts/seed/plan.ts` (deterministic mulberry32 PRNG), `scripts/seed/10-core.ts` (inserts user, settings, suppliers, products with qty 0), `scripts/seed-demo.ts`.
  - Browser mock mode: added `src/renderer/dev/mock/suppliers.ts` implementing `suppliers:listActive`.
  - Note: `design/` screenshots were not present in the repository (noted in skeleton log). Visual design token rules and SPEC.md were used.
- 2026-11-06, phase P1. Completed Authentication (AUTH-1 through AUTH-5, REL-4):
  - Added "design/**" to eslint.config.js ignore list as approved by user because raw html mockups contained unlinted browser JS.
  - Handlers added and tested: `auth:status`, `auth:setup`, `auth:login`, `auth:logout` with Zod input validation, atomic admin user & shop_name setup, dummy-hash timing attack resistance, in-memory 5-failure lockout (30s countdown), and session management.
  - Passwords hashed via bcryptjs (salt cost 10) and never leaked in responses or errors; parameterized queries validated against injection payloads.
  - UI screens implemented in the visual language: `SetupPage` and `LoginPage` based on `design/images/Khata · Login (old paper)@1x.png` and `design/html files/Khata · Login (old paper)-html/Login.dc.html`, featuring password show/hide toggles, real-time lockout timer countdown, and Courier Prime monospace `Version 0.0.0` text on the bottom-right of the cards.
  - Browser mock mode: added `src/renderer/dev/mock/auth.ts` providing realistic mock responses for browser dev.
- 2026-11-07, phase P3. Completed Suppliers and supplier invoices (SUP-1 through SUP-5):
  - Repository functions in `src/main/db/repositories/suppliersAdmin.ts` and `supplierInvoices.ts`: supplier CRUD, list with dues and search (escaped with `escapeLike`), get detail with invoices ordered newest first, transactional invoice creation (`createInvoice`) with atomic stock increments and last-cost updates, and transactional FIFO debt settlement (`recordPayment`) against oldest unpaid invoices and `supplier_payments` recording.
  - IPC handlers registered in `src/main/ipc/suppliers.ts`: `suppliers:listActive`, `suppliers:productOptions`, `suppliers:list`, `suppliers:get`, `suppliers:save`, `suppliers:delete`, `invoices:create`, `payments:record`.
  - Demo invoice seed data in `scripts/seed/30-invoices.ts` creating 6 demo invoices across suppliers with received quantities satisfying `received - plannedSold === finalQty`, verified with `scripts/seed/invoices.test.ts`.
  - UI screen `SuppliersPage.tsx` matching `design/images/Khata · Suppliers (old paper)@1x.png` and HTML mockup: list with search and total dues footer, right detail panel with contact information, dashed balance due callout, expandable invoice history showing items and PAID/DUE stamps, New invoice creation form with live total computation, and Record payment dialog with "Pay full balance" convenience button.
  - Full browser mock mode support in `src/renderer/dev/mock/suppliers.ts`.
- 2026-11-07, phase P2. Completed Inventory (INV-1 through INV-5):
  - Repository & IPC handlers in `src/main/db/repositories/inventory.ts` and `src/main/ipc/inventory.ts`: `inventory:list`, `inventory:categories`, `inventory:save`, and `inventory:delete`.
  - Search by name or code with case-insensitive substring matching using `escapeLike` (literal `%` and `_`), category exact filter, `lowOnly` filter (`quantity <= reorder_level`), and sorted by name COLLATE NOCASE.
  - Creation & editing validation with exact messages, duplicate code check across non-archived and archived products (`CONFLICT` with message `That code is already used by {product name}.`), and supplier verification against active suppliers.
  - Status calculation: OUT at 0, LOW at or below reorder level, otherwise IN_STOCK.
  - Deletion logic: soft-archives (`archived = 1`) if the product has historical sales or invoice items; hard deletes otherwise.
  - Price-below-cost non-blocking warning (`Price is lower than cost. You will lose money on each sale.`) returned on save and displayed while typing and via toast.
  - UI screen: `InventoryPage.tsx` matching `design/images/Khata · Inventory (old paper)@1x.png` and HTML mockup with debounced search, category & low-stock chips, table with status stamps and monospace money, edit/new side panel, dirty-state discard confirmation dialog, and delete confirmation dialog. Preselection supported via `?product=<id>`.
  - Browser mock mode in `src/renderer/dev/mock/inventory.ts` seeded with Demo data table items.
- 2026-11-07, phase P4. Completed Sales (SAL-1 through SAL-5):
  - Repository & IPC handlers in `src/main/db/repositories/sales.ts` and `src/main/ipc/sales.ts`: `sales:picker`, `sales:save`, `sales:day`, `sales:update`, `sales:delete`.
  - Transactional sales save with atomicity: validates dates, quantities, and unit prices, aggregates line requirements per product to check against available stock, snapshots `unit_cost` and `unit_price`, decrements stock, and returns `DaySalesDto`. Refuses overselling with exact rule message.
  - Transactional row updates and deletions: adjusts stock by delta on update and restores stock on delete (including for archived products) while refusing negative stock.
  - Implemented Sales demo seed in `scripts/seed/40-sales.ts` executing `buildSalesPlan(today)` and verifying that final stock matches `finalQty` for every demo product.
  - UI screen: `SalesPage.tsx` matching visual design language with product picker and category chips, Out status indicators, datetime-local "When" input with "Now" button, interactive cart lines with quantity adjusters and inline shortage alerts, full-width "Sales on <date>" panel with stat cards, 24-hr BarChart, and editable/deletable sales history table with ConfirmDialog.
  - Browser mock mode in `src/renderer/dev/mock/sales.ts` implementing all 5 sales channels.
- 2026-11-08, phase P7. Completed Release pipeline (REL-1 through REL-7):
  - Created `tests/release-config.test.ts` verifying REL-6 (workflow scripts exist in `package.json`, `electron-builder.yml` specifies `asarUnpack` for `**/*.node`), REL-2 (`package.json` version is `0.0.0`, dynamic tagging in release workflow), REL-3 (artifact naming pattern `${productName}-${version}-${os}-${arch}.${ext}` across Windows NSIS, Linux AppImage, macOS DMG), REL-5 (README Download section, releases link, unsigned installer notes, release badge), and REL-7 (`docs/release-process.md` flowchart, bump table, zero-commit rationale).
  - Validated local packaging: executed `npm run dist` locally and verified generation of `dist/StockBill-0.0.0-linux-x86_64.AppImage` with native SQLite module unpacked.
  - Updated `README.md` with release badge, `## Download` section detailing platform artifacts, GitHub Releases link, and unsigned installer security prompt bypass instructions for Windows SmartScreen and macOS Gatekeeper.
  - Authored `docs/release-process.md` with a complete Mermaid `flowchart TD`, commit type version-bump table, and explanation of why version bumps are never committed to git.
- 2026-11-08, phase P1 fix. Design token replacement on auth screens:
  - Replaced all hard-coded hex colors and inline styling in `src/renderer/pages/LoginPage.tsx` and `src/renderer/pages/SetupPage.tsx` with CSS variables strictly from `src/renderer/styles/tokens.css` (`var(--paper)`, `var(--paper-hi)`, `var(--ink)`, `var(--ink-soft)`, `var(--red)`, `var(--bg-edge)`, `var(--border-thin)`, `var(--font-display)`, `var(--font-body)`, `var(--font-mono)`, `var(--shadow-frame)`).
  - Added test `P1: auth pages only use defined tokens` in `src/renderer/pages/auth.test.tsx` verifying no hardcoded hex codes exist in either page and that every `var(--name)` used is declared in `tokens.css`.
- 2026-11-08, maintenance fix. IPC registration deduplication, dialog Escape handlers, and mock invoice stock update:
  - Removed duplicate `auth:status` handler in `src/main/ipc/core.ts` and unused types/imports.
  - Added registration guard test `GUARD: every IPC channel registers exactly once` in `src/main/ipc/guard.test.ts` testing uniqueness against throwing `ipcMain.handle`.
  - Added Escape key listeners to `ConfirmDialog` and `SuppliersPage` overlays (Record payment dialog and New invoice form) with focus restoration, tested under requirement IDs `SUP-3` and `SUP-4`.
  - Connected mock layer `invoices:create` in `src/renderer/dev/mock/suppliers.ts` to `applyMockInvoiceItems` in `src/renderer/dev/mock/inventory.ts` to increase product quantities and update product costs, tested in `src/renderer/dev/mock/suppliersMock.test.ts`.
- 2026-11-09, phase P5 (Dashboard only, DASH-1 to DASH-5):
  - Domain helpers in `src/main/domain/dashboard.ts` (`isDateToday`, `buildWeekBars`) and unit tests in `src/main/domain/dashboard.test.ts`.
  - Repository queries in `src/main/db/repositories/dashboard.ts`: date sales & profit, active low-stock item counts, active supplier dues, Sunday-to-Saturday week bars with zero-fill, top 4 restock items ordered by quantity then name, and last 4 invoices by creation with PAID/DUE status.
  - IPC handler in `src/main/ipc/dashboard.ts` registering `"dashboard:get"` with zod date validation and session authentication.
  - Browser mock mode in `src/renderer/dev/mock/dashboard.ts` providing realistic demo dashboard figures.
  - Screen implementation `DashboardPage.tsx` matching design references: date input with long format subtitle, "New sale" action linking to `/sales`, 4 dashed stat cards with currency/tone formatting, week bar chart with selected date bold label, restock list with red remaining counts linking to `/inventory?product={id}`, and recent supplier invoices table linking to `/suppliers?supplier={id}` with PAID/DUE stamps. Full loading, empty, and error states; 100% token-based CSS.
  - Connected `/` route in `src/renderer/App.tsx`.
- 2026-11-09, phase P5 (Reports only, REP-1 to REP-7):
  - Domain helpers in `src/main/domain/reports.ts`: range resolution (`resolveRange` for today, Sunday-to-Saturday week, and month across leap/non-leap years), metric aggregations (`sumSales`, `sumCost`, `sumProfit`, `stockValuation`), bucket distribution (`bucketByDay`, `bucketByHour`), top-selling products grouping, and pure CSV generation (`toCsv`, `buildSalesCsv`, `buildProfitCsv`, `buildStockCsv`, `buildDuesCsv`) with UTF-8 BOM, CRLF line breaks, and proper field escaping.
  - Database queries in `src/main/db/repositories/reports.ts`: `getSaleFacts` within date bounds, `getActiveProducts`, `getLowStockProducts` (including OUT), and `getSupplierDues` (active suppliers with dues > 0).
  - IPC handlers in `src/main/ipc/reports.ts`: `"reports:get"` and `"reports:exportCsv"` with Zod range schema validating dates, ensuring start is on or before end date, and rejecting ranges over 366 days.
  - Reports UI `ReportsPage.tsx` matching design references: Sales, Profit, Stock, and Supplier dues tabs; range presets (Today, This week, This month, Custom) with custom date pickers; disabled range chips on current-only tabs; stat cards; single and paired BarCharts; DataTables with real loading/empty/error states; CSV export; and print stylesheet `@media print` hiding navigation and controls with exact color printing.
  - Connected `/reports` route in `App.tsx` and added browser mock in `src/renderer/dev/mock/reports.ts`.
- 2026-11-24, phase P6 (documentation, polish, demo readiness):
  - Added `docs/er-diagram.md`, `docs/use-case.md`, `docs/architecture.md`, `docs/gantt.md`, `docs/demo-script.md`, and `docs/requirements-trace.md` generated by the new `npm run trace` (`scripts/trace.ts`, `scripts/lib/trace.ts`).
  - Added `tests/docs.test.ts`: `schema.sql` and the ER diagram must match the migrated database, every requirement ID needs a test, and the trace table must be current. Regenerated `docs/schema.sql` with `npm run schema:dump` (same statements, now in the script's order).
  - Added `scripts/seed/views.test.ts`: the seed makes every dashboard and report view non-empty.
  - Fixed: Sign out left the app shell signed in, so the guard sent the owner straight back to the dashboard (new session context in `src/renderer/session.ts`; test `AUTH-3`).
  - Fixed: failed loads were silent or only logged to the console on Inventory, Suppliers, Sales and Dashboard; they now show the error message. Reports retried a failed load in a loop (127 calls in 300 ms); fixed and tested in `src/renderer/pages/errors.test.tsx`.
  - Sales edit dialog now closes on Escape, returns focus to the Edit button, and submits on Enter (tests under `SAL-4`).
  - README: features, screenshots (`docs/screenshots/`), demo, documents table, security, scripts.
  - Checked at 1280x900 and 1100x700 in `dev:web`: no horizontal scroll and no overlap on the five main screens. `npm run verify` and `npm run build` pass (189 tests).
- 2026-12-03, phase P8 (commercial extensions, PDF invoices & low-stock monitor):
  - Added automated SQLite backup (`src/main/domain/backup.ts`, `src/main/ipc/backup.ts`, Settings UI, tests `BKP-1` to `BKP-7`).
  - Added GitHub Releases auto-updater (`src/main/domain/updater.ts`, `src/main/ipc/updater.ts`, Settings UI & update banner, tests `UPD-1` to `UPD-6`).
  - Added multi-user RBAC with `owner` and `cashier` (Desk Clerk) roles (`src/main/db/migrations/002_user_roles.sql`, IPC role guards, Settings staff management, scoped Dashboard/Inventory/Reports/NavBar, tests `RBAC-1` to `RBAC-7`).
  - Added `SAL-6` on `SalesPage` & `ReceiptModal` (`src/renderer/styles/print.css`): generates and prints a professional A4 PDF invoice (`PROFORMA INVOICE` for the current unsaved transaction or `TAX INVOICE` for saved bills) with mode toggle to 80mm thermal receipt via `window.print()`.
  - Added `DASH-6` on `DashboardPage`, `src/main/ipc/dashboard.ts`, `src/main/db/repositories/dashboard.ts`, and `src/renderer/dev/mock/dashboard.ts`: `dashboard:getLowStock` filters active products at or below a user-defined minimum threshold (with quick presets, owner-persisted setting, shortfall calculation, cashier supplier redaction, and Restock links).
  - Updated `docs/SPEC.md`, `docs/use-case.md`, `docs/architecture.md`, `docs/er-diagram.md`, `docs/demo-script.md`, `docs/requirements-trace.md` (via `npm run trace`), and `README.md`.
- 2026-12-05, phase P9 (full commercial suite & desktop polish):
  - Added `003_commercial_suite.sql` migration covering `customers`, `customer_payments`, `sale_bills`, `sale_bill_items`, `sale_returns`, `sale_return_items`, `stock_adjustments`, `expenses`, `cash_shifts`, `audit_logs`, and `products.batch_no` / `products.expiry_date` / `sales.bill_no`.
  - Implemented SQLite repositories & IPC handlers (`audit`, `expenses`, `shifts`, `customers`, plus restore in `backup`, returns & split pay in `sales`, adjustments/CSV/batch-expiry in `inventory`, and Net Profit in `reports`) with synchronized browser mocks.
  - Built SalesPage parked carts & Split tender (`SAL-7`), transactional returns & Credit Notes (`SAL-8`), Cash Shift / Z-Report modal (`ZREP-1`), CustomersPage aging badges & printable Khata Account Statement (`CUS-1`), Dashboard -> Suppliers one-click restock deep-link (`DASH-7`), InventoryPage batch/expiry badges + A4 SVG barcode label printing (`INV-6`, `INV-7`), ReportsPage Operating Expenses & Net Profit (`EXP-1`), and SettingsPage backup restore (`BKP-8`) + Staff Audit Log (`AUD-1`).
  - Added custom desktop app icons (`build/icon.png`, `build/icon.ico`, `public/favicon.svg`), polished `SetupPage.tsx`, added main & renderer test coverage across all 10 new IDs, regenerated `docs/schema.sql` and `docs/requirements-trace.md`, and verified `npm run verify`.
- 2026-12-10, localization (`LANG-1`). Added contextual English (`en`) and Nepali (`ne`) interface language switching:
  - Added SQLite-backed `app_language` preference (`src/main/domain/language.ts`, `src/main/ipc/language.ts`, `auth:status` language field, and browser mock sync).
  - Created contextual retail/accounting Devanagari & English dictionaries (`src/renderer/i18n/{index,en,ne}.ts`) and startup `LanguagePicker` component on Setup & Login plus a dedicated `Language & region` switcher in Settings.
  - Wired all pages, navigation, modals, stamps, alerts, and forms (`NavBar`, `Stamp`, `SetupPage`, `LoginPage`, `DashboardPage`, `InventoryPage`, `SalesPage`, `SuppliersPage`, `CustomersPage`, `ReportsPage`, `SettingsPage`), updated `docs/SPEC.md`, `docs/use-case.md`, `scripts/lib/trace.ts`, and `docs/requirements-trace.md`, and verified `LANG-1` main/UI tests.
- 2026-12-11, multi-user sync (`SYNC-1` to `SYNC-4`). Implemented true real-time multi-user synchronization across Admin and Desk Clerk terminals:
  - Added LAN HTTP + Server-Sent Events (`SyncHostServer`, `SyncTerminalClient`, `SyncManager` in `src/main/sync/`, config domain helpers in `src/main/domain/sync.ts`, and `sync:*` IPC handlers in `src/main/ipc/sync.ts`) with timing-safe Pairing Key auth, isolated per-terminal concurrent sessions (`HandlerContext.setSession`/`clearSession`), authoritative Host SQLite transaction execution, and automatic live UI refresh (`useSyncRefresh`).
  - Upgraded browser `dev:web` mock (`src/renderer/dev/mock/sync.ts`, `auth.ts`, `store.ts`, `mockApi.ts`) to keep per-tab `sessionStorage` credentials while sharing `localStorage` shop state and real-time `BroadcastChannel("stockbill-sync")` events across concurrent Admin & Desk Clerk tabs.
  - Added EN/NE Multi-User & Terminal Sync UI across `SetupPage`, `LoginPage`, `NavBar` live sync badge + manual sync button, and `SettingsPage` host/terminal configuration + live connected terminals monitor, with full `SYNC-1`..`SYNC-4` integration and UI tests.

- 2026-12-12, commercial upgrades (`INV-10` to `INV-12`, `PO-1` to `PO-3`, `SAL-10` to `SAL-13`, `LANG-2`, `SYNC-5`). Completed all 7 commercial workflow upgrades:
  - Implemented standard Code-128 Set B SVG barcodes with modulo-103 checksum and `SB-<id>` fallback scanning (`src/shared/barcode.ts`), plus Settings payment QR upload/checkout/invoice rendering (`SAL-10`).
  - Added Sales POS cash tendered & change-due calculator, F-key checkout shortcuts, and non-blocking below-cost price confirmation (`SAL-11`), plus transactional Bulk Physical Stocktake (`INV-11`) and fractional decimal quantity support for weight/volume units (`INV-12`, `SAL-12`).
  - Added `006_purchase_orders.sql` migration, repositories, IPC handlers, grouped low-stock reorder suggestions, and Purchase Order -> Supplier Invoice stock receiving (`PO-1` to `PO-3`).
  - Built Desk Clerk terminal FIFO offline bill queue with Khata offline protection and auto-flush on reconnect (`SYNC-5`), native one-click PDF export (`pdf:saveCurrent`, `SAL-13`), and complete EN/NE localization across printable invoices, receipts, credit notes, customer statements, and barcode sheets (`LANG-2`).
