import { NextRequest, NextResponse } from "next/server";
import {
  deleteProduct,
  getCatalog,
  getShopById,
  listOrders,
  updateOrderStatus,
  updateShopUpiId,
  upsertProduct,
} from "@/lib/db";
import { matchProductsFromUtterance } from "@/lib/nlp";
import { OrderStatus, Product } from "@/lib/types";
import {
  createMerchantSessionToken,
  MERCHANT_SESSION_COOKIE,
  MERCHANT_SESSION_TTL_SECONDS,
  verifyMerchantPin,
  verifyMerchantSessionToken,
} from "@/lib/merchant-session";

function isSameOrigin(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return false;
  try {
    return new URL(origin).origin === new URL(req.url).origin;
  } catch {
    return false;
  }
}

function unauthorized() {
  return NextResponse.json({ error: "Merchant authentication required" }, { status: 401 });
}

export async function GET(req: NextRequest) {
  const session = verifyMerchantSessionToken(req.cookies.get(MERCHANT_SESSION_COOKIE)?.value);
  if (!session) return unauthorized();

  const requestedShopId = new URL(req.url).searchParams.get("shopId");
  if (requestedShopId && requestedShopId !== session.shopId) {
    return NextResponse.json({ error: "This session is not authorized for that shop" }, { status: 403 });
  }

  const shopId = session.shopId;
  const [shop, catalog, orders] = await Promise.all([
    getShopById(shopId),
    getCatalog(shopId),
    listOrders(shopId),
  ]);
  if (!shop) return NextResponse.json({ error: "Shop not found" }, { status: 404 });

  const todayPrefix = new Date().toISOString().slice(0, 10);
  const todaysOrders = orders.filter((o) => o.createdAt.startsWith(todayPrefix));
  const revenueToday = todaysOrders
    .filter((o) => o.status !== "cancelled")
    .reduce((sum, o) => sum + o.totalInr, 0);

  return NextResponse.json(
    {
      shopId,
      shop,
      catalog,
      orders,
      summary: {
        ordersToday: todaysOrders.length,
        revenueTodayInr: revenueToday,
      },
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(req: NextRequest) {
  if (!isSameOrigin(req)) {
    return NextResponse.json({ error: "Same-origin request required" }, { status: 403 });
  }

  try {
    const body = await req.json();
    const action = String(body.action || "");

    if (action === "login") {
      const pin = String(body.pin || "");
      const requestedShopId = String(body.shopId || "");
      const configuredShopId = process.env.MERCHANT_SHOP_ID;
      if (process.env.NODE_ENV === "production" && !configuredShopId) {
        return NextResponse.json({ error: "Merchant shop ownership is not configured" }, { status: 503 });
      }
      if (process.env.NODE_ENV === "production" && requestedShopId !== configuredShopId) {
        return NextResponse.json({ error: "This merchant account is not authorized for that shop" }, { status: 403 });
      }

      const shop = requestedShopId ? await getShopById(requestedShopId) : null;
      if (!shop) {
        return NextResponse.json({ error: "Choose a valid shop" }, { status: 400 });
      }
      if (process.env.NODE_ENV === "production" && (!shop.verified || shop.isDemo)) {
        return NextResponse.json({ error: "Only an approved, non-demo shop can use the merchant dashboard" }, { status: 403 });
      }

      if (!verifyMerchantPin(pin)) {
        if (process.env.NODE_ENV === "production" && !process.env.MERCHANT_PIN_HASH) {
          return NextResponse.json({ error: "Merchant PIN is not configured" }, { status: 503 });
        }
        return NextResponse.json({ error: "Invalid PIN" }, { status: 401 });
      }

      const session = createMerchantSessionToken(requestedShopId);
      if (!session) {
        return NextResponse.json({ error: "Merchant session signing is not configured" }, { status: 503 });
      }

      const response = NextResponse.json({ authenticated: true, shopId: requestedShopId });
      response.cookies.set(MERCHANT_SESSION_COOKIE, session.token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "strict",
        path: "/",
        maxAge: MERCHANT_SESSION_TTL_SECONDS,
        expires: new Date(session.expiresAt * 1000),
      });
      return response;
    }

    if (action === "logout") {
      const response = NextResponse.json({ authenticated: false });
      response.cookies.set(MERCHANT_SESSION_COOKIE, "", {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "strict",
        path: "/",
        maxAge: 0,
        expires: new Date(0),
      });
      return response;
    }

    const session = verifyMerchantSessionToken(req.cookies.get(MERCHANT_SESSION_COOKIE)?.value);
    if (!session) return unauthorized();
    const shopId = session.shopId;

    if (action === "update_upi_id") {
      const upiId = String(body.upiId || "").trim();
      if (!upiId.includes("@")) {
        return NextResponse.json({ error: "Enter a valid UPI ID (e.g. name@okaxis)" }, { status: 400 });
      }
      const shop = await updateShopUpiId(shopId, upiId);
      if (!shop) {
        return NextResponse.json({ error: "Shop not found" }, { status: 404 });
      }
      return NextResponse.json({ shop });
    }

    if (action === "upsert_product") {
      const name = String(body.name || "").trim();
      const priceInr = Number(body.priceInr);
      const unit = String(body.unit || "unit").trim();
      const requestedProductId = String(body.id || "");

      if (!name || !Number.isFinite(priceInr) || priceInr < 0) {
        return NextResponse.json({ error: "Invalid product fields" }, { status: 400 });
      }

      const catalog = await getCatalog(shopId);
      const existing = requestedProductId
        ? catalog.find((product) => product.id === requestedProductId && product.shopId === shopId)
        : undefined;
      if (requestedProductId && !existing) {
        return NextResponse.json({ error: "Product not found for this shop" }, { status: 404 });
      }

      const id =
        existing?.id ||
        `${shopId}-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${Date.now().toString(36)}`;
      const product: Product = {
        id,
        shopId,
        name,
        priceInr,
        unit,
        inStock: body.inStock !== false,
        synonyms: Array.isArray(body.synonyms) ? body.synonyms : [name.toLowerCase()],
        category: String(body.category || "groceries"),
      };

      await upsertProduct(product);
      return NextResponse.json({ product });
    }

    if (action === "toggle_stock") {
      const productId = String(body.productId || "");
      const catalog = await getCatalog(shopId);
      const existing = catalog.find((product) => product.id === productId && product.shopId === shopId);
      if (!existing) {
        return NextResponse.json({ error: "Product not found for this shop" }, { status: 404 });
      }
      const updated = { ...existing, inStock: !existing.inStock };
      await upsertProduct(updated);
      return NextResponse.json({ product: updated });
    }

    if (action === "delete_product") {
      const productId = String(body.productId || "");
      const catalog = await getCatalog(shopId);
      if (!catalog.some((product) => product.id === productId && product.shopId === shopId)) {
        return NextResponse.json({ error: "Product not found for this shop" }, { status: 404 });
      }
      await deleteProduct(productId);
      return NextResponse.json({ deleted: true });
    }

    if (action === "update_order_status") {
      const orderId = String(body.orderId || "");
      const status = String(body.status || "") as OrderStatus;
      const validStatuses: OrderStatus[] = ["new", "ready", "collected", "cancelled"];
      if (!validStatuses.includes(status)) {
        return NextResponse.json({ error: "Invalid order status" }, { status: 400 });
      }
      const order = (await listOrders(shopId)).find((candidate) => candidate.id === orderId);
      if (!order) {
        return NextResponse.json({ error: "Order not found for this shop" }, { status: 404 });
      }
      const updatedOrder = await updateOrderStatus(orderId, status);
      if (!updatedOrder) {
        return NextResponse.json({ error: "Order not found" }, { status: 404 });
      }
      return NextResponse.json({ order: updatedOrder });
    }

    if (action === "voice_update") {
      const utterance = String(body.utterance || "");
      const catalog = await getCatalog(shopId);
      const matches = matchProductsFromUtterance(utterance, catalog);
      const priceMatch = utterance.match(/\b(\d+(?:\.\d+)?)\b/);

      if (matches.length === 0 || matches[0].product.shopId !== shopId || !priceMatch) {
        return NextResponse.json({
          updated: false,
          reply: "Could not understand the product or new price. Please say, for example: Milk ka daam 32 rupaye kar do.",
        });
      }

      const product = matches[0].product;
      const newPrice = Number(priceMatch[1]);
      const updated = { ...product, priceInr: newPrice, shopId };
      await upsertProduct(updated);

      return NextResponse.json({
        updated: true,
        product: updated,
        reply: `Updated ${updated.name} price to ₹${updated.priceInr} per ${updated.unit}.`,
      });
    }

    return NextResponse.json({ error: "Unknown merchant action" }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Merchant API error" },
      { status: 500 }
    );
  }
}
