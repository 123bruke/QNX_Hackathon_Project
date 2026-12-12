import { ObstacleBox, WAREHOUSE_DIMS } from './facilityLayout';
import { ROBOT_DIMS } from '../robot/kinematics';

export interface RobotPose {
  x: number;
  z: number;
  heading: number; // rad, 0 = facing +Z
  wheelSpin: number; // rad cumulative
  steerAngle: number; // rad
}

export interface TrailPoint {
  x: number;
  z: number;
}

export interface LidarHitPoint {
  x: number;
  z: number;
}

export const ROBOT_COLLISION_RADIUS = 0.48;
export const ROBOT_MAX_SPEED = 2.4; // m/s
export const ROBOT_WHEELBASE = ROBOT_DIMS.wheel.wheelbaseHalf * 2; // 0.75m

export function createInitialRobotPose(): RobotPose {
  return {
    x: WAREHOUSE_DIMS.robotSpawn.x,
    z: WAREHOUSE_DIMS.robotSpawn.z,
    heading: WAREHOUSE_DIMS.robotSpawn.heading,
    wheelSpin: 0,
    steerAngle: 0,
  };
}

function clampToFacilityWalls(
  x: number,
  z: number,
  radius: number,
): { x: number; z: number } {
  const minX = -WAREHOUSE_DIMS.halfW + WAREHOUSE_DIMS.wallThickness + radius;
  const maxX = WAREHOUSE_DIMS.halfW - WAREHOUSE_DIMS.wallThickness - radius;
  const minZ = -WAREHOUSE_DIMS.halfD + WAREHOUSE_DIMS.wallThickness + radius;
  const maxZ = WAREHOUSE_DIMS.halfD - WAREHOUSE_DIMS.wallThickness - radius;

  return {
    x: Math.max(minX, Math.min(maxX, x)),
    z: Math.max(minZ, Math.min(maxZ, z)),
  };
}

export function resolveCircleObstacles(
  x: number,
  z: number,
  radius: number,
  obstacles: ObstacleBox[],
): { x: number; z: number } {
  let rx = x;
  let rz = z;

  for (let pass = 0; pass < 2; pass++) {
    const wallClamped = clampToFacilityWalls(rx, rz, radius);
    rx = wallClamped.x;
    rz = wallClamped.z;

    for (const box of obstacles) {
      const closestX = Math.max(box.minX, Math.min(box.maxX, rx));
      const closestZ = Math.max(box.minZ, Math.min(box.maxZ, rz));
      const dx = rx - closestX;
      const dz = rz - closestZ;
      const distSq = dx * dx + dz * dz;

      if (distSq < radius * radius) {
        if (distSq > 1e-8) {
          const dist = Math.sqrt(distSq);
          const overlap = radius - dist;
          rx += (dx / dist) * overlap;
          rz += (dz / dist) * overlap;
        } else {
          // Inside box: push out along nearest edge
          const penLeft = Math.abs(rx - box.minX);
          const penRight = Math.abs(box.maxX - rx);
          const penTop = Math.abs(rz - box.minZ);
          const penBot = Math.abs(box.maxZ - rz);
          const minPen = Math.min(penLeft, penRight, penTop, penBot);
          if (minPen === penLeft) rx = box.minX - radius;
          else if (minPen === penRight) rx = box.maxX + radius;
          else if (minPen === penTop) rz = box.minZ - radius;
          else rz = box.maxZ + radius;
        }
      }
    }
  }

  return clampToFacilityWalls(rx, rz, radius);
}

export function stepVehicleMotionWithCollision(
  pose: RobotPose,
  wheelDrive: -1 | 0 | 1,
  steerAngle: number,
  obstacles: ObstacleBox[],
  dt: number,
): { pose: RobotPose; collided: boolean } {
  const velocity = wheelDrive * ROBOT_MAX_SPEED;
  if (Math.abs(velocity) < 1e-4) {
    return {
      pose: {
        ...pose,
        steerAngle,
      },
      collided: false,
    };
  }

  const ds = velocity * dt;
  // Smooth bicycle-model Ackerman turn rate
  const angularVel =
    Math.abs(steerAngle) > 0.002
      ? (velocity / ROBOT_WHEELBASE) * Math.tan(steerAngle)
      : 0;
  const nextHeading = pose.heading + angularVel * dt;
  const midHeading = (pose.heading + nextHeading) * 0.5;

  const targetX = pose.x + Math.sin(midHeading) * ds;
  const targetZ = pose.z + Math.cos(midHeading) * ds;

  const resolved = resolveCircleObstacles(
    targetX,
    targetZ,
    ROBOT_COLLISION_RADIUS,
    obstacles,
  );

  const collided = Math.hypot(resolved.x - targetX, resolved.z - targetZ) > 0.004;
  const movedDist = Math.hypot(resolved.x - pose.x, resolved.z - pose.z);
  const wheelDelta =
    (movedDist > 1e-5 ? movedDist : Math.abs(ds) * 0.25) /
    ROBOT_DIMS.wheel.radius;

  return {
    pose: {
      x: resolved.x,
      z: resolved.z,
      heading: nextHeading,
      wheelSpin: pose.wheelSpin + wheelDrive * wheelDelta,
      steerAngle,
    },
    collided,
  };
}

