package com.darimac.pos.sync;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.UUID;

@Service
public class SyncService {
    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;

    public SyncService(JdbcTemplate jdbc, ObjectMapper mapper) {
        this.jdbc = jdbc;
        this.mapper = mapper;
    }

    @Transactional
    public boolean process(UUID idempotencyKey, JsonNode event) {
        UUID eventId = uuid(event, "id");
        if (!eventId.equals(idempotencyKey)) {
            throw new IllegalArgumentException("Event ID must match the Idempotency-Key header");
        }
        String eventType = event.path("eventType").asText("");
        if (!eventType.equals("SALE") && !eventType.equals("RETURN") && !eventType.equals("ADJUSTMENT")
            && !eventType.equals("PRODUCT_UPSERT") && !eventType.equals("VARIANT_UPSERT")
            && !eventType.equals("STORE_UPSERT") && !eventType.equals("CUSTOMER_UPSERT")
            && !eventType.equals("LOYALTY_EARN")) {
            throw new IllegalArgumentException("Unsupported event type");
        }
        String payload;
        try { payload = mapper.writeValueAsString(event.path("payload")); }
        catch (Exception exception) { throw new IllegalArgumentException("Invalid event payload"); }

        int inserted = jdbc.update("""
            INSERT INTO sync_events (id, idempotency_key, event_type, payload, status, created_at, processed_at)
            VALUES (?, ?, ?, ?::jsonb, 'processing', ?::timestamptz, now())
            ON CONFLICT (idempotency_key) DO NOTHING
            """, eventId, idempotencyKey,
            eventType, payload, event.path("createdAt").asText());
        if (inserted == 0) return true;

        try {
            if (eventType.equals("SALE")) processSale(event.path("payload"));
            else if (eventType.equals("RETURN")) processReturn(event.path("payload"));
            else if (eventType.equals("ADJUSTMENT")) processAdjustment(event.path("payload"));
            else if (eventType.equals("PRODUCT_UPSERT")) processProduct(event.path("payload"));
            else if (eventType.equals("STORE_UPSERT")) processStore(event.path("payload"));
            else if (eventType.equals("CUSTOMER_UPSERT")) processCustomer(event.path("payload"));
            else if (eventType.equals("LOYALTY_EARN")) processLoyalty(eventId, event.path("payload"), event.path("createdAt").asText());
            else processVariant(event.path("payload"), event.path("createdAt").asText());
            jdbc.update("UPDATE sync_events SET status='synced', processed_at=now() WHERE idempotency_key=?", idempotencyKey);
            return false;
        } catch (DataAccessException | IllegalArgumentException error) {
            // Transaction rollback removes the processing row as well; retry uses the same key.
            throw error;
        }
    }

