# RaidGuild Commerce

**Current overview:** [Content handoff and POC status — November 10, 2026](docs/content-handoff.md).

An independent RaidGuild Portal commerce module. The Louchi storefront and public API can preview the Shopify catalog; a local demo also exercises creator submissions, manager approval, mock publication, guest purchases and digital entitlements. Shopify remains the source of product price and availability when `CATALOG_PROVIDER=shopify`.

Storefront branding and featured product selection are described in [storefront presets](docs/storefront-presets.md). `STORE_PRESET=raidguild` remains the default; `STORE_PRESET=neutral` starts without Guild merchandise and requires an explicit product allowlist. Managers can edit up to three featured products at `/manage/storefront` after migration 010.

For presentation-only branding, set `STORE_THEME_FILE` to a validated version-1 JSON theme; see the [custom theme guide](docs/custom-theme.md) and the bundled neutral example. This does not change the preset's commerce or identity rules.

### Creator submissions in the hosted preview

`ENABLE_CREATOR_SUBMISSIONS=true` enables the separate production creator workflow after migration 006. It uses signed Portal launches, local Commerce manager grants, and an active versioned agreement. A member can save a private physical product draft before agreeing to terms. Submitting it for review requires a fresh Portal member session and the member's own recorded acceptance of the exact active agreement hash. Creator agents may prepare drafts and submit only for the linked, freshly eligible owner with `submissions:write:own` and `submissions:submit`; they cannot accept terms or act as managers. All mutations require `Idempotency-Key` and browser Origin validation.

The Studio at `/studio` explains the provider handoff. The current providers are Printful for apparel and merchandise, Contrado for all-over print, and Lulu Direct for books and printed publications. The polo, back-logo hoodie, logo-pattern onesie, and printed Field Guide are examples already in the proof of concept. Members design and save externally in the invited provider workspace, then submit the project reference, design link, at least one artwork preview, variants, price and supplier cost estimates, shipping evidence, rights notes, and structured product compensation schedule and signed evidence. Private drafts may omit a preview, but submission cannot. A personal provider link alone may not transfer to the Odyssy store. Supplier shipping compatibility and production handoff still need verification before live sales. Services and new providers can be added later.

A manager reviews the exact immutable revision and its hash, checks the signed, revision-bound 90/10 product schedule, rights, costs, and shipping evidence, and requests changes or approves it. Managers are granted locally to a Portal identity that has already launched Commerce: `pnpm creator:manager -- --action grant --portal-user-id ID --operator NAME --reason REFERENCE`. The manager creates the Shopify product manually as a draft, registers its Shopify product and complete variant IDs as a candidate, then activates it in Shopify and runs binding verification in `/manage/review`. Verification reads Admin and Storefront product data, confirming exact title and plaintext description, variant prices in USD, shipping requirement, availability, gallery, and variant labels; the manager compares submitted previews with Shopify artwork and attests to presentation before recording publication. A registered candidate is hidden from the Commerce catalog and direct product route until verified. Verified products receive fresh Shopify Admin and Storefront snapshot checks at catalog, detail, quote, and checkout; drift or readback failure hides/blocks them. A manager can quarantine a binding with an audited reason. Unknown Shopify products cannot be blocked by Commerce; keep them as Shopify drafts until candidate registration. Existing verified publication remains visible if a creator starts a new private revision. This workflow does not request `write_products` or place supplier orders.

Agreement versions are immutable. An operator can load reviewed text as a draft, then activate that exact version with an approval reference: `pnpm creator:agreement -- --action activate --version VERSION --title TITLE --file /absolute/terms.txt --operator NAME --approval-ref REFERENCE`. Activating a new version retires the prior version and requires renewed human acceptance before new submissions or approvals. Historical acceptances and reviews remain recorded. Product compensation schedules must be finalized and evidenced before manager approval. The agreement's 90% creator/team and 10% RaidGuild split concerns attributable contractual net proceeds after documented costs and Odyssy's fee; no creator payout or economic allocation is automated by this workflow.

