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
        String eventType = event.path("eventType").asText("");
        if (!eventType.equals("SALE") && !eventType.equals("RETURN") && !eventType.equals("ADJUSTMENT")) {
            throw new IllegalArgumentException("Unsupported event type");
        }
        String payload;
        try { payload = mapper.writeValueAsString(event.path("payload")); }
        catch (Exception exception) { throw new IllegalArgumentException("Invalid event payload"); }

        int inserted = jdbc.update("""
            INSERT INTO sync_events (id, idempotency_key, event_type, payload, status, created_at, processed_at)
            VALUES (?, ?, ?, ?::jsonb, 'processing', ?, now())
            ON CONFLICT (idempotency_key) DO NOTHING
            """, UUID.fromString(event.path("id").asText(idempotencyKey.toString())), idempotencyKey,
            eventType, payload, event.path("createdAt").asText());
        if (inserted == 0) return true;

        try {
            if (eventType.equals("SALE")) processSale(event.path("payload"));
            else if (eventType.equals("RETURN")) processReturn(event.path("payload"));
            else processAdjustment(event.path("payload"));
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
        jdbc.update("""
            INSERT INTO pos_terminals (id, store_id, terminal_code, last_seen_at)
            VALUES (?, ?, ?, now())
            ON CONFLICT (id) DO UPDATE SET last_seen_at=now()
            """, terminalId, storeId, sale.path("terminalId").asText("unknown-terminal"));
        jdbc.update("""
            INSERT INTO sales (id, store_id, terminal_id, receipt_id, sequence_no, status, currency,
              subtotal_cents, discount_cents, tax_cents, total_cents, created_at)
            VALUES (?, ?, ?, ?, ?, 'PAID', ?, ?, ?, ?, ?, ?::timestamptz)
            ON CONFLICT (id) DO NOTHING
            """, saleId, storeId, terminalId, sale.path("receiptId").asText(), sale.path("sequence").asLong(), sale.path("currency").asText("USD"),
            sale.path("subtotalCents").asLong(), sale.path("discountCents").asLong(), sale.path("taxCents").asLong(),
            sale.path("totalCents").asLong(), sale.path("createdAt").asText());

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
        UUID storeId = stableUuid("darimac-demo-store");
        String createdAt = returned.path("createdAt").asText();
        jdbc.update("""
            INSERT INTO returns (id, sale_id, receipt_id, refund_method, amount_cents, simulated, created_at)
            VALUES (?, ?, ?, ?, ?, true, ?::timestamptz)
            ON CONFLICT (id) DO NOTHING
            """, returnId, saleId, returned.path("receiptId").asText(), returned.path("method").asText("cash").toUpperCase(),
            returned.path("amountCents").asLong(), createdAt);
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
