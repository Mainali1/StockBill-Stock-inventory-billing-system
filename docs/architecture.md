# Architecture

StockBill is an Electron desktop app. The user interface runs in a restricted renderer process and
never touches the database. Everything that reads or writes data happens in the main process, behind
a small set of named IPC channels.

```mermaid
flowchart TB
    subgraph Renderer["Renderer process (untrusted, sandboxed)"]
        Pages["React pages and components"]
        Api["window.api.invoke(channel, payload)"]
        Pages --> Api
    end

    subgraph Preload["Preload script"]
        Bridge["contextBridge: typed API"]
    end

    subgraph Main["Main process (trusted)"]
        Ipc["IPC handlers: zod validation and session check"]
        Domain["Domain functions: money, dates, stock rules, report maths"]
        Repos["Repositories: prepared statements with bound parameters"]
        Ipc --> Domain
        Ipc --> Repos
        Repos -.-> Domain
    end

    Db[("SQLite file in the user data folder")]
    Shared["src/shared: DTO types and channel names"]

    Api -->|"ipcRenderer.invoke"| Bridge
    Bridge ==>|"TRUST BOUNDARY: IPC channel"| Ipc
    Repos -->|"better-sqlite3"| Db
    Shared -.-> Api
    Shared -.-> Ipc
```

The thick arrow is the trust boundary. Anything that arrives from the renderer is treated as untrusted
input until the main process has validated it. The dotted lines show compile-time sharing of types, not
runtime calls.

## Layers

| Layer | Folder | Responsibility |
|---|---|---|
| Renderer | `src/renderer/` | Screens, components and styles (`print.css` handles A4 PDF invoices, 80mm thermal receipts, credit notes, Khata statements, Z-Reports, barcode sticker sheets, and printable reports). Calls `window.api` only. It cannot import Node, Electron or database code (enforced by an ESLint rule). |
| Preload | `src/preload/` | Exposes one function, `invoke`, to the page through `contextBridge`. |
| IPC handlers | `src/main/ipc/` | One file per feature (`auth`, `inventory`, `suppliers`, `sales`, `customers`, `dashboard`, `reports`, `expenses`, `shifts`, `audit`, `backup`, `updater`, `settings`). Each handler validates input with zod, checks session/role (`owner` vs `cashier`), calls repositories/domain functions, records audit logs, and turns errors into structured results. |
| Domain | `src/main/domain/` | Pure functions with no Electron or file system imports: money, date helpers, stock status, dashboard/threshold helpers, report aggregation, CSV building, backup filename/retention math, and semver update comparison. |
| Repositories | `src/main/db/repositories/` | Raw SQL as prepared statements (`inventory`, `suppliersAdmin`, `supplierInvoices`, `sales`, `customers`, `expenses`, `shifts`, `audit`, `dashboard`, `reports`, `users`, `settings`). Multi-table changes run in one SQLite transaction. |
| Database | `src/main/db/` | Connection, numbered SQL migrations (`001`–`003`) bundled into the build, and `stockbill.db` in `app.getPath('userData')`, with online SQLite backup and live restore support. |
| Shared | `src/shared/` | The IPC contract: channel names and the input and output type of each channel. |

## Security

- **Parameterized SQL only.** Every query is a prepared statement with bound parameters. User text is never
  joined into SQL. There is no ORM or query builder. Search text goes through `escapeLike` so `%` and `_`
  are matched literally.
- **Passwords.** Stored only as bcrypt hashes (cost 10). No handler returns a password or a hash. Login
  failures show one generic message, and five failures in a row lock the form for 30 seconds in the main
  process. A dummy hash comparison keeps the timing the same when the username does not exist.
- **Context isolation.** The window is created with `contextIsolation: true`, `nodeIntegration: false` and
  `sandbox: true`. The page can only call the functions the preload script exposes. Navigation away from
  the app is blocked and external links open in the system browser.
- **Input validation.** Every handler parses its input with a zod schema before doing anything. Invalid
  input returns a `VALIDATION` result with a message per field.
- **Authentication, RBAC & Audit Trail.** Every handler except setup-check, setup, login and get-app-version rejects calls without an active session. Owner-only operations (supplier management, cost/profit visibility, expenses, audit log inspection, backups & restore, updates, and staff administration) enforce `roles: ["owner"]` in the main process (`FORBIDDEN` for `cashier` accounts), scope returned DTO fields by role, and log sensitive mutations to `audit_logs`.
- **Injection tests.** Payloads such as `' OR '1'='1` and `'; DROP TABLE users; --` are tested to confirm
  they never log in and never change data (AUTH-5).

## Testing

| What | Where | How |
|---|---|---|
| Pure functions (money, dates, stock status, aggregation, CSV) | `src/main/domain/*.test.ts` | Plain Vitest, no database. |
| Repositories and handlers | `src/main/db/**`, `src/main/ipc/*.test.ts` | Real migrations on a `:memory:` database. Handlers are called through `createHandler`, so no Electron window is needed. |
| IPC contract | `src/shared/ipc/channels.test.ts`, `src/main/ipc/guard.test.ts` | The channel list matches the contract and every channel registers exactly once. |
| Screens | `src/renderer/**/*.test.tsx` | Testing Library with jsdom against the browser mock API in `src/renderer/dev/mock/`. |
| Demo seed | `scripts/seed/*.test.ts` | The seed runs on `:memory:` and stock matches the plan. Every dashboard and report view has data. |
| Release configuration | `tests/release-config.test.ts` | Workflow scripts exist, `electron-builder.yml` is valid, and the README and release document have the required content. |
| Documentation | `tests/docs.test.ts` | `schema.sql` and the ER diagram match the migrated database, and every requirement ID has a test. |

`npm run verify` runs the type check, the linter and all of these tests. Pull requests run it on Ubuntu and
Windows.