For an agent that prepares a member's own drafts, issue a narrowly scoped credential with `pnpm creator:agent -- --action issue --portal-user-id ID --name UNIQUE_NAME --operator NAME --reason REFERENCE`. The token is displayed once; store it only in the agent's secret store. Revoke by repeating the command with `--action revoke` and the same Portal ID and name. An agent can act only while its owner has a fresh Portal member session, and cannot accept an agreement or review/publish products.

The hosted POC supports Shopify test checkout, digital delivery, Portal-linked creator submissions, and bookkeeping. Test orders do not charge real cards. Supplier production and shipping validation remain separate checks; example products are still provisional.

An optional preview POC adds a Field Guide PDF with a $5 suggested contribution and a Portal-authenticated $0 claim. It also computes 2.5% Portal and up-to-25% Guild member quotes from verified variant costs. Configured Shopify test checkout is enabled; live payment readiness must be verified separately. See [pricing and PDF setup](docs/IMPLEMENTATION.md#pricing-and-field-guide-pdf-poc).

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

The public catalog supports `q`, `category=apparel|drinkware|books-zines|desk-objects|games|apps`, `type=physical|digital`, and `sort=title|price_asc|price_desc`, for example `/api/v1/catalog/products?category=apparel&type=physical`. The storefront exposes the same choices; selected filters combine. These filters are applied to the small catalog returned by the selected provider; they do not need a separate search service. For Shopify products, set the Storefront-readable single-line `commerce.category` metafield to one of the category IDs. If it is absent or invalid, recognized Shopify apparel product types (such as `T-SHIRT`) map to Apparel; older catalog entries retain their existing mappings. Other unmapped products remain in All products.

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

Set `APP_MODE=preview`, `CATALOG_PROVIDER=shopify`, `ENABLE_DEMO_PERSONAS=false`, `SHOPIFY_STORE_DOMAIN`, `SHOPIFY_API_VERSION=2026-10`, and `SHOPIFY_STOREFRONT_PRIVATE_TOKEN`. The adapter currently supports API version `2026-10` and rejects a different configured version. The private token is server only. Headless Storefront permissions are limited to product listings. If Shopify is unavailable or the token is missing, the catalog returns an error rather than showing local demo products. `APP_ORIGIN` should match the canonical public Railway URL. For another storefront hostname, set `COMMERCE_ADDITIONAL_ORIGINS` to a comma-separated list of exact HTTPS origins, such as `https://store.raidguild.org`; browser mutations accept only the canonical origin or these configured aliases. This does not enable cross-origin CORS or share cookies between hostnames. The deployed container also runs the configured background worker; see the checkout and collectible documentation for its enabled jobs.

## API and Portal handoff

OpenAPI 3.1: `/.well-known/openapi.json`. The `/developers` page links to it. Finance CSV downloads are available at `/api/v1/finance/{events,costs,exceptions,policies,statements}.csv`, with access and column behavior documented in [paid checkout bookkeeping](docs/paid-checkout-bookkeeping.md). In the local demo, mutations use `Idempotency-Key`; browser writes require `Origin=APP_ORIGIN`, and agents use scoped Bearer credentials. The Portal callback validates signed, single-use HS256 launches and keeps local manager grants separate. Portal configuration is blank in the example environment. Hosted workflows are enabled individually by configuration and enforce Portal identity, local role grants, and scoped agent permissions as applicable.

The brand package is pinned in `vendor/raidguild-brand-system-0.1.0-dev.sha19e4af6.tgz`; product illustrations are placeholders. See [implementation notes](docs/IMPLEMENTATION.md), [decisions](docs/DECISIONS.md), and the original [specification](docs/SPEC.md). The original specification's PostgreSQL proposal has been superseded by the SQLite decision for this small single-service launch.
