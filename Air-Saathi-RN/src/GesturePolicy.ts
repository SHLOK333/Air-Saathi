import type { SpatialGesture } from "./GestureDetector";

export type GestureScreen =
  | "radar"
  | "map"
  | "conversation"
  | "gestures"
  | "settings";

export function isSpatialGestureAllowed(
  gesture: SpatialGesture,
  screen: GestureScreen,
  isListening: boolean,
) {
  if (screen === "gestures") return true;
  if (gesture === "turn-left" || gesture === "turn-right" || gesture === "nod") {
    return screen === "radar" || screen === "map";
  }
  return screen === "conversation" && isListening;
}
