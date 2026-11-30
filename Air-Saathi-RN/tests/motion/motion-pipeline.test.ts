import { describe, expect, it } from "vitest";
import { AirPodsGestureDetector, type SpatialGesture } from "../../src/GestureDetector";
import { isSpatialGestureAllowed } from "../../src/GesturePolicy";
import { PhoneMotionFusion, type PhoneMotionMeasurement } from "../../src/MotionPipeline";

const GRAVITY = 9.80665;
const radians = (degrees: number) => (degrees * Math.PI) / 180;

function phoneSample(options: {
  yaw?: number;
  pitch?: number;
  roll?: number;
  yawRate?: number;
  pitchRate?: number;
  rollRate?: number;
  linearAcceleration?: { x: number; y: number; z: number };
  gravity?: { x: number; y: number; z: number } | null;
  orientation?: number;
  platform?: "ios" | "android";
} = {}): PhoneMotionMeasurement {
  const rotationRate =
    options.platform === "android"
      ? {
          alpha: options.pitchRate ?? 0,
          beta: options.rollRate ?? 0,
          gamma: options.yawRate ?? 0,
        }
      : {
          alpha: options.yawRate ?? 0,
          beta: options.pitchRate ?? 0,
          gamma: options.rollRate ?? 0,
        };
  return {
    rotation: {
      alpha: radians(options.yaw ?? 0),
      beta: radians(options.pitch ?? 0),
      gamma: radians(options.roll ?? 0),
    },
    rotationRate,
    acceleration: options.linearAcceleration ?? { x: 0, y: 0, z: 0 },
    accelerationIncludingGravity:
      options.gravity === undefined ? { x: 0, y: 0, z: GRAVITY } : options.gravity,
    orientation: options.orientation ?? 0,
  };
}

function replay(
  detector: AirPodsGestureDetector,
  samples: Array<{
    yaw?: number;
    pitch?: number;
    roll?: number;
    acceleration?: number;
  }>,
  startAt = 640,
) {
  samples.forEach((sample, index) => {
    detector.feed(
      {
        yawDeg: sample.yaw ?? 0,
        pitchDeg: sample.pitch ?? 0,
        rollDeg: sample.roll ?? 0,
        linearAccelerationMagnitude: sample.acceleration ?? 0,
      },
      startAt + index * 80,
    );
  });
}

function calibratedDetector() {
  const detections: Array<{ gesture: SpatialGesture; confidence: number }> = [];
  const detector = new AirPodsGestureDetector((gesture, confidence) => {
    detections.push({ gesture, confidence });
  });
  for (let index = 0; index < 8; index += 1) {
    detector.feed({ yawDeg: 0, pitchDeg: 0, rollDeg: 0 }, index * 80);
  }
  expect(detector.isCalibrated).toBe(true);
  return { detector, detections };
}

describe("phone motion fusion", () => {
  it("integrates gyroscope rates and corrects against measured attitude", () => {
    const fusion = new PhoneMotionFusion();
    expect(fusion.feed(phoneSample(), 1)?.yawDeg).toBe(0);
    const sample = fusion.feed(
      phoneSample({ yaw: 9.6, yawRate: 120 }),
      1.08,
    );
    expect(sample?.yawDeg).toBeCloseTo(9.6, 1);
  });

  it("uses the platform-specific Expo gyroscope axis mapping on Android", () => {
    const fusion = new PhoneMotionFusion();
    fusion.feed(phoneSample({ platform: "android" }), 1, "android");
    const sample = fusion.feed(
      phoneSample({ yaw: 9.6, yawRate: 120, platform: "android" }),
      1.08,
      "android",
    );
    expect(sample?.yawDeg).toBeCloseTo(9.6, 1);
  });

  it("keeps attitude and gyro gestures available without a gravity vector", () => {
    const fusion = new PhoneMotionFusion();
    fusion.feed(phoneSample({ gravity: null }), 1, "android");
    const sample = fusion.feed(
      phoneSample({ yaw: 9.6, yawRate: 120, gravity: null, platform: "android" }),
      1.08,
      "android",
    );
    expect(sample?.yawDeg).toBeCloseTo(9.6, 1);
    expect(sample?.linearAccelerationMagnitude).toBe(0);
  });

  it("uses gravity to stabilize pitch and roll estimates when acceleration is steady", () => {
    const fusion = new PhoneMotionFusion();
    fusion.feed(phoneSample(), 1);
    const gravityTilt = fusion.feed(
      phoneSample({
        gravity: {
          x: -Math.sin(radians(20)) * GRAVITY,
          y: Math.sin(radians(15)) * GRAVITY,
          z: Math.cos(radians(20)) * GRAVITY,
        },
      }),
      1.08,
    );
    expect(gravityTilt?.pitchDeg).toBeGreaterThan(0);
    expect(gravityTilt?.rollDeg).toBeGreaterThan(0);
  });

  it("handles both gravity vector signs without a false half-turn", () => {
    const fusion = new PhoneMotionFusion();
    fusion.feed(
      phoneSample({ gravity: { x: 0, y: 0, z: -GRAVITY } }),
      1,
    );
    const still = fusion.feed(
      phoneSample({ gravity: { x: 0, y: 0, z: -GRAVITY } }),
      1.08,
    );
    expect(Math.abs(still?.pitchDeg ?? 999)).toBeLessThan(1);
    expect(Math.abs(still?.rollDeg ?? 999)).toBeLessThan(1);
  });

  it.each([
    [0, 20, 10, 20, 10],
    [90, 20, 10, 10, -20],
    [180, 20, 10, -20, -10],
    [-90, 20, 10, -10, 20],
  ])(
    "normalizes pitch and roll for screen orientation %i degrees",
    (orientation, inputPitch, inputRoll, expectedPitch, expectedRoll) => {
      const fusion = new PhoneMotionFusion();
      const result = fusion.feed(
        phoneSample({
          pitch: inputPitch,
          roll: inputRoll,
          orientation,
        }),
        1,
      );
      expect(result?.pitchDeg).toBe(expectedPitch);
      expect(result?.rollDeg).toBe(expectedRoll);
    },
  );

  it("recovers from stale timestamps without integrating a large rotation jump", () => {
    const fusion = new PhoneMotionFusion();
    fusion.feed(phoneSample(), 1);
    const recovered = fusion.feed(phoneSample({ yaw: 45, yawRate: 500 }), 2);
    expect(recovered?.yawDeg).toBeCloseTo(45, 5);
  });
});

