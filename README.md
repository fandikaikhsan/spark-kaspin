# Kaspin POS analytics

A Next.js dashboard with an AWS Lambda ingestion worker. The worker fetches each active store every three seconds, refreshes its expired POS credentials, and stores normalized store-scoped data in Supabase. The same Lambda handles manual sync and status commands through its Telegram webhook URL.

## Architecture

```text
EventBridge rule (once/minute)
  └─> 58-second polling Lambda
        └─> every active store every REFRESH_TIME seconds
              └─> Supabase transactions + hourly view

Telegram webhook ─> polling Lambda Function URL ─> immediate POS sync ─> Supabase

Browser ─> Vercel Next.js dashboard ─> Supabase hourly view
```

EventBridge itself has one-minute precision. The scheduled invocation remains active for most of each minute. Stores are fetched in parallel within each cycle, while requests for an individual store remain sequential. The SAM template reserves two execution slots so a Telegram request can run during polling.

## Included

- Store settings for branch name, UTC+7/UTC+8 timezone, and seed credentials
- Access-token refresh using each store's saved refresh token
- Rotated access- and refresh-token persistence in the private `integration_credentials` table
- Store-scoped, idempotent transaction and item-line upserts
- One audit summary per store per Lambda invocation, with 7-day success and 30-day failure retention
- Three-second scheduled POS ingestion through AWS Lambda
- Telegram `/stores`, `/sync`, and `/status` commands on the POS poller
- Supabase RLS, revoked public grants, and hourly aggregation view
- Responsive daily metrics and item-by-hour heatmap
- Live kitchen-ticket receipt rail and paginated transaction history
- Dashboard login with a bootstrap super-admin and managed admin accounts
- Demo dashboard data until Supabase is configured

### Dashboard reporting convention

Sales reporting uses each store's local **06:00 through 05:59 the next morning** as one business day. Dashboard totals, hourly charts, heatmaps and transaction-history date filters share this window. POS ingestion retains its existing calendar-date storage and sync schedule; no historical transaction rewrite is needed.

Live/daily KPI deltas compare with the **previous seven complete business days' average**. For the current day, each comparison day is cut at the same elapsed time, including after midnight. AOV is total gross item sales divided by transaction count over those matching windows, not an average of daily AOVs. Orange shows the selected day, blue the seven-day hourly average, and gold the all-time peak for each hourly slot, potentially from different dates. Peaks use completed hours from the selected store's available history, including completed hours today; tooltips identify the date behind each peak. Monthly reporting compares with the previous month and the peak daily total for each day-of-month position. The Peak curve is a composite benchmark, not a day or month that actually occurred. Missing baselines remain unavailable. Historical chart benchmarks are cached for five minutes; live KPI baselines refresh once a minute, independently of live sales polling.

Dashboard, Catalogue, Inventory, Settings and Transactions share an icons-only capsule sidebar, without a top banner. The inset sidebar and page margins leave more breathing room; the dashboard heading shows the Sarkop logo, active branch name and Dashboard title with the same bold typography used by the other menu headings. The first navigation circle aligns with the sales card on full-height screens, including when the heading wraps. The bottom user menu contains account details, logout, the current Sarkop brand and the existing store switcher; notification and Finance (`Rp`) controls are placeholders. Store selection keeps using the existing URL/dashboard state; per-user defaults and additional brands are future work. The public `/staff/stock-opname` and `/staff/receiving` forms remain isolated.

## 1. Supabase setup