    private void processSale(JsonNode payload) {
        JsonNode sale = payload.path("sale");
        UUID saleId = uuid(sale, "id");
        UUID storeId = stableUuid(sale.path("storeId").asText("darimac-demo-store"));
        UUID terminalId = stableUuid(sale.path("terminalId").asText("unknown-terminal"));
        String customerId = sale.path("customerId").asText("");
        jdbc.update("""
            INSERT INTO pos_terminals (id, store_id, terminal_code, last_seen_at)
            VALUES (?, ?, ?, now())
            ON CONFLICT (id) DO UPDATE SET last_seen_at=now()
            """, terminalId, storeId, sale.path("terminalId").asText("unknown-terminal"));
        int saleInserted = jdbc.update("""
            INSERT INTO sales (id, store_id, terminal_id, receipt_id, sequence_no, status, currency,
              subtotal_cents, discount_cents, tax_cents, total_cents, promotion_discount_cents,
              promotion_name, customer_id, created_at)
            VALUES (?, ?, ?, ?, ?, 'PAID', ?, ?, ?, ?, ?, ?, ?, ?::uuid, ?::timestamptz)
            ON CONFLICT (id) DO NOTHING
            """, saleId, storeId, terminalId, sale.path("receiptId").asText(), sale.path("sequence").asLong(), sale.path("currency").asText("USD"),
            sale.path("subtotalCents").asLong(), sale.path("discountCents").asLong(), sale.path("taxCents").asLong(),
            sale.path("totalCents").asLong(), sale.path("promotionDiscountCents").asLong(0),
            sale.path("promotionName").isNull() ? null : sale.path("promotionName").asText(),
            customerId.isBlank() ? null : customerId,
            sale.path("createdAt").asText());
        if (saleInserted == 0) return;

        JsonNode items = payload.path("items");
        if (!items.isArray() || items.isEmpty()) throw new IllegalArgumentException("Sale needs at least one line item");
        for (JsonNode item : items) {
            UUID itemId = uuid(item, "id");
            UUID variantId = stableUuid(item.path("variantId").asText());
            long quantity = item.path("quantity").asLong();
            if (quantity < 1) throw new IllegalArgumentException("Line item quantity must be positive");
            jdbc.update("""
                INSERT INTO sale_items (id, sale_id, variant_id, product_name, sku, color, size,
                  unit_price_cents, quantity, discount_cents, tax_rate)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (id) DO NOTHING
                """, itemId, saleId, variantId, item.path("name").asText(), item.path("sku").asText(),
                item.path("color").asText(), item.path("size").asText(), item.path("unitPriceCents").asLong(),
                quantity, item.path("discountCents").asLong(), item.path("taxRate").asDouble());
            addMovement(storeId, variantId, saleId, null, -quantity, "SALE", sale.path("createdAt").asText(), terminalId);
        }
        JsonNode payment = sale.path("payment");
        jdbc.update("""
            INSERT INTO payments (id, sale_id, method, amount_cents, received_cents, change_cents, simulated, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?::timestamptz)
            ON CONFLICT (sale_id) DO NOTHING
            """, UUID.randomUUID(), saleId, payment.path("method").asText("cash").toUpperCase(),
            payment.path("amountCents").asLong(), payment.path("receivedCents").asLong(),
            payment.path("changeCents").asLong(), payment.path("simulated").asBoolean(), sale.path("createdAt").asText());
    }

    private void processReturn(JsonNode payload) {
        JsonNode returned = payload.path("return");
        UUID returnId = uuid(returned, "id");
        UUID saleId = uuid(returned, "saleId");
        UUID storeId = stableUuid(returned.path("storeId").asText("darimac-demo-store"));
        String createdAt = returned.path("createdAt").asText();
        int returnInserted = jdbc.update("""
            INSERT INTO pos_returns (id, sale_id, receipt_id, refund_method, amount_cents, simulated, created_at)
            VALUES (?, ?, ?, ?, ?, true, ?::timestamptz)
            ON CONFLICT (id) DO NOTHING
            """, returnId, saleId, returned.path("receiptId").asText(), returned.path("method").asText("cash").toUpperCase(),
            returned.path("amountCents").asLong(), createdAt);
        if (returnInserted == 0) return;
        JsonNode items = returned.path("items");
        if (!items.isArray() || items.isEmpty()) throw new IllegalArgumentException("Return needs at least one item");
        for (JsonNode item : items) {
            UUID returnItemId = uuid(item, "id");
            UUID saleItemId = uuid(item, "saleItemId");
            UUID variantId = stableUuid(item.path("variantId").asText());
            long quantity = item.path("quantity").asLong();
            long soldQuantity = jdbc.queryForObject("SELECT quantity FROM sale_items WHERE id=? AND sale_id=? FOR UPDATE", Long.class, saleItemId, saleId);
            Long alreadyReturned = jdbc.queryForObject("SELECT COALESCE(sum(quantity),0) FROM return_items WHERE sale_item_id=?", Long.class, saleItemId);
            if (quantity < 1 || quantity + alreadyReturned > soldQuantity) throw new IllegalArgumentException("Return quantity exceeds unreturned sold quantity");
            jdbc.update("""
                INSERT INTO return_items (id, return_id, sale_item_id, variant_id, quantity, amount_cents)
                VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING
                """, returnItemId, returnId, saleItemId, variantId, quantity, item.path("amountCents").asLong());
            addMovement(storeId, variantId, saleId, returnId, quantity, "RETURN", createdAt, null);
        }
    }

