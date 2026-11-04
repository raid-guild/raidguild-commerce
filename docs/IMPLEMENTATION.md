# First implementation milestone

Status: persistent local demo, November 4, 2026.

## Implemented

- Next.js App Router, React, strict TypeScript and isolated PostgreSQL. SQL migrations are checked in; `pg` transactions are used directly. Drizzle was deferred to keep the first slice small. This is an intentional change from the proposed stack in SPEC.md.
- Louchi ThemeProvider, tokens, packaged components, responsive storefront, day/night toggle, creator studio, manager review, guest receipt and buyer library.
- Public catalog, creator submission and immutable revision history, manager exact-revision approval, PostgreSQL jobs and worker publication, persisted demo carts/orders/entitlements, single-use claim proof, line refund revocation and audit records.
- Signed Portal callback with issuer/audience/module/subject/algorithm/expiry checks, unique replay key and hashed revocable local sessions. Existing identity cannot be silently switched by a Portal launch.
- Portal creator eligibility expires one hour after launch. Existing creator assignments linked to Portal identities without recorded provenance are preserved but ignored until an owner verifies the grant and marks `role_assignments.source='local'`. New explicit local grants use `source='local'`.
- Scoped named agent credentials and a versioned JSON API used by the UI. OpenAPI is served at `/.well-known/openapi.json`.
- Three demo products: black polo, comic concept and digital game access. They are synthetic and never sent to a provider.

## Operational boundaries

The worker and web server use one dedicated PostgreSQL database. `docker-compose.yml` exposes its demo credentials on localhost only. The mock checkout has no payment provider integration. It recalculates item prices from published revisions and writes a paid event only when the demo confirmation command is called.

Guest digital proof is stored as a hash in `claims`. A local outbox record contains the unencrypted demo proof to emulate an email message. The demo receipt exposes it only to the cart/order owner. In a live integration, a transactional email adapter must deliver proof and the receipt endpoint must be disabled; rate limits and retention policy are required.

Guest API mutations require an anonymous cookie issued by `GET /api/v1/me`. This keeps idempotency records and cart tokens isolated between anonymous browsers. Guest claim recovery is available only in demo mode.

The sample's uploaded artwork is not represented here as final licensed product art. The catalog illustrations are placeholders. Live product publication, fulfillment, shipping, taxes and settlement remain disabled.

## Known gaps for the next phase

- No Shopify or Printful calls or protected customer data access. Provider variants, stock and shipping are not yet modeled deeply enough for live purchase.
- No email sender, private digital asset store, real download URLs or game account linking. The library currently shows capability facts only.
- No MCP transport. Agent clients use documented REST with scoped Bearer credentials. A game entitlement check endpoint exists but needs project binding before external use.
- The current API supports a demo cart but does not yet model multiple fulfillment groups, tax or shipping estimates.
- Demo receipt outbox tokens must not be used in production. Production mode fails closed for the mock route group.
- No Railway service or Portal module has been created. Portal signing configuration is intentionally blank in `.env.example`.

## Validation

Run `pnpm typecheck`, `pnpm build`, `pnpm test` and `pnpm test:e2e` with Postgres/web/worker running. The integration tests and browser test cover the first central flow and critical authorization boundaries. Expand coverage for concurrent claim redemption and worker retry behavior before live adapters.
