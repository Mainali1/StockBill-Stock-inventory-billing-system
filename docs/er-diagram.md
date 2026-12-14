# Entity relationship diagram

The database has twenty-two tables across core stock-keeping, multi-supplier assignments, purchase orders, customer Khata ledgers, multi-tender billing & returns, expenses, cash shifts, and audit logging. The exact column definitions, constraints and indexes are in
[`schema.sql`](schema.sql), which mirrors the migrations. `tests/docs.test.ts` fails if this diagram
and the migrated schema disagree about a table or a column.

```mermaid
erDiagram
    users {
        INTEGER id PK
        TEXT username UK
        TEXT password_hash
        TEXT role
        INTEGER active
        TEXT created_at
    }

    settings {
        TEXT key PK
        TEXT value
    }

    suppliers {
        INTEGER id PK
        TEXT name UK
        TEXT contact_name
        TEXT phone
        TEXT address
        TEXT supplies
        INTEGER archived
    }

    products {
        INTEGER id PK
        TEXT name
        TEXT code UK
        TEXT category
        INTEGER supplier_id FK
        INTEGER cost
        INTEGER price
        INTEGER quantity
        INTEGER reorder_level
        INTEGER archived
        TEXT batch_no
        TEXT expiry_date
        TEXT unit
    }

    stock_adjustments {
        INTEGER id PK
        INTEGER product_id FK
        INTEGER delta
        TEXT reason
        TEXT note
        TEXT actor_username
        TEXT created_at
    }

    customers {
        INTEGER id PK
        TEXT name
        TEXT phone
        TEXT address
        TEXT notes
        INTEGER archived
        TEXT created_at
    }

    customer_payments {
        INTEGER id PK
        INTEGER customer_id FK
        INTEGER amount
        TEXT note
        TEXT paid_at
    }

    sale_bills {
        INTEGER id PK
        TEXT bill_no UK
        TEXT sold_at
        INTEGER customer_id FK
        TEXT payment_method
        INTEGER cash_amount
        INTEGER qr_amount
        INTEGER credit_amount
        INTEGER subtotal
        INTEGER discount
        REAL tax_rate
        INTEGER tax_amount
        INTEGER total
        TEXT voided_at
        TEXT voided_by
        TEXT void_reason
    }

    sale_bill_items {
        INTEGER id PK
        INTEGER bill_id FK
        INTEGER product_id FK
        INTEGER quantity
        INTEGER unit_price
        INTEGER unit_cost
    }

    sale_returns {
        INTEGER id PK
        TEXT return_no UK
        INTEGER bill_id FK
        TEXT bill_no
        TEXT returned_at
        TEXT refund_method
        INTEGER total_refund
        TEXT reason
    }

    sale_return_items {
        INTEGER id PK
        INTEGER return_id FK
        INTEGER product_id FK
        INTEGER quantity
        INTEGER unit_price
    }

    sales {
        INTEGER id PK
        INTEGER product_id FK
        INTEGER quantity
        INTEGER unit_price
        INTEGER unit_cost
        TEXT sold_at
        TEXT bill_no
    }

    supplier_invoices {
        INTEGER id PK
        INTEGER supplier_id FK
        TEXT invoice_no
        TEXT invoice_date
        INTEGER total
        INTEGER paid_amount
        TEXT created_at
    }

    supplier_invoice_items {
        INTEGER id PK
        INTEGER invoice_id FK
        INTEGER product_id FK
        INTEGER quantity
        INTEGER unit_cost
        TEXT batch_no
        TEXT expiry_date
    }

    supplier_payments {
        INTEGER id PK
        INTEGER supplier_id FK
        INTEGER amount
        TEXT paid_at
    }

    supplier_payment_allocations {
        INTEGER id PK
        INTEGER payment_id FK
        INTEGER invoice_id FK
        INTEGER amount
    }

    supplier_products {
        INTEGER supplier_id PK
        INTEGER product_id PK
    }

    purchase_orders {
        INTEGER id PK
        TEXT po_no UK
        INTEGER supplier_id FK
        TEXT order_date
        TEXT expected_date
        TEXT status
        TEXT notes
        INTEGER received_invoice_id FK
        TEXT created_at
    }

    purchase_order_items {
        INTEGER id PK
        INTEGER po_id FK
        INTEGER product_id FK
        REAL quantity
        INTEGER unit_cost
    }

    expenses {
        INTEGER id PK
        TEXT expense_date
        TEXT category
        TEXT description
        INTEGER amount
        TEXT created_by
        TEXT created_at
    }

    cash_shifts {
        INTEGER id PK
        TEXT opened_by
        TEXT opened_at
        INTEGER opening_cash
        TEXT closed_by
        TEXT closed_at
        INTEGER expected_cash
        INTEGER counted_cash
        INTEGER variance
        INTEGER qr_total
        INTEGER credit_total
        INTEGER cash_refunds
        TEXT notes
        TEXT status
    }

    audit_logs {
        INTEGER id PK
        TEXT actor_username
        TEXT actor_role
        TEXT action
        TEXT entity_type
        TEXT entity_id
        TEXT summary
        TEXT created_at
    }

    suppliers |o--o{ products : "primarily supplies"
    suppliers ||--o{ supplier_products : "supplies"
    products ||--o{ supplier_products : "supplied by"
    products ||--o{ stock_adjustments : "adjusts stock via"
    customers ||--o{ customer_payments : "pays Khata via"
    customers |o--o{ sale_bills : "billed to"
    sale_bills ||--|{ sale_bill_items : "contains"
    sale_bills ||--o{ sale_returns : "returned via"
    sale_returns ||--|{ sale_return_items : "restocks"
    products ||--o{ sale_bill_items : "billed in"
    products ||--o{ sale_return_items : "returned in"
    suppliers ||--o{ supplier_invoices : "bills through"
    suppliers ||--o{ purchase_orders : "ordered via"
    suppliers ||--o{ supplier_payments : "is paid by"
    supplier_payments ||--o{ supplier_payment_allocations : "allocates FIFO via"
    supplier_invoices ||--o{ supplier_payment_allocations : "settled by"
    supplier_invoices ||--|{ supplier_invoice_items : "lists"
    purchase_orders ||--|{ purchase_order_items : "requests"
    purchase_orders |o--o| supplier_invoices : "received as"
    products ||--o{ purchase_order_items : "ordered in"
    products ||--o{ sales : "is sold in"
    products ||--o{ supplier_invoice_items : "is received in"
```

