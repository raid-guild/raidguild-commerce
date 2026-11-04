# RaidGuild Commerce

An independent RaidGuild Portal commerce module prototype. It has a Louchi storefront, creator submission and manager review, a PostgreSQL publication worker, guest demo checkout, purchase claims and a digital library. Browser screens and agent clients use the same versioned API.

**Demo only:** checkout never contacts Shopify, Printful or a card processor. Prices, artwork and products are placeholders. Do not publish the demo service as a live store.

## Run locally

Prerequisites: Node 20+, pnpm 10, Docker. This project uses its own PostgreSQL container bound to `127.0.0.1:5439`.

```bash
cp .env.example .env.local
# Replace SESSION_SECRET with a long random value; keep .env.local private.
pnpm install
docker compose up -d db
set -a; source .env.local; set +a
pnpm db:migrate
pnpm db:seed
pnpm dev
```

In another terminal, with the same environment loaded:

```bash
set -a; source .env.local; set +a
pnpm worker
```

Open `http://127.0.0.1:3310`. Choose a demo identity from the account menu. The primary flow is creator submission, manager approval, publication by the worker, guest simulated checkout, proof claim and library access. Each order is kept in PostgreSQL across restarts. The local receipt displays a purchaser-scoped simulated delivery proof because no email service is configured.

## Verify

```bash
pnpm typecheck
pnpm build
pnpm test
PLAYWRIGHT_BROWSERS_PATH=.playwright-browsers pnpm exec playwright install chromium
PLAYWRIGHT_BROWSERS_PATH=.playwright-browsers pnpm test:e2e
```

The Playwright test expects the web and worker processes plus migrated and seeded PostgreSQL. It exercises submission through guest library claim. The Vitest integration tests exercise revision approval, privacy, idempotency, claim replay, refund and Portal launch replay.

## API and agents

OpenAPI 3.1: `/.well-known/openapi.json`. The `/developers` screen links to the contract and sample sequence. Commerce mutations use an `Idempotency-Key`; browser writes require an `Origin` equal to `APP_ORIGIN`. Guest clients first call `GET /api/v1/me` to receive a browser-specific anonymous cookie. Agent requests use a scoped Bearer token. Generate a local demo creator credential with `pnpm tsx scripts/create-agent.ts`; the token is shown once. Keep it private. A creator credential needs `submissions:write:own` to create, edit or read its own offering and `submissions:submit` to submit it; it cannot approve or publish.

The Portal callback is `/portal/callback`. Set `PORTAL_ISSUER`, `PORTAL_AUDIENCE` and `PORTAL_LAUNCH_SECRET` to match a registered `commerce` external module. Launch tokens are strict HS256 and single-use. Portal roles grant creator eligibility for one hour per launch; local manager rights remain separate. Existing creator grants for Portal-linked identities with unknown provenance are ignored until a store owner verifies and marks a legitimate local grant `source='local'`. The demo user switcher is disabled outside `APP_MODE=demo` and `ENABLE_DEMO_PERSONAS=true`, and the API refuses demo mode in a production process.

## Brand package

`vendor/raidguild-brand-system-0.1.0-dev.sha19e4af6.tgz` is a pinned copy from the brand repository's commit-specific artifact. SHA-512 integrity: `GOcYL766Jf9MhbYAkoNeFC/w38rxQwkXeaNXWFNug21RcjhGpG4DVqYm9fwzsZ0pZ6I1652zae6MmMT28IJv3Q==`. It supplies Louchi tokens, ThemeProvider, components and fonts. Product illustrations are local placeholders; no Grinder files are distributed.

## Boundary before live commerce

Shopify/Printful adapters, private file delivery, real email, tax/shipping calculations, production Portal registration, project-specific game account linking, settlements and Railway deployment remain future work. Odyssy's payment verification, operating agreement, policies, shipping and final artwork must be complete before live sales. See [implementation notes](docs/IMPLEMENTATION.md) and [specification](docs/SPEC.md).
