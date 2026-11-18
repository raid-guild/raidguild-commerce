# White-label Commerce starter

Status: future feature proposal, November 16, 2026.

Make RaidGuild the first configured store on top of a reusable Commerce app. The first release targets one store per deployment, with Shopify as the supported commerce backend. A second store should be able to deploy with its own branding and catalog without editing app code or obtaining RaidGuild credentials.

## Configuration ownership

| Source | Owns |
| --- | --- |
| Versioned store config | Display name, logo asset, fonts, theme tokens, navigation, feature flags, provider selections and non-secret options, identity claim mapping, and discount policy |
| Store database | Ordered featured products and gallery selections, monthly bounty dates and copy, and other routine merchandising edits |
| Local environment / Railway secrets | Shopify credentials, auth and webhook secrets, email credentials, service origins, and database path |

Use a validated config schema with a neutral default and a RaidGuild preset. The same preset should work locally and on Railway. Fail clearly on invalid configuration or missing credentials for an enabled integration. Expose only public presentation settings to the browser.

Initialize editable database settings once. Repeated deploys must preserve admin edits, including an intentionally emptied featured list. Keep discount policies under code review initially; a later admin editor would need policy versioning and an audit trail.

## Theme, merchandising, and Studio

Use shared components styled by semantic tokens for backgrounds, surfaces, text, accents, borders, and focus states. Store config supplies logo, fonts, and tokens for supported appearance modes. Audit the header, footer, catalog, Creator Studio, receipt templates, and metadata for hardcoded store names and assets. Provide a neutral theme whose assets can be redistributed.

Store featured selections in a `featured_products` table with a stable catalog product reference, display order, and optional gallery image reference. Give authorized admins a way to select, reorder, and remove entries. Start RaidGuild with the hoodie, Field Guide, and pint glass. Resolve selections against the visible catalog, skip unavailable products, and fall back to the current gallery image when a selected photo is removed. The layout should work with zero to three picks.

Keep the Creator Studio submission, review, and publication workflow shared. Configure store branding, provider instructions, agreement references, and the optional bounty callout. Preserve explicit human agreement acceptance and review. Hide the submission call to action when Studio is disabled. Start with Shopify and the existing Printful, Contrado, Lulu, and manual fulfillment workflows; list what each supports without implying a fully automated adapter exists.

## Identity, pricing, and email

Commerce should accept a verified identity from an adapter with a provider issuer, stable subject, and normalized membership status. Keep staff permissions as separate Commerce grants. Ship the existing Portal launch flow as the RaidGuild adapter. Leave identity optional for guest storefronts; an OIDC adapter can follow and map a verified group claim to membership. Key account links by issuer and subject, not email.

Discounts default to disabled. The RaidGuild preset uses 250 basis points for signed-in shoppers and up to 2,500 for verified members. Apply only the highest eligible tier. Quote and validate again on the server at checkout using the current cost floor and pricing rules. When cost evidence is missing or stale, use retail pricing. Do not require separate Shopify variants for each tier.

Move direct SendGrid calls behind a transactional email adapter. Keep SendGrid for RaidGuild and provide a local capture mode for testing. Other providers can be added later. Paid digital checkout should require a working delivery configuration; guest physical shopping should not depend on Commerce email. Shopify's order notifications remain separate.

## Rollout and release checks

1. Extract theme and store config, keeping the RaidGuild appearance intact. Move the featured lineup into SQLite and verify that deployment preserves admin selections.
2. Make Studio copy and optional features configurable. Separate Portal identity, discount policy, and SendGrid delivery behind their respective boundaries. Identify remaining Field Guide specific flows and make them optional or configurable.
3. Document deployment with a neutral example. Verify two configurations: RaidGuild retains its look, Portal login, pricing tiers and email delivery; a neutral store starts without RaidGuild credentials, merchandise, or mandatory optional features. Run checkout regression tests for both.
4. Before public release, choose a license and review which code, bundled design assets, fonts, and sample product photos can be redistributed. Document supported integrations, secrets, setup, and upgrades.

Multi-store hosting, arbitrary checkout backends, and automated integrations for every fulfillment provider are outside this first release.
