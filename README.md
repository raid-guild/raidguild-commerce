# RaidGuild Commerce

An independent RaidGuild Portal commerce module. The Louchi storefront and public API can preview the Shopify catalog; a local demo also exercises creator submissions, manager approval, mock publication, guest purchases and digital entitlements. Shopify remains the source of product price and availability when `CATALOG_PROVIDER=shopify`.

The hosted preview shows Shopify catalog products and, when configured, lets Portal users claim a free Field Guide PDF. It cannot place paid orders, charge cards, publish products or run the demo worker. Some products remain proof-of-concept designs awaiting supplier and shipping validation.

An optional preview POC adds a Field Guide PDF with a $5 suggested contribution and a Portal-authenticated $0 claim. It also computes 2.5% Portal and up-to-25% Guild member quotes from verified variant costs. Paid checkout is still disabled. See [pricing and PDF setup](docs/IMPLEMENTATION.md#pricing-and-field-guide-pdf-poc).

## Run locally

Requires Node 22 and pnpm 10. SQLite is stored at `SQLITE_PATH` (default `./data/commerce.sqlite`) and needs no database container.

```bash
cp .env.example .env.local
pnpm install
set -a; source .env.local; set +a
pnpm db:migrate
pnpm db:seed
pnpm dev
```

For the local demo publication worker, start another terminal with the same environment and run `pnpm worker`. Open `http://127.0.0.1:3310`. Demo checkout and delivery are simulated and never contact Shopify, Printful or a processor.

The public catalog supports `q`, `type=physical|digital`, and `sort=title|price_asc|price_desc`, for example `/api/v1/catalog/products?q=comic&type=physical`. The storefront exposes the same search, type and sort choices. These filters are applied to the small catalog returned by the selected provider; they do not need a separate search service.

## Verify

```bash
pnpm typecheck
pnpm build
pnpm test
PLAYWRIGHT_BROWSERS_PATH=.playwright-browsers pnpm exec playwright install chromium
PLAYWRIGHT_BROWSERS_PATH=.playwright-browsers pnpm test:e2e
```

The browser test requires the local web and worker processes with a migrated and seeded SQLite database. Unit and integration tests use a separate `data/commerce-test.sqlite` and recreate it for each run.

## Railway preview

The single `raidguild-commerce` service in DarkFactory uses a volume mounted at `/data` and `SQLITE_PATH=/data/commerce.sqlite`. Railway supplies `RAILWAY_VOLUME_MOUNT_PATH`; startup refuses a database path outside that mount. The container runs versioned SQLite migrations **after** the volume mounts and before starting Next.js. The health endpoint checks that the schema exists. Back up the volume; daily Railway backups are enabled for this deployment. A volume-backed service runs one replica and has a brief restart during deployment.

Set `APP_MODE=preview`, `CATALOG_PROVIDER=shopify`, `ENABLE_DEMO_PERSONAS=false`, `SHOPIFY_STORE_DOMAIN`, `SHOPIFY_API_VERSION=2026-10`, and `SHOPIFY_STOREFRONT_PRIVATE_TOKEN`. The adapter currently supports API version `2026-10` and rejects a different configured version. The private token is server only. Headless Storefront permissions are limited to product listings. If Shopify is unavailable or the token is missing, the catalog returns an error rather than showing local demo products. `APP_ORIGIN` should match the public Railway URL. No worker runs in hosted preview.

## API and Portal handoff

OpenAPI 3.1: `/.well-known/openapi.json`. The `/developers` page links to it. Finance CSV downloads are available at `/api/v1/finance/{events,costs,exceptions,policies,statements}.csv`, with access and column behavior documented in [paid checkout bookkeeping](docs/paid-checkout-bookkeeping.md). In the local demo, mutations use `Idempotency-Key`; browser writes require `Origin=APP_ORIGIN`, and agents use scoped Bearer credentials. The Portal callback validates signed, single-use HS256 launches and keeps local manager grants separate. Portal configuration is blank in the example environment. Production preview denies every API mutation and the Portal callback before any database side effect.

The brand package is pinned in `vendor/raidguild-brand-system-0.1.0-dev.sha19e4af6.tgz`; product illustrations are placeholders. See [implementation notes](docs/IMPLEMENTATION.md), [decisions](docs/DECISIONS.md), and the original [specification](docs/SPEC.md). The original specification's PostgreSQL proposal has been superseded by the SQLite decision for this small single-service launch.
