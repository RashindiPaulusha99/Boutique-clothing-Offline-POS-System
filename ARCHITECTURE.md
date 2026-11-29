# Offline POS Architecture

**Status:** MVP architecture for the current implementation. This is an interview/demo build, not yet a production payment or inventory service. Checked pricing on **29 November 2026**; recheck before deployment.

## 1. Stack and offline synchronization

### Stack choices

- **Frontend:** React 18, JavaScript, Vite, React Router, Tailwind CSS, and the Vuexy React template's Feather icon font. The source template is at `F:\Ceyentra Projects\vuexy-admin-v9.4.2\react-version\vite-bootstrap5(deprecated)\full-version`; only its Feather assets were copied into this repository. Its dashboard screens and legacy dependency tree are not copied.
- **Local transactional store:** Dexie.js over IndexedDB. Catalog, variants, local stock, sales, sale lines, returns, stock movements, and an outbox survive refresh and offline restarts. A sale is committed in one IndexedDB read/write transaction before the UI shows success.
- **Backend:** Java 17, Spring Boot 3.5.16, Spring JDBC, Spring Security, Flyway, and PostgreSQL. Spring Boot 3.5.16 supports Java 17 according to the [official system requirements](https://docs.spring.io/spring-boot/3.5/system-requirements.html). The API applies each accepted event in a database transaction.
- **Cloud database:** PostgreSQL is relational and supports foreign keys, unique constraints, transactional idempotency, and the inventory ledger. The migration creates the shared catalog, two-terminal-ready store model, sales, returns, payments, ledger, promotions, customers, loyalty transactions, and sync events.
- **App shell:** Vite PWA / Workbox caches the built shell and assets, including the local icon font. After the app is loaded once online and the catalog is seeded, a reload can open the app and its IndexedDB records without a network connection. The Vite development server does not exercise the production service worker.

### Data and event flow

```mermaid
flowchart LR
  Cashier[Cashier / scanner] --> React[React POS]
  React --> Local[(IndexedDB via Dexie)]
  Local --> Sale[Catalog / sale / return / adjustment]
  Sale --> Ledger[Local inventory movements]
  Sale --> Queue[Durable ordered outbox]
  Queue --> Probe[API health check]
  Probe -->|reachable| API[Spring Boot sync API]
  Probe -->|unreachable| Local
  API --> Tx[PostgreSQL transaction]
  Tx --> Idem[Unique idempotency key]
  Tx --> CloudLedger[Inventory ledger and balance]
  Tx --> Receipt[Sales / returns / payments]
  CloudLedger --> Conflict[Negative balance reconciliation flag]
```

### Offline queue, refresh safety, and duplicates

Each event receives a UUID on the terminal. A sale also receives a UUID transaction ID, receipt ID, terminal ID, terminal-local sequence number, timestamp, immutable price/tax/discount snapshot, and payment record before checkout succeeds. Receipt IDs include the terminal suffix to avoid collisions between terminal-local counters.

The outbox is written in the same IndexedDB transaction as its sale/return/adjustment and stock movement. A persistent per-terminal sequence is allocated in that transaction and is the authoritative event order, including when multiple events share a millisecond or browser tabs create events concurrently. Event timestamps are kept monotonic as well. On startup, reconnect, and periodic health checks, the client sends queued events in sequence order; a failed/not-yet-due event holds later events so the server sees the terminal's history chronologically. The UI's sync badge uses a real `/api/health` request with a timeout; `navigator.onLine` alone does not count as API availability. A timed-out request keeps the same idempotency UUID on retry and uses exponential backoff. The API requires the `Idempotency-Key` header to match the event UUID, then inserts a unique idempotency row and business records in one PostgreSQL transaction. If a response is lost after commit, retry returns the existing result. The client also locks the payment action while a local sale is committing. The server skips child records and ledger movements when a sale or return ID already exists, even if a duplicate is submitted with a different event key.

The current client stores event states (`pending`, `processing`, `failed`, `synced`) and an error message/next-attempt time. Dexie version 4 migrates existing events to the sequence index without discarding local sales or queued events. Sales, sale lines, stock, receipts, and outbox entries are durable in IndexedDB and are restored from that store after reload. The sync UI exposes pending count and a manual retry button. The server event row records `processing`/`synced` inside the business transaction; a failed transaction rolls back the row so the same key can be retried.

### Offline stock conflict

Each terminal decrements its own IndexedDB copy immediately. If two disconnected terminals each sell the final unit, each paid sale and receipt remains valid. On sync the server applies both negative ledger movements with atomic balance increments; it does not reject the second sale. The resulting balance can be `-1`, and a reconciliation row flags that store/variant for review. The inventory screen polls open exceptions; an operator enters a verified physical count, and the API locks the balance, appends an adjustment movement, sets the balance to that count, and resolves open exceptions for that variant/store in one transaction. Inventory movements are append-only; a balance is a cached total and is never silently overwritten by a stale terminal snapshot.

### Payments

Cash sales are recorded locally with amount received and change. Card is explicitly a **simulated tender** in the MVP and can be recorded offline; it does not authorize a card or move money. A real card-terminal flow must require an online provider response before marking a card payment paid. Refunds are also simulated; no bank/card refund is submitted.

## 2. Apparel and POS schema

`backend/src/main/resources/db/migration/V1__baseline_schema.sql` defines the initial PostgreSQL schema and demo catalog.

| Area | Tables and relationships |
|---|---|
| Shared catalog | `products` 1-to-many `product_variants`; each variant has unique SKU and barcode, size, color, price, currency, and active flag. |
| Store setup | `stores` 1-to-many `pos_terminals`; catalog is shared while inventory is keyed by `(store_id, variant_id)`. |
| Stock | `inventory_balances` is a queryable cached balance. `inventory_movements` is the source ledger for opening stock, sale, return, and adjustment changes. `inventory_reconciliation` records negative-stock exceptions. |
| Checkout | `sales` has a unique receipt per store and a unique terminal sequence. `sale_items` snapshots SKU, product name, size/color, unit price, quantity, discounts, tax, and any applied promotion. `payments` is one-to-one with a sale. |
| Refunds | `pos_returns` references the original sale; `return_items` references both the return and original sale item, with quantity and amount. The API locks the sold line while checking aggregate returned quantity. |
| Growth | `promotions.rule_config` is the promotion authoring extension point. The current fixed BOGO offer snapshots its name and discount on the sale and discount on sale lines. `customers` and idempotent `loyalty_transactions` store customer and earned-point history. |
| Sync | `sync_events.id` and `sync_events.idempotency_key` are unique; the API requires them to be the same UUID and stores the event payload and status. |

UUID IDs are generated on the terminal for sale/return/event records. Seeded catalog and store IDs are deterministic so the demo client and backend share identities. Money is integer cents; the demo defaults to USD and 10% tax on the discounted subtotal, rounded to the nearest cent. Tax rate is editable at checkout. Production tax inclusion, jurisdiction rules, currencies, and receipt numbering require store-specific configuration.

## 3. Deployment and monthly cost estimate

### Small demo / first store estimate

**Checked 29 November 2026.** Estimate for one store, two terminals, about 4,000 variants, low traffic, and no product images. To honor the no-Docker requirement, run Java 17 as a native `systemd` service on a 2 GB DigitalOcean Droplet, use Render for the static frontend and managed PostgreSQL, and GitHub Actions for encrypted logical backups. Render does not offer a native JVM runtime; its Java deployments require Docker ([runtime support](https://render.com/docs/native-runtimes), [language support](https://render.com/docs/language-support)). This is a starting estimate, not a quote; verify region, workspace, storage, and usage before launch.

| Line item | Monthly estimate (USD) | Included capacity and assumptions |
|---|---:|---|
| React static site | $0 | Render static sites have no compute charge. No paid domain is included. |
| Java API | $12 | DigitalOcean Basic Droplet, 1 vCPU / 2 GB RAM / 50 GB disk. Native Java process behind Nginx; one instance, no redundancy. |
| PostgreSQL compute | $6 | Render 0.1 CPU / 256 MB, up to 100 connections. This is a small demo database. |
| PostgreSQL storage | $0 included | First 1 GB SSD is included; additional database storage is $0.30/GB-month. |
| Workspace subscription / bandwidth | $0 included | Render Hobby workspace includes 5 GB monthly public egress; additional bandwidth is $0.15/GB. Frontend and API traffic share the workspace allowance. |
| Encrypted backup artifacts | $0 while within quota | GitHub Free allows 500 MB artifact storage. The workflow retains each encrypted daily dump for 30 days; monitor the aggregate artifact size. |
| **Base estimate** | **$18/month** | Before tax, domain registration, added storage, bandwidth overage, or scaling. |

Render Hobby workspaces receive a three-day Postgres point-in-time recovery window for paid databases; Pro workspaces receive seven days. Recovery creates a separate database instance to validate before cutover. A paid Render database also supports manual logical exports retained for seven days. PITR is not a substitute for an independently stored backup. See [Render pricing](https://render.com/pricing), [workspace allowances](https://render.com/docs/new-workspace-plans), and [Postgres backup and recovery](https://render.com/docs/postgresql-backups). The free Postgres compute tier expires 30 days after creation and has no backups, so it is for evaluation only ([free service limitations](https://render.com/docs/free)). DigitalOcean lists the 2 GB Basic Droplet at $12/month ([Droplet pricing](https://www.digitalocean.com/pricing/droplets)).

GitHub Free currently includes 500 MB for Actions artifacts. The actual backup payload varies with the data and compression. If 30 days of artifacts approach that quota, move backups to a separately budgeted encrypted object store and verify that the workflow still succeeds; do not count the quota as unlimited backup storage ([GitHub Actions limits](https://docs.github.com/en/actions/reference/limits)). Keep the `age` private identity offline and out of the repository. The public recipient key and database connection secret are configured in repository Actions secrets.

This $18 figure is an economical demo/first-store configuration, not a reliability commitment. The API is one small instance; database compute is limited; the free workspace bandwidth is shared. The API and database are in different provider networks, so choose nearby regions and account for latency and any provider egress charges. Monitor JVM memory, database connections, storage, egress, backup size, and sync backlog. Current configuration is not deployed, and actual traffic/performance has not been measured.

### Alternate database estimate

Supabase Pro is $25/month for the first project and includes $10/month in compute credits, enough for one Micro project, with 8 GB disk and seven days of daily backups. Paired with the $12 DigitalOcean API host and free Render static site, that is about **$37/month**, before overages/domain costs. Supabase Free is suitable only for evaluation: projects pause after one week of inactivity, database size is 500 MB, and automatic backups are not included. See [Supabase pricing](https://supabase.com/pricing) and [backup policy](https://supabase.com/docs/guides/platform/backups).

### Backup and recovery

The operating steps and restore commands are in [OPERATIONS.md](OPERATIONS.md). `.github/workflows/daily-db-backup.yml` runs daily at 02:17 UTC and supports manual dispatch. It uses `pg_dump` custom format, encrypts with `age`, and uploads a 30-day artifact. This workflow is not configured until `BACKUP_DATABASE_URL` and `BACKUP_AGE_RECIPIENT` are added as GitHub Actions secrets. Download, decrypt, and restore to a separate empty database before changing production configuration. Schedule restore drills and record the verified backup date and restore duration.

## 4. Cashier experience and growth

### Checkout speed and error prevention

1. Barcode/SKU input stays in a single focused search field. Enter adds an exact SKU/barcode match directly; product cards are also one click. The cart, amount due, tax, and charge action stay on the same screen.
2. Variant color/size/SKU and available quantity are shown together, while totals recalculate from integer cents. Cash cannot complete below amount due, change is shown before confirmation, and any card flow is labeled simulated.

These choices reduce page changes and keep the commonly used decisions visible; the under-10-second target still needs an in-store timing run with the actual scanner and cashier.

### Second store, BOGO, and loyalty

The POS can add a store while online or offline, switch the active location, cache the shared store list, and keep stock rows keyed by `(store_id, variant_id)`. Store registration is an ordered outbox event; other terminals download the store list from `/api/stores` when connected. The catalog stays shared, but each terminal maintains its local quantity per store and syncs movements to the matching cloud balance.

Checkout includes an opt-in BOGO rule: buy one, get one free for each pair of the same variant. It calculates the free-unit discount before tax and snapshots the discount and offer name on the sale/receipt. This is a fixed demo rule; promotion authoring, date windows, category eligibility, and stacking rules are not implemented yet.

Cashiers can attach a customer by phone or register one at checkout. The terminal awards one point per whole currency unit spent, saves the customer, sale link, and points ledger locally, and queues customer upsert, sale, and points events in order. The backend applies the loyalty ledger idempotently. Points are earned only; balance download, redemption, and refund reversal are not implemented, so terminals cannot safely spend points across stores while offline. A customer registered independently on two disconnected terminals can be duplicated until customer conflict resolution is added.

## Current implementation gaps

- The API is currently open for demo sync, including physical-count reconciliation; add terminal enrollment/authentication, manager role checks, and an audit actor before using real store data.
- The backend accepts product/variant/store/customer upserts, sales, returns, stock adjustments, and loyalty earn events. Store metadata can be pulled; there is not yet a cloud catalog or inventory-balance pull endpoint.
- Receipt/history, partial local returns, inventory adjustments, PWA shell, store switching, fixed BOGO, customer point earning, and API idempotency are implemented as an MVP. Focused frontend and backend unit tests are written, but they have not run in this environment; browser-level offline/reload/printing tests and deployment are still pending.
- No external card provider, real refund processor, promotion authoring UI, loyalty redemption/refund reversal, or production backup restore drill is configured.
