import { useEffect } from "react";
import { divIcon } from "leaflet";
import { MapContainer, Marker, TileLayer, useMap, useMapEvents } from "react-leaflet";
import type { MapPanelProps, GeoPoint } from "./MapTypes";
import { getWebMapTileProvider } from "./mapProvider";
import "leaflet/dist/leaflet.css";
import "./map.web.css";

function MapActions({
  pickMode,
  onPickLocation,
}: Pick<MapPanelProps, "pickMode" | "onPickLocation">) {
  useMapEvents({
    click(event) {
      if (pickMode) {
        onPickLocation({
          latitude: event.latlng.lat,
          longitude: event.latlng.lng,
        });
      }
    },
  });
  return null;
}

function Recenter({ point, zoom }: { point: GeoPoint; zoom: number }) {
  const map = useMap();
  useEffect(() => {
    map.setView([point.latitude, point.longitude], zoom, { animate: true });
  }, [map, point.latitude, point.longitude, zoom]);
  return null;
}

function agentIcon(color: string, emoji: string, selected: boolean) {
  return divIcon({
    className: "air-saathi-map-pin-wrap",
    html: `<div class="air-saathi-map-pin ${selected ? "is-selected" : ""}" style="--pin-color:${color}"><span>${emoji}</span></div>`,
    iconSize: [42, 48],
    iconAnchor: [21, 44],
  });
}

export function MapPanel({
  shops,
  selectedShopId,
  userLocation,
  draftLocation,
  pickMode,
  onSelectShop,
  onPickLocation,
}: MapPanelProps) {
  const center = userLocation ?? shops[0] ?? null;
  const tileProvider = getWebMapTileProvider();
  if (!center) {
    return (
      <div className={`air-saathi-map ${pickMode ? "is-picking" : ""}`}>
        <div className="air-saathi-map-empty">
          Allow location access to center the map on approved nearby shops.
        </div>
      </div>
    );
  }

  return (
    <div className={`air-saathi-map ${pickMode ? "is-picking" : ""}`}>
      <MapContainer
        center={[center.latitude, center.longitude]}
        zoom={userLocation ? 14 : 11.5}
        scrollWheelZoom
        zoomControl
        attributionControl
      >
        <Recenter point={center} zoom={userLocation ? 14 : 11.5} />
        <MapActions pickMode={pickMode} onPickLocation={onPickLocation} />
        {tileProvider && (
          <TileLayer
            attribution={tileProvider.attribution}
            url={tileProvider.url}
            maxZoom={19}
          />
        )}
        {shops.map((shop) => (
          <Marker
            key={shop.id}
            position={[shop.latitude, shop.longitude]}
            icon={agentIcon(shop.color, shop.icon, shop.id === selectedShopId)}
            eventHandlers={{ click: () => onSelectShop(shop.id) }}
            title={shop.name}
          />
        ))}
        {userLocation && (
          <Marker
            position={[userLocation.latitude, userLocation.longitude]}
            icon={divIcon({
              className: "air-saathi-user-pin-wrap",
              html: '<div class="air-saathi-user-pin"><span></span></div>',
              iconSize: [18, 18],
              iconAnchor: [9, 9],
            })}
            title="You are here"
            interactive={false}
          />
        )}
        {draftLocation && (
          <Marker
            position={[draftLocation.latitude, draftLocation.longitude]}
            icon={divIcon({
              className: "air-saathi-draft-pin-wrap",
              html: '<div class="air-saathi-draft-pin">+</div>',
              iconSize: [40, 48],
              iconAnchor: [20, 42],
            })}
            title="New shop pin"
          />
        )}
      </MapContainer>
      {!tileProvider && (
        <div
          role="status"
          style={{
            position: "absolute",
            zIndex: 500,
            top: 14,
            left: 14,
            right: 14,
            marginInline: "auto",
            maxWidth: 560,
            padding: "10px 14px",
            border: "1px solid rgba(145, 96, 25, 0.25)",
            borderRadius: 14,
            background: "rgba(255, 250, 235, 0.96)",
            color: "#5f470f",
            fontSize: 12,
            fontWeight: 700,
            textAlign: "center",
            boxShadow: "0 4px 14px rgba(18, 24, 42, 0.15)",
          }}
        >
          Map tiles unavailable. Set EXPO_PUBLIC_MAP_TILE_URL and
          EXPO_PUBLIC_MAP_TILE_ATTRIBUTION before production use.
        </div>
      )}
      {pickMode && <div className="air-saathi-map-pick-hint">Tap the map to place your shop pin</div>}
    </div>
  );
}

export default MapPanel;
