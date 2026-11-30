import { Platform } from "react-native";
import type { GeoPoint, ShopAgent } from "./MapTypes";

interface BackendShop {
  id: string;
  name: string;
  category: string;
  address: string;
  lat: number;
  lng: number;
}

const CATEGORY_STYLES: Record<string, { color: string; icon: string }> = {
  grocery: { color: "#b5f36d", icon: "🥬" },
  cafe: { color: "#ff7f9d", icon: "☕" },
  "ice-cream": { color: "#a99bff", icon: "🍦" },
};

function isBackendShop(value: unknown): value is BackendShop {
  if (!value || typeof value !== "object") return false;
  const shop = value as Record<string, unknown>;
  return (
    typeof shop.id === "string" &&
    typeof shop.name === "string" &&
    typeof shop.category === "string" &&
    typeof shop.address === "string" &&
    typeof shop.lat === "number" &&
    Number.isFinite(shop.lat) &&
    shop.lat >= -90 &&
    shop.lat <= 90 &&
    typeof shop.lng === "number" &&
    Number.isFinite(shop.lng) &&
    shop.lng >= -180 &&
    shop.lng <= 180
  );
}

function getApiBaseUrl(): string {
  const configuredUrl = process.env.EXPO_PUBLIC_AIR_SAATHI_API_URL?.trim();
  if (configuredUrl) return configuredUrl.replace(/\/+$/, "");
  if (Platform.OS === "web") return "http://localhost:3000";
  throw new Error(
    "Set EXPO_PUBLIC_AIR_SAATHI_API_URL to the backend's LAN URL before starting Expo.",
  );
}

export async function fetchNearbyShops(point?: GeoPoint): Promise<ShopAgent[]> {
  const url = new URL(`${getApiBaseUrl()}/api/shops`);
  if (point) {
    url.searchParams.set("lat", String(point.latitude));
    url.searchParams.set("lng", String(point.longitude));
  }

  const response = await fetch(url.toString());
  if (!response.ok) {
    throw new Error(`Shop directory request failed (${response.status}).`);
  }

  const payload: unknown = await response.json();
  if (!payload || typeof payload !== "object" || !Array.isArray((payload as { shops?: unknown }).shops)) {
    throw new Error("Shop directory returned an invalid response.");
  }

  return (payload as { shops: unknown[] }).shops.map((entry) => {
    if (!isBackendShop(entry)) {
      throw new Error("Shop directory contains an invalid shop record.");
    }
    const style = CATEGORY_STYLES[entry.category.toLowerCase()] ?? {
      color: "#78e6d0",
      icon: "🏪",
    };
    return {
      id: entry.id,
      name: entry.name,
      address: entry.address,
      latitude: entry.lat,
      longitude: entry.lng,
      ...style,
    };
  });
}
