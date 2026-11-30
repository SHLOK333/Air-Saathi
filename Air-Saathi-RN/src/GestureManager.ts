import { DeviceMotion } from "expo-sensors";
import { Platform } from "react-native";
import * as HeadphoneMotion from "react-native-headphone-motion";
import {
  AirPodsGestureDetector,
  type MotionGestureSample,
  type SpatialGesture,
} from "./GestureDetector";
import { PhoneMotionFusion } from "./MotionPipeline";

type RemovableSubscription = { remove: () => void };
type GestureCallback = (gesture: SpatialGesture, confidence: number) => void;
type StatusCallback = (message: string) => void;
type PhoneMotionStateCallback = (active: boolean) => void;

const MOTION_DATA_TIMEOUT_MS = 3500;

function safelyRemove(subscription: RemovableSubscription | null) {
  try {
    subscription?.remove();
  } catch {
    return;
  }
}

export class GestureManager {
  private readonly detector: AirPodsGestureDetector;
  private readonly phoneFusion = new PhoneMotionFusion();
  private onGesture: GestureCallback;
  private onStatus: StatusCallback;
  private onPhoneMotionState: PhoneMotionStateCallback;
  private phoneMotionSubscription: RemovableSubscription | null = null;
  private webOrientationHandler: ((event: DeviceOrientationEvent) => void) | null = null;
  private headphoneMotionSubscription: RemovableSubscription | null = null;
  private headphoneConnectedSubscription: RemovableSubscription | null = null;
  private headphoneDisconnectedSubscription: RemovableSubscription | null = null;
  private headphoneErrorSubscription: RemovableSubscription | null = null;
  private phoneGeneration = 0;
  private headphoneGeneration = 0;
  private phoneDataTimeout: ReturnType<typeof setTimeout> | null = null;
  private headphoneDataTimeout: ReturnType<typeof setTimeout> | null = null;
  private lastPhoneOrientation: number | null = null;
  private hasPhoneData = false;
  private hasHeadphoneData = false;

  constructor(
    onGesture: GestureCallback,
    onStatus: StatusCallback,
    onPhoneMotionState: PhoneMotionStateCallback = () => undefined,
  ) {
    this.onGesture = onGesture;
    this.onStatus = onStatus;
    this.onPhoneMotionState = onPhoneMotionState;
    this.detector = new AirPodsGestureDetector((gesture, confidence) =>
      this.onGesture(gesture, confidence),
    );
  }

  async startPlatformMotion() {
    if (Platform.OS === "web") {
      this.onStatus("Browser preview: enable phone motion in Gesture Lab, then move or tap agents.");
      return;
    }
    if (Platform.OS === "ios") {
      await this.startAirPodsMotion();
      return;
    }
    this.onStatus("Open Gesture Lab to request phone motion access.");
  }

  async startPhoneMotion() {
    await this.stopAirPodsMotion();
    await this.stopPhoneMotion();
    const generation = ++this.phoneGeneration;
    this.hasPhoneData = false;
    this.lastPhoneOrientation = null;
    this.phoneFusion.reset();
    this.detector.reset();

    try {
      if (Platform.OS === "web") {
        await this.startWebPhoneMotion(generation);
        return generation === this.phoneGeneration && this.webOrientationHandler !== null;
      }

      if (!(await DeviceMotion.isAvailableAsync())) {
        this.onStatus("Phone motion sensors are unavailable on this device.");
        return false;
      }
      const permission = await DeviceMotion.requestPermissionsAsync();
      if (generation !== this.phoneGeneration) return false;
      if (!permission.granted) {
        this.onStatus("Phone motion permission was denied.");
        return false;
      }

      DeviceMotion.setUpdateInterval(80);
      this.phoneMotionSubscription = DeviceMotion.addListener((measurement) => {
        if (generation !== this.phoneGeneration || !measurement.rotation) return;
        if (
          this.lastPhoneOrientation !== null &&
          this.lastPhoneOrientation !== measurement.orientation
        ) {
          this.detector.reset();
          this.onStatus("Phone orientation changed. Hold still briefly to recalibrate.");
        }
        this.lastPhoneOrientation = measurement.orientation;
        const fused = this.phoneFusion.feed(
          measurement,
          Number.isFinite(measurement.rotation.timestamp)
            ? measurement.rotation.timestamp
            : Date.now() / 1000,
          Platform.OS === "android" ? "android" : "ios",
        );
        if (fused) this.receivePhoneSample(fused, generation);
      });
      this.onPhoneMotionState(true);
      this.watchForPhoneData(generation);
      this.onStatus("Phone motion requested; waiting for sensor data.");
      return true;
    } catch (error) {
      if (generation === this.phoneGeneration) {
        this.phoneGeneration += 1;
        this.clearPhoneSubscription();
        this.onPhoneMotionState(false);
        this.onStatus(`Could not enable phone motion: ${String(error)}`);
      }
      return false;
    }
  }

