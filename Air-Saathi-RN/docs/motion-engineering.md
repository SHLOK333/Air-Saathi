# Motion and AirPods Engineering Report

## Status

The app now has a unit-tested motion-processing and gesture pipeline. This report does **not** certify sensor quality on physical hardware: no iPhone, Android handset, or compatible AirPods were available for this run, and the native iOS target cannot be built on Windows.

| Area | Code status | Hardware validation |
| --- | --- | --- |
| AirPods permission, availability and motion-event integration | Implemented through `react-native-headphone-motion` and `CMHeadphoneMotionManager` | Not run |
| AirPods pitch, yaw and roll input | Implemented; all three angles are fed to the gesture detector | Not run |
| Phone gyroscope, accelerometer and attitude fusion | Implemented using Expo `DeviceMotion` | Synthetic replay only |
| Orientation-aware pitch and roll | Implemented for the four Expo screen-orientation values | Synthetic replay only |
| Adaptive calibration, filtering, confidence and cooldown | Implemented as prototype thresholds | Synthetic replay only |
| False-positive / missed-gesture rates on physical devices | Not established | Not run |

## Sensor path

### AirPods on iOS

`src/GestureManager.ts` checks `isHeadphoneMotionAvailable`, requests the native motion permission, subscribes to motion/connect/disconnect/error events, starts the stream and checks `isDeviceMotionActive`, and reports unavailable, denied, disconnected, error, inactive-stream, and no-data-timeout states. The native availability constant reflects CoreMotion device-motion availability; connection events are handled separately. A disconnect resets calibration and buffered samples so a stale movement cannot trigger after reconnection.

The native implementation is supplied by the installed `react-native-headphone-motion` package:

- `node_modules/react-native-headphone-motion/ios/HeadphoneMotion.swift` imports CoreMotion and creates `CMHeadphoneMotionManager`.
- It reads `CMDeviceMotion.attitude` and exports `yawDeg`, `pitchDeg`, and `rollDeg`; it also exports rotation rate, user acceleration, and gravity.
- The app uses all three attitude angles and uses the user-acceleration magnitude to reject large impact samples.
- This app-side listener is iOS-only. It does not expose arbitrary AirPods tap gestures.

### Phone motion on iOS and Android

`src/GestureManager.ts` subscribes to Expo `DeviceMotion` at an 80 ms requested interval. `src/MotionPipeline.ts`:

1. Uses Expo's attitude (`rotation.alpha/beta/gamma`, radians) as the orientation reference.
2. Predicts yaw, pitch, and roll with the gyroscope (`rotationRate`, degrees/second). Expo's iOS bridge maps alpha/beta/gamma to CoreMotion Z/Y/X; its Android bridge maps alpha/beta/gamma to sensor X/Y/Z. The adapter applies the respective platform mapping.
3. Corrects gyro integration toward the platform attitude to limit drift.
4. Uses the gravity-dominated portion of `accelerationIncludingGravity` for a small pitch/roll correction; checks both gravity vector signs against the platform attitude and rejects correction while measured gravity magnitude is outside the stable range.
5. Measures linear acceleration for impact/noise rejection in the gesture detector.
6. Normalizes pitch and roll for screen orientations 0, 90, 180 and -90 degrees.

Yaw is a relative gesture angle, not a compass heading. No magnetometer heading is claimed.

### Gesture decisions

`src/GestureDetector.ts` requires a still calibration window, adapts amplitude/reversal thresholds using calibration noise, smooths angles, rejects large linear-acceleration spikes, checks movement progress/reversals, assigns a 0–1 confidence score, and applies a 1.4 second cooldown. Turns use yaw; nods use repeated pitch swings; shakes use repeated yaw or roll swings.

`src/GesturePolicy.ts` limits turns and nods to Explore/Map, and only allows a shake to stop active listening in Conversation. This is interaction gating, not a hardware-quality guarantee.

## Automated replay results

Run with `npm run test:motion`.

The Vitest suite replays synthetic, deterministic angle and sensor samples. It currently covers gyro integration, gravity correction, four screen orientations, stale timestamps, turn/nod/yaw-shake/roll-shake recognition, calibration, stillness, a single swing, an impact spike, cooldown, and screen policy.

The labeled replay metric test contains **3 positive scenarios and 2 negative scenarios**:

| Measure | Replay result |
| --- | ---: |
| True positives | 3 / 3 |
| Missed gestures | 0 / 3 |
| False positives | 0 / 2 negative scenarios |

These are fixture results, not observed physical-device sensitivity or false-trigger rates. They are too small and artificial to establish real-world reliability.

## Physical-device validation record

**Status: not performed.** No device model, OS version, AirPods model, native build, or sensor recording was available during this task. Do not treat the replay metrics as device results.

### iOS / AirPods test procedure

1. On a Mac, install dependencies, run `npx expo prebuild --platform ios`, install pods, then build and run a development build on a compatible iPhone.
2. Connect compatible AirPods. Confirm the app reports motion data after granting permission; repeat after denying permission and after revoking it in iOS Settings.
3. Record device/iOS/AirPods model, sensor availability, time to first sample, and any no-data/error status.
4. With the phone still, perform 20 deliberate left/right head turns, 20 double nods, and 20 double shakes/roll shakes. Record expected vs recognized gestures, wrong classifications, confidence, and latency.
5. Remain still for at least 10 minutes; record false triggers. Disconnect and reconnect AirPods during streaming and verify no stale event fires and that data resumes.

### Android and phone-sensor test procedure

1. Build and install a native development build on each target Android model; verify motion permission/availability and data arrival.
2. Repeat the same labeled gesture runs in portrait and each supported screen orientation, with the device held in the intended operating position.
3. Test slow/fast movements, walking, vehicle-like vibration, placing the phone on a surface, screen rotation, app background/resume, and denied/revoked permissions.
4. Record at least 20 attempts per gesture and 10 minutes of stillness per device/orientation.
5. Calculate missed rate as `missed intended gestures / intended attempts`; false-trigger rate as `unintended gesture events / observation hours`; record wrong-classification rate and median/p95 recognition latency.
6. Repeat on iOS using phone sensors without AirPods to validate the fallback independently.

| Platform / device | OS | Build | Gesture attempts | Misses | Wrong labels | False triggers / hour | Result |
| --- | --- | --- | ---: | ---: | ---: | ---: | --- |
| iOS + AirPods | Not tested | Not built here | — | — | — | — | Pending physical validation |
| iOS phone sensors | Not tested | Not built here | — | — | — | — | Pending physical validation |
| Android phone sensors | Not tested | Not built here | — | — | — | — | Pending physical validation |

## Hardware and algorithm limitations

- AirPods head motion requires iOS, a compatible headset, CoreMotion availability, permission, and a native development build. Expo web and Expo Go do not validate this native stream.
- Android uses phone sensors; this implementation does not read AirPods head motion on Android.
- Sensor axis conventions, sampling cadence, drift, gravity estimates, and user/device holding position vary. The thresholds are engineering starting points and require real-device calibration.
- Screen-orientation normalization has synthetic coverage only. It must be checked on actual devices and OS versions.
- The gravity correction assumes a stable gravity-dominated sample; abrupt linear movement can make accelerometer-derived tilt unreliable.
- Gyroscope yaw drifts without an absolute heading reference. It is suitable here only as a relative short-window gesture signal.
- False-positive/missed rates, recognition latency, cross-device consistency, and accessibility suitability remain unknown until the physical protocol above is run.
