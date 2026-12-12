import { ArmJointAngles } from './armControl';
import { ROBOT_DIMS } from './kinematics';

export interface ArmCheckpoint {
  name: string;
  x: number;
  y: number;
  z: number;
  radius: number;
}

export interface ArmCollisionResult {
  collided: boolean;
  hitFloor: boolean;
  hitChassis: boolean;
  hitName: string | null;
}

interface LocalAABB {
  name: string;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

const BODY_COLLIDERS: LocalAABB[] = [
  // Main chassis armor deck, tub, and front/rear nose fascias
  {
    name: 'chassis-deck',
    minX: -0.34,
    maxX: 0.34,
    minY: 0.0,
    maxY: 0.455,
    minZ: -0.485,
    maxZ: 0.485,
  },
  // Front-right (-X) LiDAR dome & electronics riser
  {
    name: 'lidar-dome',
    minX: -0.24,
    maxX: 0.08,
    minY: 0.44,
    maxY: 0.585,
    minZ: 0.12,
    maxZ: 0.35,
  },
  // Rear-left (+X) compute module, status beacon & antenna cluster
  {
    name: 'rear-electronics',
    minX: 0.06,
    maxX: 0.28,
    minY: 0.44,
    maxY: 0.72,
    minZ: -0.41,
    maxZ: -0.16,
  },
  // Four corner off-road tires & suspension wishbones
  ...([
    [1, 1],
    [-1, 1],
    [1, -1],
    [-1, -1],
  ] as const).map(([sx, sz]) => ({
    name: `wheel-${sx > 0 ? 'L' : 'R'}${sz > 0 ? 'F' : 'R'}`,
    minX: sx * ROBOT_DIMS.wheel.trackHalfWidth - 0.095,
    maxX: sx * ROBOT_DIMS.wheel.trackHalfWidth + 0.095,
    minY: 0.0,
    maxY: 0.43,
    minZ: sz * ROBOT_DIMS.wheel.wheelbaseHalf - 0.215,
    maxZ: sz * ROBOT_DIMS.wheel.wheelbaseHalf + 0.215,
  })),
];

export function computeArmCheckpointsLocal(joints: ArmJointAngles): ArmCheckpoint[] {
  const { turretCenter, shoulderPivot, elbowPivot, wristPivot, gripperAngleRad } =
    ROBOT_DIMS.arm;

  const shoulderLocalY = shoulderPivot.y - turretCenter.y;
  const shoulderLocalZ = shoulderPivot.z - turretCenter.z;

  const upperDz = elbowPivot.z - shoulderPivot.z;
  const upperDy = elbowPivot.y - shoulderPivot.y;
  const upperLen = Math.hypot(upperDz, upperDy);
  const upperPitchFromUp = Math.atan2(upperDz, upperDy) + joints.J2;

  const elbowY = shoulderLocalY + upperLen * Math.cos(upperPitchFromUp);
  const elbowZ = shoulderLocalZ + upperLen * Math.sin(upperPitchFromUp);

  const foreDz = wristPivot.z - elbowPivot.z;
  const foreDy = wristPivot.y - elbowPivot.y;
  const foreLen = Math.hypot(foreDz, foreDy);
  const forearmBelowHoriz = Math.atan2(-foreDy, foreDz) + joints.J2 + joints.J3;

  const wristY = elbowY - foreLen * Math.sin(forearmBelowHoriz);
  const wristZ = elbowZ + foreLen * Math.cos(forearmBelowHoriz);

  const gripBelowHoriz = -gripperAngleRad + joints.J2 + joints.J3 + joints.J4;
  const gripSin = Math.sin(gripBelowHoriz);
  const gripCos = Math.cos(gripBelowHoriz);

  const yawSin = Math.sin(joints.J1);
  const yawCos = Math.cos(joints.J1);

  const toRobotLocal = (lx: number, ly: number, lz: number) => ({
    x: lx * yawCos + lz * yawSin,
    y: turretCenter.y + ly,
    z: turretCenter.z + (-lx * yawSin + lz * yawCos),
  });

  const checkpoints: ArmCheckpoint[] = [];

  // Elbow hub & upper arm mid-span
  const upperMid = toRobotLocal(
    0,
    shoulderLocalY + upperLen * 0.6 * Math.cos(upperPitchFromUp),
    shoulderLocalZ + upperLen * 0.6 * Math.sin(upperPitchFromUp),
  );
  checkpoints.push({ name: 'upper-mid', ...upperMid, radius: 0.048 });

  const elbowPos = toRobotLocal(0, elbowY, elbowZ);
  checkpoints.push({ name: 'elbow', ...elbowPos, radius: 0.06 });

  // Forearm checkpoints along link
  for (const frac of [0.35, 0.7]) {
    const fy = elbowY - foreLen * frac * Math.sin(forearmBelowHoriz);
    const fz = elbowZ + foreLen * frac * Math.cos(forearmBelowHoriz);
    const fp = toRobotLocal(0, fy, fz);
    checkpoints.push({ name: `forearm-${frac}`, ...fp, radius: 0.046 });
  }

  const wristPos = toRobotLocal(0, wristY, wristZ);
  checkpoints.push({ name: 'wrist', ...wristPos, radius: 0.046 });

  // Gripper palm, pinch pocket, left/right fingers, and tip (after J5 roll)
  const j5Cos = Math.cos(joints.J5);
  const j5Sin = Math.sin(joints.J5);
  const fingerSpread = 0.036 + joints.G * 0.028;

  const gripperPoints: { name: string; gx: number; gy: number; gz: number; r: number }[] = [
    { name: 'palm', gx: 0, gy: 0, gz: 0.068, r: 0.042 },
    { name: 'pinch', gx: 0, gy: 0, gz: 0.115, r: 0.032 },
    { name: 'tip', gx: 0, gy: 0, gz: 0.165, r: 0.02 },
    { name: 'finger-L', gx: fingerSpread, gy: 0, gz: 0.155, r: 0.022 },
    { name: 'finger-R', gx: -fingerSpread, gy: 0, gz: 0.155, r: 0.022 },
  ];

  for (const gp of gripperPoints) {
    const rx = gp.gx * j5Cos - gp.gy * j5Sin;
    const ry = gp.gx * j5Sin + gp.gy * j5Cos;
    const j1Y = wristY + ry * gripCos - gp.gz * gripSin;
    const j1Z = wristZ + ry * gripSin + gp.gz * gripCos;
    const worldLocal = toRobotLocal(rx, j1Y, j1Z);
    checkpoints.push({ name: gp.name, ...worldLocal, radius: gp.r });
  }

  return checkpoints;
}

function sphereIntersectsAABB(
  cx: number,
  cy: number,
  cz: number,
  r: number,
  box: LocalAABB,
): boolean {
  const qx = Math.max(box.minX, Math.min(box.maxX, cx));
  const qy = Math.max(box.minY, Math.min(box.maxY, cy));
  const qz = Math.max(box.minZ, Math.min(box.maxZ, cz));
  const dx = cx - qx;
  const dy = cy - qy;
  const dz = cz - qz;
  return dx * dx + dy * dy + dz * dz < r * r;
}

export function checkArmSelfAndFloorCollision(
  joints: ArmJointAngles,
): ArmCollisionResult {
  const checkpoints = computeArmCheckpointsLocal(joints);

  for (const cp of checkpoints) {
    // Ground floor plane check (allow touching down to ~0.005m floor contact)
    if (cp.y - cp.radius * 0.35 < 0.004) {
      return {
        collided: true,
        hitFloor: true,
        hitChassis: false,
        hitName: `floor:${cp.name}`,
      };
    }

    // Check against chassis deck, LiDAR, rear compute box, and 4 tires
    for (const box of BODY_COLLIDERS) {
      if (sphereIntersectsAABB(cp.x, cp.y, cp.z, cp.radius, box)) {
        return {
          collided: true,
          hitFloor: false,
          hitChassis: true,
          hitName: `${box.name}:${cp.name}`,
        };
      }
    }
  }

  return {
    collided: false,
    hitFloor: false,
    hitChassis: false,
    hitName: null,
  };
}

export function resolveArmJointsWithCollision(
  prevValid: ArmJointAngles,
  desired: ArmJointAngles,
): { joints: ArmJointAngles; collision: ArmCollisionResult } {
  const directCheck = checkArmSelfAndFloorCollision(desired);
  if (!directCheck.collided) {
    return { joints: desired, collision: directCheck };
  }

  // If prevValid itself is clear, bisect smoothly toward desired so arm stops flush outside body/floor
  if (!checkArmSelfAndFloorCollision(prevValid).collided) {
    let lo = 0;
    let hi = 1;
    let best: ArmJointAngles = { ...prevValid };

    for (let i = 0; i < 8; i++) {
      const mid = (lo + hi) * 0.5;
      const cand: ArmJointAngles = {
        J1: prevValid.J1 + (desired.J1 - prevValid.J1) * mid,
        J2: prevValid.J2 + (desired.J2 - prevValid.J2) * mid,
        J3: prevValid.J3 + (desired.J3 - prevValid.J3) * mid,
        J4: prevValid.J4 + (desired.J4 - prevValid.J4) * mid,
        J5: prevValid.J5 + (desired.J5 - prevValid.J5) * mid,
        G: prevValid.G + (desired.G - prevValid.G) * mid,
      };
      if (!checkArmSelfAndFloorCollision(cand).collided) {
        best = cand;
        lo = mid;
      } else {
        hi = mid;
      }
    }
    return { joints: best, collision: directCheck };
  }

  // Emergency lift fallback if somehow initialized inside a boundary
  return {
    joints: {
      ...prevValid,
      J2: Math.max(-0.5, prevValid.J2 - 0.12),
    },
    collision: directCheck,
  };
}
