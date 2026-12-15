import { CAMERA_FEED_ORDER, JOINT_LIMITS } from '../robot/armControl';
import type { ArmJointAngles, CameraFeedId, RobotMotionState } from '../robot/armControl';
import type { MovableBoxState } from '../warehouse/boxesAndBin';
import { BALL_RADIUS } from '../warehouse/ballsAndHoles';
import type { BallState } from '../warehouse/ballsAndHoles';
import { ROBOT_MAX_SPEED } from '../warehouse/navigation';
import type { RobotPose as SimulationRobotPose } from '../warehouse/navigation';
import type { ObstacleBox } from '../warehouse/facilityLayout';

export const ROBOT_STATE_SCHEMA_VERSION = '1.0' as const;
export const DEFAULT_ROBOT_ID = 'mobirdt-sim-01';
export const ROBOT_STATE_UPDATE_INTERVAL_MS = 500;
export const MIN_ROBOT_STATE_UPDATE_INTERVAL_MS = 250;
export const MAX_ROBOT_STATE_UPDATE_INTERVAL_MS = 5000;

export type RobotMode = 'manual' | 'auto_charge';

export interface RobotPose {
  x: number;
  z: number;
  headingRad: number;
  wheelSpinRad: number;
}

export interface VehicleState {
  driveInput: -1 | 0 | 1;
  speedMps: number;
  steeringAngleRad: number;
}

export interface ArmState {
  jointPositionsRad: Pick<ArmJointAngles, 'J1' | 'J2' | 'J3' | 'J4' | 'J5'>;
  moving: boolean;
}

export interface GripperState {
  openingRatio: number;
  heldObjectId: string | null;
  heldObjectKind: 'box' | 'ball' | null;
}

export interface BatteryState {
  percent: number;
  powerMode: 'std' | 'eco';
  charging: boolean;
  depleted: boolean;
  remainingRuntimeSec: number;
  chargeRemainingSec: number;
}

export interface SensorState {
  lidarEnabled: boolean;
  lidarMaxRangeM: number;
  lidarRayCount: number;
  activeCameraFeed: CameraFeedId;
  cameraFrameCaptureAvailable: false;
}

export interface Position3D {
  x: number;
  y: number;
  z: number;
}

export interface BoxWorldObject {
  id: string;
  kind: 'box';
  position: Position3D;
  yawRad: number;
  dimensionsM: { width: number; height: number; depth: number };
  held: boolean;
  tone: 'light' | 'dark';
}

export interface BallWorldObject {
  id: string;
  kind: 'ball';
  position: Position3D;
  radiusM: number;
  color: BallState['colorName'];
  held: boolean;
  inHoleId: string | null;
  inCollectionBox: boolean;
}

export type WorldObject = BoxWorldObject | BallWorldObject;

export interface StaticObstacleState {
  id: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  heightM: number;
  kind: string;
}

export interface WorldState {
  objects: WorldObject[];
  obstacles: StaticObstacleState[];
  trackedObjects?: TrackedWorldObject[];
}

export interface TrackedWorldObject {
  trackId: string;
  objectClass: string;
  cameraId: string;
  lifecycle: 'OBSERVED' | 'TRACKED' | 'STALE' | 'LOST' | 'PICKED' | 'PLACED';
  confidence: number;
  estimate: Position3D | null;
  localizationSource: 'camera_estimate' | 'raycast' | 'sim_ground_truth' | null;
  localizationQuality: number | null;
}

export interface RobotState {
  pose: RobotPose;
  vehicle: VehicleState;
  arm: ArmState;
  gripper: GripperState;
  battery: BatteryState;
  sensors: SensorState;
  mode: RobotMode;
  world: WorldState;
}

export interface StateUpdateMessage {
  schemaVersion: typeof ROBOT_STATE_SCHEMA_VERSION;
  robotId: string;
  sourceSessionId: string;
  timestamp: string;
  sequenceNumber: number;
  state: RobotState;
}

