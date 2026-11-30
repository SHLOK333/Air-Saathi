"use client";

export type SpatialGesture = "turn-left" | "turn-right" | "nod" | "shake";

interface MotionSample {
  time: number;
  yaw: number;
  pitch: number;
}

declare global {
  interface DeviceOrientationEventConstructor {
    requestPermission?: () => Promise<"granted" | "denied">;
  }
}

export class SpatialGestureController {
  private samples: MotionSample[] = [];
  private baselineYaw: number | null = null;
  private baselinePitch: number | null = null;
  private lastGestureAt = 0;
  private listening = false;

  constructor(
    private onGesture: (gesture: SpatialGesture) => void,
    private status: (message: string) => void = () => {}
  ) {}

  async start(): Promise<boolean> {
    if (typeof window === "undefined" || !("DeviceOrientationEvent" in window)) {
      this.status("iPhone motion sensors are not available in this browser.");
      return false;
    }

    const OrientationEvent = window.DeviceOrientationEvent as DeviceOrientationEventConstructor;
    if (typeof OrientationEvent.requestPermission === "function") {
      const permission = await OrientationEvent.requestPermission();
      if (permission !== "granted") {
        this.status("Motion permission was not granted.");
        return false;
      }
    }

    this.samples = [];
    this.baselineYaw = null;
    this.baselinePitch = null;
    this.listening = true;
    window.addEventListener("deviceorientation", this.handleOrientation);
    this.status("iPhone gestures enabled. Turn, nod twice, or shake twice.");
    return true;
  }

  stop() {
    this.listening = false;
    if (typeof window !== "undefined") {
      window.removeEventListener("deviceorientation", this.handleOrientation);
    }
  }

  private handleOrientation = (event: DeviceOrientationEvent) => {
    if (!this.listening || event.gamma == null || event.beta == null) return;

    const now = performance.now();
    if (this.samples.length === 0) {
      this.baselineYaw = event.gamma;
      this.baselinePitch = event.beta;
    }

    const yaw = event.gamma - (this.baselineYaw ?? event.gamma);
    const pitch = event.beta - (this.baselinePitch ?? event.beta);
    this.samples.push({ time: now, yaw, pitch });
    this.samples = this.samples.filter((sample) => now - sample.time <= 1800);

    if (now - this.lastGestureAt < 1400) return;
    const turn = this.detectTurn();
    if (turn) {
      this.lastGestureAt = now;
      this.samples = [];
      this.baselineYaw = event.gamma;
      this.baselinePitch = event.beta;
      this.onGesture(turn);
      return;
    }

    const nod = this.detectDoubleSwing("pitch");
    if (nod) {
      this.lastGestureAt = now;
      this.samples = [];
      this.onGesture("nod");
      return;
    }

    const shake = this.detectDoubleSwing("yaw");
    if (shake) {
      this.lastGestureAt = now;
      this.samples = [];
      this.onGesture("shake");
    }
  };

  private detectTurn(): "turn-left" | "turn-right" | null {
    if (this.samples.length < 4) return null;
    const first = this.samples[0];
    const latest = this.samples[this.samples.length - 1];
    if (latest.time - first.time > 900) return null;

    const delta = latest.yaw - first.yaw;
    if (delta > 12) return "turn-right";
    if (delta < -12) return "turn-left";
    return null;
  }

  private detectDoubleSwing(axis: "yaw" | "pitch"): boolean {
    if (this.samples.length < 8) return null as unknown as boolean;
    const firstTime = this.samples[0].time;
    const recent = this.samples.filter((sample) => sample.time - firstTime <= 900);
    if (recent.length < 8) return false;

    const values = recent.map((sample) => sample[axis]);
    let swings = 0;
    let previousSign = 0;
    let previousValue = values[0];

    for (let i = 1; i < values.length; i += 1) {
      const delta = values[i] - previousValue;
      if (Math.abs(delta) < 1.5) continue;
      const sign = delta > 0 ? 1 : -1;
      if (sign !== previousSign) {
        swings += 1;
        previousSign = sign;
      }
      previousValue = values[i];
    }

    const travel = (Math.max(...values) - Math.min(...values));
    return swings >= 3 && travel >= 8;
  }
}
