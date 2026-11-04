# RaidGuild Commerce Module Specification

Status: Draft v0.2 for review. Date: November 4, 2026.
Repository: https://github.com/raid-guild/raidguild-commerce (private).
Project directory: /home/dekanjbrown/Projects/raidguild/raidguild-commerce.
Working module slug and audience: commerce.
Railway target: DarkFactory, cc5cc412-f183-4fcc-a88d-5141dc8b8fa7.

## 1. Purpose and first milestone

Build an independent RaidGuild commerce application that launches from RaidGuild Portal, serves guests directly, and exposes the same capabilities to websites, games, and authorized agents through a documented API.

The first milestone is a functional prototype with durable placeholder data: member submits, manager reviews, manager publishes to demo catalog, guest or member completes simulated checkout, and the purchase appears in the library or order history. Establish the domain model, authorization, API and Louchi design system before connecting live payment and manufacturing services.

The November 3 high-level commerce spec remains the baseline. This revision adds a proposed guest digital-purchase claim flow: buying does not require RaidGuild membership. Guests can purchase first and prove purchase access before linking a Portal or game identity.

## 2. Boundaries and operating model

Odyssy LLC operates the Shopify store and payment account. RaidGuild creators propose products; designated commerce managers approve products and publication. The written Odyssy-RaidGuild agreement determines fees, cost recovery, reserves and settlement treatment.

| System | Owns |
|---|---|
| RaidGuild Portal | Identity, profiles, membership context and module discovery |
| Commerce module | Submissions, approvals, attribution, catalog presentation, purchase association, entitlements and settlement evidence |
| Shopify | Live selling variants, hosted checkout, payments, orders, refunds and commercial order record |
| Fulfillment providers | Production specifications, manufacturing and shipment tracking |
| Game or project backend | Enforcement of purchased capabilities in its application |

Commerce never writes directly to the Portal database. Commerce purchases do not confer Guild membership or participation benefits. Physical merchandise, books/comics, downloads, software licenses and one-time game access belong to the initial model. Services, recurring billing, embedded design editors, automated creator payouts and real-money randomized products are deferred. The first live provider slice is merchandise plus one digital offering; books are modeled before printer automation.

## 3. Verified references and current status

Evidence paths below are relative to /home/dekanjbrown/Projects/raidguild:

- rg-portal/docs/external-module-integration-guide.md
- rg-portal/src/app/(frontend)/api/modules/[slug]/launch/route.ts
- rg-portal/src/collections/Modules.ts
- portal-participation-module/src/lib/portal/launch-token.ts
- portal-participation-module/src/lib/portal/session.ts
- portal-participation-module/src/app/portal/callback/route.ts
- portal-participation-module/docs/entitlement-service-api.md
- action-items-module/src/lib/auth/actor.ts
- action-items-module/src/lib/auth/launch-token.ts
- brand/brand/docs/package-contract.md
- brand/brand/docs/storybook.md
- brand/brand/src/brand/typography.ts
- brand/brand/packages/brand-system/src/fonts.css

Portal reference revision: 5f19117ad555774f6f5201bed054f86f4550e55b. Brand reference revision: 0a6520ec21ac18e32885ce2d20228954d2ac7f24, branch fix/grinder-refined-fonts. These are inspected local revisions, not claims about deployed production revisions.

Implemented reference capabilities: signed Portal launch; participation-module replay prevention, persistent revocable sessions and local app-admin assignment; action-items agent bearer authentication; installable brand package. All commerce APIs, guest claims, scoped credentials and workflows below are proposed. Older Portal planning documents lag implementation; the integration guide and route implementation take precedence. Fireside is a presentation/deployment reference, not an authentication implementation.

Railway inspection confirms DarkFactory already contains Portal-CMS, Portal-Cohort-Preview and other services. This specification does not create or modify those services. Printful is connected to RaidGuild Store. The black polo with pink logo is an unpublished placeholder; sample ordering is deferred. Seller verification, financial configuration and the agreement remain live-launch checks.

## 4. Architecture

Proposed stack: standalone Next.js, React, strict TypeScript, PostgreSQL, Drizzle, schema validation and pnpm. Select maintained compatible package versions during implementation. Start with one repository and two process entry points: web/API and worker. Use durable PostgreSQL jobs and an outbox before introducing another queue service.