export interface RobotStateSerializationInput {
  robotPose: SimulationRobotPose;
  currentSpeedMps: number;
  driveInput: -1 | 0 | 1;
  currentSteeringAngleRad: number;
  currentJoints: ArmJointAngles;
  targetJoints: ArmJointAngles;
  motionState: RobotMotionState;
  lidarMaxRangeM: number;
  lidarRayCount: number;
  boxes: MovableBoxState[];
  balls: BallState[];
  obstacles: ObstacleBox[];
}

export function clampRobotStateUpdateInterval(value: string | undefined): number {
  if (value === undefined || value.trim() === '') {
    return ROBOT_STATE_UPDATE_INTERVAL_MS;
  }

  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return ROBOT_STATE_UPDATE_INTERVAL_MS;
  }

  return Math.min(
    MAX_ROBOT_STATE_UPDATE_INTERVAL_MS,
    Math.max(MIN_ROBOT_STATE_UPDATE_INTERVAL_MS, Math.floor(parsed)),
  );
}

export function serializeRobotState(input: RobotStateSerializationInput): RobotState {
  const heldBall = input.balls.find((ball) => ball.held);
  const heldBox = input.boxes.find((box) => box.held);
  const heldObject = heldBall ?? heldBox;
  const jointIds: (keyof ArmJointAngles)[] = ['J1', 'J2', 'J3', 'J4', 'J5', 'G'];
  const armMoving = jointIds.some(
    (joint) => Math.abs(input.currentJoints[joint] - input.targetJoints[joint]) > 0.0008,
  );

  return {
    pose: {
      x: input.robotPose.x,
      z: input.robotPose.z,
      headingRad: input.robotPose.heading,
      wheelSpinRad: input.robotPose.wheelSpin,
    },
    vehicle: {
      driveInput: input.driveInput,
      speedMps: input.currentSpeedMps,
      steeringAngleRad: input.currentSteeringAngleRad,
    },
    arm: {
      jointPositionsRad: {
        J1: input.currentJoints.J1,
        J2: input.currentJoints.J2,
        J3: input.currentJoints.J3,
        J4: input.currentJoints.J4,
        J5: input.currentJoints.J5,
      },
      moving: armMoving,
    },
    gripper: {
      openingRatio: input.currentJoints.G,
      heldObjectId: heldObject?.id ?? null,
      heldObjectKind: heldBall ? 'ball' : heldBox ? 'box' : null,
    },
    battery: {
      percent: input.motionState.batteryPercent,
      powerMode: input.motionState.batteryMode,
      charging: input.motionState.isCharging,
      depleted:
        input.motionState.batteryPercent <= 0.01 && !input.motionState.isCharging,
      remainingRuntimeSec: input.motionState.remainingRuntimeSec,
      chargeRemainingSec: input.motionState.chargeRemainingSec,
    },
    sensors: {
      lidarEnabled: input.motionState.lidarActive,
      lidarMaxRangeM: input.lidarMaxRangeM,
      lidarRayCount: input.lidarRayCount,
      activeCameraFeed: input.motionState.activeCam,
      cameraFrameCaptureAvailable: false,
    },
    mode: input.motionState.autoChargeActive ? 'auto_charge' : 'manual',
    world: {
      objects: [
        ...input.boxes.map((box): BoxWorldObject => ({
          id: box.id,
          kind: 'box',
          position: { x: box.x, y: box.y, z: box.z },
          yawRad: box.yaw,
          dimensionsM: { width: box.w, height: box.h, depth: box.d },
          held: box.held,
          tone: box.tone,
        })),
        ...input.balls.map((ball): BallWorldObject => ({
          id: ball.id,
          kind: 'ball',
          position: { x: ball.x, y: ball.y, z: ball.z },
          radiusM: BALL_RADIUS,
          color: ball.colorName,
          held: ball.held,
          inHoleId: ball.inHoleId,
          inCollectionBox: ball.inCollectionBox,
        })),
      ],
      obstacles: input.obstacles.map((obstacle) => ({
        id: obstacle.id,
        minX: obstacle.minX,
        maxX: obstacle.maxX,
        minZ: obstacle.minZ,
        maxZ: obstacle.maxZ,
        heightM: obstacle.height,
        kind: obstacle.kind,
      })),
      trackedObjects: [],
    },
  };
}

