/**
 * Telemetry frame schema of the TrackerPro server, used by the simulated server behind the A7670E
 * so uploads are accepted / rejected exactly like POST /api/v1/telemetry would.
 *
 * Source of truth: TackerPro/next-server/src/lib/telemetry-schema.ts (copied verbatim, keep in sync).
 */
import { z } from "zod";

const unknownable = <T extends z.ZodType>(schema: T) => schema.nullable().default(null);
const num = () => unknownable(z.number());
const flag = () => unknownable(z.boolean());

const vector3 = z.object({ x: z.number(), y: z.number(), z: z.number() });
const tire = z.object({ pressurePsi: num(), temperature: num() });
const troubleCode = z.union([z.string(), z.object({ code: z.string(), description: z.string().optional() })]);

export const telemetryFrameSchema = z.object({
  deviceId: z.string().trim().min(1),
  vehicleId: z.string().optional(),
  timestamp: z.coerce.date(),
  location: z.object({
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    altitude: z.number(),
    heading: z.number().min(0).max(360),
    accuracy: unknownable(z.number().min(0)),
    satellites: z.number().int().min(0),
    gpsFix: z.boolean(),
  }),
  vehicle: z.object({
    speed: z.number().min(0),
    rpm: unknownable(z.number().min(0)),
    odometer: z.number().min(0),
    ignition: z.boolean(),
    engineRunning: z.boolean(),
    gear: z.string(),
    gearNumber: unknownable(z.number().int()),
    parkingBrake: flag(),
    throttlePosition: num(),
    acceleratorPedalPosition: num(),
    brakePedalPressed: z.boolean(),
  }),
  fuel: z.object({
    type: z.string(),
    levelPercentage: unknownable(z.number().min(0).max(100)),
    remainingLiters: unknownable(z.number().min(0)),
    tankCapacityLiters: z.number().min(0),
    consumptionLitersPerHour: unknownable(z.number().min(0)),
    instantFuelEconomy: unknownable(z.number().min(0)),
    averageFuelEconomy: z.number().min(0),
    estimatedRangeKm: unknownable(z.number().min(0)),
    lowFuelWarning: flag(),
  }),
  engine: z.object({
    coolantTemperature: num(),
    oilTemperature: num(),
    oilPressureKpa: num(),
    oilLevelPercentage: num(),
    engineLoad: num(),
    intakeAirTemperature: num(),
    intakeManifoldPressureKpa: num(),
    massAirFlowGramsPerSecond: num(),
    timingAdvance: num(),
    engineRuntimeSeconds: z.number(),
    engineHours: z.number(),
    checkEngineLight: flag(),
  }),
  electrical: z.object({
    batteryVoltage: num(),
    batteryCurrentAmps: num(),
    batteryChargePercentage: num(),
    chargingSystemActive: flag(),
  }),
  doors: z.object({
    frontLeftOpen: flag(),
    frontRightOpen: flag(),
    rearLeftOpen: flag(),
    rearRightOpen: flag(),
    trunkOpen: flag(),
    hoodOpen: flag(),
    locked: flag(),
  }),
  lights: z.object({
    headlights: flag(),
    highBeam: flag(),
    fogLights: flag(),
    brakeLights: flag(),
    leftIndicator: flag(),
    rightIndicator: flag(),
    hazardLights: flag(),
    daytimeRunningLights: flag(),
  }),
  tires: z.object({
    frontLeft: tire,
    frontRight: tire,
    rearLeft: tire,
    rearRight: tire,
    lowPressureWarning: flag(),
  }),
  safety: z.object({
    driverSeatbeltFastened: flag(),
    passengerSeatbeltFastened: flag(),
    absActive: flag(),
    tractionControlActive: flag(),
    stabilityControlActive: flag(),
    airbagWarning: flag(),
    brakeSystemWarning: flag(),
  }),
  environment: z.object({
    outsideTemperature: num(),
    cabinTemperature: num(),
    acRunning: flag(),
    acTargetTemperature: num(),
  }),
  hybrid: z.object({
    isHybrid: z.boolean(),
    batteryChargePercentage: num(),
    batteryTemperature: num(),
    batteryVoltage: num(),
    electricMotorRpm: num(),
    electricMotorPowerKw: num(),
    regenerativeBrakingActive: flag(),
    evModeActive: flag(),
    drivingMode: unknownable(z.string()),
  }),
  motion: z.object({
    accelerometer: vector3,
    gyroscope: vector3,
    pitch: z.number(),
    roll: z.number(),
    acceleration: z.number(),
    isMoving: z.boolean(),
  }),
  drivingEvents: z.object({
    harshBraking: z.boolean(),
    harshAcceleration: z.boolean(),
    harshCornering: z.boolean(),
    overspeeding: z.boolean(),
    impactDetected: z.boolean(),
  }),
  trip: z.object({
    tripId: z.string().min(1),
    status: z.string(),
    startedAt: z.coerce.date(),
    distanceKm: z.number().min(0),
    durationSeconds: z.number().min(0),
    idleTimeSeconds: z.number().min(0),
    averageSpeed: z.number().min(0),
    maximumSpeed: z.number().min(0),
    fuelConsumedLiters: z.number().min(0),
    harshBrakingCount: z.number().int().min(0),
    harshAccelerationCount: z.number().int().min(0),
    drivingScore: z.number().min(0).max(100),
  }),
  diagnostics: z.object({
    activeDtcCount: unknownable(z.number().int().min(0)),
    activeDtcs: z.array(troubleCode),
    pendingDtcs: z.array(troubleCode),
    vehicleHealthScore: unknownable(z.number().min(0).max(100)),
  }),
  connectivity: z.object({
    networkType: z.string(),
    networkOperator: unknownable(z.string()),
    signalStrengthDbm: num(),
    simConnected: z.boolean(),
    internetConnected: z.boolean(),
    canBusConnected: z.boolean(),
  }),
  device: z.object({
    firmwareVersion: z.string(),
    hardwareVersion: z.string(),
    externalPowerConnected: z.boolean(),
    backupBatteryPercentage: z.number().min(0).max(100),
    temperature: z.number(),
    uptimeSeconds: z.number().min(0),
    bufferedRecords: z.number().int().min(0),
  }),
});

