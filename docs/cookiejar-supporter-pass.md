# CookieJar Supporter Pass

This is the implementation handoff for completing purchase claiming and the Portal/profile and CookieJar supporter badges. Commerce guest checkout is deployed; the sections below are the next implementation tasks, not a deferred feature wishlist. Portal participation and public flair remain optional for users.

## Current Commerce flow

- Canonical storefront listing: [CookieJar Supporter Pass](https://raidguild-commerce-production.up.railway.app/products/cookiejar-supporter-pass). The Shopify backing product is a nonshipping, untracked digital variant and remains unpublished on Shopify sales channels. Commerce provides the public listing and pay what you want amount.
- Guests and Portal users may choose $5, $10, $25, or a custom positive amount at or above the payment minimum of $0.50 (or the configured fee floor, if higher). Each new quote can create one Shopify draft checkout. The same quote safely resumes its existing checkout; a new quote permits another contribution.
- Commerce confirms payment through Shopify Admin readback before recording a supporter purchase or queuing the email receipt. Receipts include a purchase reference and a link back to [CookieJar](https://cookiejar.raidguild.org/). The purchase does not gate CookieJar functionality, grant governance rights, provide a PDF, or create a Dune entitlement.
- Refunds update the purchase's net merchandise amount and financial events. A full merchandise refund marks it refunded; a tax-only refund leaves the support purchase active. Test and live records are distinguished by checkout environment.
- Shopify backing product: `gid://shopify/Product/15591849066628`; dedicated variant: `gid://shopify/ProductVariant/68607120507012`.
- Required Commerce settings: `COOKIEJAR_SUPPORTER_PASS_ENABLED=true`, `COOKIEJAR_SUPPORTER_PASS_SHOPIFY_VARIANT_ID`, optional `COOKIEJAR_SUPPORTER_PASS_SUGGESTED_MINOR` (default `500`), and optional `COOKIEJAR_RETURN_URL` (default `https://cookiejar.raidguild.org/`). Existing Shopify Admin, webhook, transactional email, paid checkout flag, and `COMMERCE_CHECKOUT_MODE` settings also apply. Public `/api/v1/config` reports `cookiejarSupporterReady`.

## Commerce implementation: purchase claims and supporter status

- Implement the optional supporter claim using authenticated purchase proof tied to a genuine Portal identity. Guest buyers must be able to follow a secure email proof link, sign in or register with Portal, and attach the purchase to that identity. Prevent replay and reassignment, and expose an authenticated supporter-status contract for CookieJar. An email match alone is insufficient. Expose only claim status, not receipt email, order reference, or paid amount. Reconcile refunds and claim revocation.
- Acceptance: an unrelated Portal user cannot claim a receipt; a fully refunded purchase loses supporter status; test and live purchases never mix.

## Portal implementation: identity and verified wallet associations

- Implement opt-in identity association. Portal's `src/collections/Modules.ts` supports `includeWalletsInLaunch`; its signed module launch includes only verified wallets when enabled. `src/collections/Profiles.ts` keeps `walletAddress` and `walletVerifiedAt` private, and `src/access/profiles.ts` does not expose a wallet-to-profile lookup. Add a consented, bounded resolver for verified public associations only. Wallet changes must invalidate the association. Do not publish email, order reference, or contribution amount.
- Current Portal launch wallet proof uses Gnosis chain ID 100. The resolver must preserve chain context for CookieJar's Ethereum, Base, and Optimism wallets; contract wallet verification on Gnosis does not automatically verify the same address on another chain.
- Acceptance: the public lookup returns only opted-in profile data for a currently verified wallet; private profiles and changed wallets return no association.

## CookieJar implementation: support link and account-list badges

- Add a Support CookieJar link on the About page pointing to the [canonical Commerce listing](https://raidguild-commerce-production.up.railway.app/products/cookiejar-supporter-pass); this link does not require payment state. The storefront link back to CookieJar is informational.
- The badges are not deployed yet. Implement two independent informational badges beside addresses in CookieJar account lists: **Portal profile** from a consented, currently verified public wallet association, regardless of purchase; and **CookieJar supporter** from an active, claimed purchase. Add a Claim supporter flair link that starts the purchase-proof and Portal sign-in/registration flow. Resolve badges through verified Portal associations and the authenticated Commerce supporter-status contract, with cache invalidation on refunds or claim changes. Keep normal wallet-only CookieJar use available. Neither badge changes Safe permissions, voting, or access to CookieJar functionality.
- Acceptance: a guest can use CookieJar regardless of purchase; a verified opt-in profile can show the Portal badge without buying; an active claimed purchase can show the supporter badge; refund removes the supporter badge and loss of wallet verification removes the Portal badge.
