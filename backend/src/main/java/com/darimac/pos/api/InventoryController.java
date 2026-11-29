package com.darimac.pos.api;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/inventory")
public class InventoryController {
    private final JdbcTemplate jdbc;

    public InventoryController(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @GetMapping("/reconciliation")
    public List<ReconciliationEntry> openReconciliation() {
        return jdbc.query("""
            SELECT r.id, s.name AS store_name, p.name AS product_name, v.sku, v.color, v.size,
              b.quantity AS current_quantity, r.reason, r.created_at
            FROM inventory_reconciliation r
            JOIN stores s ON s.id = r.store_id
            JOIN product_variants v ON v.id = r.variant_id
            JOIN products p ON p.id = v.product_id
            JOIN inventory_balances b ON b.store_id = r.store_id AND b.variant_id = r.variant_id
            WHERE r.resolved_at IS NULL
            ORDER BY r.created_at DESC, r.id
            """, (rs, rowNum) -> new ReconciliationEntry(
                rs.getObject("id", UUID.class),
                rs.getString("store_name"),
                rs.getString("product_name"),
                rs.getString("sku"),
                rs.getString("color"),
                rs.getString("size"),
                rs.getLong("current_quantity"),
                rs.getString("reason"),
                rs.getTimestamp("created_at").toInstant()
            ));
    }

    @PostMapping("/reconciliation/{id}/resolve")
    @Transactional
    public ResolveResult resolveReconciliation(
        @PathVariable UUID id,
        @RequestBody ResolveRequest request
    ) {
        if (request.countedQuantity() == null || request.countedQuantity() < 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "A non-negative physical stock count is required");
        }
        long countedQuantity = request.countedQuantity();
        List<ReconciliationTarget> targets = jdbc.query("""
            SELECT store_id, variant_id
            FROM inventory_reconciliation
            WHERE id = ? AND resolved_at IS NULL
            FOR UPDATE
            """, (rs, rowNum) -> new ReconciliationTarget(
                rs.getObject("store_id", UUID.class),
                rs.getObject("variant_id", UUID.class)
            ), id);
        if (targets.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Open stock exception was not found");
        }
        ReconciliationTarget target = targets.get(0);
        Long currentQuantity = jdbc.queryForObject("""
            SELECT quantity FROM inventory_balances
            WHERE store_id = ? AND variant_id = ?
            FOR UPDATE
            """, Long.class, target.storeId(), target.variantId());
        if (currentQuantity == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Inventory balance was not found");
        }

        long adjustment = countedQuantity - currentQuantity;
        if (adjustment != 0) {
            jdbc.update("""
                INSERT INTO inventory_movements (id, store_id, variant_id, movement_type, quantity, created_at)
                VALUES (?, ?, ?, 'ADJUSTMENT', ?, now())
                """, UUID.randomUUID(), target.storeId(), target.variantId(), adjustment);
            jdbc.update("""
                UPDATE inventory_balances SET quantity = ?, updated_at = now()
                WHERE store_id = ? AND variant_id = ?
                """, countedQuantity, target.storeId(), target.variantId());
        }
        jdbc.update("""
            UPDATE inventory_reconciliation SET resolved_at = now()
            WHERE store_id = ? AND variant_id = ? AND resolved_at IS NULL
            """, target.storeId(), target.variantId());
        return new ResolveResult(true, countedQuantity);
    }

    private record ReconciliationTarget(UUID storeId, UUID variantId) {}

    public record ResolveRequest(Long countedQuantity) {}

    public record ResolveResult(boolean resolved, long currentQuantity) {}

    public record ReconciliationEntry(
        UUID id,
        String storeName,
        String productName,
        String sku,
        String color,
        String size,
        long currentQuantity,
        String reason,
        Instant createdAt
    ) {}
}