1. Create a project at [database.new](https://database.new).
2. Open **SQL Editor**, paste [`supabase/schema.sql`](supabase/schema.sql), and run it once.
3. Open **Settings → API Keys**.
4. Copy:
   - Project URL → `SUPABASE_URL`
   - A server-side secret key beginning with `sb_secret_` → `SUPABASE_SECRET_KEY`

Do not use a publishable or anonymous key for the worker. The secret key bypasses RLS and must only exist in Lambda and server-side Vercel variables.

### Upgrade an existing single-store database

Temporarily disable the EventBridge schedule, then run
[`supabase/migrations/20260927_multi_store.sql`](supabase/migrations/20260927_multi_store.sql)
in the Supabase SQL Editor. It preserves existing data under a generated **Default store** and changes transaction keys to include `store_id`.

Upload the newly built worker and Telegram bundles before enabling the schedule again. The old worker is not compatible with the migrated primary keys.

After the multi-store migration, run
[`supabase/migrations/20260927_dashboard_auth.sql`](supabase/migrations/20260927_dashboard_auth.sql)
to add the private managed-user table used by dashboard login.

## 2. Telegram setup

1. Open a chat with `@BotFather`.
2. Run `/newbot` and save the bot token as `TELEGRAM_BOT_TOKEN`.
3. Generate a webhook secret containing only Telegram-supported characters:

   ```bash
   openssl rand -hex 24
   ```

   Save the result as `TELEGRAM_WEBHOOK_SECRET`.

Do not paste the bot token, webhook secret, or Supabase secret key into chat or commit them.

## 3. AWS setup

Prerequisites:

- AWS CLI configured with your account or AWS SSO
- AWS SAM CLI
- Node.js 22 or newer
- pnpm

Verify the tools:

```bash
aws sts get-caller-identity
sam --version
node --version
pnpm --version
```

Install and build:

```bash
pnpm install
pnpm aws:validate
pnpm aws:build
```

Deploy interactively:

```bash
sam deploy --guided
```

Recommended answers:

- Stack name: `spark-kaspin`
- Region: a region near your Supabase project, such as `ap-southeast-1`
- `RefreshTime`: `3`
- Allow SAM to create IAM roles: yes
- Telegram Function URL without IAM authentication: yes
- Save deployment arguments to `samconfig.toml`: **no**, because the parameters contain secrets

Enter the values from `.env`, Supabase, and Telegram when SAM requests the template parameters. The sensitive CloudFormation parameters are marked `NoEcho`.

The infrastructure in [`template.yaml`](template.yaml) creates:

- One ARM64 Lambda with 128 MB memory, a 58-second timeout, and reserved concurrency `2`
- One EventBridge invocation per minute
- Seven-day CloudWatch log retention and no retry pile-up for failed scheduled invocations
- One public Lambda Function URL protected at the application layer by Telegram’s secret header and chat allow-list

## 4. Register the deployed Telegram webhook

For a SAM-managed stack, get the generated Function URL:

```bash
export TELEGRAM_WEBHOOK_URL="$(aws cloudformation describe-stacks \
  --stack-name spark-kaspin \
  --query "Stacks[0].Outputs[?OutputKey=='TelegramWebhookUrl'].OutputValue" \
  --output text)"
```

For the existing manually deployed `spark-kaspin-pos-poller` in `us-east-2`, build its `worker.handler` ZIP with `pnpm aws:build:staffing` and update the existing function. Get the webhook endpoint from the poller's Function URL configuration. The EventBridge schedule and HTTP webhook share this function.

Register it with Telegram:

```bash
curl -sS -X POST "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/setWebhook" \
  -H "Content-Type: application/json" \
  --data "$(jq -n \
    --arg url "$TELEGRAM_WEBHOOK_URL" \
    --arg secret "$TELEGRAM_WEBHOOK_SECRET" \
    '{url:$url, secret_token:$secret, allowed_updates:["message"]}')"
```

For an existing database, apply [`20261209090000_pos_telegram_settings.sql`](supabase/migrations/20261209090000_pos_telegram_settings.sql) before deploying the updated dashboard and POS poller. Both use the same Supabase project for the access list.

Open **Settings → Telegram → Akses bot POS** as a dashboard admin. Save one numeric Telegram user ID per line. Users can send `/start` to the POS bot in a private chat to see their ID if access is missing. Saving the list replaces the legacy `TELEGRAM_ALLOWED_CHAT_ID` setting. An empty list disables POS commands for everyone.

Then test in a private chat with the POS bot:

- `/status`
- `/stores`
- `/sync` when there is only one store
- `/sync <store-id> 2026-09-27` when there are multiple stores

If `/start` and `/stores` both get no reply, check that the POS bot's registered webhook points to the poller's Function URL and that its webhook secret matches. A reply to `/jadwal` comes from the separate staffing bot.

## 5. Vercel dashboard setup

Vercel now hosts only the dashboard and `/api/analytics`; it has no cron configuration.

Add these server-side environment variables to the Vercel project:

- `SUPABASE_URL`
- `SUPABASE_SECRET_KEY`
- `REFRESH_TIME=30` (dashboard refresh; AWS can remain at `3`)
- `SETTINGS_ADMIN_USERNAME`
- `SETTINGS_ADMIN_PASSWORD` (use a unique, randomly generated password)
- `AUTH_SESSION_SECRET` (generate with `openssl rand -hex 32`)

The POS and Telegram secrets are not needed in Vercel because those responsibilities run in AWS.

After redeploying Vercel, open `/login` and sign in with `SETTINGS_ADMIN_USERNAME` and `SETTINGS_ADMIN_PASSWORD`. This environment-backed account is the bootstrap super-admin. Open `/settings` to rename the migrated default store, add branches, or create managed admin accounts. Managed passwords are stored only as salted scrypt hashes. Existing POS token values are never returned to the browser; blank token fields preserve the saved credentials when editing.

The refresh token is required when a store is created. An expired access token cannot be renewed from the access token alone. After a successful refresh, Lambda replaces both stored tokens with the rotated values returned by the POS API.

## Receipt discounts and net sales (2 December update)

Dashboard sales, AOV, product mix, history comparisons, and Peak curves now use **net item sales after receipt discount and before tax**. Receipt totals remain the POS payable `grand_total`. A 100% discount contributes zero sales while retaining its items and transaction count. The dashboard labels this measure **Net sales**.

`20261202_pos_discounts.sql` adds `discount_amount`, `discount_name`, and `tax_amount` to `pos_transactions` and the service-role-only `pos_hourly_item_net_sales` view. The view allocates each receipt's net subtotal proportionally across its item subtotals, preserving original item amounts/quantities. Existing `pos_hourly_item_sales` remains the original gross view. Receipt cards and transaction history highlight discounts and show their amounts; cards also show the POS discount name and tax breakdown when available.

Apply the migration **before** deploying the updated AWS worker/Telegram sync code, since both use the shared POS normalizer. The normalizer now preserves `diskon`, `nama_diskon`, and `pajak` from Kasirpintar. This local development change does not deploy either Lambda or alter production schema.

For local Supabase, run `npm.cmd run local:migrate`. `npm.cmd run local:discounts` reads already-imported store/dates from Kasirpintar with current credentials read from production and enriches matching local receipts only. It never refreshes/rotates credentials or writes to production. Missing/changed receipt amounts are not blindly overwritten. A re-sync is needed before retrying mismatched receipts.

The mirror tolerates an older production schema and preserves locally backfilled pricing when source subtotal/total are unchanged. For local development before the upstream migration/worker deployment, run `npm.cmd run local:sync -- --watch --discounts`. This explicit opt-in enriches missing local pricing via read-only POS requests after each mirror cycle, using current production tokens without refreshing or rotating them. Ordinary mirror mode still does not call the POS. If enrichment fails, sales remain available and the next cycle retries. This adds API reads only for store/dates whose local receipts lack metadata.

Until enrichment completes, partial discounts with tax cannot be reconstructed exactly from subtotal/total alone. The legacy fallback uses the lower of subtotal/payable total, so zero-total receipts are not counted as paid sales; positive partial-discount amounts remain provisional until source metadata arrives. Blank discount metadata does not mean confirmed zero discount. Hosted ingestion requires the migration and updated worker; local enrichment does not deploy that change.

`tests/pos-discounts-database.sql` provides rollback-only local allocation and access checks. After deployment, re-fetch historical POS dates if discount metadata is required on the hosted database; changing ingestion only enriches subsequently fetched dates.

## Legacy menu-engineering prototype

The current catalog uses `/items`, `/bases`, and `/products`, described below. `/menu-engineering` redirects to Products. The following describes the preserved earlier prototype (`20261013_menu_engineering.sql`); its store-scoped tables and APIs are retained for existing data, while new entries use the shared catalog.

The catalog is scoped to each store and supports creating, viewing, editing, and deleting raw materials, bases, add-ons, menu items, and variants. Raw materials require a material ID, name, total purchase price, purchase quantity, and UOM; supplier is optional. Bases and add-ons require a name, at least one raw material, and a yield in porsi. Menu items and variants require a name, category, positive suggested selling price, and at least one raw material, base, or add-on; variants also require a main menu item and have their own complete recipe. Categories suggest existing KasirPintar labels without cleaning them. An optional, store-unique POS item code links a menu recipe to ingested transaction items for future usage calculations.

- Raw-material unit cost = purchase price / purchase quantity; compatible mass (kg/g) and volume (l/ml) units convert automatically. Pieces cannot convert to weight or volume. Prepared ingredients use porsi.
- Base/add-on batch production cost = ingredient subtotal × 1.05; price per portion = batch cost / yield.
- Menu production cost = sum of ingredient costs, including any prepared ingredient's allowance. Direct raw materials do not receive an additional allowance. Cost percentage = production cost / suggested price × 100. Margin = suggested price − production cost; margin percentage = margin / suggested price × 100.

Costs are calculated from current material prices and yields when the catalog loads; changing either updates dependent recipe costs. No historical cost snapshot is implied. Recipe saves replace item details and ingredients in one database transaction. Referenced ingredients and main menus cannot be deleted; remove their recipe/variant references first. Item types are fixed after creation. API handlers enforce admin access, and the tables and write functions are inaccessible to Supabase anonymous/authenticated clients.

`lib/menu-engineering/model.ts` includes `theoreticalRawUsage`, which expands menu recipes into raw-material quantities using each material's purchase UOM. The 5% production cost allowance does not add physical usage. Actual usage, stock opname, receiving, and delta COGS reporting are future work.

## Local development

### Local Supabase with a production data snapshot (Windows)

Install Docker Desktop with its WSL 2 backend, complete any required Windows restart, and open Docker Desktop until its Linux engine is running. The project includes the Supabase CLI as a dev dependency. Use Node.js 22 or newer for the app and local helper scripts.

Add `SUPABASE_PRODUCTION_DB_URL` to the root `.env` using **Supabase Dashboard → Connect → Session pooler** (port 5432). Substitute the actual database password and URL-encode special characters. The existing Supabase API secret is a different credential. Keep the URI in `.env`; the helper does not print credentials or place the password in command arguments.

```powershell
npm run local:check
npm run local:source
npm run local:start
npm run local:clone
npm run dev
```

`local:clone` exports the production `public` schema and all its data in a consistent PostgreSQL archive using a read-only connection. It saves an archive, readable schema, and row-count manifest under the ignored `supabase/backups/` directory, backs up existing local data, and restores into the checked `spark-kaspin-local` Docker container. The restore and menu-engineering migration run in one local transaction. The helper compares every imported table's row count with the archive before generating `.env.local` with the local API URL and service-role key. Root `.env` production values remain intact. Restart an existing Next.js dev server after switching databases.

Local Studio is **http://127.0.0.1:54323**, the API is **http://127.0.0.1:54321**, and PostgreSQL is **127.0.0.1:54322** (database/user/password: `postgres`). Published ports are bound to loopback through a dedicated Docker network. The app uses its existing custom login; production `app_users` and password hashes are included. Supabase-managed Auth/Storage schemas, Storage files, Edge Functions, and cloud project settings are outside this app-data clone.

Production snapshots include private integration credentials and user password hashes. Keep `supabase/backups/` and `.env.local` out of source control. The helper starts database/API/Studio services; it does not start the AWS ingestion workers or Telegram bot.

Use `npm run local:status` to show local URLs, `npm run local:progress` to inspect downloaded images and container startup, `npm run local:stop` to stop services while retaining data, and `npm run local:start` to resume. `npm run local:migrate` reapplies the idempotent catalog and recipe migrations locally. Running `local:clone` again refreshes local data from production and replaces local edits after backing them up.

### Items: global purchased-stock catalog

Open `/items` using the **Items** navigation link. Access to the page and every read/write API is restricted to the existing `admin` (manager) and `super_admin` (owner) roles. Employee/staff roles are not allowed. Do not assign employee accounts the `admin` role.

Edit the name directly in the item heading, with compact **Cancel / Save** controls. The left panel places labels beside controls for ID, a disabled Category placeholder, mandatory **Main Unit**, and calculated **Cost**; explanations appear only in question-mark tooltips. Numeric entry uses plain decimal text without spinner controls. Cost is read-only and calculated from the first purchasing reference: total price divided by quantity and its conversion to Main Unit. A missing/invalid first row leaves Cost unavailable and prevents saving through the editor. Actual purchasing/AVCO is not connected. IDs can be supplied on creation or generated automatically, and remain fixed thereafter.

The right-hand **Units & conversions** table shows only secondary units, with **Unit name / Conversion** columns, e.g. `Lusin | 12 sachet`. The mandatory main unit remains stored with factor 1 but is not repeated as a visible row. No global unit catalogue or nested conversions are used; known standard labels are checked for physical consistency. Existing implicit standard units are materialized during upgrade. Recipes, receiving and theoretical recipe expansion resolve these definitions. Existing recipe unit labels remain readable and now have stable unit IDs. Receiving retains its quantity, unit and conversion snapshots.

**Purchasing** contains typical buying references (supplier/place as free text, item-defined unit, quantity and total price), not actual purchases or receiving events. Only the first row determines interim Cost; subsequent rows are context. Neither references nor Cost edits post stock movements. Existing stored costs are preserved until an Item is saved, when the API and atomic database function both derive Cost from the first submitted reference. Older API callers without references retain their explicit Cost for compatibility. **Notes** is a separate free-text field. The compact list has four columns: **Name / ID, Cost, Purchase, Last updated**. Clicking any part of a row opens the editor; rows also support keyboard entry. Purchase displays the first reference as `Rp100.000 per 7 lusin at Tokopedia`, keeping the total price and quantity as entered. Monetary displays use at most two decimal places while calculations retain full precision. Filter by active/archived status, Main Unit or supplier (matching any reference), and sort by name, Cost or last updated. Clicking Catalogue > Items returns from the editor to the list.

Items and Products share the same conversion presentation: select either `1 pack = 500 g` or `1 g = 0.002 pack`. Switching presentation retains the authoritative direct factor, including for locked units. **Add new unit** appears below unit rows; the main unit is not repeated. The Item Category control is a visual placeholder only and does not save category data yet.

The editor's three-dot menu offers Duplicate, Archive/Restore and Delete. Duplication creates fresh item/unit IDs and copies configuration, Notes and purchasing references only. Archived items are hidden from new catalogue/receiving/recipe choices but remain available for historical calculations. Use **Include archived** to restore them. Unused units/items can be deleted; used definitions must be archived. A main unit becomes permanently locked after a recipe, count/form, receipt or count mapping references the item. Used unit names/factors are locked even if their recipe is later removed. Archiving a unit preserves its historical factor. Legacy purchase columns/default receipt-unit pointers remain as compatibility data; purchasing references point at the same item-owned units table.

`public.items` and `public.units` remain global, without `store_id`, with atomic saves, item-owned foreign keys, stale-save checks, RLS and server-service-role-only access. This changes purchased Items only; the proposed Products/Menu catalogue restructuring is still separate future work.

For local setup, run `npm.cmd run local:migrate` and restart the dashboard if needed. The ordered upgrades include `20261203_item_units.sql`, `20261203_item_purchasing.sql`, and finally `20261207_item_reference_cost.sql` after the Product/Menu migrations. The last migration changes costing on future saves without rewriting existing records. Apply the ordered migrations before deploying this version elsewhere. The local helper never applies migrations to production. Quantity-only stock forms remain operational forms; this upgrade does not implement the proposed stock reconciliation/valuation engine or automatically convert free-text counting questions into reconciled inventory.

Automatic CLI migration replay and seeding are disabled in `supabase/config.toml`: the older SQL files are manual upgrades for an existing schema, with duplicate date versions and no empty-database baseline. Use the helpers above for this workflow. They never link or push to the production project. To return Next.js to the production configuration, remove the two generated Supabase overrides from `.env.local` and restart the dev server.

### Live production transactions in the local dashboard

With Docker Desktop and local Supabase running, fetch the full production transaction history once:

```powershell
npm.cmd run local:sync
```

To keep transactions updated, run this in a separate terminal alongside `npm.cmd run dev`:

```powershell
npm.cmd run local:sync -- --watch
```

Watch mode refreshes every 30 seconds; use `--watch --interval 60` to change the interval (minimum 10 seconds). Press **Ctrl+C** to stop. The dashboard's normal refresh picks up the mirrored data. Postman can remain closed.

This uses the `SUPABASE_PRODUCTION_DB_URL` in root `.env` through a read-only PostgreSQL connection and writes only to the verified local Docker database. Each export is a consistent source snapshot, and each local update commits in one transaction. The first cycle backfills all sales; later cycles fetch new transactions and re-read today/yesterday in each store's timezone to capture receipt edits and refunds. Every 15 minutes, a full reconciliation also captures older edits and source deletions. Transaction lines are replaced for each affected receipt, including removed lines.

Snapshots are written to a temporary file inside the verified local database container and copied in bulk to the ignored backup directory. This avoids slow row-by-row Docker Desktop stdout transfers on Windows; the source query remains read-only and the local apply remains atomic.

Production is authoritative for the local `pos_transactions` and `pos_transaction_items` tables. Existing local recipes, POS credentials, users, branch settings, and other sync history are retained; missing source branches are added without changing the local default branch. Mirror audit summaries retain production's actual successful-sync timestamp. No POS requests or token refreshes are performed locally, so the production worker remains the sole POS ingestion path. Do not run `local:clone` while watch mode is running; cloning replaces the local database, whereas `local:sync` refreshes sales only.

The latest private snapshot and sync summary are saved under ignored `supabase/backups/live-transactions/`. Only one mirror can run at a time. A failed export or local transaction leaves the last successfully mirrored data available; watch mode retries on the next interval.

Copy values from [`.env.example`](.env.example) into `.env`, then run:

```bash
pnpm install
pnpm dev
```

Without Supabase variables, the dashboard intentionally renders the supplied sample-data preview.

Deployment uses `pnpm@10.17.1` and requires Node.js 22 or newer, as declared in `package.json`. Keep `pnpm-lock.yaml` committed and synchronized whenever dependencies change. If you installed or updated dependencies with npm, run `pnpm import` to synchronize from `package-lock.json`, then verify with `pnpm install --frozen-lockfile` before pushing. Deployment checks the lockfile strictly and stops before the build if it is out of date.

## Environment variables

| Variable | Used by | Purpose |
| --- | --- | --- |
| `BASE_URL` | AWS worker | POS origin without a trailing slash |
| `TOKEN` | AWS worker | Migration fallback for the default store's initial access token |
| `REFRESH_TOKEN` | AWS worker | Migration fallback for the default store's initial refresh token |
| `REFRESH_TIME` | AWS and dashboard | AWS polling or frontend refresh interval; configure separately per service |
| `POS_UTC_OFFSET` | AWS worker | Legacy default-store fallback; settings now store each branch offset |
| `POS_TIME_ZONE` | AWS worker | Legacy default-store fallback; settings now store each branch timezone |
| `SUPABASE_URL` | AWS and Vercel | Supabase project URL |
| `SUPABASE_SECRET_KEY` | AWS and Vercel server | Private `sb_secret_…` server key |
| `TELEGRAM_BOT_TOKEN` | POS Lambda | BotFather token |
| `TELEGRAM_WEBHOOK_SECRET` | POS Lambda | Validates Telegram’s webhook header |
| `TELEGRAM_ALLOWED_CHAT_ID` | POS Lambda | Optional legacy chat ID until the dashboard access list is first saved |
| `SETTINGS_ADMIN_USERNAME` | Vercel | Username protecting `/settings` and `/api/stores` |
| `SETTINGS_ADMIN_PASSWORD` | Vercel | Long unique password for the bootstrap super-admin |
| `AUTH_SESSION_SECRET` | Vercel | Signs 12-hour HTTP-only dashboard sessions |

## Cost and timing note

A continuously scheduled 58-second, 128 MB Lambda uses approximately 313,000 GB-seconds in a 30-day month before overhead. That is below AWS Lambda’s standard 400,000 GB-second monthly free allowance if your account is eligible and the allowance is not used elsewhere. Data transfer, logs, Supabase usage, or other AWS resources can still produce charges. Create an AWS Budget alert before leaving the worker enabled.

Three seconds is aggressive for a transaction-report endpoint. Confirm the POS provider permits that request frequency. A store never starts a second request before its previous cycle finishes. Adding stores increases POS and Supabase traffic, although the scheduled Lambda duration remains capped at 58 seconds.

`sync_runs` keeps one row per active store per scheduled Lambda invocation rather than one row per three-second cycle. Successful summaries older than 7 days and failed summaries older than 30 days are removed by the worker's hourly retention pass.

## Validation

```bash
pnpm test
pnpm lint
pnpm build
pnpm aws:validate  # requires AWS SAM CLI
pnpm aws:build     # requires AWS SAM CLI
```

The source `api.json`, `.env`, `.aws-sam`, and `samconfig.toml` are excluded from source control because they can contain operational data or secrets.

Items can use an optional unique ID (up to 80 letters, numbers, dots, hyphens, or underscores); blank IDs are generated. IDs remain fixed after creation. Optional Supplier notes are free text (up to 1,000 characters), editable in the same form and shown in the catalog.

### Recipe-only Products (current catalogue)

Open **Catalogue > Products** at /products. Products are everything made or assembled, including preparations, bases and finished dishes. /bases redirects here. The compact editor matches Items: editable name heading, optional fixed ID, optional shared flat Category (with inline creation), required Main Unit, Track Stock and Notes. Identity fields have labels beside their controls. Yield and all costing live inside Recipe. One current recipe belongs to the Product; at least one of up to 200 ingredient lines is required. Ingredients can be Items or other Products. The picker excludes self/ancestors and the database rejects direct and indirect cycles, including graph mutations serialized across concurrent saves.

The canonical tables for this layer are catalog_products (identity, category, yield, tracking, allowance and notes), catalog_product_units (direct factors), and catalog_product_ingredients (Item or child Product with an owning unit ID). They are global across stores. Raw materials continue using items/units. Stable composite foreign keys prevent cross-owner units. The mandatory Main Unit remains stored with factor 1 but is hidden from the conversions table. Secondary conversions can be entered in either direction, e.g. `1 porsi = 200 g`; storage always uses a direct factor to Main Unit (`g = 0.005 porsi`). Recipe yield can use any of the Product's units: `2400 g` displays `Equivalent to 12 porsi` without a second independently editable portion count.

Costs use current Item Cost and recursively calculated child production cost. Recipe shows Ingredient Cost, optional Miscellaneous Cost, Total Production Cost and Cost per Main Unit. The allowance defaults off, with 5% as the initial editable percentage (0–100). It is monetary only: ingredient quantities and theoretical raw usage never increase because of it. Child Product costs include their own allowance; enabling another allowance on the parent applies it to that parent's ingredient subtotal. Total production cost divided by yield in Main Units gives unit cost, which flows through to Menu pricing/margin calculations. Product costs are not manually editable, and selling prices stay in Menu.

Manager/owner access, RLS/service-role-only database access, stale-save checks, archive/restore, duplicate with fresh IDs, protected deletion, and permanent main-unit/used-factor locks are enforced. Archived ingredients remain calculable in existing recipes but cannot be added to a new recipe. The compact list shows Name / ID, Yield, Cost, Track stock and Last updated; click a row to edit. Track stock is eligibility/configuration only: this phase does not post production, inventory balances or count adjustments. Linking new Products into the stock-form editor is still a later inventory step.

Recipe rows can be reordered using the six-dot handle (mouse/touch drag or up/down arrow keys with the handle focused); saved ingredient positions retain this order. **Add new ingredient** sits below the rows. Each valid line shows its own cost immediately, independent of incomplete lines, name, yield or allowance; aggregate/final costs wait for the relevant inputs. Selected ingredient names are bold. Saving shows a spinner and status message, and invalid fields are highlighted and focused. Duplicate Product IDs are highlighted with the existing Product's name. Product and Menu monetary displays use at most two decimal places without rounding intermediate calculations.

Apply 20261204_recipe_products.sql after the Items/unit/purchasing migrations, then 20261204_menu.sql and 20261205_product_recipe_costing.sql; npm.cmd run local:migrate includes them in order. The final migration adds category and optional allowance fields and updates the atomic save function; existing Products retain their costs because the allowance defaults off. These migrations preserve existing data. The user-authorized local sample cleanup separately removed three old test products and their old recipes/mappings. One legacy base/recipe remains solely because existing count lines and a form reference it; those audit records were preserved. Legacy bases/products/recipes tables and their server modules remain compatibility sources for old stock snapshots and the old COGS panel. They are not the new Products catalogue.

Menu is implemented in the next section. The old COGS panel still uses legacy POS mappings; wiring the new Menu mappings into consumption reporting is a separate next step. No production database or POS catalogue writes/deployments are made.

### Menu: sales catalogue

Open **Catalogue > Menu** at /menu. Every Menu entry links to exactly one recipe-only Product and a positive quantity in one of that Product's own units per unit sold. Compound dishes/bundles are composed in Products first. Menu owns store/channel prices, optional flat category, notes, and menu/variant/add-on classification. Variants reference a main Menu entry and independently select their Product, consumed quantity and price; they do not contain their own recipe. Categories can be created inline by name, reusing the existing case-insensitive shared category catalogue.

In **Pricing & Channel**, select a store and channel before entering a price. Each saved Menu must have at least one active listing. In-store pricing shows current recipe cost and cost percentage. Edit Margin, Margin %, Pre-tax Price or Taxed Price to calculate the remaining values. Margin uses pre-tax revenue. Settings controls whether restaurant tax applies at each branch and at what rate. For untaxed stores, only Selling Price is shown alongside the margin fields.

Each online listing inherits the final price from the same store's in-store listing unless an override is entered. An active online listing needs either that in-store price or its own override. Zero is a valid explicit price. External codes are unique per store/channel. Saving pricing records before and after values and the signed-in manager in Price History, including online inherited price changes. Entries with recorded pricing history are archived when retired.

The migration preserves the previously effective prices for existing store listings. Restaurant tax starts disabled until configured. Check whether existing prices are stored as customer prices before enabling tax for a branch. Current recipe costs still reflect changes to nested products and raw materials. Transaction amounts continue to come from receipts.

Canonical tables are menu_entries and menu_offerings. Composite foreign keys enforce Product-owned units; linking a Product permanently locks its main unit and used conversion. Server-side validation rejects stale Menu/Product revisions, variants without valid main Menu entries, duplicate codes/listings, newly selected archived Products/units, and availability in inactive stores. Existing archived references remain readable/editable for continuity. All writes are atomic and database/client access is restricted to the service role behind manager/owner APIs.

Apply 20261207_menu_channel_pricing.sql after the existing Menu and store migrations. The ordered local migration command includes it. This phase records store/channel pricing and POS mapping configuration only. It does not call delivery/POS APIs, create production/stock movements, or switch the old COGS panel to the new Menu engine. Packaging profiles, option/modifier groups and historical recipe versions remain later work.

### Stock opname

Open **Inventory → Stock opname** (`/stock-opname`) to manage forms and view recent submissions for the selected store. Managers/owners can create, rename, edit, delete, and independently activate/deactivate multiple forms. New forms start inactive. **Edit** opens `/stock-opname/forms/[id]`: manage section names/instructions/order and question labels, quantity or Ya/Tidak answers, units, optional Item/Base references, notes, required flags, and order. Save changes explicitly; Employee preview never submits a count. Forms and catalogue references are shared across stores.

Employees use `/staff/stock-opname` from the login page without an account. They first choose an active form from a dropdown, then select the store and counter and complete its questions. The original 40-question form is migrated once as the active **Daily stock opname** form; repeat migrations do not recreate deleted questions or overwrite edits. Numeric quantities accept zero and fractions; optional blanks remain unavailable, never zero or Tidak. The date/time is generated by PostgreSQL in the selected store's timezone. One atomic submission saves its form identity, complete question/section snapshot, answers, and retry ID. The public page has no dashboard navigation, history or prices.

Form edits, renames and deletion never rewrite historical labels, units, links or answers. Delete hides the form while retaining history. Catalogue references are optional; selecting them does not itself define an inventory conversion or COGS rule. Counts do not post stock movements. An employee page already open keeps its loaded questions; the server rejects changed/deactivated forms before a new save. **Muat ulang formulir** retains answers only for questions with unchanged IDs, labels, types, units and references. Retries of an already-saved request remain idempotent even after the form changes or is deleted. New or structurally altered forms are excluded from the existing fixed-form COGS report until the inventory calculation is redesigned; unchanged original-form counts remain compatible.

Run `npm.cmd run local:migrate` to install all local migrations, including `20261104_stock_opname_forms.sql`. Apply that migration after the existing migrations in a hosted deployment before deploying this app version. Form definitions use `stock_opname_forms`, `stock_opname_form_sections`, and `stock_opname_form_fields`; submission data remains in `stock_opnames` and `stock_opname_lines`. All database access remains service-role only. `tests/stock-opname-database.sql` and `tests/stock-opname-forms-database.sql` provide rollback-only local integration checks.

### Receiving

Open **Receiving** (`/receiving`) from the dashboard, Stock Opname, or catalog navigation. It uses the current dashboard manager/owner login and the same employee-name list as Stock Opname. Select the store and receiver, then add 1–100 active Items with positive quantities. Item search accepts names or IDs. Duplicate items should be combined into one row; fractional quantities are allowed. Receiving offers the active units configured on each Item. Existing default receiving-unit pointers are preserved when active; new items default to their main unit. There are no prices, purchase orders, invoices, or supplier fields.

One save atomically writes `receivings` and `receiving_lines`, with server-recorded receipt time and signed-in submitter. Entry time is treated as receipt time; backdated receiving is deferred. A repeated request with the same submission ID and items returns the saved receipt instead of duplicating it. Recent receipts for the selected store appear in expandable history. History refresh errors do not invalidate a successful save.

The database verifies that every item exists, checks that it has not changed since the form loaded, and snapshots its name, purchase unit definition, selected receiving unit and conversion. The received amount is retained in the chosen unit, alongside its calculated base quantity. Unknown packs and incompatible dimensions are rejected by the database. Later catalog edits cannot rewrite historical receiving quantities or units. Referenced items/units cannot be deleted. A stale form must be reloaded and quantities/units checked before submitting. The operational catalog projection and receiving history contain no monetary fields.

Receiving does not overwrite stock opname or update an inventory balance. Its saved quantities feed the separate dashboard consumption engine. Run `npm.cmd run local:migrate` to install `20261022_receiving.sql` locally after Stock Opname. Tables and submission functions remain restricted to the server service role. `tests/receiving-database.sql` contains rollback-only checks.

Product yields and receiving unit selection are installed locally by `20261024_product_yields_receiving_units.sql` via `npm.cmd run local:migrate`. Existing receipts are backfilled using their original saved purchase units; their quantities remain unchanged. Inventory balances remain deferred. Public employee entry is available through the standalone forms described below. The dashboard groups navigation into Catalogue and Inventory; count-unit definitions live in its Consumption variance panel.

### Quantity consumption / delta COGS

The dashboard's **Consumption variance** panel compares the 22 inventory materials from the fixed stock-opname form. It contains no monetary values. Prep stock and Ya/Tidak restock answers remain operational only.

Apply `20261024_cogs_quantity_engine.sql` after the other catalog migrations. `npm.cmd run local:migrate` includes it and only changes the checked local Supabase container. For a hosted deployment, apply the migration to that environment separately. The migration adds store-specific POS-to-product links, count-unit definitions and an optional physical `counted_at` timestamp; it does not change POS ingestion, rewrite counts or populate guessed mappings. New configuration tables and APIs are manager/owner only, with database access limited to the server service role.

To enable results for a store:

1. Complete the Products/Bases recipes and batch yields. Purchased resale products can use a one-item recipe. Variants have their own complete recipes; separately sold add-ons have their own POS links.
2. Expand **Set up POS links & count units → POS → Products**. Link each observed Kasirpintar `item_code` to its catalogue product. Confirm the product output quantity represented by **one** POS unit. For example, one POS serving may mean 1 porsi or 250 g; batch yield is handled separately. A shared product can have different POS codes in each store. No automatic fuzzy name matching or writes back to Kasirpintar occur.
3. Under **Count units → Raw materials**, define each inventory count line and the amount in one Pack/Tray/Karung/etc. For example, enter the measured grams per beef pack; do not assume the purchase unit and stock-count pack have the same size. Each raw material can occupy only one inventory line per store. These definitions are independent of purchase prices.
4. Submit two physical stock counts. Current forms automatically use submission time as the count cutoff, so staff should submit promptly after counting. Old date-only counts retain a missing time and cannot establish an interval. Counts with identical times are ambiguous and rejected by the report.
5. Enter all deliveries promptly in Receiving and ensure sales for every covered date have synced through the closing count. An interval crossing midnight requires a full sync of the previous date after that date has ended; the existing scheduled worker normally polls today's date. Receiving currently uses entry time as receipt time; backdated receiving is not supported.

The calculation uses **opening time < event time ≤ closing time**, scoped to one store. Actual quantity = opening count + saved receiving base quantities − closing count. Theoretical quantity = net POS quantities (sold minus returned) × mapped output quantities × raw-material recipe amounts per output unit. Product and base batch yields and compatible units are applied; the 5% monetary base-cost allowance is never applied to physical quantities. Receiving uses its saved base-unit conversion, preserving amounts after catalog edits. Changed incompatible units, missing links, invalid returns, incomplete sale details or insufficient sync coverage produce unavailable values rather than fabricated zeroes. Any unresolved positive sale withholds all theoretical totals and differences, since its ingredients are unknown. Negative actual usage is shown as a stock-gain warning with no difference.

`cogs_sales_coverage` retains one watermark per store/business date because successful `sync_runs` audits are pruned after seven days. A trigger captures successful syncs (including local mirror audit inserts) and backfills existing audit evidence during migration. Coverage uses the run's **start time**, conservatively proving that at least one successful fetch began after the required cutoff; completion time alone is not enough. Watermarks survive audit cleanup and do not regress when an older mirror summary is replayed. This does not prove that the POS itself has finished posting late edits/returns; re-sync affected dates when those occur.

Live/Daily/Monthly calendar filters select possible closing counts. The panel shows **one selected closing count and its preceding timed count**, with exact bounds; it is not a summed daily/monthly consumption report. The preceding count may fall before the calendar filter. Actual usage changes only when a new count closes an interval. The panel refreshes once per minute and supports manual refresh. The MVP uses current recipes and count definitions for past intervals; recipe or conversion edits recalculate past results. Intervals longer than 93 days require a closer physical count.

Delta = actual − theoretical. A positive delta is not proof of waste or loss: ingredients moved into unsold prepared bases are included in raw-material disappearance while prep balances are excluded by design. Refunds also reduce theoretical usage without proving that physical ingredients returned to stock. Neither factor is adjusted automatically.

Run `npm.cmd test` for engine, API and loader checks. `tests/cogs-database.sql` provides rollback-only local checks for mapping constraints, access grants and physical-count timestamp retries.

### Employee Stock Opname and Receiving

The login page has **Untuk tim toko → Stock opname / Receiving** links. The standalone pages are `/staff/stock-opname` and `/staff/receiving`. They require no dashboard account or catalogue access. Employees select the branch and receiver on each Receiving form. Employee names use the existing fixed list and act as a claimed identity. Anyone who has a form link can submit it.

Public access is limited to GET/HEAD on those two page paths, GET/HEAD on `/api/staff/stock-opname/forms` for active definitions, and POST on `/api/staff/stock-opname` and `/api/staff/receiving`. Inactive/deleted definitions, form CRUD, catalogue/history APIs and COGS remain protected. Public submission endpoints validate form revisions and answers or receiving item revisions, reject cross-origin browser submissions and oversized payloads, and return a submission ID and retry status. Receiving also returns a short ledger reference. The Receiving form saves line totals, two JPEG photos, optional Catatan, and optional Ongkir. Managers can review saved photos and purchase amounts in Receiving history. Cost per Main Unit uses the saved unit conversion and item line total. Ongkir is recorded separately.

### Receiving backlog

Use the Nota pembelian photo to draft item lines for Palu's frequent suppliers, starting with printed receipts. Match item names and units to the catalogue, flag uncertain matches for staff review, and compare suggested line totals with the receipt before saving. Test whether reviewing the draft is faster than manual entry before expanding to handwritten notes.

Stock Opname displays the selected active form's questions and a thin fixed progress line while scrolling. Required flags and section hints are configurable in the editor. Both forms use **Selesai** at the end, without a floating footer. Number badges use a soft green background, and both Ya/Tidak choices use the same green selected state. Receiving supports multiple items and their active item-owned units, without monetary fields.

The current forms use automatic server submission time. `20261024_employee_forms.sql` adds `submit_stock_opname_now`, which records equal `counted_at` and `submitted_at` values and derives the count date in the store timezone. Retrying the same submission preserves its original date/time, including after midnight; conflicting retries are rejected. Previously saved timestamps are unchanged, and the older explicit-time API remains compatible. Employees should submit promptly after counting because the COGS engine now treats submission as the physical count cutoff. Receiving already records server receipt time automatically.

Run `npm.cmd run local:migrate` to install locally. Before publishing the employee links on a hosted deployment, apply `20261024_employee_forms.sql` there after the existing migrations and deploy this app version. Localhost links are for this computer; employees need the hosted website URL to use the forms on their own phones. `tests/employee-forms-database.sql` checks automatic timestamps, retries and private database grants in a rollback-only transaction.

## Staffing attendance

Open **Staffing** in the dashboard sidebar to reach Overview, Staff Management, Scheduling, Activities, and Pengaturan. On a local Supabase database that already has the app's stores and users, run `npm run local:staffing` for a first installation. Use **Pengaturan → Organisasi** to set up regions and assign stores before adding staff. A first installation starts with an empty staffing roster; it does not import live attendance or payroll records.

The first staffing slice adds region-scoped manager access, staff/shift setup, and
group check-in/out with private Telegram onboarding. See [the staffing runbook](docs/staffing.md)
for scope, staging migrations, the separate bot stack, and production activation checks.

### Staffing production rollout

Existing database changes were applied manually through Supabase SQL Editor.
Follow [the Staffing rollout runbook](docs/staffing-production-rollout.md) and inspect the actual schema before applying pending SQL.
`pnpm db:staffing:check` checks Staffing source ordering only;
`pnpm db:staffing:plan --preflight /path/preflight.json` checks a manual first-install plan against a read-only catalog export, without accessing a database.
Historical POS files are not part of this rollout. Their duplicate `20260927` prefix matters for a future CLI baseline, not the manual Staffing install.

### Staffing Telegram transport

The selected deployment serves `/api/telegram/staffing` on the existing Next.js dashboard.
The existing `spark-kaspin-pos-poller` in `us-east-2` handles bounded notification retries; no extra Lambda or schedule is created.
See [activation, deployment preparation and rollback](docs/staffing-dashboard-webhook.md).
`pnpm aws:build:staffing` builds only the existing `worker.handler` ZIP. The generic two-function SAM template above describes an alternative, not the current manual Lambda deployment.

### Staffing self-service update

Store timezone (WIB/WITA/WIT), editable regions, private Telegram leave/cash-advance applications, and staff-first shift exchange use the incremental [self-service rollout guide](docs/staffing-self-service-rollout.md). For a production database with the first seven Staffing migrations already installed, apply only `20261109180000_staffing_self_service.sql`, then its read-only postflight check.

### Review application corrections

Pending leave dates/units and cash-advance amounts can be corrected by an authorized manager, with original values, audit history, and private staff notifications. Apply the incremental `20261109200000_staffing_request_amendment.sql` migration and follow [the request review guide](docs/staffing-request-review.md).

### Payroll documents and delegated attendance

Leave evidence appears inline, attendance review notes are optional, and payroll supports draft/final PDF preview, download, and recipient-verified personal Telegram delivery. Group attendance can be reported for another scheduled staff member using their stable code while preserving both identities. Follow [the PDF/attendance rollout and finalization guide](docs/staffing-payroll-documents-attendance.md).
