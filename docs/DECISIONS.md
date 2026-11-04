# RaidGuild Commerce Decisions

Status: draft for review, November 4, 2026.

## Established direction

- Independent Portal module with a separate repository and Railway service.
- API and agent clients are first-class; browser screens use the same domain operations.
- Public guest shopping plus signed Portal identity handoff for member workflows.
- Shopify hosts live checkout; no standalone Stripe integration in the initial release.
- Physical and digital products first. Services, recurring billing and automated creator payouts later.
- Provider design tools and manual template handoff for initial submissions.
- Louchi brand package and Storybook; no custom embedded design editor.
- Placeholder products and simulated transactions before live integration.

## Proposed defaults

- Name and module slug: raidguild-commerce / commerce.
- Next.js with TypeScript, PostgreSQL and explicit domain services; package versions pinned during implementation.
- REST OpenAPI 3.1 contract as canonical client surface; MCP tools are a thin adapter to that contract.
- Small worker backed by durable PostgreSQL jobs/outbox before adding another queue service.
- Separate module-local grants for manager, finance and owner; Portal membership alone cannot publish or refund.
- Private GitHub repository while the operating and integration details are being developed.

## Decisions to confirm before implementation or live use

1. Public domain and exact Portal module slug/audience/issuer for preview and production.
2. Which Portal credential or role makes a user eligible to submit, including treatment of contributors who are not DAO members.
3. Who receives the first commerce manager and owner grants; do not infer these from a Portal role.
4. Guest digital delivery through verified email claims, including email provider and retention policy.
5. Rights to ship the exact Grinder Refined webfonts. Otherwise use the packaged fallback.
6. Whether agent clients need MCP in the first milestone or after the REST contract is proven.
7. Shopify API permissions and protected-customer-data availability for the chosen plan/app; verify on the actual shop.
8. Publication approval policy, price-change thresholds, and whether self-approval is permitted. Proposed: no self-approval.
9. Odyssy/RaidGuild fee, reimbursement, reserve, refund and settlement terms. Reporting only until agreed; no automated payouts.
10. Fulfillment routing, shipping markets, returns, tax handling, and digital-license refund rules before live checkout.

## Current account and placeholder state

A Printful account is connected to RaidGuild Store. The black Port Authority K500 polo with a small Flamingo pink crossed-swords mark is an unpublished test template, not approved final artwork. Sample ordering is deferred. Payment verification, fulfillment billing and operating agreement remain launch gates; their completion must be checked directly before enabling live commerce.

## 2026-11-04 implementation update

For the expected small catalog and one Railway service, the deployment uses SQLite on a persistent volume. This supersedes the PostgreSQL proposal above and in SPEC.md. Shopify remains the source of catalog prices and availability; the commerce database stores portal workflow state. The hosted slice is a read-only catalog preview with checkout, demo personas, writes and worker disabled.