export function validateStateUpdateMessage(message: StateUpdateMessage): void {
  if (message.schemaVersion !== ROBOT_STATE_SCHEMA_VERSION) {
    throw new Error(`Unsupported robot state schema version: ${message.schemaVersion}`);
  }
  if (!message.robotId.trim() || !message.sourceSessionId.trim()) {
    throw new Error('Robot ID and source session ID must not be empty');
  }
  if (!Number.isSafeInteger(message.sequenceNumber) || message.sequenceNumber < 1) {
    throw new Error('Sequence number must be a positive safe integer');
  }
  if (!Number.isFinite(Date.parse(message.timestamp))) {
    throw new Error('Timestamp must be a valid ISO date-time');
  }
  const { state } = message;
  assertFiniteNumbers(state);
  if (Math.abs(state.vehicle.speedMps) > ROBOT_MAX_SPEED) {
    throw new Error('Vehicle speed exceeds the simulation limit');
  }
  if (Math.abs(state.vehicle.steeringAngleRad) > 0.44) {
    throw new Error('Steering angle exceeds the simulation limit');
  }
  for (const joint of ['J1', 'J2', 'J3', 'J4', 'J5'] as const) {
    const position = state.arm.jointPositionsRad[joint];
    const limits = JOINT_LIMITS[joint];
    if (position < limits.min || position > limits.max) {
      throw new Error(`${joint} joint position exceeds the simulation limits`);
    }
  }
  if (state.gripper.openingRatio < 0 || state.gripper.openingRatio > 1) {
    throw new Error('Gripper opening ratio must be between 0 and 1');
  }
  if (
    state.battery.percent < 0 ||
    state.battery.percent > 100
  ) {
    throw new Error('Battery percentage must be between 0 and 100');
  }
  if (
    state.battery.depleted !==
    (state.battery.percent <= 0.01 && !state.battery.charging)
  ) {
    throw new Error('Battery depleted flag conflicts with charge telemetry');
  }
  if (!CAMERA_FEED_ORDER.includes(state.sensors.activeCameraFeed)) {
    throw new Error('Active camera feed is not supported');
  }
  if (state.sensors.cameraFrameCaptureAvailable !== false) {
    throw new Error('Camera frame capture is not available in the simulation');
  }

  const objectIds = state.world.objects.map((object) => object.id);
  if (new Set(objectIds).size !== objectIds.length) {
    throw new Error('World object IDs must be unique');
  }
  const heldObjects = state.world.objects.filter((object) => object.held);
  if (heldObjects.length > 1) {
    throw new Error('The simulated gripper cannot hold multiple objects');
  }
  const heldObject = heldObjects[0];
  if (
    (state.gripper.heldObjectId === null) !==
      (state.gripper.heldObjectKind === null) ||
    (heldObject?.id ?? null) !== state.gripper.heldObjectId ||
    (heldObject?.kind ?? null) !== state.gripper.heldObjectKind
  ) {
    throw new Error('Gripper-held object must match the world object state');
  }
}

function assertFiniteNumbers(value: unknown, path = 'state'): void {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error(`${path} must contain only finite numbers`);
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertFiniteNumbers(item, `${path}[${index}]`));
    return;
  }
  if (typeof value === 'object' && value !== null) {
    for (const [key, item] of Object.entries(value)) {
      assertFiniteNumbers(item, `${path}.${key}`);
    }
  }
}