  async stopPhoneMotion() {
    this.phoneGeneration += 1;
    this.clearPhoneSubscription();
    this.phoneFusion.reset();
    this.detector.reset();
    this.lastPhoneOrientation = null;
    this.onPhoneMotionState(false);
  }

  async stop() {
    await this.stopPhoneMotion();
    await this.stopAirPodsMotion();
    this.detector.reset();
  }

  private async startWebPhoneMotion(generation: number) {
    if (typeof window === "undefined" || !window.DeviceOrientationEvent) {
      this.onStatus("Device motion is not supported by this browser.");
      return;
    }

    const OrientationEvent = window.DeviceOrientationEvent;
    const requestPermission = (
      OrientationEvent as typeof DeviceOrientationEvent & {
        requestPermission?: () => Promise<string>;
      }
    ).requestPermission;
    if (typeof requestPermission === "function") {
      const permission = await requestPermission.call(OrientationEvent);
      if (generation !== this.phoneGeneration) return;
      if (permission !== "granted") {
        this.onStatus("Device motion permission was denied.");
        return;
      }
    }

    const handler = (event: DeviceOrientationEvent) => {
      if (generation !== this.phoneGeneration || event.alpha == null || event.beta == null) {
        return;
      }
      this.receivePhoneSample(
        {
          yawDeg: event.alpha,
          pitchDeg: event.beta,
          rollDeg: event.gamma ?? 0,
          linearAccelerationMagnitude: 0,
        },
        generation,
      );
    };
    this.webOrientationHandler = handler;
    window.addEventListener("deviceorientation", handler);
    this.onPhoneMotionState(true);
    this.watchForPhoneData(generation);
    this.onStatus("Phone motion requested; waiting for browser sensor data.");
  }

  private receivePhoneSample(
    sample: MotionGestureSample,
    generation: number,
  ) {
    if (generation !== this.phoneGeneration) return;
    this.detector.feed(sample);
    if (!this.hasPhoneData) {
      this.hasPhoneData = true;
      this.clearPhoneDataTimeout();
      this.onStatus("Phone motion data received. Hold still briefly to calibrate.");
    }
  }

  private watchForPhoneData(generation: number) {
    this.clearPhoneDataTimeout();
    this.phoneDataTimeout = setTimeout(() => {
      if (generation === this.phoneGeneration && !this.hasPhoneData) {
        this.onStatus("Phone motion was requested, but no sensor data has arrived. Check device support and permissions.");
      }
    }, MOTION_DATA_TIMEOUT_MS);
  }