```mermaid
flowchart LR
  Portal[RaidGuild Portal] -->|Signed launch| Web[Commerce web app]
  Guest[Guest buyer] --> Web
  Agent[Authorized agent] --> API[Versioned API]
  Game[Project server] --> API
  Web --> Domain[Application services and authorization]
  API --> Domain
  Domain --> DB[(Commerce PostgreSQL)]
  Domain --> Assets[(Private assets)]
  DB --> Worker[Outbox and reconciliation worker]
  Worker --> Shopify[Shopify adapter]
  Shopify --> Checkout[Hosted checkout]
  Shopify --> Providers[Shopify provider integrations]
  Shopify -->|Verified events| Inbox[Webhook inbox]
  Inbox --> DB
```

UI, REST and MCP share the same application services. Business operations cannot exist only as browser clicks. Separate domain, application, auth, adapters, database, API and UI layers; keep OpenAPI, agent skills, Storybook stories, fixtures, tests and architecture decisions in the repo.

Commerce owns its database and sessions. Sharing a Railway project is not shared database access. Provider adapters separate fulfillment from product type and creator attribution.

## 5. Portal integration and authentication

Register an external module after staging callback verification. Proposed configuration follows the existing Portal fields:

```yaml
slug: commerce
moduleKind: external
authMode: signed_launch
externalCallbackURL: https://<commerce-host>/portal/callback
launchSecretEnvKey: COMMERCE_MODULE_LAUNCH_SECRET
launchAudience: commerce
launchTokenTTLSeconds: 120
visibility: authenticated
enabled: true
includeRolesInLaunch: true
includeProfileInLaunch: true
includeEmailInLaunch: false
includeWalletsInLaunch: false
includeCredentialsInLaunch: false
```

Public shopping uses the commerce origin directly. The Portal module card launches member workspace access. Portal GET /api/modules/commerce/launch checks login, visibility and launch roles, then redirects to the commerce callback with a short-lived HS256 JWT. This is a signed handoff, not OAuth or shared cookies.

Commerce verifies signature, allowed algorithm, exact issuer/audience, typ=portal_module_launch, moduleSlug, expiration, issued-at bounds, jti, userID and consistent sub. Optional profile, email, role and credential claims remain optional. The launch scope profile:read is not a commerce write permission.

Adopt the participation module hardening: atomically consume a unique (issuer,jti), upsert identity by (issuer,portalUserID), and create a module-local session. Persist only a hash of a random opaque session token. Cookies are HttpOnly, Secure and SameSite=Lax, with expiry and revocation. Callback responses use no-store and no-referrer; immediately redirect to a clean URL and exclude token-bearing paths from logs and analytics.

Portal roles are launch-time evidence. Creator eligibility must be explicitly configured; authenticated is not synonymous with member. Missing evidence denies member-only actions. Local grants control manager, finance and owner roles; a Portal administrator cannot automatically publish or access finance. Privileged actions require fresh identity context; proposed freshness is one hour with Portal relaunch when stale. Local session maximum age and revocation policy must be set before pilot.

The existing launch does not provide OAuth state/PKCE, refresh or single logout. Show the launched identity and require explicit confirmation for account switching or guest-cart/purchase linking. A state-bound launch enhancement is a separate Portal change, not an assumed current capability. Return paths must be allowlisted and same-origin.

## 6. Guests and purchase linking

Guests browse, build carts and purchase without joining RaidGuild. A guest cart uses a high-entropy bearer handle scoped to that cart. Do not expose sequential IDs or other shoppers' carts. Browser writes enforce origin/CSRF checks; service credentials are separate.

For physical purchases, Shopify sends order confirmation; commerce provides authorized order access. For digital purchases, send a short-lived single-use claim link to the payment-confirmed recipient email. Store claim-token hashes, rate-limit requests and return non-enumerating responses. Use a confirmation POST to redeem so email-link scanners do not consume claims on GET. A restricted guest session can access that purchase only.

A claim proves possession of the purchase email, not RaidGuild membership. Linking a purchase requires both a valid Portal commerce session and fresh purchase proof. Never merge solely on an email string or name, and never accept a browser-supplied Portal user ID as ownership authority. Concurrent claim attempts must have one winner.

Game activation requires an authenticated game-account link or a single-use redeemable capability scoped to the project. Account transfer is an explicit audited support workflow. Guest recovery resends proof to the purchase email without revealing whether an order exists.

## 7. Roles and screen map

| Actor | Capability |
|---|---|
| Guest | Public catalog, cart, checkout and verified purchase recovery |
| Buyer | Own library, orders, downloads and linked project access |
| Creator | Own submissions, attribution and review responses |
| Manager | Review exact revisions, approve, publish and archive |
| Finance | Reconciliation, statements and reasoned adjustments |
| Owner | Role assignments, integration and operational configuration |
| Agent or service | Explicit scopes and resource boundaries |

