import fs from "fs";
import path from "path";
import { createClient, SupabaseClient } from "@supabase/supabase-js";
import { DEMO_LOCATION, SEED_PRODUCTS, SEED_SHOPS } from "./seed";
import { Order, OrderStatus, Payment, Product, SessionState, Shop } from "./types";

interface LocalStore {
  shops: Shop[];
  products: Product[];
  orders: Order[];
  payments: Payment[];
  sessions: Record<string, SessionState>;
}

const DATA_DIR = path.join(process.cwd(), "data");
const DB_FILE = path.join(DATA_DIR, "db.json");

function createInitialStore(): LocalStore {
  return {
    shops: structuredClone(SEED_SHOPS).map((shop) => ({
      ...shop,
      verified: false,
      isDemo: true,
    })),
    products: structuredClone(SEED_PRODUCTS),
    orders: [],
    payments: [],
    sessions: {},
  };
}

function readLocalStore(): LocalStore {
  try {
    if (!fs.existsSync(DB_FILE)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      const initial = createInitialStore();
      fs.writeFileSync(DB_FILE, JSON.stringify(initial, null, 2), "utf8");
      return initial;
    }
    const raw = fs.readFileSync(DB_FILE, "utf8");
    const parsed = JSON.parse(raw) as LocalStore;
    if (!parsed.shops?.length) {
      return createInitialStore();
    }
    parsed.shops = parsed.shops.map((shop) => ({
      ...shop,
      verified: shop.verified === true,
      isDemo: shop.isDemo ?? true,
    }));
    return parsed;
  } catch {
    return createInitialStore();
  }
}

function writeLocalStore(store: LocalStore): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(DB_FILE, JSON.stringify(store, null, 2), "utf8");
}

export function getSupabaseAdmin(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false } });
}

function isSupabaseConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_SERVICE_ROLE_KEY);
}

export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

function boundedNumber(
  value: string | undefined,
  fallback: number,
  minimum: number,
  maximum: number,
  integer = false
): number {
  const parsed = Number(value);
  if (!value || !Number.isFinite(parsed)) return fallback;
  const bounded = Math.min(maximum, Math.max(minimum, parsed));
  return integer ? Math.floor(bounded) : bounded;
}

function isValidCoordinate(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && lat >= -90 && lat <= 90 &&
    Number.isFinite(lng) && lng >= -180 && lng <= 180;
}

export async function findNearbyShops(
  lat?: number,
  lng?: number,
  limit?: number,
  radiusMeters?: number
): Promise<Shop[]> {
  const hasCoordinates = lat !== undefined || lng !== undefined;
  const userLat = lat ?? DEMO_LOCATION.lat;
  const userLng = lng ?? DEMO_LOCATION.lng;
  if ((hasCoordinates && (lat === undefined || lng === undefined)) || !isValidCoordinate(userLat, userLng)) {
    throw new TypeError("A valid latitude and longitude pair is required");
  }

  const configuredLimit = boundedNumber(process.env.SHOP_SEARCH_MAX_RESULTS, 10, 1, 50, true);
  const configuredRadius = boundedNumber(process.env.SHOP_SEARCH_RADIUS_METERS, 10000, 100, 50000);
  const maxResults = Math.min(
    configuredLimit,
    boundedNumber(limit === undefined ? undefined : String(limit), configuredLimit, 1, 50, true)
  );
  const searchRadius = Math.min(
    configuredRadius,
    boundedNumber(radiusMeters === undefined ? undefined : String(radiusMeters), configuredRadius, 100, 50000)
  );

  const supabaseConfigured = Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_SERVICE_ROLE_KEY
  );
  if (supabaseConfigured) {
    const supabase = getSupabaseAdmin();
    if (!supabase) {
      throw new Error("Supabase nearby shop search requires both URL and service role key");
    }
    const { data, error } = await supabase.rpc("find_nearby_shops", {
      user_lat: userLat,
      user_lng: userLng,
      max_results: maxResults,
      search_radius_meters: searchRadius,
    });
    if (error) {
      throw new Error(`Supabase nearby shop search failed: ${error.message}`);
    }
    if (!Array.isArray(data)) {
      throw new Error("Supabase nearby shop search returned an invalid response");
    }
    return data.map((row) => ({
      id: row.id,
      name: row.name,
      category: row.category,
      address: row.address,
      lat: row.lat,
      lng: row.lng,
      verified: Boolean(row.verified),
      isDemo: Boolean(row.is_demo),
      languages: row.languages,
      greeting: row.greeting,
      upiId: row.upi_id || "airsaathi@okaxis",
      distanceMeters: Math.round(row.distance_meters),
    }));
  }

  const store = readLocalStore();
  return store.shops
    .map((shop) => ({
      ...shop,
      distanceMeters: haversineDistanceMeters(userLat, userLng, shop.lat, shop.lng),
    }))
    .filter((shop) => (shop.distanceMeters ?? Infinity) <= searchRadius)
    .sort((a, b) => (a.distanceMeters ?? 0) - (b.distanceMeters ?? 0))
    .slice(0, maxResults);
}