    private void processAdjustment(JsonNode payload) {
        UUID storeId = stableUuid(payload.path("storeId").asText("darimac-demo-store"));
        UUID variantId = uuid(payload, "variantId");
        long quantity = payload.path("quantity").asLong();
        if (quantity == 0) return;
        UUID terminalId = stableUuid(payload.path("terminalId").asText("unknown-terminal"));
        jdbc.update("""
            INSERT INTO pos_terminals (id, store_id, terminal_code, last_seen_at)
            VALUES (?, ?, ?, now()) ON CONFLICT (id) DO UPDATE SET last_seen_at=now()
            """, terminalId, storeId, payload.path("terminalId").asText("unknown-terminal"));
        addMovement(storeId, variantId, null, null, quantity, "ADJUSTMENT", payload.path("createdAt").asText(), terminalId);
    }

    private void processProduct(JsonNode payload) {
        UUID productId = uuid(payload, "id");
        String name = payload.path("name").asText("").trim();
        String category = payload.path("category").asText("").trim();
        if (name.isEmpty() || category.isEmpty()) throw new IllegalArgumentException("Product name and category are required");
        jdbc.update("""
            INSERT INTO products (id, name, description, category, active, updated_at)
            VALUES (?, ?, ?, ?, ?, now())
            ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, description=EXCLUDED.description,
              category=EXCLUDED.category, active=EXCLUDED.active, updated_at=now()
            """, productId, name, payload.path("description").asText(""), category, payload.path("active").asBoolean(true));
    }

    private void processStore(JsonNode payload) {
        UUID storeId = uuid(payload, "id");
        String code = payload.path("code").asText("").trim();
        String name = payload.path("name").asText("").trim();
        if (code.isEmpty() || name.isEmpty()) {
            throw new IllegalArgumentException("Store code and name are required");
        }
        jdbc.update("""
            INSERT INTO stores (id, code, name, location)
            VALUES (?, ?, ?, ?)
            ON CONFLICT (id) DO UPDATE SET code=EXCLUDED.code, name=EXCLUDED.name,
              location=EXCLUDED.location
            """, storeId, code, name, payload.path("location").asText(""));
    }

    private void processCustomer(JsonNode payload) {
        UUID customerId = uuid(payload, "id");
        String name = payload.path("name").asText("").trim();
        String phone = payload.path("phone").asText("").trim();
        if (name.isEmpty() || phone.isEmpty()) {
            throw new IllegalArgumentException("Customer name and phone are required");
        }
        String storeCode = payload.path("storeId").asText("");
        UUID storeId = storeCode.isBlank() ? null : stableUuid(storeCode);
        jdbc.update("""
            INSERT INTO customers (id, store_id, display_name, phone)
            VALUES (?, ?::uuid, ?, ?)
            ON CONFLICT (id) DO UPDATE SET display_name=EXCLUDED.display_name,
              phone=EXCLUDED.phone
            """, customerId, storeId, name, phone);
    }

    private void processLoyalty(UUID eventId, JsonNode payload, String createdAt) {
        UUID customerId = uuid(payload, "customerId");
        UUID saleId = uuid(payload, "saleId");
        UUID storeId = stableUuid(payload.path("storeId").asText("darimac-demo-store"));
        int points = payload.path("pointsDelta").asInt(0);
        if (points <= 0) throw new IllegalArgumentException("Loyalty points must be positive");
        jdbc.update("""
            INSERT INTO loyalty_transactions (id, customer_id, store_id, sale_id,
              points_delta, idempotency_key, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?::timestamptz)
            ON CONFLICT (idempotency_key) DO NOTHING
            """, eventId, customerId, storeId, saleId, points, eventId, createdAt);
    }

