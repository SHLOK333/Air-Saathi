# Air Saathi React Native

React Native / Expo prototype for Air Saathi's spatial-agent experience. The browser build has a no-AirPods preview; native iOS builds can use AirPods head motion.

## Browser preview

```bash
npm install
npx expo start --web --host lan
```

Open the LAN URL on an iPhone connected to the same Wi-Fi. Browser preview includes separate Explore and Map screens, Talk, Gesture Lab, and Settings. Safari may require HTTPS before granting motion and microphone access; the visual UI can still be tested without those permissions. For motion testing without AirPods, open Gesture Lab and enable Phone Motion.

## Gesture mapping

- Turn left or right: select the previous or next shop agent.
- On Explore, swipe horizontally to cycle agents; vertical scrolling and the dedicated map screen are excluded.
- Double nod: start speech recognition.
- Double shake: abort speech recognition or decline/end the conversation.
- Roll swings can also count as a shake on devices that express the movement more clearly on that axis.
- Phone vibration: confirms gesture recognition.
- The centralized gesture manager owns iOS AirPods and phone-sensor lifecycle, permission reporting, sensor-data timeouts and cleanup. Phone gyroscope, accelerometer, and platform attitude are fused with filtering; pitch, yaw, and roll feed the gesture detector.
- The detector uses a still calibration window, adaptive thresholds, smoothing, impact rejection, confidence scoring, and cooldowns. These are prototype safeguards, not proof of reliable real-world detection.
- Explore/Map use turns and nods for navigation and voice; shakes stop listening only during an active conversation. Gesture Lab reports recognized gestures without triggering navigation or conversation actions.
- Gesture Lab phone-motion fallback uses Expo DeviceMotion on native builds and device orientation in the browser. The phone itself must move; this does not infer a user's head movement when the phone is stationary.
- Run the deterministic sensor replay tests with `npm run test:motion`. Their synthetic results do not replace iOS/Android and AirPods testing on physical hardware; see [the motion engineering and validation report](./docs/motion-engineering.md).

## Geo-tagged shop agents

- Explore is separate from the dedicated, larger Map screen. The web preview uses Leaflet with OpenStreetMap tiles and attribution; native iOS uses `react-native-maps`.
- The app loads shops read-only from the existing Air Saathi `GET /api/shops?lat=<latitude>&lng=<longitude>` endpoint. The public read endpoint allows cross-origin requests for configured Expo origins. Web defaults to `http://localhost:3000`; for a physical phone, set `EXPO_PUBLIC_AIR_SAATHI_API_URL` to the backend's reachable LAN URL before starting Expo (for example, `http://192.168.1.20:3000`).
- For production web maps, configure `EXPO_PUBLIC_MAP_TILE_URL` and `EXPO_PUBLIC_MAP_TILE_ATTRIBUTION`; public OpenStreetMap tiles are used only for development. Native map SDK credentials must be configured in the iOS/Android native app configuration.
- Shop discovery requires current or last-known coordinates. In production the map does not default to Pune or display local unverified pins; location access is required before requesting the approved-shop directory.
- If that API is unavailable in a development build, clearly labeled demo shops keep the map preview usable. Production builds do not fall back to demo locations.
- Use **My location** to request foreground location permission and center the map on your current position.
- Shopkeepers can choose **Pin my shop**, tap a map location or use their current location, and save a shop name and category.
- Custom shop pins are stored in AsyncStorage on the current device only and are not submitted to the backend. Production discovery returns only approved, non-demo shops; the development seed shops are not public businesses.
- With Supabase configured, verified-shop discovery, shop lookup/UPI updates, and product reads/writes use Supabase and fail closed on backend errors. Existing orders, payments, and conversational sessions still use local JSON; production payments are disabled until a provider verifies settlement. Apply `Air-Saathi/supabase/schema.sql` before enabling the directory.
- Merchant writes require an HttpOnly signed session. Production currently supports only one configured shop/PIN (`MERCHANT_SHOP_ID`); this is not multi-merchant identity or proof of ownership. There is no public shop-registration or moderation workflow, so production shop submission is disabled. A trusted admin must approve and verify shops directly until that workflow exists. Never put the Supabase service-role key in the mobile app.
- OpenStreetMap's public tile service is intended for appropriate interactive use and does not provide an app-specific SLA or unrestricted offline/high-volume access.

The app keeps the light visual theme, colorful agent markers, a voice dock, and four-tab navigation. Expo web and native share the main screens.

Headphone tap gestures are not a universal app input: iOS and browsers do not expose arbitrary vendor-specific tap patterns. Standard headset media buttons require a native media-session/remote-command integration; until that is added, use iPhone motion or the in-app voice/touch controls.

## Native requirements

- iOS 14 or newer for iOS speech and supported AirPods motion.
- Android devices with a supported speech-recognition service; phone-motion gestures are available, but AirPods head-motion integration is iOS-only.
- Supported AirPods: AirPods Pro, AirPods Max, AirPods 3 or newer.
- A physical iPhone and compatible AirPods are required to validate AirPods motion.
- An Expo development build is required for native modules; Expo Go does not support the AirPods motion module.
- `react-native-headphone-motion` provides `CMHeadphoneMotionManager`.
- `expo-sensors` provides phone-motion input for devices without compatible AirPods.
- `expo-speech-recognition` provides native iOS and Android recognition; Android availability depends on an installed speech-recognition service.
- `expo-speech` provides TTS.

## Run

Use Node 22.13 or newer.

```bash
npm install
npx expo prebuild --platform ios
npx pod-install ios
npx expo run:ios
```

iOS native builds must be generated and compiled on macOS with Xcode.

## Open-source references reviewed

- [Spatial-Agents](https://github.com/ahmedfahim21/Spatial-Agents) demonstrates native Swift/CoreMotion and AirPods head-motion interactions; it is an iOS reference, not a drop-in React Native map or headset-tap implementation.
- [Expo Sensors](https://github.com/expo/expo/tree/sdk-58/packages/expo-sensors) is the phone-motion API used for non-AirPods movement input.
- [react-native-headphone-motion](https://github.com/XHMM/react-native-headphone-motion) is the native AirPods motion path already used by this prototype.
- [React Native Track Player](https://github.com/doublesymmetry/react-native-track-player) documents native remote/headset media controls. Its current v5 is commercially licensed (personal/educational use is free); v4 is Apache-2.0. It is not integrated yet: Air Saathi does not currently run a media-player session, and headset buttons expose standard media commands rather than every vendor-specific tap gesture.
