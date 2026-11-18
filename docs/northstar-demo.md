# Northstar Goods demo

Deploy this repository with its Dockerfile to a separate service and mount a fresh SQLite volume at `/data`. Set these service variables:

```dotenv
APP_MODE=preview
APP_ORIGIN=https://your-demo-domain.example
CATALOG_PROVIDER=local
SQLITE_PATH=/data/commerce.sqlite
STORE_PRESET=neutral
STORE_THEME_FILE=themes/neutral.example.json
STORE_NEUTRAL_PRODUCT_IDS=preview_notebook,preview_mug,preview_planner
SEED_NORTHSTAR_CATALOG=true
IDENTITY_PROVIDER=disabled
DISCOUNT_POLICY=disabled
EMAIL_PROVIDER=disabled
ENABLE_DEMO_PERSONAS=false
```

Point the domain at the port Railway assigns to the app. Startup migrates the database, then inserts the Grid Notebook, Everyday Mug, and Weekly Planner PDF if missing. Restarting does not overwrite existing entries. No Shopify, Portal, or email credentials are needed. The samples are for browsing and have no checkout or fulfillment.

For local use, export the same variables with `APP_ORIGIN=http://127.0.0.1:3310` and a fresh local SQLite path. Run `pnpm db:migrate`, `pnpm exec tsx scripts/seed-northstar.ts`, and `pnpm dev`. Open `/products` to browse, or select Drinkware to see the mug.
