# Product interest campaigns and preorders

Status: Potential future feature. Not scheduled or approved for implementation.

Captured: November 5, 2026.

## Purpose

Allow a RaidGuild creator to publish a reviewed product concept and measure whether enough people would buy it before committing to development or production. Start with nonbinding interest; evaluate paid preorders separately.

Example submitted by a member: [Dice Glass pitch](https://raw.githack.com/dnellis74/rebirth/dice-glass-pitch/dice-glass/index.html). This is a reference concept, not an approved product or verified specification.

## Proposed first phase

A creator submits a pitch, images, proposed price, desired demand threshold, campaign deadline, and estimated timeline. A manager can approve the concept for public display without approving it for sale or publishing a Shopify product.

Visitors can follow the idea or state “I would buy at this price.” Initially, require Portal login for these signals, with guest participation via verified email as a possible later extension. Record optional quantity and feedback, allow withdrawal, and count unique people separately from requested units.

Every signal must clearly state: “No payment taken; this is not an order.” Following a campaign must not imply consent to general marketing.

Show the creator and managers aggregate interest and price-specific intent. Reaching a threshold triggers a review, not an automatic charge, production commitment, or product launch. A material price or scope change should require renewed interest confirmation.

Suggested lifecycle:

Concept draft → manager review → public interest campaign → feasibility review → launch invitation or campaign closure.

Interested users receive an invitation to purchase only after the creator and manager decide to proceed. Interest signals create no financial ledger entries.

## Possible later phase: paid preorders

Treat paid preorders as a distinct approval and checkout capability. Do not assume the existing checkout supports deposits, deferred payment, or all-or-nothing funding.

Before opening a paid campaign, agree on:

- Deliverables, feasibility evidence, price, shipping charges, and delivery window.
- Minimum paid orders or funding target, campaign deadline, and behavior if the target is missed.
- Cancellation, delay, refund, and unrecovered processing-fee responsibilities.
- When funds may be forwarded to RaidGuild, any development milestones, and refund reserves.
- How Odyssy's administration fee applies and is reversed when appropriate.

Odyssy remains responsible to customers as seller. RaidGuild's obligations to the creator and Odyssy need corresponding agreement terms before development funds are released. Ordinary payment balances must not be described as escrow.

Track unfulfilled paid orders, refund exposure, development advances, and settlement eligibility separately. Confirm accounting treatment before implementation; do not automatically treat preorder cash as earned profit or available creator distributions.

## API and permissions

Expose the same capabilities through authenticated APIs and the UI: submit and review a concept, record or withdraw interest, read permitted campaign results, and later create preorder checkout or process billing events.

Enforce ownership and manager permissions server-side. Keep participant identities and contact details private except for explicitly authorized access. Agent clients must follow the same identity, consent, and payment rules as human-facing clients.

## Questions for later evaluation

- Which signals best predict demand: follows, price-specific intent, or nonbinding reservations?
- Should public pages show counts, quantities, or only progress toward a target?
- How long should campaigns remain open, and when should old signals expire?
- What creator evidence is required before moving from interest to sales?
- Can Shopify's preorder purchase options support our headless storefront and checkout, and do we need an app or a custom integration?
- How should member discounts and cost floors interact with a campaign price?
- How do existing creator acceptance and manager review workflows apply to concept publication versus sale approval?

## References for implementation review

- [Shopify preorder setup and restrictions](https://help.shopify.com/en/manual/products/purchase-options/pre-orders/setup). Shopify documents an app-based preorder workflow and support for custom storefront sales channels; validate compatibility and current terms before implementation.
- [FTC merchandise order guidance](https://www.ftc.gov/business-guidance/resources/business-guide-ftcs-mail-internet-or-telephone-order-merchandise-rule). Physical merchandise shipment promises require a reasonable basis, with delay-consent and refund obligations when promises cannot be met.
