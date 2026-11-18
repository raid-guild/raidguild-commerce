# RaidGuild Commerce: content handoff

Updated November 10, 2026 · Working proof of concept

## Start here

RaidGuild Commerce is an independent Portal module for physical merchandise and digital goods. Odyssy operates the Shopify store; RaidGuild manages its creator relationships. The goal is a complete buying and publishing experience that we can test before deciding it is an MVP.

The hosted storefront is functional, with **Shopify test checkout**. A successful test order is not a live payment or proof that a supplier manufactured and shipped an item. Product designs, commercial terms, and launch copy are still provisional.

- [Hosted storefront](https://raidguild-commerce-production.up.railway.app/)
- [Launch through Portal](https://portal.raidguild.org/modules/commerce) for Portal identity and member access
- [Creator Studio](https://raidguild-commerce-production.up.railway.app/studio)
- [Developer and API documentation](https://raidguild-commerce-production.up.railway.app/developers)
- [Cohort context and work](https://portal.raidguild.org/cohorts/index-experiment-open-source-agent-tooling)
- [Source repository](https://github.com/raid-guild/raidguild-commerce) — private; collaborators need repository access

This Markdown file is the durable content handoff. Update it through GitHub edits or a pull request as the POC evolves. Portal's cohort context links point here; they are an entry point rather than a second copy to maintain.

## What is there

### Shopping

Buyers can browse, search, filter physical versus digital products, sort, inspect multiple product images, and choose variants. Shopify supplies the catalog and hosted checkout. Guests can browse and use the physical test checkout; Portal login enables membership pricing and personal digital access.

Physical pricing supports a 2.5% discount for authenticated Portal users and up to 25% for eligible RaidGuild members. Discounts do not stack and are capped by the configured cost floor. If current cost evidence is missing, the product remains available at retail for testing; the discount is withheld. Shipping is charged separately to the buyer.

The digital Field Guide has a suggested $5 price and a minimum of $0. A free claim requires Portal login. Paid digital delivery, receipt email, and access links have been exercised, although expired-link recovery and the complete refund lifecycle still merit deliberate regression testing.

| Example product | Retail price | Fulfillment |
| --- | --- | --- |
| Black polo with small pink logo | $35 | Printful |
| Hoodie with large back and small front logos | $70 | Printful |
| Repeated-logo onesie | $219 | Contrado |
| Printed Field Guide | $25 | Lulu Direct |
| Field Guide PDF | $5 suggested; $0 minimum | Digital delivery |
| Pink-logo pint glass | $30 | Printful |
| Rainbow Lounge Frog, 3D print | $20 + $6 US shipping | Manually fulfilled by Dekan |

These are test examples, not a finalized collection. The frog demonstrates owner manufacturing and shipping; it does not yet establish a general member-to-member marketplace. Its $5 declared item cost permits the existing discount rules. Confirm dimensions, materials, care, commercial design rights, and lead times with the product owner before writing definitive product claims. The pint glass is hand-wash only; repeated artwork covers its printable area, not necessarily every surface.

### Creators and review

The Studio includes instructions for **Printful, Contrado, and Lulu Direct**. Creators use the provider's own design workspace, then submit a saved project reference, preview, proposed variants and pricing, costs, shipping information, and rights/compensation details. A provider link alone may not transfer the design into the store's account.

A member can save a private draft. Submitting requires the member's acknowledgment of the active agreement version. A manager reviews an immutable submission, requests changes or approves it, and manually creates the Shopify draft. The app verifies the product and variant binding before recording publication. Approval is not automatic supplier ordering.

The current POC acknowledgment is nonbinding. The draft commercial model is a 90% creator/team and 10% RaidGuild split of attributable contractual net proceeds after documented costs and Odyssy's fee, not a split of gross sales. No creator payout is automated. Human agreement acceptance and manager review remain human actions, including when an agent prepares the draft.

### Books and administration

The [finance screen](https://raidguild-commerce-production.up.railway.app/finance) requires a linked Portal identity and a Commerce finance grant. It records sales, buyer shipping, taxes, refunds, costs, fee evidence, reconciliation exceptions, and settlement statements. CSV exports cover the underlying records as well as exceptions. Test transactions are excluded from real settlements.

Odyssy settles with RaidGuild; RaidGuild handles creator allocations and payments. The proposed Odyssy administration fee is 3% of monthly net product sales after discounts and refunds, before expenses, with no minimum. Treat this as proposed agreement language, not a claim that executed terms are in place. Supplier invoices and payment-processing fees need evidence before actual-cost reconciliation is complete.

### Optional collectible

The optional NFT receipt feature accepts an Ethereum address without adding a wallet connection or signature to buying. It uses product artwork, with a framed image and on-chain SVG fallback. Sepolia is the test network; public mint completion still needs an explicit end-to-end check. Minting is asynchronous and must not block checkout.

Approved buyer-facing wording:

> **Optional NFT collectible**  
> Receive a collectible featuring your purchased product's artwork. It does not grant product access, ownership rights, or refund rights. Holding this NFT definitely does not guarantee eligibility for, or factor into, any future airdrop.

Public metadata uses an opaque receipt reference rather than customer details or an order number. Refunds do not require burning the collectible.

### API and agents

The app exposes OpenAPI 3.1, a developer page, agent discovery files, and a [discoverable skill](https://raidguild-commerce-production.up.railway.app/skills/raidguild-commerce/SKILL.md). A designer's agent can read the workflow and public catalog. Private actions require appropriately scoped credentials and an eligible linked identity. This is an HTTP API and skills interface; we have not deployed an MCP or A2A server.

## What remains to prove

The next useful work is completing and documenting real workflows, not adding more example products indefinitely:

1. Have a designer follow the Studio instructions and submit a design, then have a manager review and publish it.
2. Verify shipping rates and destination coverage separately for Printful, Contrado, Lulu, and manual fulfillment. A successful single-product test checkout does not validate mixed-provider carts.
3. Verify supplier handoff, tracking, actual invoice costs, refunds, and reconciliation. Supplier production is held/manual during testing; physical delivery is deliberately a late validation step.
4. Exercise digital access recovery, membership pricing, and an optional Sepolia mint from a fresh buyer session.
5. Resolve final product content, executed agreements, payment onboarding, and launch readiness before calling this an MVP.

Services, a member-only exchange with dispute mediation, and other marketplace ideas are future possibilities, not promised release scope. See the [parked Member Exchange note](future-features/member-exchange.md).

## How development works

The working branch is `feat/commerce-demo`, with changes collected in the existing draft pull request. The app uses Next.js/TypeScript and the Louchi brand package. Railway runs one Commerce service with persistent SQLite and a background worker; PostgreSQL is not required for this small catalog. Secrets stay in service configuration, never in handoff notes or screenshots.

For substantial changes, we establish a plan, implement it, obtain an independent review, address findings, and run relevant checks. We commit and push, deploy to Railway, then verify the hosted behavior. A GitHub push alone is not evidence of a successful deployment. Content-only documentation changes need review and link checks, not an app deployment.

The practical POC approach is to use existing supplier design tools and manual publication handoffs first, while exposing the Commerce workflow through APIs. We test the complete buyer journey early. Missing cost evidence limits discounts rather than unnecessarily preventing retail test purchases.

## What the content person can take on

- Write a short storefront introduction and buyer guide, distinguishing test checkout from a live launch.
- Turn the Studio workflow into an illustrated creator guide: workspace access, saved design, submission, review, and publication.
- Replace placeholder product titles and descriptions with owner-approved details, useful photographs, care instructions, and shipping expectations.
- Capture a short demo showing Portal launch, catalog, product details, test checkout, and creator submission. Avoid screenshots containing customer information, tokens, or private finance data.
- Keep a dated list of observed gaps and proposed copy changes in this repository, linking issues or pull requests where appropriate.

Suggested introduction:

> RaidGuild Commerce brings member-created physical goods and digital publications into one storefront. This working prototype connects Portal membership, Shopify checkout, and multiple fulfillment providers, with a creator review workflow and transparent bookkeeping. We are testing complete buying and publishing journeys before an MVP launch.

For deeper implementation detail, see [checkout and bookkeeping](paid-checkout-bookkeeping.md), [product details](product-details.md), and [collectible receipts](nft-receipts.md). The original specification and older decision notes preserve design history; this dated handoff describes the current content-facing status.
