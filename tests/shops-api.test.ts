import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const nearbyRpcMock = vi.hoisted(() => vi.fn());

vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => ({ rpc: nearbyRpcMock })),
}));

import { GET as getShops } from "@/app/api/shops/route";
import { findNearbyShops, getCatalog, resetDemoDatabase } from "@/lib/db";

describe("bounded shop discovery API", () => {
  beforeEach(async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    vi.stubEnv("SHOP_SEARCH_RADIUS_METERS", "");
    vi.stubEnv("SHOP_SEARCH_MAX_RESULTS", "");
    vi.stubEnv("SHOP_CORS_ORIGINS", "");
    vi.stubEnv("NODE_ENV", "test");
    nearbyRpcMock.mockReset();
    await resetDemoDatabase();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    ["missing coordinates", "/api/shops"],
    ["invalid latitude", "/api/shops?lat=91&lng=73"],
    ["invalid longitude", "/api/shops?lat=18&lng=NaN"],
    ["non-finite coordinate", "/api/shops?lat=Infinity&lng=73"],
  ])("rejects %s", async (_description, path) => {
    const response = await getShops(new NextRequest(`http://localhost${path}`));
    expect(response.status).toBe(400);
    expect(await response.json()).toHaveProperty("error");
  });

  it("preserves the shops response shape without publishing demo shops", async () => {
    const response = await getShops(
      new NextRequest("http://localhost/api/shops?lat=18.5204&lng=73.8567")
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ shops: [] });
  });

  it("allows catalog lookup without location while keeping nearby discovery empty", async () => {
    const shopId = "sai-kirana";
    const response = await getShops(
      new NextRequest(`http://localhost/api/shops?shopId=${shopId}`)
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ shops: [], catalog: await getCatalog(shopId) });
  });

  it("rejects partial coordinates even when a catalog is requested", async () => {
    const response = await getShops(
      new NextRequest("http://localhost/api/shops?lat=18.5&shopId=sai-kirana")
    );
    expect(response.status).toBe(400);
  });

  it("only publishes verified non-demo Supabase shops", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service-key");
    nearbyRpcMock.mockResolvedValue({
      data: [
        { id: "unverified", verified: false, is_demo: false },
        { id: "demo", verified: true, is_demo: true },
        { id: "approved", verified: true, is_demo: false },
      ],
      error: null,
    });

    const response = await getShops(
      new NextRequest("http://localhost/api/shops?lat=18.5204&lng=73.8567")
    );
    expect(response.status).toBe(200);
    expect((await response.json()).shops.map((shop: { id: string }) => shop.id)).toEqual(["approved"]);
  });

  it("applies configured radius and count bounds to local Haversine discovery", async () => {
    vi.stubEnv("SHOP_SEARCH_RADIUS_METERS", "100");
    vi.stubEnv("SHOP_SEARCH_MAX_RESULTS", "1");
    const shops = await findNearbyShops(18.521, 73.857);
    expect(shops).toHaveLength(1);
    expect(shops[0].name).toBe("Sai Kirana");
    expect(shops[0].verified).toBe(false);
    expect(shops[0].isDemo).toBe(true);
  });

  it("does not fall back to local shops when configured Supabase discovery fails", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service-key");
    vi.stubEnv("SHOP_SEARCH_RADIUS_METERS", "12000");
    vi.stubEnv("SHOP_SEARCH_MAX_RESULTS", "8");
    nearbyRpcMock.mockResolvedValue({ data: null, error: { message: "offline" } });

    await expect(findNearbyShops(18.52, 73.85)).rejects.toThrow("Supabase nearby shop search failed");
    expect(nearbyRpcMock).toHaveBeenCalledWith("find_nearby_shops", {
      user_lat: 18.52,
      user_lng: 73.85,
      max_results: 8,
      search_radius_meters: 12000,
    });
  });

  it("returns an unavailable response instead of local shops on Supabase failure", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service-key");
    nearbyRpcMock.mockResolvedValue({ data: null, error: { message: "offline" } });

    const response = await getShops(
      new NextRequest("http://localhost/api/shops?lat=18.5204&lng=73.8567")
    );
    expect(response.status).toBe(503);
    expect(await response.json()).toHaveProperty("error");
  });

  it("allows Expo localhost in development and restricts production to configured origins", async () => {
    const expoResponse = await getShops(
      new NextRequest("http://localhost/api/shops?lat=18&lng=73", {
        headers: { Origin: "http://localhost:8081" },
      })
    );
    expect(expoResponse.headers.get("Access-Control-Allow-Origin")).toBe("http://localhost:8081");
    const staticExpoPreview = await getShops(
      new NextRequest("http://localhost/api/shops?lat=18&lng=73", {
        headers: { Origin: "http://127.0.0.1:8765" },
      })
    );
    expect(staticExpoPreview.headers.get("Access-Control-Allow-Origin")).toBe("http://127.0.0.1:8765");

    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SHOP_CORS_ORIGINS", "https://app.example.com");
    const allowedResponse = await getShops(
      new NextRequest("http://localhost/api/shops?lat=18&lng=73", {
        headers: { Origin: "https://app.example.com" },
      })
    );
    expect(allowedResponse.headers.get("Access-Control-Allow-Origin")).toBe("https://app.example.com");

    const deniedResponse = await getShops(
      new NextRequest("http://localhost/api/shops?lat=18&lng=73", {
        headers: { Origin: "https://attacker.example" },
      })
    );
    expect(deniedResponse.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });
});