export async function getShopById(shopId: string): Promise<Shop | null> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    if (!supabase) {
      throw new Error("Supabase shop lookup requires both URL and service role key");
    }
    const { data, error } = await supabase.from("shops").select("*").eq("id", shopId).maybeSingle();
    if (error) throw new Error(`Supabase shop lookup failed: ${error.message}`);
    if (!data) return null;
    return {
      id: data.id,
      name: data.name,
      category: data.category,
      address: data.address,
      lat: data.lat,
      lng: data.lng,
      verified: Boolean(data.verified),
      isDemo: Boolean(data.is_demo),
      languages: data.languages ?? [],
      greeting: data.greeting,
      upiId: data.upi_id || "airsaathi@okaxis",
    };
  }

  const store = readLocalStore();
  return store.shops.find((s) => s.id === shopId) ?? null;
}

export async function updateShopUpiId(shopId: string, upiId: string): Promise<Shop | null> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    if (!supabase) {
      throw new Error("Supabase shop update requires both URL and service role key");
    }
    const { data, error } = await supabase
      .from("shops")
      .update({ upi_id: upiId.trim() })
      .eq("id", shopId)
      .select("*")
      .maybeSingle();
    if (error) throw new Error(`Supabase shop update failed: ${error.message}`);
    if (!data) return null;
    return {
      id: data.id,
      name: data.name,
      category: data.category,
      address: data.address,
      lat: data.lat,
      lng: data.lng,
      verified: Boolean(data.verified),
      isDemo: Boolean(data.is_demo),
      languages: data.languages ?? [],
      greeting: data.greeting,
      upiId: data.upi_id || "airsaathi@okaxis",
    };
  }

  const store = readLocalStore();
  const shop = store.shops.find((s) => s.id === shopId);
  if (!shop) return null;
  shop.upiId = upiId.trim();
  writeLocalStore(store);
  return shop;
}

export async function getCatalog(shopId: string): Promise<Product[]> {
  const supabaseConfigured = Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_SERVICE_ROLE_KEY
  );
  if (supabaseConfigured) {
    const supabase = getSupabaseAdmin();
    if (!supabase) {
      throw new Error("Supabase catalog lookup requires both URL and service role key");
    }
    const { data, error } = await supabase
      .from("products")
      .select("*")
      .eq("shop_id", shopId)
      .order("name", { ascending: true });
    if (error) {
      throw new Error(`Supabase catalog lookup failed: ${error.message}`);
    }
    if (!Array.isArray(data)) {
      throw new Error("Supabase catalog lookup returned an invalid response");
    }
    return data.map((p) => ({
      id: p.id,
      shopId: p.shop_id,
      name: p.name,
      priceInr: Number(p.price_inr),
      unit: p.unit,
      inStock: Boolean(p.in_stock),
      synonyms: p.synonyms ?? [],
      category: p.category,
    }));
  }

  const store = readLocalStore();
  return store.products.filter((p) => p.shopId === shopId);
}

export async function upsertProduct(product: Product): Promise<Product> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    if (!supabase) {
      throw new Error("Supabase product update requires both URL and service role key");
    }
    const { error } = await supabase.from("products").upsert({
      id: product.id,
      shop_id: product.shopId,
      name: product.name,
      price_inr: product.priceInr,
      unit: product.unit,
      in_stock: product.inStock,
      synonyms: product.synonyms,
      category: product.category,
      updated_at: new Date().toISOString(),
    });
    if (error) throw new Error(`Supabase product update failed: ${error.message}`);
    return product;
  }

  const store = readLocalStore();
  const idx = store.products.findIndex((p) => p.id === product.id);
  if (idx >= 0) {
    store.products[idx] = product;
  } else {
    store.products.push(product);
  }
  writeLocalStore(store);

  return product;
}

