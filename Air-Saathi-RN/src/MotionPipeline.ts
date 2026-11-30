export interface Vector3 {
  x: number;
  y: number;
  z: number;
}

export interface PhoneMotionMeasurement {
  rotation: {
    alpha: number;
    beta: number;
    gamma: number;
  };
  rotationRate?: {
    alpha: number;
    beta: number;
    gamma: number;
  } | null;
  acceleration?: Vector3 | null;
  accelerationIncludingGravity?: Vector3 | null;
  orientation: number;
}

export interface FusedMotionSample {
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  linearAccelerationMagnitude: number;
}

const DEGREES_PER_RADIAN = 180 / Math.PI;
const GRAVITY_METERS_PER_SECOND = 9.80665;
const MAX_INTEGRATION_INTERVAL_SECONDS = 0.2;
const MAX_GYROSCOPE_RATE_DEGREES_PER_SECOND = 720;
const ATTITUDE_CORRECTION = 0.18;
const GRAVITY_CORRECTION = 0.06;
const ACCELERATION_STABLE_RANGE = 1.8;
const LOW_PASS_TIME_CONSTANT_SECONDS = 0.08;

function isFiniteVector(vector: Vector3 | null | undefined): vector is Vector3 {
  return (
    vector !== null &&
    typeof vector === "object" &&
    Number.isFinite(vector.x) &&
    Number.isFinite(vector.y) &&
    Number.isFinite(vector.z)
  );
}

function angleDelta(value: number, baseline: number) {
  return ((value - baseline + 540) % 360) - 180;
}

function magnitude(vector: Vector3) {
  return Math.hypot(vector.x, vector.y, vector.z);
}

function clampRate(value: number) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(
    -MAX_GYROSCOPE_RATE_DEGREES_PER_SECOND,
    Math.min(MAX_GYROSCOPE_RATE_DEGREES_PER_SECOND, value),
  );
}

function gravityTilt(vector: Vector3) {
  return {
    pitch:
      (Math.atan2(
        -vector.x,
        Math.hypot(vector.y, vector.z),
      ) *
        180) /
      Math.PI,
    roll: (Math.atan2(vector.y, vector.z) * 180) / Math.PI,
  };
}

function closestGravityTilt(vector: Vector3, pitch: number, roll: number) {
  const normal = gravityTilt(vector);
  const inverted = gravityTilt({ x: -vector.x, y: -vector.y, z: -vector.z });
  const normalDistance =
    Math.abs(angleDelta(normal.pitch, pitch)) +
    Math.abs(angleDelta(normal.roll, roll));
  const invertedDistance =
    Math.abs(angleDelta(inverted.pitch, pitch)) +
    Math.abs(angleDelta(inverted.roll, roll));
  return normalDistance <= invertedDistance ? normal : inverted;
}

function screenRelativeTilt(pitch: number, roll: number, orientation: number) {
  switch (orientation) {
    case 90:
      return { pitch: roll, roll: -pitch };
    case 180:
    case -180:
      return { pitch: -pitch, roll: -roll };
    case -90:
    case 270:
      return { pitch: -roll, roll: pitch };
    default:
      return { pitch, roll };
  }
}

export class PhoneMotionFusion {
  private lastTimestampSeconds: number | null = null;
  private yaw = 0;
  private pitch = 0;
  private roll = 0;
  private initialized = false;

  reset() {
    this.lastTimestampSeconds = null;
    this.yaw = 0;
    this.pitch = 0;
    this.roll = 0;
    this.initialized = false;
  }

