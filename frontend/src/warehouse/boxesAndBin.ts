import { ObstacleBox, TABLE_SPECS, WAREHOUSE_DIMS } from './facilityLayout';
import { RobotPose, resolveCircleObstacles } from './navigation';

export interface BallCollectionBinSpec {
  id: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  wallHeight: number;
  wallThickness: number;
  floorThickness: number;
}

export const BALL_COLLECTION_BIN: BallCollectionBinSpec = {
  id: 'ball-collection-bin',
  x: -3.35,
  z: 2.95,
  width: 0.66,
  depth: 0.54,
  wallHeight: 0.16,
  wallThickness: 0.032,
  floorThickness: 0.024,
};

export interface BoxDropZoneSpec {
  id: string;
  x: number;
  z: number;
  width: number;
  depth: number;
}

export const BOX_DROP_ZONES: BoxDropZoneSpec[] = [
  { id: 'box-zone-a', x: 1.65, z: 2.65, width: 1.2, depth: 0.9 },
  { id: 'box-zone-b', x: -4.55, z: 0.45, width: 1.2, depth: 0.9 },
];

export interface MovableBoxState {
  id: string;
  x: number;
  y: number; // center Y
  z: number;
  w: number;
  h: number;
  d: number;
  yaw: number;
  vy: number;
  held: boolean;
  tone: 'light' | 'dark';
}

export function createInitialWarehouseBoxes(): MovableBoxState[] {
  const stagingTable = TABLE_SPECS.find((t) => t.id === 'table-staging-low');
  const tableTopY = stagingTable ? stagingTable.height : 0.56;

  return [
    // Foreground floor boxes directly reachable by robot arm & car bumper
    {
      id: 'mbox-1',
      x: -1.42,
      y: 0.13,
      z: 2.78,
      w: 0.28,
      h: 0.26,
      d: 0.28,
      yaw: 0.08,
      vy: 0,
      held: false,
      tone: 'light',
    },
    {
      id: 'mbox-2',
      x: -0.18,
      y: 0.12,
      z: 3.02,
      w: 0.26,
      h: 0.24,
      d: 0.26,
      yaw: -0.1,
      vy: 0,
      held: false,
      tone: 'dark',
    },
    {
      id: 'mbox-3',
      x: 0.35,
      y: 0.135,
      z: 2.65,
      w: 0.3,
      h: 0.27,
      d: 0.28,
      yaw: 0.14,
      vy: 0,
      held: false,
      tone: 'light',
    },
    // Box near central packing bench
    {
      id: 'mbox-4',
      x: -1.1,
      y: 0.125,
      z: -0.25,
      w: 0.28,
      h: 0.25,
      d: 0.28,
      yaw: 0.04,
      vy: 0,
      held: false,
      tone: 'dark',
    },
    // Two movable boxes staged atop the low white staging bench
    {
      id: 'mbox-5',
      x: 1.05,
      y: tableTopY + 0.12,
      z: 0.98,
      w: 0.26,
      h: 0.24,
      d: 0.26,
      yaw: 0.05,
      vy: 0,
      held: false,
      tone: 'light',
    },
    {
      id: 'mbox-6',
      x: 1.55,
      y: tableTopY + 0.13,
      z: 0.92,
      w: 0.28,
      h: 0.26,
      d: 0.28,
      yaw: -0.06,
      vy: 0,
      held: false,
      tone: 'dark',
    },
  ];
}

export function getCollectionBinObstacle(): ObstacleBox {
  const b = BALL_COLLECTION_BIN;
  return {
    id: b.id,
    minX: b.x - b.width * 0.5,
    maxX: b.x + b.width * 0.5,
    minZ: b.z - b.depth * 0.5,
    maxZ: b.z + b.depth * 0.5,
    height: b.wallHeight,
    kind: 'pallet',
  };
}

export function getDynamicBoxObstacles(boxes: MovableBoxState[]): ObstacleBox[] {
  const result: ObstacleBox[] = [getCollectionBinObstacle()];
  for (const box of boxes) {
    if (box.held) continue;
    // Include floor-level movable boxes as physical LiDAR scan targets
    if (box.y - box.h * 0.5 < 0.35) {
      result.push({
        id: box.id,
        minX: box.x - box.w * 0.5,
        maxX: box.x + box.w * 0.5,
        minZ: box.z - box.d * 0.5,
        maxZ: box.z + box.d * 0.5,
        height: box.y + box.h * 0.5,
        kind: 'pallet',
      });
    }
  }
  return result;
}

function getSupportSurfaceHeight(x: number, z: number, obstacles: ObstacleBox[]): number {
  let maxSurface = 0;
  for (const ob of obstacles) {
    if (ob.kind === 'table' && x >= ob.minX && x <= ob.maxX && z >= ob.minZ && z <= ob.maxZ) {
      if (ob.height <= 0.72) {
        maxSurface = Math.max(maxSurface, ob.height);
      }
    }
  }
  return maxSurface;
}