export type TelemetryFrame = z.infer<typeof telemetryFrameSchema>;

/** Same as the server's parseIngestBody: one frame, or { frames: [...] } with 1–500 frames. */
export function parseIngestBody(body: unknown) {
  if (body && typeof body === "object" && "frames" in body) {
    return z.object({ frames: z.array(telemetryFrameSchema).min(1).max(500) }).safeParse(body);
  }
  const one = telemetryFrameSchema.safeParse(body);
  return one.success ? ({ success: true, data: { frames: [one.data] } } as const) : one;
}

export function formatIssues(issues: z.core.$ZodIssue[], max = 3) {
  return issues
    .slice(0, max)
    .map((i) => `${i.path.join(".") || "(body)"}: ${i.message}`)
    .join(" · ");
}

/**
 * Field coverage of one frame (as the device sent it, before server defaults): every leaf the
 * schema defines, and which ones were null / missing.
 */
export function coverage(frame: unknown) {
  const nulls: string[] = [];
  let total = 0;
  const walk = (shape: z.ZodRawShape, val: unknown, path: string) => {
    for (const [k, s] of Object.entries(shape)) {
      const p = path ? `${path}.${k}` : k;
      const v = val && typeof val === "object" ? (val as Record<string, unknown>)[k] : undefined;
      let inner = s as z.ZodType;
      // unwrap default / nullable / optional to find nested objects
      for (let i = 0; i < 4; i++) {
        const def = (inner as unknown as { def?: { innerType?: z.ZodType } }).def;
        if (def?.innerType) inner = def.innerType;
        else break;
      }
      if (inner instanceof z.ZodObject && !p.endsWith("accelerometer") && !p.endsWith("gyroscope")) {
        walk(inner.shape, v, p);
        continue;
      }
      if (k === "vehicleId") continue;
      total++;
      if (v === null || v === undefined) nulls.push(p);
    }
  };
  walk(telemetryFrameSchema.shape, frame, "");
  return { total, known: total - nulls.length, nulls };
}
