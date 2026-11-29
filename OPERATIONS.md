# Offline POS operations guide

This guide describes a small paid first-store deployment without Docker. Prices and provider features change; see the dated estimate and source links in [ARCHITECTURE.md](ARCHITECTURE.md#3-deployment-and-monthly-cost-estimate). The proposed setup is one API server, one managed PostgreSQL database, and a static frontend. It has no high availability or production SLA.

## Monthly cost and service layout

| Service | Plan | Approx. monthly cost |
|---|---|---:|
| Frontend | Render static site | $0 |
| API | DigitalOcean Basic Droplet, 2 GB RAM | $12 |
| Database | Render PostgreSQL Basic, 256 MB | $6 |
| Encrypted daily dump artifacts | GitHub Actions Free allowance, while under quota | $0 |
| **Estimated base** | Before domain, tax, bandwidth/storage overages | **$18/month** |

The 256 MB database and single API host are intended for a small demo/first store. Upgrade before observed resource pressure, not after service failure. The database and API are in different provider networks; choose nearby regions and measure sync latency. The estimate excludes domain registration and any provider egress overages.

## Deployment prerequisites

- Domain name with DNS access, GitHub repository, DigitalOcean account, and Render account.
- Ubuntu 24.04 LTS 2 GB Droplet with SSH-key login. Do not expose PostgreSQL on the Droplet.
- Render paid PostgreSQL instance and its **external** connection details. The API host is outside Render's private network.
- Java 17 and Maven 3.9+ on a development/build machine; PostgreSQL client and `age` for restore operations.
- Production API authentication and authorization are not implemented. Do not use real customer, payment, or store data until the production security gap in [README](README.md#important-limitations) is closed.

## 1. Create managed PostgreSQL

Create a paid Render PostgreSQL instance in a region near the API host. Use the database dashboard's external hostname, port, database name, username, and password. Require SSL for external connections. Do not use the free database for a persistent store; it expires and has no backups.

The application uses these environment variables:

```text
DATABASE_URL=jdbc:postgresql://<external-host>:<port>/<database>?sslmode=require
DATABASE_USERNAME=<database-user>
DATABASE_PASSWORD=<database-password>
POS_CORS_ORIGINS=https://<frontend-domain>
PORT=8080
```

Keep secrets out of Git, shell history, screenshots, and frontend variables. Flyway applies schema migrations when the API starts. The API URL is a JDBC URL; the backup workflow separately needs a PostgreSQL/libpq URL such as `postgresql://user:password@host:port/database?sslmode=require`.

## 2. Set up the API host without Docker

Create a 2 GB Ubuntu Droplet, add an SSH key, and allow inbound SSH, HTTP, and HTTPS in the cloud firewall. Keep application port 8080 bound to localhost through the reverse proxy; do not open it publicly. Install Java 17, Nginx, and Certbot from Ubuntu packages:

```bash
sudo apt update
sudo apt install -y openjdk-17-jre-headless nginx certbot python3-certbot-nginx
```

Create a restricted service account and directories:

```bash
sudo useradd --system --home /opt/offline-pos --shell /usr/sbin/nologin posapi
sudo install -d -o posapi -g posapi /opt/offline-pos
sudo install -d -o root -g posapi -m 0750 /etc/offline-pos
```

Build the backend from the repository (on a build machine):

```bash
cd backend
mvn -B clean package
```

Copy the generated executable JAR to `/opt/offline-pos/offline-pos-api.jar` and set ownership to `posapi`. Put the variables above in `/etc/offline-pos/api.env`; restrict it to root and the service group (`root:posapi`, mode `0640`). Use the actual host, credentials, and public frontend origin. Never commit this file.

Create `/etc/systemd/system/offline-pos-api.service`:

```ini
[Unit]
Description=Offline POS API
After=network-online.target
Wants=network-online.target

[Service]
User=posapi
Group=posapi
WorkingDirectory=/opt/offline-pos
EnvironmentFile=/etc/offline-pos/api.env
ExecStart=/usr/bin/java -Xms128m -Xmx768m -jar /opt/offline-pos/offline-pos-api.jar
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true

[Install]
WantedBy=multi-user.target
```

Reload systemd, enable and start `offline-pos-api`:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now offline-pos-api
sudo systemctl status offline-pos-api
sudo journalctl -u offline-pos-api -n 100 --no-pager
```

Create `/etc/nginx/sites-available/offline-pos-api` (replace the example hostname with the API domain):

```nginx
server {
    listen 80;
    server_name api.example.com;

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Point DNS to the Droplet, enable the site, validate Nginx, and obtain HTTPS:

```bash
sudo ln -s /etc/nginx/sites-available/offline-pos-api /etc/nginx/sites-enabled/offline-pos-api
sudo nginx -t
sudo systemctl reload nginx
sudo certbot --nginx -d api.example.com
```

Test `https://api.example.com/api/health` before connecting the frontend. Do not put database credentials in Nginx configuration.

## 3. Publish the frontend

Create a Render Static Site from this repository:

- Root directory: `frontend`
- Build command: `npm ci && npm run build`
- Publish directory: `dist`
- Build environment: `VITE_API_BASE_URL=https://<api-domain>` and `VITE_CURRENCY=USD`
- Add a rewrite `/*` to `/index.html` with status 200 if direct client-side routes return 404.

`VITE_*` values are compiled into public browser assets. Never put passwords, database URLs, or private keys in them. Ensure the API's `POS_CORS_ORIGINS` matches the exact published frontend origin (scheme and hostname). After deployment, load the POS once online so its PWA shell and initial catalog are cached; then verify reload and a controlled offline sale using fictional data.

## 4. Release procedure

1. Review the small feature commit and its migration. Confirm frontend build and backend checks in the normal development environment before release.
2. Confirm the latest backup workflow completed and that its artifact can be downloaded.
3. Build the JAR, copy it to a versioned temporary name on the API host, then atomically replace the active JAR after retaining the previous one.
4. Restart `offline-pos-api`; inspect logs for Flyway migration completion and startup errors.
5. Check `https://<api-domain>/api/health`, load the frontend, and confirm the sync indicator reaches the API. If possible, use a fictional test item and verify one sale appears once in the backend/database.
6. Observe the sync queue, API memory, database connection count, and logs. Record release version and migration name.

Flyway migrations run at application startup. Prefer additive schema changes that work with both the current and immediately previous API release. Replacing the JAR does not reverse a database migration. For an incompatible migration, use a documented forward-fix or restore a backup into a separate database, verify it, and plan a deliberate cutover. Do not blindly restore over the live database.

## 5. Daily operations and offline terminals

- Check API availability, the latest database backup artifact, and open sync/reconciliation exceptions each business day.
- Each terminal must reconnect eventually for its pending outbox to sync. Check pending count before browser data cleanup, device replacement, or reinstall. A browser profile's IndexedDB is the only copy of unsynced local sales; server backups cannot recover data that never synced.
- Keep the POS open/installed and online long enough to receive the initial shell and catalog before relying on offline operation. The frontend does not currently download a full cloud catalog or stock snapshot to a new terminal.
- When two offline terminals sell the last unit, both sales remain recorded and the cloud ledger can go negative. Review inventory reconciliation exceptions and enter a verified physical count; do not delete a sale to fix stock.
- Card tender and refunds are simulations. Do not treat them as processed payments or send actual payment details through this MVP.
- Track Droplet disk/RAM, JVM heap, PostgreSQL storage/connections, monthly egress, backup artifact total, and terminal sync lag. Upgrade capacity when measured use warrants it.

## 6. Encrypted database backups

The workflow at `.github/workflows/daily-db-backup.yml` runs daily at 02:17 UTC and can also be started with **Actions → Daily encrypted database backup → Run workflow**. It takes a PostgreSQL custom-format dump, encrypts it with `age`, and stores an Actions artifact for 30 days. It requires two GitHub repository Actions secrets:

- `BACKUP_DATABASE_URL`: Render external PostgreSQL URI (libpq format, not `jdbc:...`).
- `BACKUP_AGE_RECIPIENT`: public age recipient, usually beginning `age1...`.

Generate an age identity on a trusted workstation using the official `age-keygen` utility. Keep the private identity offline in a separately protected location; only the public recipient goes in GitHub. Confirm the workflow run succeeds after adding secrets. Download a backup artifact from its workflow run. GitHub Free has a 500 MB Actions artifact storage allowance shared across artifacts, so monitor quota and move old backups to a separately budgeted encrypted store before it fills. Do not describe a failed or absent workflow run as a valid backup.

### Restore drill (restore into a separate local database)

Install PostgreSQL command-line tools and `age` on the restore machine. Download the `.dump.age` artifact and decrypt it with the private identity:

```powershell
age --decrypt --identity .\age-identity.txt --output .\darimac-pos.dump .\darimac-pos.dump.age
```

Create a new empty local database. The example uses the local port configured in this project; enter the PostgreSQL password when prompted:

```powershell
createdb -h localhost -p 5433 -U postgres darimac_pos_restore
pg_restore --verbose --no-owner --no-privileges -h localhost -p 5433 -U postgres -d darimac_pos_restore .\darimac-pos.dump
```

Inspect tables and representative rows in `darimac_pos_restore`; never restore the drill over the production database. Record artifact date, restore completion, and elapsed time. After the drill, securely remove the decrypted dump and temporary database if it is no longer needed. Keep the encrypted artifact and private identity in separate storage locations.

### Recovery order

1. If the API host fails, provision a replacement host, reinstall Java/Nginx, restore the protected env file, deploy the last known JAR, and verify API health.
2. If PostgreSQL needs recovery, prefer provider PITR to a separate database and validate it. Alternatively restore a downloaded encrypted logical dump to a new PostgreSQL instance/database.
3. Point the API at the recovered database only after validating migrations, stores, receipts, inventory ledger, and latest known transaction time. A database restore does not restore unsynced IndexedDB sales on terminals.
4. Reconnect terminals and watch idempotent chronological sync. Investigate pending or failed events before clearing any terminal storage.

## Troubleshooting

| Symptom | First checks |
|---|---|
| API health URL unavailable | `systemctl status offline-pos-api`, `journalctl -u offline-pos-api`, Nginx status/logs, DNS, TLS, firewall rules, and whether port 8080 is listening locally. |
| API starts but DB connection fails | JDBC host/port/database, credentials, `sslmode=require`, provider allow-list/network settings, and Render database status. Remember the API host uses the external DB endpoint. |
| Browser reports CORS errors | `POS_CORS_ORIGINS` exactly matches the deployed frontend origin; restart the API after changing its env file. |
| Frontend calls localhost in production | Rebuild/redeploy with `VITE_API_BASE_URL`; Vite variables are fixed at build time. |
| Sync queue remains pending | Confirm `/api/health` is reachable from that terminal, inspect API logs and browser network errors, then use retry. Do not clear IndexedDB while events remain pending. |
| Backup workflow fails | Verify both GitHub secrets, external PostgreSQL URI format, database connectivity, age recipient, Actions quota, and workflow logs. |
| Backup decrypts but restore fails | Confirm compatible PostgreSQL client/server tools, correct private age identity, sufficient disk space, and that the target is an empty database. |
