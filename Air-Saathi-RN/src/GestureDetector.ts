export type SpatialGesture = "turn-left" | "turn-right" | "nod" | "shake";
export type GestureConfidenceCallback = (
  gesture: SpatialGesture,
  confidence: number,
) => void;

export interface MotionGestureSample {
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  linearAccelerationMagnitude?: number;
}

interface CalibrationSample extends MotionGestureSample {
  time: number;
}

interface GestureSample extends MotionGestureSample {
  time: number;
}

interface Detection {
  gesture: SpatialGesture;
  confidence: number;
}

const CALIBRATION_SAMPLE_COUNT = 8;
const CALIBRATION_DURATION_MS = 550;
const CALIBRATION_MAX_DRIFT_DEGREES = 8;
const GESTURE_COOLDOWN_MS = 1400;
const SAMPLE_WINDOW_MS = 1600;
const MAX_SAMPLE_GAP_MS = 350;
const IMPACT_REJECTION_METERS_PER_SECOND = 5;

function angleDelta(value: number, baseline: number) {
  return ((value - baseline + 540) % 360) - 180;
}

function circularMean(values: number[]) {
  const radians = values.map((value) => (value * Math.PI) / 180);
  const sine = radians.reduce((sum, value) => sum + Math.sin(value), 0);
  const cosine = radians.reduce((sum, value) => sum + Math.cos(value), 0);
  return (Math.atan2(sine, cosine) * 180) / Math.PI;
}

function spread(values: number[]) {
  return Math.max(...values) - Math.min(...values);
}

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function smoothAngle(current: number, previous: number, weight: number) {
  return previous + angleDelta(current, previous) * weight;
}

function axisValue(sample: MotionGestureSample, axis: "yawDeg" | "pitchDeg" | "rollDeg") {
  return sample[axis];
}

export class AirPodsGestureDetector {
  private samples: GestureSample[] = [];
  private calibrationSamples: CalibrationSample[] = [];
  private zeroYaw = 0;
  private zeroPitch = 0;
  private zeroRoll = 0;
  private noiseByAxis: Record<"yawDeg" | "pitchDeg" | "rollDeg", number> = {
    yawDeg: 0,
    pitchDeg: 0,
    rollDeg: 0,
  };
  private calibrated = false;
  private lastGestureAt = Number.NEGATIVE_INFINITY;
  private lastSampleAt: number | null = null;
  private filteredSample: MotionGestureSample | null = null;

  constructor(
    private onGesture: GestureConfidenceCallback,
    private now: () => number = Date.now,
  ) {}

  get isCalibrated() {
    return this.calibrated;
  }

  reset() {
    this.samples = [];
    this.calibrationSamples = [];
    this.zeroYaw = 0;
    this.zeroPitch = 0;
    this.zeroRoll = 0;
    this.noiseByAxis = { yawDeg: 0, pitchDeg: 0, rollDeg: 0 };
    this.calibrated = false;
    this.lastGestureAt = Number.NEGATIVE_INFINITY;
    this.lastSampleAt = null;
    this.filteredSample = null;
  }

  feed(data: MotionGestureSample, timestamp = this.now()) {
    if (
      !Number.isFinite(data.yawDeg) ||
      !Number.isFinite(data.pitchDeg) ||
      !Number.isFinite(data.rollDeg) ||
      !Number.isFinite(timestamp)
    ) {
      return;
    }

    if (this.lastSampleAt !== null && timestamp - this.lastSampleAt > MAX_SAMPLE_GAP_MS) {
      this.samples = [];
      this.filteredSample = null;
      if (!this.calibrated) this.calibrationSamples = [];
    }
    this.lastSampleAt = timestamp;

    if (!this.calibrated) {
      this.calibrate(data, timestamp);
      return;
    }

    if (
      data.linearAccelerationMagnitude !== undefined &&
      Number.isFinite(data.linearAccelerationMagnitude) &&
      data.linearAccelerationMagnitude > IMPACT_REJECTION_METERS_PER_SECOND
    ) {
      this.samples = [];
      this.filteredSample = null;
      return;
    }

    const relative = {
      yawDeg: -angleDelta(data.yawDeg, this.zeroYaw),
      pitchDeg: angleDelta(data.pitchDeg, this.zeroPitch),
      rollDeg: angleDelta(data.rollDeg, this.zeroRoll),
      linearAccelerationMagnitude: data.linearAccelerationMagnitude,
    };
    const filtered = this.filteredSample
      ? {
          yawDeg: smoothAngle(relative.yawDeg, this.filteredSample.yawDeg, 0.38),
          pitchDeg: smoothAngle(relative.pitchDeg, this.filteredSample.pitchDeg, 0.38),
          rollDeg: smoothAngle(relative.rollDeg, this.filteredSample.rollDeg, 0.38),
          linearAccelerationMagnitude: relative.linearAccelerationMagnitude,
        }
      : relative;
    this.filteredSample = filtered;
    this.samples.push({ time: timestamp, ...filtered });
    this.samples = this.samples.filter((sample) => timestamp - sample.time <= SAMPLE_WINDOW_MS);
    if (timestamp - this.lastGestureAt < GESTURE_COOLDOWN_MS) return;

    const detection = this.detectGesture();
    if (detection && detection.confidence >= 0.76) {
      this.emit(detection, timestamp);
    }
  }