Routes and primary content:

- / and /products: featured collections; filters for creator, project and product type; loading/empty/error states.
- /products/[slug]: editorial product story, mockups, variants, creator attribution, price, delivery and returns; clear physical/digital indicators.
- /creators/[handle]: published creator offerings only.
- /cart: quantities and delivery groups; shipping/tax estimates labeled provisional; checkout handoff.
- /checkout/return: pending/confirmed/failed state; redirect alone cannot grant access.
- /orders/[id], /claim, /library: authorized tracking, verification, downloads, licenses and project entitlements.
- /studio: owned drafts, submitted offerings, feedback and next actions.
- /studio/submissions/new: type-specific wizard for details, delivery, variants, costs, rights and preview.
- /studio/submissions/[id]: editing, revision history, reviewer comments and resubmission.
- /manage/review and /manage/submissions/[id]: review queue, revision differences, cost evidence, rights confirmation and decisions.
- /manage/catalog: publication jobs, provider mappings, drift and fulfillment exceptions.
- /manage/finance: sales, costs, refunds, reserve evidence and draft statements.
- /manage/settings: local grants and adapter status.
- /developers: API docs, examples, scopes and agent usage.
- /portal/callback and /portal/auth-error: handoff and understandable recovery.

The submission wizard gathers type, creator/project, title/description, artwork/preview, provider reference, variants, proposed retail price, cost evidence, delivery expectations and rights confirmation. Digital submissions also specify file/license/entitlement delivery. Provider tools remain external; submitting a reference does not automatically grant the app provider access.

## 8. Louchi interface contract

Consume @raidguild/brand-system from a pinned immutable commit-specific tarball with recorded integrity. Use explicit Louchi reign selection, package components, semantic tokens and ThemeProvider. Never require a paid brand API or mutable development alias at runtime. Storybook is the executable design reference.

Use spacious product storytelling, semantic surfaces and the Louchi pink accent #EE3C78. Keep studio and manager tasks compact and readable using shared forms, cards, tables, badges, dialogs and wizard components. Preserve day/night modes, keyboard focus, accessible errors and reduced-motion behavior. Existing brand accessibility exceptions do not become acceptable commerce exceptions.

The guide uses commercial Grinder Refined; the package supplies Afacad Flux fallback, Ubuntu and Ubuntu Mono. Start with packaged fonts unless licensed downstream Grinder files are confirmed. Do not copy licensed guide-only font files silently.

Commerce Storybook stories must cover product cards, variant selectors, cart delivery groups, submission steps, revision comparison, entitlements and loading/empty/error/permission states. Test mobile and desktop, day/night, keyboard, contrast and reduced motion. Placeholder products must be visibly labeled in demo environments.

## 9. Data model and lifecycle

Core records:

- User, ExternalIdentity, Session, RoleAssignment and AgentCredential.
- Creator and ProjectReference with display snapshots for durable historical attribution.
- Offering, immutable OfferingRevision and Variant.
- Submission, ReviewDecision and Publication.
- ProviderBinding and Asset, including content hash, visibility and scan/review status.
- Cart, CheckoutIntent, Order, OrderLine and Fulfillment.
- PurchaseClaim, Entitlement and LicenseAssignment.
- WebhookReceipt, Job, OutboxEvent and AuditEvent.
- LedgerEntry and SettlementStatement.

Use opaque IDs, integer money in minor units plus currency, UTC timestamps, optimistic revision checks and soft archival where purchases refer to history. Each order line snapshots the purchased revision, price, tax and attribution. Each physical line has one responsible fulfillment route.

```text
draft -> submitted -> changes_requested -> submitted
submitted -> approved -> publishing -> published -> archived
publishing -> failed -> retry the same approved revision
```

Approval references an immutable revision hash. Changes to price, rights, artwork, deliverable, provider or variants require new review. Published revisions stay stable until replacement succeeds. Proposed policy: creators cannot approve their own submissions, and automated clients cannot approve or publish live products.

Payment, publication, shipment and entitlement states are independent. A refund is not a shipping status; approval is not successful publication. Ledger entries preserve original evidence and record compensating adjustments instead of rewriting history. Settlement statements are reports, not payout instructions or tax conclusions.

## 10. API and agent contract

Publish OpenAPI 3.1 at /.well-known/openapi.json plus stable schemas, examples, pagination, error codes and scope requirements. All domain capabilities are available through the API; MCP is a thin facade over the same operations. No agent can bypass ownership, revision or approval checks.