describe("replayed gesture samples", () => {
  it("recognizes a deliberate right turn with confidence", () => {
    const { detector, detections } = calibratedDetector();
    replay(detector, [
      { yaw: 0 }, { yaw: -3 }, { yaw: -7 }, { yaw: -11 }, { yaw: -15 },
      { yaw: -19 }, { yaw: -23 }, { yaw: -27 }, { yaw: -30 }, { yaw: -30 },
      { yaw: -30 }, { yaw: -30 },
    ]);
    expect(detections[0]?.gesture).toBe("turn-right");
    expect(detections[0]?.confidence).toBeGreaterThanOrEqual(0.76);
  });

  it("recognizes repeated pitch nods, yaw shakes and roll shakes", () => {
    const scenarios: Array<{ axis: "pitch" | "yaw" | "roll"; gesture: SpatialGesture }> = [
      { axis: "pitch", gesture: "nod" },
      { axis: "yaw", gesture: "shake" },
      { axis: "roll", gesture: "shake" },
    ];

    for (const { axis, gesture } of scenarios) {
      const { detector, detections } = calibratedDetector();
      const samples = Array.from({ length: 19 }, (_, index) => {
        const swing = 32 * Math.sin((2 * Math.PI * 1.5 * index * 80) / 1000);
        return {
          yaw: axis === "yaw" ? swing : 0,
          pitch: axis === "pitch" ? swing : 0,
          roll: axis === "roll" ? swing : 0,
        };
      });
      replay(detector, samples);
      expect(detections.some((detection) => detection.gesture === gesture), axis).toBe(true);
    }
  });

  it("waits for stable samples before calibration and adapts to calibration noise", () => {
    const unstable = new AirPodsGestureDetector(() => undefined);
    for (let index = 0; index < 8; index += 1) {
      unstable.feed(
        { yawDeg: index * 3, pitchDeg: 0, rollDeg: 0 },
        index * 80,
      );
    }
    expect(unstable.isCalibrated).toBe(false);

    const detections: SpatialGesture[] = [];
    const noisy = new AirPodsGestureDetector((gesture) => detections.push(gesture));
    const calibrationNoise = [-4, 0, 4, -4, 0, 4, -4, 0];
    calibrationNoise.forEach((yawDeg, index) => {
      noisy.feed({ yawDeg, pitchDeg: 0, rollDeg: 0 }, index * 80);
    });
    expect(noisy.isCalibrated).toBe(true);
    replay(
      noisy,
      [
        { yaw: 0 }, { yaw: -3 }, { yaw: -6 }, { yaw: -9 }, { yaw: -12 },
        { yaw: -15 }, { yaw: -18 }, { yaw: -21 }, { yaw: -24 }, { yaw: -24 },
        { yaw: -24 }, { yaw: -24 },
      ],
      640,
    );
    expect(detections).toHaveLength(0);
  });

  it("rejects stillness, calibration movement, a single swing and impact spikes", () => {
    const quiet = calibratedDetector();
    replay(
      quiet.detector,
      Array.from({ length: 24 }, (_, index) => ({
        yaw: index % 2 === 0 ? 1.5 : -1.5,
        pitch: index % 3 === 0 ? 1 : -1,
        roll: index % 2 === 0 ? -1 : 1,
      })),
    );
    expect(quiet.detections).toHaveLength(0);

    const singleSwing = calibratedDetector();
    replay(
      singleSwing.detector,
      Array.from({ length: 18 }, (_, index) => ({
        pitch: 30 * Math.sin((Math.PI * index * 80) / 1400),
      })),
    );
    expect(singleSwing.detections).toHaveLength(0);

    const impact = calibratedDetector();
    replay(impact.detector, [
      { pitch: 35, acceleration: 9 },
      ...Array.from({ length: 18 }, () => ({ pitch: 0 })),
    ]);
    expect(impact.detections).toHaveLength(0);
  });

  it("enforces cooldown after a detected gesture", () => {
    const { detector, detections } = calibratedDetector();
    replay(detector, [
      { yaw: 0 }, { yaw: -3 }, { yaw: -7 }, { yaw: -11 }, { yaw: -15 },
      { yaw: -19 }, { yaw: -23 }, { yaw: -27 }, { yaw: -30 }, { yaw: -30 },
      { yaw: -30 }, { yaw: -30 },
    ]);
    replay(
      detector,
      [
        { yaw: -30 }, { yaw: -26 }, { yaw: -22 }, { yaw: -18 }, { yaw: -14 },
        { yaw: -10 }, { yaw: -6 }, { yaw: -2 }, { yaw: 0 }, { yaw: 0 },
        { yaw: 0 }, { yaw: 0 },
      ],
      1200,
    );
    expect(detections.filter((detection) => detection.gesture.startsWith("turn-"))).toHaveLength(1);
  });

  it("reports replay-scenario false positives and misses", () => {
    const cases: Array<{
      expected: SpatialGesture | null;
      samples: Array<{ yaw?: number; pitch?: number; roll?: number }>;
    }> = [
      {
        expected: "turn-right",
        samples: [
          { yaw: 0 }, { yaw: -3 }, { yaw: -7 }, { yaw: -11 }, { yaw: -15 },
          { yaw: -19 }, { yaw: -23 }, { yaw: -27 }, { yaw: -30 }, { yaw: -30 },
          { yaw: -30 }, { yaw: -30 },
        ],
      },
      {
        expected: "nod",
        samples: Array.from({ length: 19 }, (_, index) => ({
          pitch: 32 * Math.sin((2 * Math.PI * 1.5 * index * 80) / 1000),
        })),
      },
      {
        expected: "shake",
        samples: Array.from({ length: 19 }, (_, index) => ({
          roll: 32 * Math.sin((2 * Math.PI * 1.5 * index * 80) / 1000),
        })),
      },
      {
        expected: null,
        samples: Array.from({ length: 24 }, (_, index) => ({
          yaw: index % 2 === 0 ? 1.5 : -1.5,
          pitch: index % 3 === 0 ? 1 : -1,
        })),
      },
      {
        expected: null,
        samples: Array.from({ length: 18 }, (_, index) => ({
          pitch: 30 * Math.sin((Math.PI * index * 80) / 1400),
        })),
      },
    ];

    let truePositives = 0;
    let falsePositives = 0;
    let falseNegatives = 0;
    for (const testCase of cases) {
      const { detector, detections } = calibratedDetector();
      replay(detector, testCase.samples);
      const observed = detections[0]?.gesture ?? null;
      if (testCase.expected === null && observed !== null) falsePositives += 1;
      else if (testCase.expected !== null && observed === null) falseNegatives += 1;
      else if (testCase.expected !== null && observed === testCase.expected) truePositives += 1;
      else if (testCase.expected !== null && observed !== testCase.expected) {
        falsePositives += 1;
        falseNegatives += 1;
      }
    }

    expect({ truePositives, falsePositives, falseNegatives }).toEqual({
      truePositives: 3,
      falsePositives: 0,
      falseNegatives: 0,
    });
  });

  it("applies gestures only in the intended screens and listening state", () => {
    expect(isSpatialGestureAllowed("turn-left", "radar", false)).toBe(true);
    expect(isSpatialGestureAllowed("nod", "map", false)).toBe(true);
    expect(isSpatialGestureAllowed("shake", "gestures", false)).toBe(true);
    expect(isSpatialGestureAllowed("turn-right", "settings", false)).toBe(false);
    expect(isSpatialGestureAllowed("nod", "conversation", false)).toBe(false);
    expect(isSpatialGestureAllowed("shake", "conversation", true)).toBe(true);
    expect(isSpatialGestureAllowed("shake", "conversation", false)).toBe(false);
  });
});
