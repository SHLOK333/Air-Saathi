import MapView, { Marker } from "react-native-maps";
import { useEffect, useRef } from "react";
import { StyleSheet, Text, useWindowDimensions, View } from "react-native";
import type { MapPanelProps, GeoPoint } from "./MapTypes";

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
  const mapRef = useRef<MapView>(null);
  const { height: screenHeight } = useWindowDimensions();
  const mapHeight = Math.min(Math.max(screenHeight * 0.52, 360), 540);

  useEffect(() => {
    if (!center) return;
    mapRef.current?.animateToRegion({
      latitude: center.latitude,
      longitude: center.longitude,
      latitudeDelta: userLocation ? 0.035 : 0.12,
      longitudeDelta: userLocation ? 0.035 : 0.12,
    });
  }, [center?.latitude, center?.longitude, userLocation]);

  if (!center) {
    return (
      <View style={[styles.container, styles.emptyContainer, { height: mapHeight }]}>
        <Text style={styles.emptyText}>
          Allow location access to center the map on approved nearby shops.
        </Text>
      </View>
    );
  }

  // Platform-default provider behavior is intentional: react-native-maps is
  // used without a provider override or custom tile server. Android Google
  // Maps may require a Google Maps platform key in the Expo/native app
  // configuration; iOS may require provider-specific SDK setup. This code does
  // not create or claim those credentials, and native production readiness
  // still depends on configuring and securing them outside this map component.
  return (
    <View style={[styles.container, { height: mapHeight }]}>
      <MapView
        ref={mapRef}
        style={StyleSheet.absoluteFill}
        initialRegion={{
          ...center,
          latitudeDelta: 0.12,
          longitudeDelta: 0.12,
        }}
        showsUserLocation={userLocation !== null}
        showsMyLocationButton={userLocation !== null}
        onPress={(event) => {
          if (pickMode) onPickLocation(event.nativeEvent.coordinate);
        }}
      >
        {shops.map((shop) => (
          <Marker
            key={shop.id}
            coordinate={{ latitude: shop.latitude, longitude: shop.longitude }}
            title={shop.name}
            description={shop.address}
            onPress={() => onSelectShop(shop.id)}
          >
            <View style={[styles.marker, { backgroundColor: shop.color }, shop.id === selectedShopId && styles.selectedMarker]}>
              <Text style={styles.markerEmoji}>{shop.icon}</Text>
            </View>
          </Marker>
        ))}
        {draftLocation && (
          <Marker coordinate={draftLocation} title="New shop location">
            <View style={styles.draftMarker}><Text style={styles.draftPlus}>+</Text></View>
          </Marker>
        )}
      </MapView>
      {pickMode && <View pointerEvents="none" style={styles.hint}><Text style={styles.hintText}>Tap the map to place your shop pin</Text></View>}
    </View>
  );
}

export default MapPanel;

const styles = StyleSheet.create({
  container: { overflow: "hidden", borderRadius: 28, backgroundColor: "#e9edf5", borderWidth: 1, borderColor: "#e5e5ea" },
  emptyContainer: { alignItems: "center", justifyContent: "center", paddingHorizontal: 28 },
  emptyText: { color: "#6e6e73", fontSize: 14, fontWeight: "700", textAlign: "center" },
  marker: { width: 40, height: 40, borderRadius: 15, alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: "#fff", elevation: 5 },
  selectedMarker: { borderWidth: 3, borderColor: "#111", transform: [{ scale: 1.1 }] },
  markerEmoji: { fontSize: 18 },
  draftMarker: { width: 38, height: 38, borderRadius: 19, backgroundColor: "#111", alignItems: "center", justifyContent: "center", borderColor: "#fff", borderWidth: 3 },
  draftPlus: { color: "#fff", fontSize: 23, fontWeight: "700", lineHeight: 26 },
  hint: { position: "absolute", bottom: 14, left: 18, right: 18, alignItems: "center", paddingVertical: 11, borderRadius: 15, backgroundColor: "#ffffffed" },
  hintText: { color: "#111", fontSize: 12, fontWeight: "700" },
});
