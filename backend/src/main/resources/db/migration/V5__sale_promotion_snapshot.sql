ALTER TABLE sales
  ADD COLUMN promotion_name VARCHAR(160),
  ADD COLUMN promotion_discount_cents BIGINT NOT NULL DEFAULT 0
    CHECK (promotion_discount_cents >= 0);
