import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  deleteProduct,
  getCatalog,
  getShopById,
  listOrders,
  updateOrderStatus,
  updateShopUpiId,
} from "@/lib/db";
import { POST, GET } from "@/app/api/merchant/route";
import { createMerchantSessionToken, MERCHANT_SESSION_COOKIE } from "@/lib/merchant-session";

vi.mock("@/lib/db", () => ({
  deleteProduct: vi.fn(),
  getCatalog: vi.fn(),
  getShopById: vi.fn(),
  listOrders: vi.fn(),
  updateOrderStatus: vi.fn(),
  updateShopUpiId: vi.fn(),
  upsertProduct: vi.fn(),
}));

function request(
  path: string,
  options: { method?: string; body?: object; token?: string; origin?: string } = {}
) {
  const headers = new Headers();
  headers.set("origin", options.origin || "http://localhost");
  if (options.body) headers.set("content-type", "application/json");
  if (options.token) headers.set("cookie", `${MERCHANT_SESSION_COOKIE}=${options.token}`);
  return new NextRequest(`http://localhost${path}`, {
    method: options.method || "GET",
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
}

describe("merchant API authorization", () => {
  beforeEach(() => {
    vi.stubEnv("MERCHANT_SESSION_SECRET", "test-only-signing-secret");
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("requires a session to read dashboard data and rejects a different shop", async () => {
    const unauthenticated = await GET(request("/api/merchant"));
    expect(unauthenticated.status).toBe(401);

    const token = createMerchantSessionToken("shop-a")?.token;
    const wrongShop = await GET(request("/api/merchant?shopId=shop-b", { token }));
    expect(wrongShop.status).toBe(403);
  });

  it("issues an HttpOnly, expiring session bound to the selected shop", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("MERCHANT_PIN_HASH", "");
    vi.stubEnv("MERCHANT_DEMO_PIN_HASH", "");
    vi.mocked(getShopById).mockResolvedValue({ id: "shop-a" } as never);
    vi.mocked(getCatalog).mockResolvedValue([]);
    vi.mocked(listOrders).mockResolvedValue([]);

    const login = await POST(
      request("/api/merchant", {
        method: "POST",
        body: { action: "login", pin: "1234", shopId: "shop-a" },
      })
    );
    expect(login.status).toBe(200);
    const cookieHeader = login.headers.get("set-cookie");
    expect(cookieHeader).toContain("HttpOnly");
    expect(cookieHeader).toContain("SameSite=strict");
    expect(cookieHeader).toContain("Max-Age=14400");
    const token = cookieHeader!.split(";")[0].slice(MERCHANT_SESSION_COOKIE.length + 1);
    const dashboard = await GET(request("/api/merchant", { token }));
    expect(dashboard.status).toBe(200);
    expect((await dashboard.json()).shopId).toBe("shop-a");
  });

  it("binds production login to the configured approved shop", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("MERCHANT_SHOP_ID", "shop-a");
    vi.stubEnv("MERCHANT_SESSION_SECRET", "production-session-secret-with-at-least-32-bytes");
    vi.stubEnv("MERCHANT_PIN_HASH", "03ac674216f3e15c761ee1a5e255f067953623c8b388b4459e13f978d7c846f4");
    vi.mocked(getShopById).mockResolvedValue({
      id: "shop-a",
      verified: true,
      isDemo: false,
    } as never);

    const wrongShop = await POST(
      request("/api/merchant", {
        method: "POST",
        body: { action: "login", pin: "1234", shopId: "shop-b" },
      })
    );
    expect(wrongShop.status).toBe(403);

    const approvedShop = await POST(
      request("/api/merchant", {
        method: "POST",
        body: { action: "login", pin: "1234", shopId: "shop-a" },
      })
    );
    expect(approvedShop.status).toBe(200);
    expect(approvedShop.headers.get("set-cookie")).toContain("HttpOnly");

    vi.mocked(getShopById).mockResolvedValue({
      id: "shop-a",
      verified: false,
      isDemo: false,
    } as never);
    const unverifiedShop = await POST(
      request("/api/merchant", {
        method: "POST",
        body: { action: "login", pin: "1234", shopId: "shop-a" },
      })
    );
    expect(unverifiedShop.status).toBe(403);
  });

  it("requires same-origin POSTs and a session for mutations", async () => {
    const token = createMerchantSessionToken("shop-a")?.token;
    const crossOrigin = await POST(
      request("/api/merchant", {
        method: "POST",
        token,
        origin: "https://attacker.example",
        body: { action: "update_upi_id", upiId: "shop@upi" },
      })
    );
    expect(crossOrigin.status).toBe(403);

    const unauthenticated = await POST(
      request("/api/merchant", {
        method: "POST",
        body: { action: "update_upi_id", upiId: "shop@upi" },
      })
    );
    expect(unauthenticated.status).toBe(401);
    expect(updateShopUpiId).not.toHaveBeenCalled();
  });

  it("binds UPI and order mutations to the session shop, not submitted identifiers", async () => {
    vi.mocked(updateShopUpiId).mockResolvedValue({ id: "shop-a" } as never);
    vi.mocked(listOrders).mockResolvedValue([]);
    vi.mocked(getCatalog).mockResolvedValue([
      { id: "product-b", shopId: "shop-b" } as never,
    ]);
    const token = createMerchantSessionToken("shop-a")?.token;

    const upiResponse = await POST(
      request("/api/merchant", {
        method: "POST",
        token,
        body: { action: "update_upi_id", shopId: "shop-b", upiId: "shop@upi" },
      })
    );
    expect(upiResponse.status).toBe(200);
    expect(updateShopUpiId).toHaveBeenCalledWith("shop-a", "shop@upi");

    const orderResponse = await POST(
      request("/api/merchant", {
        method: "POST",
        token,
        body: { action: "update_order_status", orderId: "foreign-order", status: "ready" },
      })
    );
    expect(orderResponse.status).toBe(404);
    expect(listOrders).toHaveBeenCalledWith("shop-a");
    expect(updateOrderStatus).not.toHaveBeenCalled();
    expect(deleteProduct).not.toHaveBeenCalled();

    const productResponse = await POST(
      request("/api/merchant", {
        method: "POST",
        token,
        body: { action: "delete_product", productId: "product-b" },
      })
    );
    expect(productResponse.status).toBe(404);
    expect(deleteProduct).not.toHaveBeenCalled();
  });
});
