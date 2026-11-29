# Darimac Offline POS

An offline-first point of sale MVP for a clothing store. The repository is split into independent `frontend` and `backend` folders so both can stay in the same Git repository and be committed in small steps.

## What's here

- React + JavaScript + Vite cashier app, using a Vuexy-inspired admin shell, Tailwind utilities, and the copied Vuexy Feather icon assets.
- Dexie/IndexedDB catalog, cart checkout, cash and simulated-card tender, receipts, local inventory, partial returns, and a durable sync outbox.
- Optional Java 17 / Spring Boot API and PostgreSQL/Flyway schema for later synchronization between terminals.
- PWA shell caching and a daily encrypted PostgreSQL dump workflow (requires repository secrets).

See [ARCHITECTURE.md](ARCHITECTURE.md) for the data model, offline design, and dated cost estimate. See [OPERATIONS.md](OPERATIONS.md) for deployment setup, environment variables, backup/restore, and operating procedures. The dated plan and future commit sequence are in [PLAN.md](PLAN.md).

## Current demo mode

The current deployment target is a **frontend-only Netlify demo**. It uses pre-seeded clothing items and stores sales in the current browser's IndexedDB. No hosted backend or database is configured, so records stay on that browser/device and pending sync events will not upload or clear. The backend folder remains available for local development and a future connected deployment.

## Run the frontend locally

Requirements: Node.js 20+ and npm.

```sh
cd frontend
npm ci
npm run dev
```

Open `http://localhost:5173`. The frontend can run without PostgreSQL or the backend.

### Optional: run the full local stack

Requirements: Java 17+, Maven 3.9+, and a locally installed PostgreSQL 16+ server, in addition to Node.js 20+.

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

   Open `http://localhost:5173`. Set `VITE_API_BASE_URL` in `.env.local` if the API uses another address. Local sales work while the API is down; queued events sync when `/api/health` becomes reachable.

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
- Open **Inventory** to adjust a stock count. Sales, returns, and adjustments are saved locally. They sync in chronological order only when an API has been configured and is reachable.
- The sync badge checks API reachability. The refresh icon retries unsynced events when the API is available.

The first app load must download the app shell. Thereafter the installed PWA can reload offline. The API has no cloud catalog pull yet; both demo catalog seed sets are kept in sync in the client and migration.

## Netlify frontend demo

The public repository is [Boutique-clothing-Offline-POS-System](https://github.com/RashindiPaulusha99/Boutique-clothing-Offline-POS-System), and the live POS demo is [boutique-offline-pos.netlify.app](https://boutique-offline-pos.netlify.app/). The root `netlify.toml` configures the build base as `frontend`, runs `npm ci && npm run build`, publishes `dist`, and routes client-side paths to the app shell. Netlify does not need database credentials for the current frontend-only demo.

The frontend includes pre-seeded sample clothing items and a shared demo login: username `cashier`, password `Boutique123`. Each browser profile keeps its sales in its own IndexedDB; there is no cross-browser or cross-device sync in this demo. To add synchronization later, deploy the Java API and PostgreSQL using [OPERATIONS.md](OPERATIONS.md), then configure Netlify's `VITE_API_BASE_URL` and the API's `POS_CORS_ORIGINS` and redeploy.

The demo login is client-side only and the optional backend API currently has no authentication. Use fictional demo data only; do not enter real customer or payment data.

## Backup and operations

The [operations guide](OPERATIONS.md) applies when you choose to deploy the optional Java API and PostgreSQL backend. Its daily encrypted backup workflow is not part of the current frontend-only demo and requires GitHub secrets before it can run.

## Important limitations

- The API endpoints are open for the fictional-data demo. Do not connect real store/customer data until terminal authentication, authorization, and audit controls are added.
- Card tender and refunds are simulations; no financial provider is connected.
- Negative stock is accepted to preserve paid receipts, then flagged for manager reconciliation.
- Store creation/switching, same-variant buy-one-get-one, and offline loyalty point earning are available in the current MVP. Promotion authoring, point redemption/refund reversal, cloud customer point-balance download, production auth, end-to-end coverage, and the frontend public deployment and backend sync remain follow-up work.
- Free hosting is for assessment demos only. The proposed paid first-store estimate and its limits are documented in the architecture file; no deployment or reliability SLA is claimed.
