# Offline POS delivery plan

This plan follows the project brief supplied by the user. Requirements inside the PDF/pasted brief describe the product; they do not authorize external publication or contacting the company. Keep frontend and backend in this repository as separate folders and use small commits so the implementation can be reviewed incrementally.

## Repository layout

```text
frontend/   React + JavaScript + Vite + Tailwind + Dexie + PWA
backend/    Java 17 + Spring Boot + Spring Security + Flyway + PostgreSQL
```

The current workspace began with an empty `README.md`. The Vuexy source is a separate template folder; its Feather icon assets are copied into `frontend/src/assets/feather`. Its source remains unchanged.

## Commit sequence

Each step should be committed independently once its acceptance check is met. No commits have been created automatically in this workspace.

### 1. `chore: scaffold split frontend and backend`

- Set up the Vite React JavaScript app, Tailwind, PWA plugin, Java/Spring Boot Maven project, PostgreSQL connection configuration, environment examples, and repository instructions.
- Keep configuration in `frontend/` and `backend/`.

**Current state:** scaffold files exist; dependency installation/build verification still needs to pass.

### 2. `feat: add local apparel catalog and inventory store`

- Add Dexie stores for products, variants, sales, sale lines, movements, returns, and sync outbox.
- Seed realistic sizes/colors with stable SKU, barcode, and UUID values; keep the frontend seed in sync with the Flyway seed.
- Build inventory search and stock adjustments as immutable movements.

**Current state:** seeded catalog verification passes for 12 products and 30 apparel variants, with unique local SKU/barcode indexes, linked store stock, integer-cent prices, and required size/color fields. Backend product/variant upserts were exercised against a disposable PostgreSQL database and stored the expected opening stock movement. Browser-level form/scan checks remain.

### 3. `feat: build POS cart and offline checkout`

- Search by product, SKU, or barcode; add/adjust/remove cart lines.
- Apply percentage/fixed discount and configurable tax in integer cents.
- Persist receipt, sale lines, stock movements, and outbox event atomically before success; support cash change and explicitly simulated card tender.
- Add receipt display and print styling.

**Current state:** automated search, SKU/barcode scan lookup, discount/tax math, quantity/stock updates, cash-shortfall rejection, receipt persistence, and outbox sale snapshot checks pass. A headless Chrome checkout confirmed receipt content and one-page print output; native OS print-dialog/printer behavior is not exercised.

### 4. `feat: add offline receipt lookup and returns`

- Search past locally stored receipts, show/print historical receipts, and process full/partial item returns.
- Enforce return quantity against sold quantities, restore local stock once, and queue a simulated refund event.

**Current state:** tests confirm local receipt lookup/search and return status survive IndexedDB close/reopen, partial returns restore stock, and over-returns are rejected. Sale and return events sync in sequence after reopening. A headless Chrome checkout/print run confirmed the Print receipt handler and produced a one-page receipt PDF.

### 5. `feat: add PostgreSQL schema and Spring sync API`

- Add normalized, store-aware tables and seeded catalog using Flyway.
- Process sale, return, and inventory adjustment events inside server transactions.
- Use a unique idempotency key, append-only stock ledger, and reconciliation flags for negative stock.

**Current state:** migration and API handle product/variant upserts, sales, returns, stock adjustments, and negative-stock reconciliation. A verified physical-count endpoint appends the correcting movement without deleting prior ledger entries. Sync keys are validated against event IDs, client checkout prevents duplicate submits, and server sale/return ID conflicts skip ledger writes. Database-backed behavior is still unverified until the backend runs against PostgreSQL.

### 6. `feat: support offline app shell and retry-safe sync`

- Cache the installed PWA shell for offline reload.
- Probe API health, show API-connected state and pending count, send events chronologically, and retry with exponential backoff.
- Preserve IDs across lost responses so retries cannot duplicate receipts or inventory movements.

**Current state:** tests confirm sales, receipts, returns, and outbox events survive IndexedDB close/reopen, sync in chronological order afterward, and hold later events when an earlier sync fails. The app shell is configured for PWA caching; production build and browser-level offline reload verification remain because this machine has Node 17 instead of the required Node 20+ and browser control is unavailable.

### 7. `feat: add multi-store BOGO and loyalty foundations`

- Add store creation/listing, active-store switching, and per-store local inventory; sync stores to the API.
- Apply an explicit BOGO rule at checkout and snapshot its discount on the sale and receipt.
- Register customers by phone, award points locally with the sale, and sync customer/loyalty ledger events idempotently.

**Current state:** frontend tests pass for independent stock per store, same-variant BOGO discount/tax and receipt snapshots, and local loyalty-point earning with ordered customer/sale/points events. Backend API checks synced a second store, opening inventory, customer, BOGO sale, and loyalty ledger; only the second store’s stock decreased. Promotion authoring, points redemption, cloud balance download, and return-point reversal remain follow-up work.

### 8. `test: cover offline sales, sync, returns, and pricing`

- Add frontend unit/component coverage for discount/tax, durable local cash checkout, stock updates, receipt IDs, partial/full returns, and retry behavior.
- Add backend tests for event idempotency, transaction rollback, and two-terminal oversell reconciliation.
- Add a browser test for installed/offline reload and receipt printing if the browser tooling is available.

**Current state:** focused unit tests are written for frontend pricing, sale persistence/rollback, partial returns, ordered retries, backend idempotency, and negative-stock reconciliation. They have not run yet; browser-level offline/printing coverage remains.

### 9. `docs: document architecture, costs, and operations`

- Maintain `ARCHITECTURE.md` with the Mermaid system map, local/cloud choices, schema, conflict policy, cashier UX, future stores/BOGO/loyalty, and dated cost sources.
- Keep README setup, demo workflow, backup setup/restore, limitations, and production safeguards accurate.

**Current state:** architecture, cost estimate, and no-Docker deployment/operations runbook are documented. Pricing sources were checked 29 November 2026; the estimate is $18/month before domain, tax, and overages. Deployment, GitHub backup secrets, and a restore drill are not configured or verified.

### 10. `deploy: prepare public demo configuration`

- Configure public static frontend and Java API/database hosting only after build validation.
- Deploy only when hosting credentials and database access are available; configure allowed origins, secrets, backup key, migrations, and demo credentials.
- Add public URLs only after confirming they are live. Never claim deployment or successful tests without evidence.

**Current state:** deployment is not configured or performed.

## Product decisions to keep

- A completed offline sale is never dropped because the cloud stock count becomes negative.
- Stock changes are ledger events. Do not replace a cloud balance with a stale terminal snapshot.
- Browser online/offline events are hints; a backend health request determines whether sync can proceed.
- Card tender and card refunds remain simulations until a payment provider is integrated.
- Keep store identity and promotion/customer extension points in the schema from the beginning, while deferring their manager interfaces until core checkout is verified.