    private void processVariant(JsonNode payload, String createdAt) {
        UUID variantId = uuid(payload, "id");
        UUID productId = uuid(payload, "productId");
        String sku = payload.path("sku").asText("").trim();
        String barcode = payload.path("barcode").asText("").trim();
        String size = payload.path("size").asText("").trim();
        String color = payload.path("color").asText("").trim();
        long priceCents = payload.path("priceCents").asLong(-1);
        long openingStock = payload.path("openingStock").asLong(0);
        if (sku.isEmpty() || barcode.isEmpty() || size.isEmpty() || color.isEmpty() || priceCents < 0 || openingStock < 0) {
            throw new IllegalArgumentException("Variant SKU, barcode, size, color, price, and stock must be valid");
        }
        jdbc.update("""
            INSERT INTO product_variants (id, product_id, size, color, sku, barcode, price_cents, currency, active)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (id) DO UPDATE SET product_id=EXCLUDED.product_id, size=EXCLUDED.size, color=EXCLUDED.color,
              sku=EXCLUDED.sku, barcode=EXCLUDED.barcode, price_cents=EXCLUDED.price_cents,
              currency=EXCLUDED.currency, active=EXCLUDED.active
            """, variantId, productId, size, color, sku, barcode, priceCents,
            payload.path("currency").asText("USD"), payload.path("active").asBoolean(true));

        UUID storeId = stableUuid(payload.path("storeId").asText("darimac-demo-store"));
        int openingBalance = jdbc.update("""
            INSERT INTO inventory_balances (store_id, variant_id, quantity, updated_at)
            VALUES (?, ?, ?, now()) ON CONFLICT (store_id, variant_id) DO NOTHING
            """, storeId, variantId, openingStock);
        if (openingBalance > 0 && openingStock > 0) {
            jdbc.update("""
                INSERT INTO inventory_movements (id, store_id, variant_id, movement_type, quantity, created_at)
                VALUES (?, ?, ?, 'OPENING', ?, ?::timestamptz)
                """, UUID.randomUUID(), storeId, variantId, openingStock, createdAt);
        }
    }

    private void addMovement(UUID storeId, UUID variantId, UUID saleId, UUID returnId, long quantity, String type, String createdAt, UUID terminalId) {
        UUID movementId = UUID.randomUUID();
        jdbc.update("""
            INSERT INTO inventory_movements (id, store_id, terminal_id, variant_id, sale_id, return_id, movement_type, quantity, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?::timestamptz)
            """, movementId, storeId, terminalId, variantId, saleId, returnId, type, quantity, createdAt);
        jdbc.update("""
            INSERT INTO inventory_balances (store_id, variant_id, quantity, updated_at)
            VALUES (?, ?, ?, now())
            ON CONFLICT (store_id, variant_id) DO UPDATE SET quantity=inventory_balances.quantity + EXCLUDED.quantity, updated_at=now()
            """, storeId, variantId, quantity);
        jdbc.update("""
            INSERT INTO inventory_reconciliation (id, store_id, variant_id, source_movement_id, reason, created_at)
            SELECT ?, ?, ?, ?, 'NEGATIVE_STOCK', now()
            WHERE (SELECT quantity FROM inventory_balances WHERE store_id=? AND variant_id=?) < 0
            """, UUID.randomUUID(), storeId, variantId, movementId, storeId, variantId);
    }

    private UUID uuid(JsonNode node, String field) {
        try { return UUID.fromString(node.path(field).asText()); }
        catch (Exception exception) { throw new IllegalArgumentException("Invalid or missing " + field); }
    }

    private UUID stableUuid(String value) {
        try { return UUID.fromString(value); }
        catch (Exception ignored) { return UUID.nameUUIDFromBytes(value.getBytes(java.nio.charset.StandardCharsets.UTF_8)); }
    }
}
