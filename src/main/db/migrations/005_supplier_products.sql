-- Link multiple items per supplier (and optional extra suppliers per item)
CREATE TABLE IF NOT EXISTS supplier_products (
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
  product_id  INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  PRIMARY KEY (supplier_id, product_id)
);

CREATE INDEX IF NOT EXISTS idx_supplier_products_product
  ON supplier_products(product_id);

INSERT OR IGNORE INTO supplier_products (supplier_id, product_id)
SELECT supplier_id, id
FROM products
WHERE supplier_id IS NOT NULL;