export function stepBoxesInteraction(
  boxes: MovableBoxState[],
  pinchPos: { x: number; y: number; z: number },
  gripperOpenRatio: number,
  alreadyHoldingBall: boolean,
  robotPose: RobotPose,
  staticObstacles: ObstacleBox[],
  dt: number,
): { changed: boolean; vehicleBlockedByBox: boolean } {
  let changed = false;
  let vehicleBlockedByBox = false;

  const wantClose = gripperOpenRatio <= 0.42;
  const wantOpen = gripperOpenRatio >= 0.56;

  let heldBox = boxes.find((b) => b.held) ?? null;

  // 1. Grasp closest reachable movable box if gripper isn't carrying a ball
  if (!heldBox && !alreadyHoldingBall && wantClose) {
    let bestBox: MovableBoxState | null = null;
    let bestDist = 0.28;
    for (const box of boxes) {
      // Check distance to box center or top handle zone
      const dCenter = Math.hypot(
        box.x - pinchPos.x,
        box.y - pinchPos.y,
        box.z - pinchPos.z,
      );
      const dTop = Math.hypot(
        box.x - pinchPos.x,
        box.y + box.h * 0.35 - pinchPos.y,
        box.z - pinchPos.z,
      );
      const d = Math.min(dCenter, dTop);
      if (d < bestDist) {
        bestDist = d;
        bestBox = box;
      }
    }
    if (bestBox) {
      bestBox.held = true;
      bestBox.vy = 0;
      heldBox = bestBox;
      changed = true;
    }
  }

  // 2. Carry or release held box
  if (heldBox) {
    if (wantOpen) {
      heldBox.held = false;
      heldBox.vy = -0.2;
      changed = true;
    } else {
      heldBox.x = pinchPos.x;
      heldBox.y = Math.max(heldBox.h * 0.5 + 0.004, pinchPos.y - heldBox.h * 0.32);
      heldBox.z = pinchPos.z;
      heldBox.yaw = robotPose.heading;
      changed = true;
    }
  }

  const binOb = getCollectionBinObstacle();
  const pushObstacles = [...staticObstacles, binOb];

  // 3. Gravity & car-bumper pushing ("move boxes and car order")
  for (const box of boxes) {
    if (box.held) continue;

    const supportY = getSupportSurfaceHeight(box.x, box.z, staticObstacles);
    const restY = supportY + box.h * 0.5;

    if (box.y > restY + 0.002 || Math.abs(box.vy) > 0.005) {
      box.vy -= 9.8 * dt;
      box.y += box.vy * dt;
      if (box.y <= restY) {
        box.y = restY;
        box.vy = 0;
      }
      changed = true;
    } else if (Math.abs(box.y - restY) > 0.001) {
      box.y = restY;
      box.vy = 0;
      changed = true;
    }

    // Car pushing floor-level boxes smoothly from place to place
    if (box.y - box.h * 0.5 < 0.25) {
      const boxRadius = Math.max(box.w, box.d) * 0.52;
      const minClear = 0.48 + boxRadius;
      const rdx = box.x - robotPose.x;
      const rdz = box.z - robotPose.z;
      const rDist = Math.hypot(rdx, rdz);

      if (rDist < minClear) {
        const nx = rDist > 1e-4 ? rdx / rDist : Math.sin(robotPose.heading);
        const nz = rDist > 1e-4 ? rdz / rDist : Math.cos(robotPose.heading);
        const targetX = robotPose.x + nx * minClear;
        const targetZ = robotPose.z + nz * minClear;

        // Avoid pushing through other floor boxes
        const otherFloorBoxes: ObstacleBox[] = boxes
          .filter((other) => other.id !== box.id && !other.held && other.y - other.h * 0.5 < 0.25)
          .map((other) => ({
            id: other.id,
            minX: other.x - other.w * 0.5,
            maxX: other.x + other.w * 0.5,
            minZ: other.z - other.d * 0.5,
            maxZ: other.z + other.d * 0.5,
            height: other.h,
            kind: 'pallet',
          }));

        const resolved = resolveCircleObstacles(
          targetX,
          targetZ,
          boxRadius,
          [...pushObstacles, ...otherFloorBoxes],
        );

        // Keep clear of open bay walls cleanly
        const clampedX = Math.max(
          -WAREHOUSE_DIMS.halfW + WAREHOUSE_DIMS.wallThickness + boxRadius,
          Math.min(WAREHOUSE_DIMS.halfW - WAREHOUSE_DIMS.wallThickness - boxRadius, resolved.x),
        );
        const clampedZ = Math.max(
          -WAREHOUSE_DIMS.halfD + WAREHOUSE_DIMS.wallThickness + boxRadius,
          Math.min(WAREHOUSE_DIMS.halfD - WAREHOUSE_DIMS.wallThickness - boxRadius, resolved.z),
        );

        const actualDist = Math.hypot(clampedX - robotPose.x, clampedZ - robotPose.z);
        if (actualDist < minClear - 0.045) {
          // Box pinned against wall/rack -> vehicle blocked
          vehicleBlockedByBox = true;
        }
        if (Math.hypot(clampedX - box.x, clampedZ - box.z) > 1e-4) {
          box.x = clampedX;
          box.z = clampedZ;
          changed = true;
        }
      }
    }
  }

  return { changed, vehicleBlockedByBox };
}