| Endpoint | Purpose |
|---|---|
| GET /api/v1/catalog/products | Public searchable catalog |
| GET /api/v1/catalog/products/{id} | Product and available variants |
| POST /api/v1/carts | Guest or member cart |
| PATCH /api/v1/carts/{id} | Cart lines and quantities |
| POST /api/v1/checkouts | Server-bound checkout intent |
| GET /api/v1/orders/{id} | Authorized order state |
| POST /api/v1/purchase-claims/request | Non-enumerating recovery |
| POST /api/v1/purchase-claims/redeem | Consume claim proof |
| GET /api/v1/me/library | Own purchases |
| POST /api/v1/downloads/{id}/authorize | Expiring download URL |
| POST /api/v1/submissions | Create creator draft |
| PATCH /api/v1/submissions/{id} | Version-checked edit |
| POST /api/v1/submissions/{id}/submit | Request review |
| POST /api/v1/submissions/{id}/reviews | Human decision |
| POST /api/v1/publications/preview | Describe approved publication |
| POST /api/v1/publications | Execute approved revision |
| GET /api/v1/operations/{id} | Async job outcome |
| POST /api/v1/entitlements/check | Project-scoped server check |
| GET /api/v1/settlements | Finance reporting |
| POST /api/v1/webhooks/shopify | Verified provider ingestion |

Agent credentials are named, hashed, revocable, expiring and scoped to assigned resources. Suggested scopes: catalog:read, submissions:write:own, submissions:submit, reviews:read, publication:preview, entitlements:read:project and finance:read. Distinguish the service actor from the human or organization delegating it. Never place API keys in browser bundles or prompts intended for public distribution.

Initial MCP tools: search_products, get_product, create_submission, update_submission, validate_submission, submit_for_review, preview_publication, get_operation and check_entitlement. Cart and checkout tools may prepare a hosted checkout link; they cannot complete payment. Provider publication requires a human approval record on the exact revision, regardless of caller.

Consequential commands accept Idempotency-Key. Identical replay returns the original outcome; conflicting reuse returns 409. Mutations carry expectedRevision; stale writes return 409. Async publication returns 202 plus operation ID. Validation errors use structured field paths and stable codes; denied resources do not leak private existence.

```json
{
  "offeringType": "physical",
  "creatorId": "creator_demo",
  "expectedRevision": 3,
  "provider": {"kind": "printful", "templateRef": "demo-polo"},
  "proposedPrice": {"amountMinor": 3500, "currency": "USD"},
  "mode": "demo"
}
```

This is an illustrative submission command, not an approved retail price. Tool discovery and a repo-owned commerce agent skill should explain permissions, review requirements, error handling and retry behavior. Buyer PII is returned only to authorized resource-scoped callers; games receive entitlement facts rather than full orders.

Audit events record actor, delegation, action, resource, revision, reason, request ID and outcome. Exclude secrets, card details, raw auth tokens and unnecessary customer addresses. Token lifecycle, privileged approvals, claim redemption and provider effects are auditable.

## 11. Shopify and fulfillment boundaries

Use MockCommerceAdapter for the prototype and ShopifyCommerceAdapter for live integration. Isolate modes, credentials and data. A production process must fail closed if demo persona switching or mock payment routes are enabled.

Before live use, prove actual shop/API permissions, protected customer-data availability, cart-to-order association, revision publication, variant mapping, paid/refund events, digital delivery and shipping behavior. Do not assume plan access from the prior conversational estimate.

Create CheckoutIntent server-side with cart, session/guest association, expected variants and a correlation reference. Carry only an opaque reference through checkout; do not expose Portal identity or sensitive tokens. On verified paid events, resolve the original intent and validate the authoritative order and line mappings. Client-editable metadata alone never proves ownership. Refresh price and availability before checkout; Shopify determines the final commercial total.

Shopify becomes commercial truth after publication. Detect out-of-band edits and surface drift for review. Publication is a durable job; failure must not expose a partially mapped product as buyable. Retry with idempotent bindings and reconciliation.

For Printful-connected merchandise, the Shopify-Printful integration creates production orders. Commerce must not independently submit another Printful order. A saved provider template does not guarantee a Shopify product mapping. Initial provider-reference handoff can remain manual. Member fulfillment and future book printers use explicit bindings with the same review contract.

Webhook handlers verify HMAC over raw payloads, validate expected shop, persist receipt, deduplicate and enqueue processing. Workers tolerate out-of-order events and reconcile authoritative order state. Redirect success is never payment proof. Missed events and failed jobs are visible to managers.

