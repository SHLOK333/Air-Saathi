-- Air Saathi Supabase Postgres + PostGIS Schema
-- Enable PostGIS for nearby shop distance queries
CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TABLE IF NOT EXISTS shops (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'grocery',
  address TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  location GEOGRAPHY(POINT, 4326) GENERATED ALWAYS AS (
    ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography
  ) STORED,
  languages TEXT[] NOT NULL DEFAULT ARRAY['hi-IN', 'mr-IN', 'en-IN'],
  greeting TEXT NOT NULL,
  upi_id TEXT NOT NULL DEFAULT 'airsaathi@okaxis',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Safe for existing installations: existing shops remain unverified and hidden.
ALTER TABLE shops ADD COLUMN IF NOT EXISTS verified BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE shops ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE shops ADD COLUMN IF NOT EXISTS upi_id TEXT NOT NULL DEFAULT 'airsaathi@okaxis';

CREATE INDEX IF NOT EXISTS idx_shops_location ON shops USING GIST (location);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  price_inr NUMERIC(10, 2) NOT NULL CHECK (price_inr >= 0),
  unit TEXT NOT NULL,
  in_stock BOOLEAN NOT NULL DEFAULT TRUE,
  synonyms TEXT[] NOT NULL DEFAULT '{}',
  category TEXT NOT NULL DEFAULT 'staples',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_products_shop ON products(shop_id);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  stage TEXT NOT NULL DEFAULT 'IDLE',
  language TEXT NOT NULL DEFAULT 'en-IN',
  selected_shop_id TEXT REFERENCES shops(id) ON DELETE SET NULL,
  cart JSONB NOT NULL DEFAULT '[]'::jsonb,
  last_order_id TEXT,
  spend_limit_inr NUMERIC(10, 2) NOT NULL DEFAULT 500,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  shop_id TEXT NOT NULL REFERENCES shops(id),
  shop_name TEXT NOT NULL,
  total_inr NUMERIC(10, 2) NOT NULL,
  status TEXT NOT NULL DEFAULT 'new',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS order_items (
  id BIGSERIAL PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL,
  name TEXT NOT NULL,
  price_inr NUMERIC(10, 2) NOT NULL,
  unit TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0)
);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id),
  shop_id TEXT NOT NULL,
  shop_name TEXT NOT NULL,
  amount_inr NUMERIC(10, 2) NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('created', 'pending', 'success', 'failed')),
  idempotency_key TEXT NOT NULL UNIQUE,
  requires_approval BOOLEAN NOT NULL DEFAULT FALSE,
  approval_token TEXT,
  failure_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Replace the previous three-argument function so callers cannot bypass radius limits.
DROP FUNCTION IF EXISTS find_nearby_shops(DOUBLE PRECISION, DOUBLE PRECISION, INTEGER);
DROP FUNCTION IF EXISTS find_nearby_shops(DOUBLE PRECISION, DOUBLE PRECISION, INTEGER, DOUBLE PRECISION);

CREATE FUNCTION find_nearby_shops(
  user_lat DOUBLE PRECISION,
  user_lng DOUBLE PRECISION,
  max_results INTEGER DEFAULT 10,
  search_radius_meters DOUBLE PRECISION DEFAULT 10000
)
RETURNS TABLE (
  id TEXT,
  name TEXT,
  category TEXT,
  address TEXT,
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  verified BOOLEAN,
  is_demo BOOLEAN,
  languages TEXT[],
  greeting TEXT,
  upi_id TEXT,
  distance_meters DOUBLE PRECISION
) AS $$
BEGIN
  IF user_lat IS NULL OR user_lat < -90 OR user_lat > 90
    OR user_lng IS NULL OR user_lng < -180 OR user_lng > 180 THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    s.id,
    s.name,
    s.category,
    s.address,
    s.lat,
    s.lng,
    s.verified,
    s.is_demo,
    s.languages,
    s.greeting,
    s.upi_id,
    ST_Distance(s.location, ST_SetSRID(ST_MakePoint(user_lng, user_lat), 4326)::geography)
  FROM shops AS s
  WHERE s.verified IS TRUE
    AND s.is_demo IS FALSE
    AND ST_DWithin(
      s.location,
      ST_SetSRID(ST_MakePoint(user_lng, user_lat), 4326)::geography,
      LEAST(GREATEST(COALESCE(search_radius_meters, 10000), 100), 50000)
    )
  ORDER BY ST_Distance(s.location, ST_SetSRID(ST_MakePoint(user_lng, user_lat), 4326)::geography)
  LIMIT LEAST(GREATEST(COALESCE(max_results, 10), 1), 50);
END;
$$ LANGUAGE plpgsql STABLE;