export function stepVehicleMotion(
  pose: RobotPose,
  wheelDrive: -1 | 0 | 1,
  steerAngle: number,
  obstacles: ObstacleBox[],
  dt: number,
): RobotPose {
  return stepVehicleMotionWithCollision(pose, wheelDrive, steerAngle, obstacles, dt).pose;
}

export function appendTrailPoint(
  trail: TrailPoint[],
  x: number,
  z: number,
  minSpacing = 0.22,
  maxPoints = 320,
): boolean {
  const last = trail[trail.length - 1];
  if (!last || Math.hypot(x - last.x, z - last.z) >= minSpacing) {
    trail.push({ x, z });
    if (trail.length > maxPoints) {
      trail.shift();
    }
    return true;
  }
  return false;
}

function intersectRayAABB2D(
  ox: number,
  oz: number,
  dx: number,
  dz: number,
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number,
): number | null {
  let tMin = 0;
  let tMax = 1e9;

  if (Math.abs(dx) < 1e-8) {
    if (ox < minX || ox > maxX) return null;
  } else {
    const inv = 1 / dx;
    let t1 = (minX - ox) * inv;
    let t2 = (maxX - ox) * inv;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }

  if (Math.abs(dz) < 1e-8) {
    if (oz < minZ || oz > maxZ) return null;
  } else {
    const inv = 1 / dz;
    let t1 = (minZ - oz) * inv;
    let t2 = (maxZ - oz) * inv;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }

  return tMin >= 0 ? tMin : null;
}

export function castLidarRay(
  ox: number,
  oz: number,
  angle: number,
  maxRange: number,
  obstacles: ObstacleBox[],
): LidarHitPoint | null {
  const dx = Math.sin(angle);
  const dz = Math.cos(angle);
  let bestT = maxRange;
  let hit = false;

  // Inner facility wall planes
  const wallXMin = -WAREHOUSE_DIMS.halfW + WAREHOUSE_DIMS.wallThickness * 0.5;
  const wallXMax = WAREHOUSE_DIMS.halfW - WAREHOUSE_DIMS.wallThickness * 0.5;
  const wallZMin = -WAREHOUSE_DIMS.halfD + WAREHOUSE_DIMS.wallThickness * 0.5;
  const wallZMax = WAREHOUSE_DIMS.halfD - WAREHOUSE_DIMS.wallThickness * 0.5;

  if (dx < -1e-6) {
    const t = (wallXMin - ox) / dx;
    if (t > 0.2 && t < bestT) {
      bestT = t;
      hit = true;
    }
  } else if (dx > 1e-6) {
    const t = (wallXMax - ox) / dx;
    if (t > 0.2 && t < bestT) {
      bestT = t;
      hit = true;
    }
  }

  if (dz < -1e-6) {
    const t = (wallZMin - oz) / dz;
    if (t > 0.2 && t < bestT) {
      bestT = t;
      hit = true;
    }
  } else if (dz > 1e-6) {
    const t = (wallZMax - oz) / dz;
    if (t > 0.2 && t < bestT) {
      const hitX = ox + dx * t;
      const doorHalf = WAREHOUSE_DIMS.bayDoor.width * 0.5;
      const inDoorOpening =
        Math.abs(hitX - WAREHOUSE_DIMS.bayDoor.centerX) < doorHalf;
      if (!inDoorOpening) {
        bestT = t;
        hit = true;
      }
    }
  }

  for (const box of obstacles) {
    const t = intersectRayAABB2D(
      ox,
      oz,
      dx,
      dz,
      box.minX,
      box.maxX,
      box.minZ,
      box.maxZ,
    );
    if (t !== null && t > 0.25 && t < bestT) {
      bestT = t;
      hit = true;
    }
  }

  if (!hit) return null;
  return {
    x: ox + dx * bestT,
    z: oz + dz * bestT,
  };
}
