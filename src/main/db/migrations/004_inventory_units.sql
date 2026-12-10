ALTER TABLE products ADD COLUMN unit TEXT NOT NULL DEFAULT 'pcs';
ALTER TABLE supplier_invoice_items ADD COLUMN batch_no TEXT;
ALTER TABLE supplier_invoice_items ADD COLUMN expiry_date TEXT;
