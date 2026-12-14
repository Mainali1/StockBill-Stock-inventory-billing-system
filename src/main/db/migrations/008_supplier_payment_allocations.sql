CREATE TABLE supplier_payment_allocations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  payment_id INTEGER NOT NULL REFERENCES supplier_payments(id) ON DELETE CASCADE,
  invoice_id INTEGER NOT NULL REFERENCES supplier_invoices(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL CHECK (amount > 0)
);

CREATE INDEX idx_supplier_payment_alloc_payment ON supplier_payment_allocations(payment_id);
CREATE INDEX idx_supplier_payment_alloc_invoice ON supplier_payment_allocations(invoice_id);