export async function deleteProduct(productId: string): Promise<boolean> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    if (!supabase) {
      throw new Error("Supabase product deletion requires both URL and service role key");
    }
    const { data, error } = await supabase
      .from("products")
      .delete()
      .eq("id", productId)
      .select("id");
    if (error) throw new Error(`Supabase product deletion failed: ${error.message}`);
    return Array.isArray(data) && data.length > 0;
  }

  const store = readLocalStore();
  const prevLen = store.products.length;
  store.products = store.products.filter((p) => p.id !== productId);
  writeLocalStore(store);
  return store.products.length < prevLen;
}

export async function getOrCreateSession(sessionId: string): Promise<SessionState> {
  const store = readLocalStore();
  const existing = store.sessions[sessionId];
  if (existing) return existing;

  const created: SessionState = {
    id: sessionId,
    stage: "IDLE",
    language: "en-IN",
    selectedShopId: null,
    cart: [],
    lastOrderId: null,
    spendLimitInr: Number(process.env.DEFAULT_SPEND_LIMIT_INR || 500),
    updatedAt: new Date().toISOString(),
  };
  store.sessions[sessionId] = created;
  writeLocalStore(store);
  return created;
}

export async function saveSession(session: SessionState): Promise<SessionState> {
  const store = readLocalStore();
  session.updatedAt = new Date().toISOString();
  store.sessions[session.id] = session;
  writeLocalStore(store);
  return session;
}

export async function createOrder(order: Order): Promise<Order> {
  const store = readLocalStore();
  store.orders.unshift(order);
  writeLocalStore(store);

  const supabase = getSupabaseAdmin();
  if (supabase) {
    await supabase.from("orders").insert({
      id: order.id,
      session_id: order.sessionId,
      shop_id: order.shopId,
      shop_name: order.shopName,
      total_inr: order.totalInr,
      status: order.status,
      created_at: order.createdAt,
      updated_at: order.updatedAt,
    });
    if (order.items.length > 0) {
      await supabase.from("order_items").insert(
        order.items.map((item) => ({
          order_id: order.id,
          product_id: item.productId,
          name: item.name,
          price_inr: item.priceInr,
          unit: item.unit,
          quantity: item.quantity,
        }))
      );
    }
  }
  return order;
}

export async function listOrders(shopId?: string): Promise<Order[]> {
  const store = readLocalStore();
  if (shopId) {
    return store.orders.filter((o) => o.shopId === shopId);
  }
  return store.orders;
}

export async function getOrderById(orderId: string): Promise<Order | null> {
  const store = readLocalStore();
  return store.orders.find((o) => o.id === orderId) ?? null;
}

export async function updateOrderStatus(orderId: string, status: OrderStatus): Promise<Order | null> {
  const store = readLocalStore();
  const order = store.orders.find((o) => o.id === orderId);
  if (!order) return null;
  order.status = status;
  order.updatedAt = new Date().toISOString();
  writeLocalStore(store);

  const supabase = getSupabaseAdmin();
  if (supabase) {
    await supabase
      .from("orders")
      .update({ status, updated_at: order.updatedAt })
      .eq("id", orderId);
  }
  return order;
}

export async function findPaymentByIdempotencyKey(key: string): Promise<Payment | null> {
  const store = readLocalStore();
  return store.payments.find((p) => p.idempotencyKey === key) ?? null;
}

export async function getPaymentById(paymentId: string): Promise<Payment | null> {
  const store = readLocalStore();
  return store.payments.find((p) => p.id === paymentId) ?? null;
}

export async function savePayment(payment: Payment): Promise<Payment> {
  const store = readLocalStore();
  const idx = store.payments.findIndex((p) => p.id === payment.id);
  if (idx >= 0) {
    store.payments[idx] = payment;
  } else {
    store.payments.unshift(payment);
  }
  writeLocalStore(store);

  const supabase = getSupabaseAdmin();
  if (supabase) {
    await supabase.from("payments").upsert({
      id: payment.id,
      order_id: payment.orderId,
      shop_id: payment.shopId,
      shop_name: payment.shopName,
      amount_inr: payment.amountInr,
      status: payment.status,
      idempotency_key: payment.idempotencyKey,
      requires_approval: payment.requiresApproval,
      approval_token: payment.approvalToken ?? null,
      failure_reason: payment.failureReason ?? null,
      created_at: payment.createdAt,
      updated_at: payment.updatedAt,
    });
  }
  return payment;
}

export async function listPayments(): Promise<Payment[]> {
  const store = readLocalStore();
  return store.payments;
}

export async function resetDemoDatabase(): Promise<void> {
  const fresh = createInitialStore();
  writeLocalStore(fresh);
}
