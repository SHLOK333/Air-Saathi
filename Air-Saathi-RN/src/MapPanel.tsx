import { Suspense, lazy } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import type { MapPanelProps } from "./MapTypes";

const WebMap = lazy(() => import("./MapPanel.web"));
const NativeMap = lazy(() => import("./MapPanel.native"));

export function MapPanel(props: MapPanelProps) {
  const Map = Platform.OS === "web" ? WebMap : NativeMap;
  return (
    <Suspense
      fallback={
        <View style={styles.loading}>
          <Text style={styles.loadingText}>Loading nearby map…</Text>
        </View>
      }
    >
      <Map {...props} />
    </Suspense>
  );
}

const styles = StyleSheet.create({
  loading: {
    height: 330,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#f0f3ff",
    borderRadius: 24,
  },
  loadingText: { color: "#6e6e73", fontSize: 13, fontWeight: "600" },
});