Digital assets use private object storage and short-lived authorized links. Entitlements are project-scoped, keyed by stable capabilities and checked server-side by games. Refund/dispute policy determines suspension/revocation; downloaded files cannot be recalled. Licenses are assigned atomically to prevent duplicate issuance. Unsupported subscription renewal behavior remains disabled.

Official Shopify references verified November 4, 2026:

- https://shopify.dev/docs/storefronts/headless/overview
- https://shopify.dev/docs/storefronts/headless/building-with-the-storefront-api/cart/manage
- https://shopify.dev/docs/apps/build/webhooks

## 12. Placeholder milestone and acceptance criteria

Seed three demo products: the black/pink polo, a comic/book and a digital download or game-access product. Use synthetic images or authorized brand artwork and invented customer fixtures. Prices and cost estimates are illustrative and cannot silently become live defaults. Never seed onboarding identity, tax or bank information.

1. A public guest browses and completes a simulated purchase without Portal login.
2. A verified demo claim retrieves only the purchased digital item; replay and cross-purchase access fail.
3. Real signed Portal launch works in staging; expired, replayed, malformed, wrong-audience and wrong-issuer tokens fail.
4. A creator cannot read another creator's private draft or self-approve through forged requests.
5. Manager approval covers an exact revision; subsequent material edits invalidate publication approval.
6. Duplicate publication jobs and payment events do not duplicate products, shipments, licenses or entitlements.
7. An agent creates and submits an offering using documented APIs, but cannot publish live or modify unrelated creator records.
8. Refund simulation changes only affected entitlement lines, with an auditable reason.
9. Domain state, claims and jobs survive process restart.
10. Louchi UI passes mobile/desktop, keyboard, day/night and reduced-motion checks.
11. Demo purchase and fulfillment operations make no real provider calls and cannot charge a card.
12. API consumers receive operation state and useful errors without needing Shopify admin or browser automation.

Tests: domain transitions, authorization matrix, OpenAPI/schema conformance, signed-launch replay, guest isolation, idempotency conflicts, webhook deduplication/out-of-order updates, provider drift and Playwright end-to-end flows. Demo role selectors are fixtures, never authorization.

## 13. Delivery and Railway deployment

Phase A: finalize specification, route/screen map, OpenAPI skeleton, identity model, Storybook scenarios and decisions. This repository begins in Phase A; it does not contain a running app yet.

Phase B: implement persistent demo, public catalog, creator/reviewer workflow, mock checkout, guest proof, library, audit and scoped API clients. Use real staging Portal handoff when configured; local synthetic identities stay isolated.

Phase C: pilot separate web, worker and PostgreSQL services in DarkFactory, with a staging environment and signed-launch module registration. Do not reuse Portal-CMS credentials or its database.

Phase D: connect Shopify test integration; verify one physical and one digital scenario, identity association, refund and reconciliation. Fulfillment remains held until deliberately enabled.

Phase E: launch only after real artwork, approved pricing, shipping/returns/tax policies, written seller agreement, payment-provider acceptance and fulfillment readiness.

Use separate staging/production secrets and databases, migration predeploy, health/readiness endpoints, TLS, backups and rollback-compatible migrations. Bind web and worker to the same release revision. Use private object storage for digital deliverables; container filesystems are ephemeral. Record actual service IDs only after creation.

Proposed environment categories: app origin and mode; database; Portal issuer/audience/secret; module session settings; Shopify shop/API version/token/webhook secret; object storage; transactional email; worker concurrency. Secret values are never committed. Optional provider credentials stay absent until the corresponding adapter is enabled.

Observe webhook backlog, publication failures, paid/unpaid drift, entitlement errors, claim abuse and worker health. Include request IDs and job IDs while redacting tokens and customer data. Public health endpoints must not disclose configuration secrets.

## 14. Decisions and next review

Established: independent module, guest access, Portal handoff, API/AI-first operations, Louchi Storybook, physical/digital scope, provider design tools and placeholder-first development. Repository is private; no deployment or live integration is performed by this document.

Confirm public hostname; Portal slug/audience/issuer per environment; creator eligibility claim; initial owner/manager grants; licensed Grinder availability; transactional email provider; MCP timing; product-specific refunds; and the fee/reserve/settlement policy. These are tracked in DECISIONS.md and do not block isolated demo UI and domain work.

The next review should settle screen composition and the API operation model before implementation. Avoid making a polished storefront with an unrelated admin API: the same validated commands must drive member UI, manager UI and agent clients.
