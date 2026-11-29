package com.darimac.pos.sync;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class SyncServiceTest {
    private final ObjectMapper mapper = new ObjectMapper();

    @Test
    void retryAfterCommitReturnsExistingEventWithoutCreatingAnotherSale() throws Exception {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        when(jdbc.update(anyString(), any(Object[].class))).thenReturn(1);
        when(jdbc.update(contains("INSERT INTO sync_events"), any(Object[].class))).thenReturn(1, 0);
        SyncService service = new SyncService(jdbc, mapper);
        UUID eventId = UUID.randomUUID();

        assertFalse(service.process(eventId, saleEvent(eventId)));
        assertTrue(service.process(eventId, saleEvent(eventId)));
        verify(jdbc).update(contains("INSERT INTO sales"), any(Object[].class));
    }

    @Test
    void offlineOversellIsRecordedAndCreatesReconciliationCheck() throws Exception {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        when(jdbc.update(anyString(), any(Object[].class))).thenReturn(1);
        SyncService service = new SyncService(jdbc, mapper);
        UUID eventId = UUID.randomUUID();

        assertFalse(service.process(eventId, saleEvent(eventId)));
        verify(jdbc).update(contains("inventory_reconciliation"), any(Object[].class));
        // The first write creates the opening balance; the second applies this sale movement.
        verify(jdbc, times(2)).update(contains("inventory_balances"), any(Object[].class));
    }

    private com.fasterxml.jackson.databind.JsonNode saleEvent(UUID eventId) throws Exception {
        String body = """
            {
              "id":"%s", "eventType":"SALE", "createdAt":"2026-11-29T09:00:00Z",
              "payload":{
                "sale":{
                  "id":"10000000-0000-4000-8000-000000000001", "receiptId":"DM-261129-TEST-00001",
                  "sequence":1, "terminalId":"TERM-TEST", "storeId":"darimac-demo-store",
                  "createdAt":"2026-11-29T09:00:00Z", "subtotalCents":2500,
                  "discountCents":0, "taxCents":250, "totalCents":2750,
                  "payment":{"method":"cash", "amountCents":2750, "receivedCents":3000, "changeCents":250, "simulated":false}
                },
                "items":[{
                  "id":"20000000-0000-4000-8000-000000000001",
                  "variantId":"00000000-0000-4000-8000-000001000001",
                  "name":"Summer Tee", "sku":"TEE-NV-L", "color":"Navy", "size":"L",
                  "unitPriceCents":2500, "quantity":1, "discountCents":0, "taxRate":10
                }]
              }
            }
            """.formatted(eventId);
        return mapper.readTree(body);
    }
}
