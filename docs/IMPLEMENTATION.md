# Implementation status

The commerce application uses Next.js, TypeScript, the Louchi brand package, and a versioned SQLite schema. Data is stored in one SQLite file with WAL, foreign keys, a busy timeout and immediate synchronous transactions. All SQL statements use SQLite syntax and numbered parameters. Migrations are recorded in `schema_migrations` and run transactionally at process startup after the persistent volume mounts.

The local demo covers creator submissions with immutable revisions, manager approval of an exact revision, a durable publication job, simulated guest checkout, one-use claim proof, entitlement checks and revocation, idempotency, audit entries, and strict Portal launch replay protection. The demo worker runs separately only in local development. The hosted preview rejects writes and does not start that worker.

The Shopify Headless Storefront adapter reads product listings and variants using a server-held private token. It does not modify Shopify or initiate checkout. Both the API and storefront provide small-catalog search, type filtering and sorting. An empty Shopify catalog remains empty, and upstream errors are surfaced without falling back to placeholders.

The Railway preview runs one service and one persistent volume mounted at `/data`; its database path is `/data/commerce.sqlite`. Daily Railway volume backups are enabled. Runtime migrations precede Next.js startup. The old local PostgreSQL database, if present on a developer machine, is left untouched and is no longer needed by this app.

Live sales still require the product publication, checkout, fulfillment, email and entitlement event integrations, as well as Odyssy's payment verification, legal agreement, policies and tax/shipping configuration. The current mock checkout cannot charge a card or fulfill an order.
