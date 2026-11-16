CREATE TABLE IF NOT EXISTS storefront_feature_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  initialized INTEGER NOT NULL CHECK (initialized = 1),
  revision INTEGER NOT NULL CHECK (revision >= 1),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS storefront_feature_slots (
  position INTEGER PRIMARY KEY CHECK (position BETWEEN 1 AND 3),
  product_id TEXT NOT NULL UNIQUE,
  gallery_image_url TEXT
);
