# CookieJar Supporter Pass

## Current Commerce flow

- Canonical storefront listing: [CookieJar Supporter Pass](https://raidguild-commerce-production.up.railway.app/products/cookiejar-supporter-pass). The Shopify backing product is a nonshipping, untracked digital variant and remains unpublished on Shopify sales channels. Commerce provides the public listing and pay what you want amount.
- Guests and Portal users may choose $5, $10, $25, or a custom positive amount at or above the payment minimum of $0.50 (or the configured fee floor, if higher). Each new quote can create one Shopify draft checkout. The same quote safely resumes its existing checkout; a new quote permits another contribution.
- Commerce confirms payment through Shopify Admin readback before recording a supporter purchase or queuing the email receipt. Receipts include a purchase reference and a link back to [CookieJar](https://cookiejar.raidguild.org/). The purchase does not gate CookieJar functionality, grant governance rights, provide a PDF, or create a Dune entitlement.
- Refunds update the purchase's net merchandise amount and financial events. A full merchandise refund marks it refunded; a tax-only refund leaves the support purchase active. Test and live records are distinguished by checkout environment.
- Shopify backing product: `gid://shopify/Product/15591849066628`; dedicated variant: `gid://shopify/ProductVariant/68607120507012`.
- Required Commerce settings: `COOKIEJAR_SUPPORTER_PASS_ENABLED=true`, `COOKIEJAR_SUPPORTER_PASS_SHOPIFY_VARIANT_ID`, optional `COOKIEJAR_SUPPORTER_PASS_SUGGESTED_MINOR` (default `500`), and optional `COOKIEJAR_RETURN_URL` (default `https://cookiejar.raidguild.org/`). Existing Shopify Admin, webhook, transactional email, paid checkout flag, and `COMMERCE_CHECKOUT_MODE` settings also apply. Public `/api/v1/config` reports `cookiejarSupporterReady`.

## Commerce follow-up

- For a later optional supporter claim, add authenticated purchase proof tied to a genuine Portal identity. An email match alone is insufficient. Expose only claim status, not receipt email, order reference, or paid amount. Reconcile refunds and claim revocation.
- Acceptance: an unrelated Portal user cannot claim a receipt; a fully refunded purchase loses supporter status; test and live purchases never mix.

## Portal changes

- For optional future identity association, Portal's `src/collections/Modules.ts` supports `includeWalletsInLaunch`; its signed module launch includes only verified wallets when enabled. `src/collections/Profiles.ts` keeps `walletAddress` and `walletVerifiedAt` private, and `src/access/profiles.ts` does not expose a wallet-to-profile lookup. Add a consented, bounded resolver for verified public associations only. Wallet changes must invalidate the association. Do not publish email, order reference, or contribution amount.
- Current Portal launch wallet proof uses Gnosis chain ID 100. A future resolver must preserve chain context for CookieJar's Ethereum, Base, and Optimism wallets; contract wallet verification on Gnosis does not automatically verify the same address on another chain.
- Acceptance: the public lookup returns only opted-in profile data for a currently verified wallet; private profiles and changed wallets return no association.

## CookieJar changes

- The CookieJar About page can link to the [canonical Commerce listing](https://raidguild-commerce-production.up.railway.app/products/cookiejar-supporter-pass) now. This is a link only; no payment state is required. The storefront link back to CookieJar is informational.
- No automatic claim or badge is active yet. Future CookieJar should show two independent informational badges: **Portal profile** from a consented, currently verified public wallet association, regardless of purchase; and **CookieJar supporter** from an active, claimed purchase. The latter needs a bounded, authenticated status contract from Commerce, with cache invalidation on refunds or claim changes. Neither badge changes Safe permissions, voting, or access to CookieJar functionality.
- Acceptance: a guest can use CookieJar regardless of purchase; a verified opt-in profile can show the Portal badge without buying; an active claimed purchase can show the supporter badge; refund removes the supporter badge and loss of wallet verification removes the Portal badge.