  private async startAirPodsMotion() {
    if (Platform.OS !== "ios") return;
    const generation = ++this.headphoneGeneration;
    this.hasHeadphoneData = false;
    this.detector.reset();

    try {
      if (!HeadphoneMotion.isHeadphoneMotionAvailable) {
        this.onStatus("AirPods motion is unavailable on this device. Open Gesture Lab to request phone motion.");
        return;
      }
      const permission = await HeadphoneMotion.requestPermission();
      if (generation !== this.headphoneGeneration) return;
      if (permission !== HeadphoneMotion.AuthorizationStatus.authorized) {
        const message =
          permission === HeadphoneMotion.AuthorizationStatus.denied
            ? "AirPods motion permission was denied."
            : "AirPods motion is not authorized on this device.";
        this.onStatus(`${message} Phone motion is available in Gesture Lab.`);
        return;
      }

      this.headphoneMotionSubscription = HeadphoneMotion.onDeviceMotionUpdates((motion) => {
        if (generation !== this.headphoneGeneration) return;
        this.receiveHeadphoneSample(motion, generation);
      });
      this.headphoneConnectedSubscription = HeadphoneMotion.onHeadphoneConnected(() => {
        if (generation === this.headphoneGeneration) {
          this.detector.reset();
          this.hasHeadphoneData = false;
          this.watchForHeadphoneData(generation);
          this.onStatus("AirPods connected; waiting for motion data.");
        }
      });
      this.headphoneDisconnectedSubscription = HeadphoneMotion.onHeadphoneDisconnected(() => {
        if (generation === this.headphoneGeneration) {
          this.detector.reset();
          this.hasHeadphoneData = false;
          this.clearHeadphoneDataTimeout();
          this.onStatus("AirPods disconnected. Phone motion is available in Gesture Lab.");
        }
      });
      this.headphoneErrorSubscription = HeadphoneMotion.onDeviceMotionUpdatesError((error) => {
        if (generation === this.headphoneGeneration) {
          this.onStatus(`AirPods motion error: ${error.text}`);
        }
      });
      this.watchForHeadphoneData(generation);
      await HeadphoneMotion.startListenDeviceMotionUpdates();
      if (generation === this.headphoneGeneration) {
        const isActive = await HeadphoneMotion.isDeviceMotionActive();
        if (!isActive) {
          this.headphoneGeneration += 1;
          this.clearHeadphoneSubscriptions();
          await HeadphoneMotion.stopDeviceMotionUpdates();
          this.onStatus("AirPods motion was authorized but the sensor stream did not become active.");
          return;
        }
        this.onStatus("AirPods motion requested; waiting for sensor data.");
      } else {
        await HeadphoneMotion.stopDeviceMotionUpdates();
      }
    } catch (error) {
      if (generation === this.headphoneGeneration) {
        this.headphoneGeneration += 1;
        this.clearHeadphoneSubscriptions();
        this.onStatus(`Could not start AirPods motion: ${String(error)}`);
      }
      try {
        await HeadphoneMotion.stopDeviceMotionUpdates();
      } catch {
        // Native cleanup may fail too; the startup error remains the useful status.
      }
    }
  }

  private receiveHeadphoneSample(
    motion: HeadphoneMotion.HeadphoneMotionData,
    generation: number,
  ) {
    if (generation !== this.headphoneGeneration) return;
    this.detector.feed({
      yawDeg: motion.attitude.yawDeg,
      pitchDeg: motion.attitude.pitchDeg,
      rollDeg: motion.attitude.rollDeg,
      linearAccelerationMagnitude: Math.hypot(
        motion.userAcceleration.x,
        motion.userAcceleration.y,
        motion.userAcceleration.z,
      ),
    });
    if (!this.hasHeadphoneData) {
      this.hasHeadphoneData = true;
      this.clearHeadphoneDataTimeout();
      this.onStatus("AirPods motion data received.");
    }
  }

  private watchForHeadphoneData(generation: number) {
    this.clearHeadphoneDataTimeout();
    this.headphoneDataTimeout = setTimeout(() => {
      if (generation === this.headphoneGeneration && !this.hasHeadphoneData) {
        this.onStatus("AirPods motion was requested, but no sensor data has arrived. Check connection, device support, and permissions.");
      }
    }, MOTION_DATA_TIMEOUT_MS);
  }

  private async stopAirPodsMotion() {
    if (Platform.OS !== "ios") return;
    this.headphoneGeneration += 1;
    this.clearHeadphoneSubscriptions();
    try {
      await HeadphoneMotion.stopDeviceMotionUpdates();
    } catch {
      this.onStatus("Could not stop the AirPods motion stream cleanly.");
    }
  }

  private clearPhoneSubscription() {
    safelyRemove(this.phoneMotionSubscription);
    this.phoneMotionSubscription = null;
    if (this.webOrientationHandler && typeof window !== "undefined") {
      window.removeEventListener("deviceorientation", this.webOrientationHandler);
    }
    this.webOrientationHandler = null;
    this.clearPhoneDataTimeout();
  }

  private clearHeadphoneSubscriptions() {
    safelyRemove(this.headphoneMotionSubscription);
    safelyRemove(this.headphoneConnectedSubscription);
    safelyRemove(this.headphoneDisconnectedSubscription);
    safelyRemove(this.headphoneErrorSubscription);
    this.headphoneMotionSubscription = null;
    this.headphoneConnectedSubscription = null;
    this.headphoneDisconnectedSubscription = null;
    this.headphoneErrorSubscription = null;
    this.clearHeadphoneDataTimeout();
  }

  private clearPhoneDataTimeout() {
    if (this.phoneDataTimeout !== null) clearTimeout(this.phoneDataTimeout);
    this.phoneDataTimeout = null;
  }

  private clearHeadphoneDataTimeout() {
    if (this.headphoneDataTimeout !== null) clearTimeout(this.headphoneDataTimeout);
    this.headphoneDataTimeout = null;
  }
}