## Reading the diagram

- `users`, `settings`, `expenses`, `cash_shifts`, and `audit_logs` have no foreign-key relations. `users` stores `owner` and `cashier` (Desk Clerk) accounts with an `active` flag, and `settings` holds key/value pairs including `shop_name`, `low_stock_threshold`, backup schedule/directory config, and GitHub updater preferences.
- `sale_bills` and `sale_bill_items` group multi-item point-of-sale checkout receipts (`CASH`, `QR`, `CREDIT`, or `SPLIT`). Finalized bills are immutable and may only be owner-voided (`voided_at`, `voided_by`, `void_reason`), while `sales` stores flattened per-line analytics snapshots referencing `products` (and optional `bill_no`).
- `sale_returns` and `sale_return_items` record partial or full returns tied to `sale_bills`, restoring stock atomically and offsetting customer Khata dues when `refund_method = 'CREDIT_NOTE'`.
- `stock_adjustments` records non-sale stock corrections (`DAMAGED`, `EXPIRED`, `RETURN`, `COUNT_CORRECTION`), while `products.batch_no` and `products.expiry_date` support batch/expiry tracking.
- Derived values are never stored: product status (`OUT`, `LOW`, `IN STOCK`), supplier due, customer Khata due, invoice status (`PAID` or `DUE`), live cash shift expected drawer cash, and period net profit are calculated from the columns above.

## Money and date-time formats

All money columns (`cost`, `price`, `unit_price`, `unit_cost`, `total`, `paid_amount`, `amount`, `cash_amount`, `qr_amount`, `credit_amount`, `opening_cash`, `expected_cash`, `counted_cash`, `variance`) are whole numbers of **paisa**, so Rs. 1,200.50 is stored as `120050`. The screens convert to rupees only at the edge using `Intl.NumberFormat('en-IN')`.

Date-times are stored as local-time text in the form `YYYY-MM-DD HH:MM` (`sales.sold_at`, `sale_bills.sold_at`, `sale_returns.returned_at`, `cash_shifts.opened_at`), and dates as `YYYY-MM-DD` (`supplier_invoices.invoice_date`, `expenses.expense_date`, `products.expiry_date`).
