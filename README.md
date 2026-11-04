# RaidGuild Commerce

Independent commerce module for the RaidGuild Portal, with public guest shopping, Portal identity handoff, creator submissions, manager review, and digital entitlements. Odyssy LLC operates the Shopify seller account for RaidGuild under a separately agreed operating arrangement.

This repository begins with a specification. No commerce application is implemented or deployed yet, and no live checkout, payout, or fulfillment action is enabled.

## Documents

- [Product and technical specification](docs/SPEC.md)
- [Team review PDF](docs/raidguild-commerce-module-spec.pdf)
- [Decision register](docs/DECISIONS.md)

## Intended deployment

Railway project: [DarkFactory](https://railway.com/project/cc5cc412-f183-4fcc-a88d-5141dc8b8fa7). Use separate commerce app, worker and PostgreSQL storage. Sharing the Railway project does not imply sharing the Portal database or sessions.

## First implementation milestone

Use deterministic fixtures to prove member submission, manager approval, storefront visibility, simulated purchase, and buyer-library delivery through the same versioned API used by UI and agent clients. Mock mode must never call real Shopify checkout or place provider orders.

## Source references

The specification extends the November 3 high-level commerce PDF and follows the local Portal external-module and Louchi brand contracts. Evidence paths and implementation assumptions are recorded in the specification.
