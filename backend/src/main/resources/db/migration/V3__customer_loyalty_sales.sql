ALTER TABLE sales
  ADD COLUMN customer_id UUID REFERENCES customers(id);

CREATE INDEX sales_customer_idx ON sales(customer_id, created_at DESC);
