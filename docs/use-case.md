# Use cases

StockBill has two actors: the **Shop owner** (full access) and the **Desk clerk** (`cashier` role with scoped access). Each use case below lists the requirement IDs from [`SPEC.md`](SPEC.md) that define it. [`requirements-trace.md`](requirements-trace.md) shows the test files behind each ID.

```mermaid
flowchart LR
    owner["Shop owner"]
    clerk["Desk clerk (cashier)"]

    uc1(["Set up shop (AUTH-1)"])
    uc2(["Sign in (AUTH-2, AUTH-3)"])
    uc3(["Manage products (INV-1 to INV-5)"])
    uc4(["Manage suppliers (SUP-1, SUP-2, SUP-5)"])
    uc5(["Record supplier invoice (SUP-3)"])
    uc6(["Record supplier payment (SUP-4)"])
    uc7(["Record sales & print PDF invoice (SAL-1, SAL-2, SAL-6)"])
    uc8(["Review and correct sales (SAL-3, SAL-4)"])
    uc9(["View dashboard & low-stock threshold monitor (DASH-1 to DASH-6)"])
    uc10(["View reports (REP-1 to REP-5)"])
    uc11(["Export and print reports (REP-6, REP-7)"])
    uc12(["Manage staff roles & permissions (RBAC-1 to RBAC-7)"])
    uc13(["Configure automated SQLite backups (BKP-1 to BKP-7)"])
    uc14(["Check & install GitHub updates (UPD-1 to UPD-6)"])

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

    clerk --- uc2
    clerk --- uc7
    clerk --- uc9
    clerk --- uc10
```

Mermaid has no native use-case notation, so this flowchart follows the standard layout: actors on
the left, linked by plain lines to rounded use-case nodes.

## How the use cases connect

- **Set up shop** runs once, on first launch, and signs the initial owner in. Every later start uses **Sign in**.
  Session and role checks on every screen and IPC channel are covered by AUTH-3 and RBAC-1 to RBAC-7.
- **Record supplier invoice** adds stock and creates an amount owed. **Record supplier payment** reduces
  that amount, oldest invoice first.
- **Record sales & print PDF invoice** removes stock and lets staff print an A4 PDF invoice or 80mm receipt (`SAL-6`). **Review and correct sales** edits or deletes a sale row and puts the stock difference back.
- **View dashboard & low-stock threshold monitor** lets staff inspect live KPIs and filter low inventory by a user-defined minimum threshold (`DASH-6`) with direct restock links.
- **Configure automated SQLite backups** (`BKP-1` to `BKP-7`) and **Check & install GitHub updates** (`UPD-1` to `UPD-6`) keep shop data durable and the desktop binary up to date.
