import {
  BATTERY_FULL_RUNTIME_STD_SEC,
  BatteryPowerMode,
} from './batteryAndCharging';

export type JointId = 'J1' | 'J2' | 'J3' | 'J4' | 'J5' | 'G';
export type OnboardCameraFeedId =
  | 'front'
  | 'frontLeft'
  | 'left'
  | 'rearLeft'
  | 'rear'
  | 'rearRight'
  | 'right'
  | 'frontRight'
  | 'gripper';
export type CameraFeedId = OnboardCameraFeedId | 'security';

export const CAMERA_FEED_ORDER: CameraFeedId[] = [
  'front',
  'frontLeft',
  'left',
  'rearLeft',
  'rear',
  'rearRight',
  'right',
  'frontRight',
  'gripper',
  'security',
];

export interface ArmJointAngles {
  J1: number; // Base yaw (rad), 0 = forward
  J2: number; // Shoulder pitch delta from CAD home (rad)
  J3: number; // Elbow pitch delta from CAD home (rad)
  J4: number; // Wrist pitch delta from CAD home (rad)
  J5: number; // Wrist roll (rad)
  G: number;  // Gripper opening [0..1]
}

export interface RobotMotionState {
  wheelDrive: -1 | 0 | 1;
  steerTarget: number; // rad [-0.45..0.45]
  headlightsOn: boolean;
  roomLightsOn: boolean;
  lidarActive: boolean;
  activeCam: CameraFeedId;
  securityPan: number;  // rad [-1.15..1.15] around corner aim
  securityTilt: number; // rad [-0.55..0.35] pitch relative to downward aim
  selectedJoint: JointId;
  joints: ArmJointAngles;
  controlsHidden: boolean;
  batteryPercent: number;
  batteryMode: BatteryPowerMode;
  isCharging: boolean;
  autoChargeActive: boolean;
  remainingRuntimeSec: number;
  chargeRemainingSec: number;
}

export const JOINT_LIMITS: Record<JointId, { min: number; max: number; step: number; speed: number }> = {
  J1: { min: -Math.PI, max: Math.PI, step: 0.22, speed: 1.5 },
  J2: { min: -0.95, max: 1.42, step: 0.16, speed: 1.25 },
  J3: { min: -1.35, max: 1.35, step: 0.18, speed: 1.35 },
  J4: { min: -1.65, max: 1.65, step: 0.2, speed: 1.5 },
  J5: { min: -Math.PI, max: Math.PI, step: 0.28, speed: 1.8 },
  G: { min: 0, max: 1, step: 0.18, speed: 1.25 },
};

export const HOME_JOINTS: ArmJointAngles = {
  J1: 0,
  J2: 0,
  J3: 0,
  J4: 0,
  J5: 0,
  G: 0.65,
};

export function createInitialMotionState(): RobotMotionState {
  return {
    wheelDrive: 0,
    steerTarget: 0,
    headlightsOn: false,
    roomLightsOn: true,
    lidarActive: true,
    activeCam: 'front',
    securityPan: 0,
    securityTilt: 0,
    selectedJoint: 'J2',
    joints: { ...HOME_JOINTS },
    controlsHidden: false,
    batteryPercent: 100,
    batteryMode: 'std',
    isCharging: false,
    autoChargeActive: false,
    remainingRuntimeSec: BATTERY_FULL_RUNTIME_STD_SEC,
    chargeRemainingSec: 0,
  };
}

export function clampJointValue(joint: JointId, value: number): number {
  const { min, max } = JOINT_LIMITS[joint];
  return Math.max(min, Math.min(max, value));
}

export function adjustJointValue(
  joints: ArmJointAngles,
  joint: JointId,
  delta: number,
): ArmJointAngles {
  return {
    ...joints,
    [joint]: clampJointValue(joint, joints[joint] + delta),
  };
}

export function stepSteerTarget(current: number, direction: -1 | 0 | 1): number {
  if (direction === 0) return 0;
  const next = current + direction * 0.22;
  return Math.max(-0.44, Math.min(0.44, next));
}

export function cycleCameraFeed(current: CameraFeedId): CameraFeedId {
  const idx = CAMERA_FEED_ORDER.indexOf(current);
  if (idx < 0) return 'front';
  return CAMERA_FEED_ORDER[(idx + 1) % CAMERA_FEED_ORDER.length];
}

export function clampSecurityPan(pan: number): number {
  return Math.max(-1.15, Math.min(1.15, pan));
}

export function clampSecurityTilt(tilt: number): number {
  return Math.max(-0.55, Math.min(0.35, tilt));
}
