# Darimac Offline POS

An offline-first point of sale MVP for a clothing store. The repository is split into independent `frontend` and `backend` folders so both can stay in the same Git repository and be committed in small steps.

## What's here

- React + JavaScript + Vite cashier app, using a Vuexy-inspired admin shell, Tailwind utilities, and the copied Vuexy Feather icon assets.
- Dexie/IndexedDB catalog, cart checkout, cash and simulated-card tender, receipts, local inventory, partial returns, and durable sync outbox.
- Java 17 / Spring Boot API, PostgreSQL/Flyway schema, demo catalog, idempotent sale/return/adjustment ingestion, and a negative-stock reconciliation ledger.
- PWA shell caching and a daily encrypted PostgreSQL dump workflow (requires repository secrets).

See [ARCHITECTURE.md](ARCHITECTURE.md) for the data model, offline design, and dated cost estimate. See [OPERATIONS.md](OPERATIONS.md) for deployment setup, environment variables, backup/restore, and operating procedures. The dated plan and future commit sequence are in [PLAN.md](PLAN.md).

## Run locally

Requirements: Node.js 20+, Java 17+, Maven 3.9+, and a locally installed PostgreSQL 16+ server.

1. Start PostgreSQL using the service installed on your computer, then create the project database. For example, from PowerShell with PostgreSQL command-line tools on `PATH`:

   ```sh
   createdb -h localhost -p 5433 -U postgres darimac_pos
   ```

   You can also create a database named `darimac_pos` in pgAdmin. Keep PostgreSQL running while starting the API.

2. Run the API. Flyway creates the schema and seeds the demo catalog on first startup:

   ```sh
   cd backend
   mvn spring-boot:run
   ```

   Default local connection: `jdbc:postgresql://localhost:5433/darimac_pos`, user `postgres`, password `1234`. Change the password to the one configured in your PostgreSQL installer. Override with `DATABASE_URL`, `DATABASE_USERNAME`, and `DATABASE_PASSWORD`; `DATABASE_URL` must be a JDBC URL. Spring Boot does not automatically load `.env` files, so set these in the terminal or your IDE run configuration before starting the API.

3. In a second terminal, start the frontend:

   ```sh
   cd frontend
   npm ci
   copy .env.example .env.local   # PowerShell: Copy-Item .env.example .env.local
   npm run dev
   ```

   Open `http://localhost:5173`. Set `VITE_API_BASE_URL` in `.env.local` if the API uses another address. Local sales work if the API is down; queued events sync when `/api/health` becomes reachable.

4. For the installed offline experience, build and serve the PWA over localhost or HTTPS:

   ```sh
   npm run build
   npm run preview
   ```

   Load once while connected, then use the browser's offline mode and reload. The development server does not exercise the built service worker.

5. Run the automated checks after installing dependencies:

   ```sh
   cd frontend && npm test
   cd ../backend && mvn test
   ```

   Frontend unit tests cover pricing, local sale persistence/rollback, partial returns, and ordered retry behavior. Backend unit tests cover idempotent retries and the negative-stock reconciliation write.

## Demo workflow

- Search for an item or type an exact SKU/barcode and press Enter; choose a category or product card as needed.
- Adjust quantities and discount/tax, choose cash or simulated card, then complete checkout. Cash requires enough received amount and shows change.
- Open **Sales & returns** to search, view/print a receipt, or enter full/partial return quantities. Refund confirmation is simulated.
- Open **Inventory** to adjust a stock count. Sales, returns, and adjustments are stored in the local outbox and pushed in chronological order.
- The sync badge checks the API health endpoint rather than relying only on the browser online event. The refresh icon retries unsynced events.

The first app load must download the app shell. Thereafter the installed PWA can reload offline. The API has no cloud catalog pull yet; both demo catalog seed sets are kept in sync in the client and migration.

## Backup and operations

The [operations guide](OPERATIONS.md#6-encrypted-database-backups) explains the daily encrypted backup workflow, required GitHub secrets, how to restore an artifact to a separate database, and what to check after recovery. The backup workflow is not active until its secrets are configured.

## Important limitations

- The API endpoints are open for the fictional-data demo. Do not connect real store/customer data until terminal authentication, authorization, and audit controls are added.
- Card tender and refunds are simulations; no financial provider is connected.
- Negative stock is accepted to preserve paid receipts, then flagged for manager reconciliation.
- Store creation/switching, same-variant buy-one-get-one, and offline loyalty point earning are available in the current MVP. Promotion authoring, point redemption/refund reversal, cloud customer point-balance download, production auth, end-to-end coverage, and public deployment remain follow-up work.
- Free hosting is for assessment demos only. The proposed paid first-store estimate and its limits are documented in the architecture file; no deployment or reliability SLA is claimed.
