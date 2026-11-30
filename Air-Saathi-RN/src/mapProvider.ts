export interface WebMapTileProvider {
  url: string;
  attribution: string;
}

export const OSM_TILE_URL = "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";
export const OSM_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

const env = process.env;

function firstConfigured(...values: Array<string | undefined>): string | undefined {
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed) return trimmed;
  }
  return undefined;
}

export function getWebMapTileProvider(): WebMapTileProvider | null {
  const configuredUrl = firstConfigured(
    env.EXPO_PUBLIC_MAP_TILE_URL,
    env.EXPO_PUBLIC_MAP_URL,
  );
  const configuredAttribution = firstConfigured(
    env.EXPO_PUBLIC_MAP_TILE_ATTRIBUTION,
    env.EXPO_PUBLIC_MAP_ATTRIBUTION,
  );

  if (env.NODE_ENV === "production") {
    if (!configuredUrl || !configuredAttribution) return null;
    return { url: configuredUrl, attribution: configuredAttribution };
  }

  if (configuredUrl) {
    if (!configuredAttribution) return null;
    return { url: configuredUrl, attribution: configuredAttribution };
  }

  // OSM is a development convenience only. Production intentionally falls
  // through to the configuration notice above.
  return { url: OSM_TILE_URL, attribution: OSM_ATTRIBUTION };
}
