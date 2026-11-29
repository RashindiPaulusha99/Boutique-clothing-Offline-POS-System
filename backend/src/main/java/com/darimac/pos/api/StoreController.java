package com.darimac.pos.api;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/stores")
public class StoreController {
    private final JdbcTemplate jdbc;

    public StoreController(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @GetMapping
    public List<StoreRecord> listStores() {
        return jdbc.query("""
            SELECT id, code, name, location
            FROM stores
            ORDER BY name, id
            """, (rs, rowNum) -> new StoreRecord(
                rs.getObject("id", UUID.class),
                rs.getString("code"),
                rs.getString("name"),
                rs.getString("location")
            ));
    }

    public record StoreRecord(UUID id, String code, String name, String location) {}
}