  private calibrate(data: MotionGestureSample, time: number) {
    const first = this.calibrationSamples[0];
    if (
      first &&
      (Math.abs(angleDelta(data.yawDeg, first.yawDeg)) > CALIBRATION_MAX_DRIFT_DEGREES ||
        Math.abs(angleDelta(data.pitchDeg, first.pitchDeg)) > CALIBRATION_MAX_DRIFT_DEGREES ||
        Math.abs(angleDelta(data.rollDeg, first.rollDeg)) > CALIBRATION_MAX_DRIFT_DEGREES)
    ) {
      this.calibrationSamples = [];
    }
    this.calibrationSamples.push({ ...data, time });

    const initial = this.calibrationSamples[0];
    if (
      this.calibrationSamples.length < CALIBRATION_SAMPLE_COUNT ||
      time - initial.time < CALIBRATION_DURATION_MS
    ) {
      return;
    }

    const axes = ["yawDeg", "pitchDeg", "rollDeg"] as const;
    for (const axis of axes) {
      const offsets = this.calibrationSamples.map((sample) =>
        angleDelta(axisValue(sample, axis), axisValue(initial, axis)),
      );
      if (spread(offsets) > CALIBRATION_MAX_DRIFT_DEGREES) {
        this.calibrationSamples = [{ ...data, time }];
        return;
      }
      const center = median(offsets);
      this.noiseByAxis[axis] = median(offsets.map((offset) => Math.abs(offset - center)));
    }

    this.zeroYaw = circularMean(this.calibrationSamples.map((sample) => sample.yawDeg));
    this.zeroPitch = median(this.calibrationSamples.map((sample) => sample.pitchDeg));
    this.zeroRoll = median(this.calibrationSamples.map((sample) => sample.rollDeg));
    this.calibrated = true;
    this.calibrationSamples = [];
  }

  private emit(detection: Detection, time: number) {
    this.lastGestureAt = time;
    this.samples = [];
    this.filteredSample = null;
    this.onGesture(detection.gesture, detection.confidence);
  }

  private detectGesture(): Detection | null {
    const turn = this.detectTurn();
    if (turn) return turn;

    const nod = this.detectDoubleSwing("pitchDeg", "nod");
    if (nod) return nod;

    const yawShake = this.detectDoubleSwing("yawDeg", "shake");
    const rollShake = this.detectDoubleSwing("rollDeg", "shake");
    if (!yawShake) return rollShake;
    if (!rollShake) return yawShake;
    return yawShake.confidence >= rollShake.confidence ? yawShake : rollShake;
  }

  private thresholdFor(axis: "yawDeg" | "pitchDeg" | "rollDeg") {
    return Math.max(22, Math.min(34, 22 + this.noiseByAxis[axis] * 2));
  }

  private detectTurn(): Detection | null {
    const recent = this.recentSamples(950);
    if (recent.length < 10 || recent[recent.length - 1].time - recent[0].time < 450) {
      return null;
    }

    const startValues = recent.slice(0, 3).map((sample) => sample.yawDeg);
    const endValues = recent.slice(-3).map((sample) => sample.yawDeg);
    const startSpread = spread(startValues);
    const endSpread = spread(endValues);
    const delta = median(endValues) - median(startValues);
    const distance = Math.abs(delta);
    const threshold = this.thresholdFor("yawDeg");
    if (distance < threshold || startSpread > 8 || endSpread > 7) return null;

    const direction = delta > 0 ? 1 : -1;
    let directedTravel = 0;
    let totalTravel = 0;
    for (let index = 1; index < recent.length; index += 1) {
      const step = recent[index].yawDeg - recent[index - 1].yawDeg;
      totalTravel += Math.abs(step);
      directedTravel += Math.max(0, direction * step);
    }
    const progress = totalTravel === 0 ? 0 : directedTravel / totalTravel;
    const stability = Math.max(0, 1 - (startSpread + endSpread) / 24);
    const amplitudeConfidence = Math.min(1, distance / (threshold + 10));
    const confidence = (amplitudeConfidence + progress + stability) / 3;
    if (progress < 0.72) return null;

    return {
      gesture: delta > 0 ? "turn-right" : "turn-left",
      confidence,
    };
  }

  private detectDoubleSwing(
    axis: "yawDeg" | "pitchDeg" | "rollDeg",
    gesture: "nod" | "shake",
  ): Detection | null {
    const recent = this.recentSamples(1450);
    if (recent.length < 12 || recent[recent.length - 1].time - recent[0].time < 600) {
      return null;
    }

    const values = recent.map((sample) => sample[axis]);
    const travel = spread(values);
    const threshold = this.thresholdFor(axis);
    if (travel < threshold) return null;

    const reversalThreshold = Math.max(5, this.noiseByAxis[axis] * 2 + 3);
    let reversals = 0;
    let direction = 0;
    let pivot = values[0];
    for (let index = 1; index < values.length; index += 1) {
      const difference = values[index] - pivot;
      if (direction === 0) {
        if (Math.abs(difference) >= reversalThreshold) direction = Math.sign(difference);
      } else if (direction * difference <= -reversalThreshold) {
        reversals += 1;
        direction *= -1;
        pivot = values[index];
      }
    }

    const amplitudeConfidence = Math.min(1, travel / (threshold + 10));
    const repetitionConfidence = Math.min(1, reversals / 4);
    const confidence = (amplitudeConfidence + repetitionConfidence) / 2;
    return reversals >= 3 && confidence >= 0.76 ? { gesture, confidence } : null;
  }

  private recentSamples(durationMs: number) {
    const latest = this.samples[this.samples.length - 1]?.time ?? 0;
    return this.samples.filter((sample) => sample.time >= latest - durationMs);
  }
}
