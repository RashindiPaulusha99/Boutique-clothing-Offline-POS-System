CREATE TABLE stores (
  id UUID PRIMARY KEY,
  code VARCHAR(80) NOT NULL UNIQUE,
  name VARCHAR(160) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE pos_terminals (
  id UUID PRIMARY KEY,
  store_id UUID NOT NULL REFERENCES stores(id),
  terminal_code VARCHAR(100) NOT NULL,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (store_id, terminal_code)
);

CREATE TABLE products (
  id UUID PRIMARY KEY,
  name VARCHAR(180) NOT NULL,
  description TEXT,
  category VARCHAR(80) NOT NULL,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE product_variants (
  id UUID PRIMARY KEY,
  product_id UUID NOT NULL REFERENCES products(id),
  size VARCHAR(40) NOT NULL,
  color VARCHAR(60) NOT NULL,
  sku VARCHAR(80) NOT NULL UNIQUE,
  barcode VARCHAR(80) NOT NULL UNIQUE,
  price_cents BIGINT NOT NULL CHECK (price_cents >= 0),
  currency CHAR(3) NOT NULL DEFAULT 'USD',
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (product_id, size, color)
);

CREATE TABLE inventory_balances (
  store_id UUID NOT NULL REFERENCES stores(id),
  variant_id UUID NOT NULL REFERENCES product_variants(id),
  quantity BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (store_id, variant_id)
);

CREATE TABLE sales (
  id UUID PRIMARY KEY,
  store_id UUID NOT NULL REFERENCES stores(id),
  terminal_id UUID NOT NULL REFERENCES pos_terminals(id),
  receipt_id VARCHAR(80) NOT NULL,
  sequence_no BIGINT NOT NULL,
  status VARCHAR(20) NOT NULL CHECK (status IN ('PAID', 'VOIDED')),
  currency CHAR(3) NOT NULL DEFAULT 'USD',
  subtotal_cents BIGINT NOT NULL CHECK (subtotal_cents >= 0),
  discount_cents BIGINT NOT NULL CHECK (discount_cents >= 0),
  tax_cents BIGINT NOT NULL CHECK (tax_cents >= 0),
  total_cents BIGINT NOT NULL CHECK (total_cents >= 0),
  created_at TIMESTAMPTZ NOT NULL,
  UNIQUE (store_id, receipt_id),
  UNIQUE (terminal_id, sequence_no)
);
CREATE INDEX sales_created_at_idx ON sales(store_id, created_at DESC);

CREATE TABLE sale_items (
  id UUID PRIMARY KEY,
  sale_id UUID NOT NULL REFERENCES sales(id),
  variant_id UUID NOT NULL REFERENCES product_variants(id),
  product_name VARCHAR(180) NOT NULL,
  sku VARCHAR(80) NOT NULL,
  color VARCHAR(60) NOT NULL,
  size VARCHAR(40) NOT NULL,
  unit_price_cents BIGINT NOT NULL CHECK (unit_price_cents >= 0),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  discount_cents BIGINT NOT NULL DEFAULT 0 CHECK (discount_cents >= 0),
  tax_rate NUMERIC(5,2) NOT NULL DEFAULT 0,
  applied_promotion_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX sale_items_sale_idx ON sale_items(sale_id);

CREATE TABLE payments (
  id UUID PRIMARY KEY,
  sale_id UUID NOT NULL UNIQUE REFERENCES sales(id),
  method VARCHAR(20) NOT NULL CHECK (method IN ('CASH', 'CARD')),
  amount_cents BIGINT NOT NULL CHECK (amount_cents >= 0),
  received_cents BIGINT NOT NULL CHECK (received_cents >= 0),
  change_cents BIGINT NOT NULL DEFAULT 0 CHECK (change_cents >= 0),
  simulated BOOLEAN NOT NULL DEFAULT false,
  provider_reference VARCHAR(180),
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE pos_returns (
  id UUID PRIMARY KEY,
  sale_id UUID NOT NULL REFERENCES sales(id),
  receipt_id VARCHAR(80) NOT NULL,
  refund_method VARCHAR(20) NOT NULL CHECK (refund_method IN ('CASH', 'CARD')),
  amount_cents BIGINT NOT NULL CHECK (amount_cents >= 0),
  simulated BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX returns_sale_idx ON pos_returns(sale_id, created_at);

CREATE TABLE return_items (
  id UUID PRIMARY KEY,
  return_id UUID NOT NULL REFERENCES pos_returns(id),
  sale_item_id UUID NOT NULL REFERENCES sale_items(id),
  variant_id UUID NOT NULL REFERENCES product_variants(id),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  amount_cents BIGINT NOT NULL CHECK (amount_cents >= 0)
);
CREATE INDEX return_items_sale_item_idx ON return_items(sale_item_id);

CREATE TABLE inventory_movements (
  id UUID PRIMARY KEY,
  store_id UUID NOT NULL REFERENCES stores(id),
  terminal_id UUID REFERENCES pos_terminals(id),
  variant_id UUID NOT NULL REFERENCES product_variants(id),
  sale_id UUID REFERENCES sales(id),
  return_id UUID REFERENCES pos_returns(id),
  movement_type VARCHAR(24) NOT NULL CHECK (movement_type IN ('OPENING', 'SALE', 'RETURN', 'ADJUSTMENT')),
  quantity BIGINT NOT NULL CHECK (quantity <> 0),
  created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX inventory_movements_variant_idx ON inventory_movements(store_id, variant_id, created_at);

CREATE TABLE inventory_reconciliation (
  id UUID PRIMARY KEY,
  store_id UUID NOT NULL REFERENCES stores(id),
  variant_id UUID NOT NULL REFERENCES product_variants(id),
  source_movement_id UUID NOT NULL REFERENCES inventory_movements(id),
  reason VARCHAR(40) NOT NULL,
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE promotions (
  id UUID PRIMARY KEY,
  store_id UUID REFERENCES stores(id),
  name VARCHAR(160) NOT NULL,
  rule_type VARCHAR(40) NOT NULL,
  rule_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  active BOOLEAN NOT NULL DEFAULT true
);
ALTER TABLE sale_items ADD CONSTRAINT sale_items_promotion_fk
  FOREIGN KEY (applied_promotion_id) REFERENCES promotions(id);

CREATE TABLE customers (
  id UUID PRIMARY KEY,
  store_id UUID REFERENCES stores(id),
  display_name VARCHAR(160) NOT NULL,
  email VARCHAR(255),
  phone VARCHAR(40),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE loyalty_transactions (
  id UUID PRIMARY KEY,
  customer_id UUID NOT NULL REFERENCES customers(id),
  store_id UUID NOT NULL REFERENCES stores(id),
  sale_id UUID REFERENCES sales(id),
  points_delta INTEGER NOT NULL,
  idempotency_key UUID NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE sync_events (
  id UUID PRIMARY KEY,
  idempotency_key UUID NOT NULL UNIQUE,
  event_type VARCHAR(30) NOT NULL,
  payload JSONB NOT NULL,
  status VARCHAR(20) NOT NULL CHECK (status IN ('processing', 'synced', 'failed')),
  created_at TIMESTAMPTZ NOT NULL,
  processed_at TIMESTAMPTZ
);

INSERT INTO stores (id, code, name)
VALUES ('8be984de-fafc-3a74-aa15-bb420fe070d4', 'darimac-demo-store', 'Darimac Boutique')
ON CONFLICT (id) DO NOTHING;

-- Demo apparel catalog shared with the offline client.
INSERT INTO products (id,name,description,category) VALUES ('00000000-0000-4000-8000-000000000001','Summer Tee','Summer Tee from the Darimac everyday collection','Tops') ON CONFLICT (id) DO NOTHING;
INSERT INTO product_variants (id,product_id,size,color,sku,barcode,price_cents,currency) VALUES ('00000000-0000-4000-8000-000001000001','00000000-0000-4000-8000-000000000001','L','Navy','TEE-NV-L','89000100001',2500,'USD') ON CONFLICT (id) DO NOTHING;
INSERT INTO inventory_balances (store_id,variant_id,quantity) VALUES ('8be984de-fafc-3a74-aa15-bb420fe070d4','00000000-0000-4000-8000-000001000001',12) ON CONFLICT (store_id,variant_id) DO NOTHING;
INSERT INTO product_variants (id,product_id,size,color,sku,barcode,price_cents,currency) VALUES ('00000000-0000-4000-8000-000001000002','00000000-0000-4000-8000-000000000001','M','Navy','TEE-NV-M','89000100002',2500,'USD') ON CONFLICT (id) DO NOTHING;
INSERT INTO inventory_balances (store_id,variant_id,quantity) VALUES ('8be984de-fafc-3a74-aa15-bb420fe070d4','00000000-0000-4000-8000-000001000002',8) ON CONFLICT (store_id,variant_id) DO NOTHING;
INSERT INTO product_variants (id,product_id,size,color,sku,barcode,price_cents,currency) VALUES ('00000000-0000-4000-8000-000001000003','00000000-0000-4000-8000-000000000001','L','White','TEE-WH-L','89000100003',2500,'USD') ON CONFLICT (id) DO NOTHING;
INSERT INTO inventory_balances (store_id,variant_id,quantity) VALUES ('8be984de-fafc-3a74-aa15-bb420fe070d4','00000000-0000-4000-8000-000001000003',10) ON CONFLICT (store_id,variant_id) DO NOTHING;
INSERT INTO product_variants (id,product_id,size,color,sku,barcode,price_cents,currency) VALUES ('00000000-0000-4000-8000-000001000004','00000000-0000-4000-8000-000000000001','S','Black','TEE-BK-S','89000100004',2500,'USD') ON CONFLICT (id) DO NOTHING;
INSERT INTO inventory_balances (store_id,variant_id,quantity) VALUES ('8be984de-fafc-3a74-aa15-bb420fe070d4','00000000-0000-4000-8000-000001000004',6) ON CONFLICT (store_id,variant_id) DO NOTHING;
INSERT INTO products (id,name,description,category) VALUES ('00000000-0000-4000-8000-000000000002','Linen Shirt','Linen Shirt from the Darimac everyday collection','Tops') ON CONFLICT (id) DO NOTHING;
INSERT INTO product_variants (id,product_id,size,color,sku,barcode,price_cents,currency) VALUES ('00000000-0000-4000-8000-000002000001','00000000-0000-4000-8000-000000000002','M','Black','LIN-BK-M','89000200001',4800,'USD') ON CONFLICT (id) DO NOTHING;
INSERT INTO inventory_balances (store_id,variant_id,quantity) VALUES ('8be984de-fafc-3a74-aa15-bb420fe070d4','00000000-0000-4000-8000-000002000001',1) ON CONFLICT (store_id,variant_id) DO NOTHING;
INSERT INTO product_variants (id,product_id,size,color,sku,barcode,price_cents,currency) VALUES ('00000000-0000-4000-8000-000002000002','00000000-0000-4000-8000-000000000002','L','Sand','LIN-SD-L','89000200002',4800,'USD') ON CONFLICT (id) DO NOTHING;
INSERT INTO inventory_balances (store_id,variant_id,quantity) VALUES ('8be984de-fafc-3a74-aa15-bb420fe070d4','00000000-0000-4000-8000-000002000002',7) ON CONFLICT (store_id,variant_id) DO NOTHING;
INSERT INTO product_variants (id,product_id,size,color,sku,barcode,price_cents,currency) VALUES ('00000000-0000-4000-8000-000002000003','00000000-0000-4000-8000-000000000002','M','White','LIN-WH-M','89000200003',4800,'USD') ON CONFLICT (id) DO NOTHING;
INSERT INTO inventory_balances (store_id,variant_id,quantity) VALUES ('8be984de-fafc-3a74-aa15-bb420fe070d4','00000000-0000-4000-8000-000002000003',5) ON CONFLICT (store_id,variant_id) DO NOTHING;
INSERT INTO products (id,name,description,category) VALUES ('00000000-0000-4000-8000-000000000003','Everyday Oxford','Everyday Oxford from the Darimac everyday collection','Tops') ON CONFLICT (id) DO NOTHING;
INSERT INTO product_variants (id,product_id,size,color,sku,barcode,price_cents,currency) VALUES ('00000000-0000-4000-8000-000003000001','00000000-0000-4000-8000-000000000003','M','Sky','OXF-SK-M','89000300001',4200,'USD') ON CONFLICT (id) DO NOTHING;
INSERT INTO inventory_balances (store_id,variant_id,quantity) VALUES ('8be984de-fafc-3a74-aa15-bb420fe070d4','00000000-0000-4000-8000-000003000001',9) ON CONFLICT (store_id,variant_id) DO NOTHING;
INSERT INTO product_variants (id,product_id,size,color,sku,barcode,price_cents,currency) VALUES ('00000000-0000-4000-8000-000003000002','00000000-0000-4000-8000-000000000003','L','White','OXF-WH-L','89000300002',4200,'USD') ON CONFLICT (id) DO NOTHING;
INSERT INTO inventory_balances (store_id,variant_id,quantity) VALUES ('8be984de-fafc-3a74-aa15-bb420fe070d4','00000000-0000-4000-8000-000003000002',6) ON CONFLICT (store_id,variant_id) DO NOTHING;
INSERT INTO products (id,name,description,category) VALUES ('00000000-0000-4000-8000-000000000004','Relaxed Chino','Relaxed Chino from the Darimac everyday collection','Trousers') ON CONFLICT (id) DO NOTHING;
INSERT INTO product_variants (id,product_id,size,color,sku,barcode,price_cents,currency) VALUES ('00000000-0000-4000-8000-000004000001','00000000-0000-4000-8000-000000000004','32','Olive','CHI-OL-32','89000400001',5800,'USD') ON CONFLICT (id) DO NOTHING;
INSERT INTO inventory_balances (store_id,variant_id,quantity) VALUES ('8be984de-fafc-3a74-aa15-bb420fe070d4','00000000-0000-4000-8000-000004000001',5) ON CONFLICT (store_id,variant_id) DO NOTHING;
INSERT INTO product_variants (id,product_id,size,color,sku,barcode,price_cents,currency) VALUES ('00000000-0000-4000-8000-000004000002','00000000-0000-4000-8000-000000000004','34','Sand','CHI-SD-34','89000400002',5800,'USD') ON CONFLICT (id) DO NOTHING;
INSERT INTO inventory_balances (store_id,variant_id,quantity) VALUES ('8be984de-fafc-3a74-aa15-bb420fe070d4','00000000-0000-4000-8000-000004000002',8) ON CONFLICT (store_id,variant_id) DO NOTHING;
INSERT INTO product_variants (id,product_id,size,color,sku,barcode,price_cents,currency) VALUES ('00000000-0000-4000-8000-000004000003','00000000-0000-4000-8000-000000000004','32','Navy','CHI-NV-32','89000400003',5800,'USD') ON CONFLICT (id) DO NOTHING;
INSERT INTO inventory_balances (store_id,variant_id,quantity) VALUES ('8be984de-fafc-3a74-aa15-bb420fe070d4','00000000-0000-4000-8000-000004000003',4) ON CONFLICT (store_id,variant_id) DO NOTHING;
INSERT INTO products (id,name,description,category) VALUES ('00000000-0000-4000-8000-000000000005','Straight Denim','Straight Denim from the Darimac everyday collection','Trousers') ON CONFLICT (id) DO NOTHING;
INSERT INTO product_variants (id,product_id,size,color,sku,barcode,price_cents,currency) VALUES ('00000000-0000-4000-8000-000005000001','00000000-0000-4000-8000-000000000005','30','Indigo','DEN-IN-30','89000500001',7200,'USD') ON CONFLICT (id) DO NOTHING;
INSERT INTO inventory_balances (store_id,variant_id,quantity) VALUES ('8be984de-fafc-3a74-aa15-bb420fe070d4','00000000-0000-4000-8000-000005000001',7) ON CONFLICT (store_id,variant_id) DO NOTHING;
INSERT INTO product_variants (id,product_id,size,color,sku,barcode,price_cents,currency) VALUES ('00000000-0000-4000-8000-000005000002','00000000-0000-4000-8000-000000000005','32','Indigo','DEN-IN-32','89000500002',7200,'USD') ON CONFLICT (id) DO NOTHING;
INSERT INTO inventory_balances (store_id,variant_id,quantity) VALUES ('8be984de-fafc-3a74-aa15-bb420fe070d4','00000000-0000-4000-8000-000005000002',4) ON CONFLICT (store_id,variant_id) DO NOTHING;
INSERT INTO product_variants (id,product_id,size,color,sku,barcode,price_cents,currency) VALUES ('00000000-0000-4000-8000-000005000003','00000000-0000-4000-8000-000000000005','30','Black','DEN-BK-30','89000500003',7200,'USD') ON CONFLICT (id) DO NOTHING;
INSERT INTO inventory_balances (store_id,variant_id,quantity) VALUES ('8be984de-fafc-3a74-aa15-bb420fe070d4','00000000-0000-4000-8000-000005000003',3) ON CONFLICT (store_id,variant_id) DO NOTHING;
INSERT INTO products (id,name,description,category) VALUES ('00000000-0000-4000-8000-000000000006','Summer Midi Dress','Summer Midi Dress from the Darimac everyday collection','Dresses') ON CONFLICT (id) DO NOTHING;
INSERT INTO product_variants (id,product_id,size,color,sku,barcode,price_cents,currency) VALUES ('00000000-0000-4000-8000-000006000001','00000000-0000-4000-8000-000000000006','S','Floral','DRS-FL-S','89000600001',8600,'USD') ON CONFLICT (id) DO NOTHING;
INSERT INTO inventory_balances (store_id,variant_id,quantity) VALUES ('8be984de-fafc-3a74-aa15-bb420fe070d4','00000000-0000-4000-8000-000006000001',3) ON CONFLICT (store_id,variant_id) DO NOTHING;
INSERT INTO product_variants (id,product_id,size,color,sku,barcode,price_cents,currency) VALUES ('00000000-0000-4000-8000-000006000002','00000000-0000-4000-8000-000000000006','M','Floral','DRS-FL-M','89000600002',8600,'USD') ON CONFLICT (id) DO NOTHING;
INSERT INTO inventory_balances (store_id,variant_id,quantity) VALUES ('8be984de-fafc-3a74-aa15-bb420fe070d4','00000000-0000-4000-8000-000006000002',6) ON CONFLICT (store_id,variant_id) DO NOTHING;
INSERT INTO product_variants (id,product_id,size,color,sku,barcode,price_cents,currency) VALUES ('00000000-0000-4000-8000-000006000003','00000000-0000-4000-8000-000000000006','M','Sage','DRS-SA-M','89000600003',8600,'USD') ON CONFLICT (id) DO NOTHING;
INSERT INTO inventory_balances (store_id,variant_id,quantity) VALUES ('8be984de-fafc-3a74-aa15-bb420fe070d4','00000000-0000-4000-8000-000006000003',4) ON CONFLICT (store_id,variant_id) DO NOTHING;
INSERT INTO products (id,name,description,category) VALUES ('00000000-0000-4000-8000-000000000007','Wrap Dress','Wrap Dress from the Darimac everyday collection','Dresses') ON CONFLICT (id) DO NOTHING;
INSERT INTO product_variants (id,product_id,size,color,sku,barcode,price_cents,currency) VALUES ('00000000-0000-4000-8000-000007000001','00000000-0000-4000-8000-000000000007','S','Rust','WRP-RS-S','89000700001',9400,'USD') ON CONFLICT (id) DO NOTHING;
INSERT INTO inventory_balances (store_id,variant_id,quantity) VALUES ('8be984de-fafc-3a74-aa15-bb420fe070d4','00000000-0000-4000-8000-000007000001',2) ON CONFLICT (store_id,variant_id) DO NOTHING;
INSERT INTO product_variants (id,product_id,size,color,sku,barcode,price_cents,currency) VALUES ('00000000-0000-4000-8000-000007000002','00000000-0000-4000-8000-000000000007','M','Navy','WRP-NV-M','89000700002',9400,'USD') ON CONFLICT (id) DO NOTHING;
INSERT INTO inventory_balances (store_id,variant_id,quantity) VALUES ('8be984de-fafc-3a74-aa15-bb420fe070d4','00000000-0000-4000-8000-000007000002',5) ON CONFLICT (store_id,variant_id) DO NOTHING;
INSERT INTO products (id,name,description,category) VALUES ('00000000-0000-4000-8000-000000000008','Canvas Tote','Canvas Tote from the Darimac everyday collection','Accessories') ON CONFLICT (id) DO NOTHING;
INSERT INTO product_variants (id,product_id,size,color,sku,barcode,price_cents,currency) VALUES ('00000000-0000-4000-8000-000008000001','00000000-0000-4000-8000-000000000008','One size','Natural','TOT-NT-OS','89000800001',1800,'USD') ON CONFLICT (id) DO NOTHING;
INSERT INTO inventory_balances (store_id,variant_id,quantity) VALUES ('8be984de-fafc-3a74-aa15-bb420fe070d4','00000000-0000-4000-8000-000008000001',15) ON CONFLICT (store_id,variant_id) DO NOTHING;
INSERT INTO product_variants (id,product_id,size,color,sku,barcode,price_cents,currency) VALUES ('00000000-0000-4000-8000-000008000002','00000000-0000-4000-8000-000000000008','One size','Black','TOT-BK-OS','89000800002',1800,'USD') ON CONFLICT (id) DO NOTHING;
INSERT INTO inventory_balances (store_id,variant_id,quantity) VALUES ('8be984de-fafc-3a74-aa15-bb420fe070d4','00000000-0000-4000-8000-000008000002',9) ON CONFLICT (store_id,variant_id) DO NOTHING;
INSERT INTO products (id,name,description,category) VALUES ('00000000-0000-4000-8000-000000000009','Leather Belt','Leather Belt from the Darimac everyday collection','Accessories') ON CONFLICT (id) DO NOTHING;
INSERT INTO product_variants (id,product_id,size,color,sku,barcode,price_cents,currency) VALUES ('00000000-0000-4000-8000-000009000001','00000000-0000-4000-8000-000000000009','M','Tan','BLT-TN-M','89000900001',3500,'USD') ON CONFLICT (id) DO NOTHING;
INSERT INTO inventory_balances (store_id,variant_id,quantity) VALUES ('8be984de-fafc-3a74-aa15-bb420fe070d4','00000000-0000-4000-8000-000009000001',4) ON CONFLICT (store_id,variant_id) DO NOTHING;
INSERT INTO product_variants (id,product_id,size,color,sku,barcode,price_cents,currency) VALUES ('00000000-0000-4000-8000-000009000002','00000000-0000-4000-8000-000000000009','L','Black','BLT-BK-L','89000900002',3500,'USD') ON CONFLICT (id) DO NOTHING;
INSERT INTO inventory_balances (store_id,variant_id,quantity) VALUES ('8be984de-fafc-3a74-aa15-bb420fe070d4','00000000-0000-4000-8000-000009000002',3) ON CONFLICT (store_id,variant_id) DO NOTHING;
INSERT INTO products (id,name,description,category) VALUES ('00000000-0000-4000-8000-000000000010','Ribbed Tank','Ribbed Tank from the Darimac everyday collection','Tops') ON CONFLICT (id) DO NOTHING;
INSERT INTO product_variants (id,product_id,size,color,sku,barcode,price_cents,currency) VALUES ('00000000-0000-4000-8000-000010000001','00000000-0000-4000-8000-000000000010','S','Cream','TNK-CR-S','89001000001',2200,'USD') ON CONFLICT (id) DO NOTHING;
INSERT INTO inventory_balances (store_id,variant_id,quantity) VALUES ('8be984de-fafc-3a74-aa15-bb420fe070d4','00000000-0000-4000-8000-000010000001',11) ON CONFLICT (store_id,variant_id) DO NOTHING;
INSERT INTO product_variants (id,product_id,size,color,sku,barcode,price_cents,currency) VALUES ('00000000-0000-4000-8000-000010000002','00000000-0000-4000-8000-000000000010','M','Black','TNK-BK-M','89001000002',2200,'USD') ON CONFLICT (id) DO NOTHING;
INSERT INTO inventory_balances (store_id,variant_id,quantity) VALUES ('8be984de-fafc-3a74-aa15-bb420fe070d4','00000000-0000-4000-8000-000010000002',8) ON CONFLICT (store_id,variant_id) DO NOTHING;
INSERT INTO products (id,name,description,category) VALUES ('00000000-0000-4000-8000-000000000011','Pleated Skirt','Pleated Skirt from the Darimac everyday collection','Bottoms') ON CONFLICT (id) DO NOTHING;
INSERT INTO product_variants (id,product_id,size,color,sku,barcode,price_cents,currency) VALUES ('00000000-0000-4000-8000-000011000001','00000000-0000-4000-8000-000000000011','S','Charcoal','SKT-CH-S','89001100001',6400,'USD') ON CONFLICT (id) DO NOTHING;
INSERT INTO inventory_balances (store_id,variant_id,quantity) VALUES ('8be984de-fafc-3a74-aa15-bb420fe070d4','00000000-0000-4000-8000-000011000001',3) ON CONFLICT (store_id,variant_id) DO NOTHING;
INSERT INTO product_variants (id,product_id,size,color,sku,barcode,price_cents,currency) VALUES ('00000000-0000-4000-8000-000011000002','00000000-0000-4000-8000-000000000011','M','Moss','SKT-MS-M','89001100002',6400,'USD') ON CONFLICT (id) DO NOTHING;
INSERT INTO inventory_balances (store_id,variant_id,quantity) VALUES ('8be984de-fafc-3a74-aa15-bb420fe070d4','00000000-0000-4000-8000-000011000002',5) ON CONFLICT (store_id,variant_id) DO NOTHING;
INSERT INTO products (id,name,description,category) VALUES ('00000000-0000-4000-8000-000000000012','Linen Scarf','Linen Scarf from the Darimac everyday collection','Accessories') ON CONFLICT (id) DO NOTHING;
INSERT INTO product_variants (id,product_id,size,color,sku,barcode,price_cents,currency) VALUES ('00000000-0000-4000-8000-000012000001','00000000-0000-4000-8000-000000000012','One size','Terracotta','SCF-TC-OS','89001200001',2900,'USD') ON CONFLICT (id) DO NOTHING;
INSERT INTO inventory_balances (store_id,variant_id,quantity) VALUES ('8be984de-fafc-3a74-aa15-bb420fe070d4','00000000-0000-4000-8000-000012000001',7) ON CONFLICT (store_id,variant_id) DO NOTHING;
INSERT INTO product_variants (id,product_id,size,color,sku,barcode,price_cents,currency) VALUES ('00000000-0000-4000-8000-000012000002','00000000-0000-4000-8000-000000000012','One size','Blue','SCF-BL-OS','89001200002',2900,'USD') ON CONFLICT (id) DO NOTHING;
INSERT INTO inventory_balances (store_id,variant_id,quantity) VALUES ('8be984de-fafc-3a74-aa15-bb420fe070d4','00000000-0000-4000-8000-000012000002',6) ON CONFLICT (store_id,variant_id) DO NOTHING;

-- Opening stock is represented in the same append-only ledger as later movements.
INSERT INTO inventory_movements (id, store_id, variant_id, movement_type, quantity, created_at)
SELECT md5(variant_id::text || '-opening')::uuid, store_id, variant_id, 'OPENING', quantity, now()
FROM inventory_balances
WHERE store_id = '8be984de-fafc-3a74-aa15-bb420fe070d4' AND quantity <> 0
ON CONFLICT (id) DO NOTHING;