  feed(
    measurement: PhoneMotionMeasurement,
    timestampSeconds: number,
    platform: "ios" | "android" = "ios",
  ): FusedMotionSample | null {
    const { rotation, rotationRate, acceleration, accelerationIncludingGravity } = measurement;
    if (
      !Number.isFinite(timestampSeconds) ||
      !Number.isFinite(rotation.alpha) ||
      !Number.isFinite(rotation.beta) ||
      !Number.isFinite(rotation.gamma)
    ) {
      return null;
    }

    const measuredYaw = rotation.alpha * DEGREES_PER_RADIAN;
    const measuredPitch = rotation.beta * DEGREES_PER_RADIAN;
    const measuredRoll = rotation.gamma * DEGREES_PER_RADIAN;
    const hasGravityVector = isFiniteVector(accelerationIncludingGravity);
    const gravityMagnitude = hasGravityVector
      ? magnitude(accelerationIncludingGravity)
      : null;
    const linearAccelerationMagnitude = isFiniteVector(acceleration)
      ? magnitude(acceleration)
      : gravityMagnitude === null
        ? 0
        : Math.abs(gravityMagnitude - GRAVITY_METERS_PER_SECOND);

    if (!this.initialized || this.lastTimestampSeconds === null) {
      this.yaw = measuredYaw;
      this.pitch = measuredPitch;
      this.roll = measuredRoll;
      this.initialized = true;
      this.lastTimestampSeconds = timestampSeconds;
      const tilt = screenRelativeTilt(this.pitch, this.roll, measurement.orientation);
      return {
        yawDeg: this.yaw,
        pitchDeg: tilt.pitch,
        rollDeg: tilt.roll,
        linearAccelerationMagnitude,
      };
    }

    const elapsed = timestampSeconds - this.lastTimestampSeconds;
    this.lastTimestampSeconds = timestampSeconds;
    if (!Number.isFinite(elapsed) || elapsed <= 0 || elapsed > 0.5) {
      this.yaw = measuredYaw;
      this.pitch = measuredPitch;
      this.roll = measuredRoll;
      const tilt = screenRelativeTilt(this.pitch, this.roll, measurement.orientation);
      return {
        yawDeg: this.yaw,
        pitchDeg: tilt.pitch,
        rollDeg: tilt.roll,
        linearAccelerationMagnitude,
      };
    }

    const dt = Math.min(elapsed, MAX_INTEGRATION_INTERVAL_SECONDS);
    const rates = rotationRate ?? { alpha: 0, beta: 0, gamma: 0 };
    const yawRate = platform === "ios" ? rates.alpha : rates.gamma;
    const pitchRate = platform === "ios" ? rates.beta : rates.alpha;
    const rollRate = platform === "ios" ? rates.gamma : rates.beta;
    const predictedYaw = this.yaw + clampRate(yawRate) * dt;
    const predictedPitch = this.pitch + clampRate(pitchRate) * dt;
    const predictedRoll = this.roll + clampRate(rollRate) * dt;
    const attitudeGain = 1 - Math.exp(-dt / LOW_PASS_TIME_CONSTANT_SECONDS);
    const correctionGain = Math.min(ATTITUDE_CORRECTION, attitudeGain);

    this.yaw =
      predictedYaw + angleDelta(measuredYaw, predictedYaw) * correctionGain;
    this.pitch =
      predictedPitch + angleDelta(measuredPitch, predictedPitch) * correctionGain;
    this.roll =
      predictedRoll + angleDelta(measuredRoll, predictedRoll) * correctionGain;

    if (
      hasGravityVector &&
      gravityMagnitude !== null &&
      Math.abs(gravityMagnitude - GRAVITY_METERS_PER_SECOND) <=
        ACCELERATION_STABLE_RANGE
    ) {
      const gravity = closestGravityTilt(
        accelerationIncludingGravity,
        measuredPitch,
        measuredRoll,
      );
      this.pitch += angleDelta(gravity.pitch, this.pitch) * GRAVITY_CORRECTION;
      this.roll += angleDelta(gravity.roll, this.roll) * GRAVITY_CORRECTION;
    }

    const tilt = screenRelativeTilt(this.pitch, this.roll, measurement.orientation);
    return {
      yawDeg: this.yaw,
      pitchDeg: tilt.pitch,
      rollDeg: tilt.roll,
      linearAccelerationMagnitude,
    };
  }
}
