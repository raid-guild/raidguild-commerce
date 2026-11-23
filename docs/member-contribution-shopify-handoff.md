# Shopify member contribution handoff

This is a **test-only** product setup request, not authorization to accept live
card payments. The storefront link routes a Portal-authenticated RaidGuild
member through Participation before Shopify creates an invoice. Keep the
product off public sales channels during the pilot.

## Product to create

- Title: **RaidGuild Member Monthly Contribution**
- Handle: `raidguild-member-monthly-contribution`
- Option name: `Contribution amount`
- USD variants and SKUs:

| Variant | SKU |
| --- | --- |
| $20 | `RG-MEMBER-CONTRIBUTION-020` |
| $40 | `RG-MEMBER-CONTRIBUTION-040` |
| $60 | `RG-MEMBER-CONTRIBUTION-060` |
| $80 | `RG-MEMBER-CONTRIBUTION-080` |
| $100 | `RG-MEMBER-CONTRIBUTION-100` |
| $120 | `RG-MEMBER-CONTRIBUTION-120` |
| $140 | `RG-MEMBER-CONTRIBUTION-140` |
| $160 | `RG-MEMBER-CONTRIBUTION-160` |
| $180 | `RG-MEMBER-CONTRIBUTION-180` |
| $200 | `RG-MEMBER-CONTRIBUTION-200` |

One-time purchase only: no subscription selling plan, shipping, inventory
fulfillment, download, NFT, gift card, bundle, or compare-at price. The draft
checkout disables automatic discounts and discount codes. Do not make this
available through the public Shopify storefront, Shop, or Buy Button. The
Participation app is the only authorized entry point.

Suggested customer copy: “Optional monthly contribution for an existing
RaidGuild DAO member. This does not purchase membership or automatically issue
RG shares. Any discounted-share issuance remains subject to independent review
and a DAO governance proposal. This is a one-time payment for the selected UTC
calendar month, not an automatically renewing subscription.”

The merchant/finance owner must determine taxability, seller-of-record and
refund terms. Do not assume a contribution is tax-exempt or charitable. Live
collection also requires explicit merchant approval of the actual share-related
economics; renaming the product is not a substitute.

## Return to the integration operator

- Exact `*.myshopify.com` shop domain and Product GID.
- Each of the ten ProductVariant GIDs, mapped to USD amount/SKU.
- Confirmation that each variant is active, nonshipping, and priced exactly.
- Tax configuration and approved customer-support/refund copy.
- Test-gateway confirmation, plus a test purchase/refund window.

The operator configures `MEMBER_CONTRIBUTION_PRODUCT_GID` and a server-only
`MEMBER_CONTRIBUTION_VARIANTS_JSON` amount-to-variant mapping. Never put Shopify
tokens, service keys, or customer/card details in this handoff.

## Created pilot product

Created in Shopify on 2026-11-23 and validated against the requirements above:

- Shop: `z9u02g-ra.myshopify.com`
- Product: `gid://shopify/Product/15517102440580`
- Admin: <https://admin.shopify.com/store/z9u02g-ra/products/15517102440580>
- Status: active, with public sales channels unchecked
- Inventory tracking: disabled for every variant
- Shipping: disabled for every variant
- Taxable: currently enabled for every variant; merchant approval is pending

Server-side amount mapping, keyed by USD cents:

```json
{
  "2000": "gid://shopify/ProductVariant/68184933367940",
  "4000": "gid://shopify/ProductVariant/68184945393796",
  "6000": "gid://shopify/ProductVariant/68184945426564",
  "8000": "gid://shopify/ProductVariant/68184945459332",
  "10000": "gid://shopify/ProductVariant/68184945492100",
  "12000": "gid://shopify/ProductVariant/68184945524868",
  "14000": "gid://shopify/ProductVariant/68184945557636",
  "16000": "gid://shopify/ProductVariant/68184945590404",
  "18000": "gid://shopify/ProductVariant/68184945623172",
  "20000": "gid://shopify/ProductVariant/68184933400708"
}
```

Still required before the test checkout is enabled:

- merchant approval of tax treatment;
- approved customer-support and refund wording;
- confirmation that Shopify's test gateway is active;
- dedicated Commerce-to-Participation service keys; and
- an observed test purchase and refund through the authorized integration.
