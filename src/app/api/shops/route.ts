import { NextRequest, NextResponse } from "next/server";
import { findNearbyShops, getCatalog } from "@/lib/db";

const DEVELOPMENT_ORIGINS = new Set([
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://localhost:8081",
  "http://127.0.0.1:8081",
  "http://localhost:8765",
  "http://127.0.0.1:8765",
  "http://localhost:19006",
  "http://127.0.0.1:19006",
]);

function corsHeaders(req: NextRequest): Headers {
  const headers = new Headers({ Vary: "Origin" });
  const origin = req.headers.get("origin");
  if (!origin) return headers;

  const configuredOrigins = (process.env.SHOP_CORS_ORIGINS || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  const allowedOrigins = new Set(configuredOrigins);
  if (process.env.NODE_ENV !== "production") {
    for (const developmentOrigin of DEVELOPMENT_ORIGINS) {
      allowedOrigins.add(developmentOrigin);
    }
  }
  if (allowedOrigins.has(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
  }
  return headers;
}

function validCoordinatePair(latParam: string | null, lngParam: string | null): [number, number] | null {
  if (latParam === null || lngParam === null || !latParam.trim() || !lngParam.trim()) return null;
  const lat = Number(latParam);
  const lng = Number(lngParam);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
    return null;
  }
  return [lat, lng];
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const latParam = searchParams.get("lat");
  const lngParam = searchParams.get("lng");
  const coordinates = validCoordinatePair(latParam, lngParam);
  const shopId = searchParams.get("shopId");
  const headers = corsHeaders(req);
  const hasAnyCoordinate = latParam !== null || lngParam !== null;
  if ((hasAnyCoordinate && !coordinates) || (!coordinates && !shopId)) {
    return NextResponse.json({ error: "Valid lat and lng query parameters are required" }, { status: 400, headers });
  }

  try {
    const shops = coordinates
      ? (await findNearbyShops(coordinates[0], coordinates[1]))
          .filter((shop) => shop.verified && !shop.isDemo)
      : [];
    if (shopId) {
      const catalog = await getCatalog(shopId);
      return NextResponse.json({ shops, catalog }, { headers });
    }
    return NextResponse.json({ shops }, { headers });
  } catch {
    return NextResponse.json({ error: "Shop discovery is temporarily unavailable" }, { status: 503, headers });
  }
}

export async function OPTIONS(req: NextRequest) {
  const headers = corsHeaders(req);
  headers.set("Access-Control-Allow-Methods", "GET, OPTIONS");
  headers.set("Access-Control-Allow-Headers", "Content-Type");
  return new NextResponse(null, { status: 204, headers });
}
