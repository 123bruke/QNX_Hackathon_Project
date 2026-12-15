import { BALL_COLLECTION_BIN, getCollectionBinObstacle } from './boxesAndBin';
import {
  getTableSurfaceHeight,
  ObstacleBox,
  WAREHOUSE_DIMS,
} from './facilityLayout';
import { RobotPose, resolveCircleObstacles } from './navigation';

export type BallColorName = 'white' | 'green' | 'red' | 'yellow' | 'black';
export type HoleColorName = 'white' | 'green' | 'red' | 'yellow';

export const BALL_RADIUS = 0.052;
export const HOLE_OUTER_RADIUS = 0.235;
export const HOLE_PIT_RADIUS = 0.125;
export const HOLE_CAPTURE_RADIUS = 0.175;
export const TOTAL_BALL_COUNT = 10;

export const BALL_COLORS: Record<BallColorName, number> = {
  white: 0xf4f6f8,
  green: 0x16a34a,
  red: 0xdc2626,
  yellow: 0xeab308,
  black: 0x181b20,
};

export interface FloorHoleSpec {
  id: string;
  colorName: HoleColorName;
  hex: number;
  x: number;
  z: number;
}

export interface BallState {
  id: string;
  colorName: BallColorName;
  hex: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  held: boolean;
  inHoleId: string | null;
  inCollectionBox: boolean;
}

export const FLOOR_HOLES: FloorHoleSpec[] = [
  { id: 'hole-white', colorName: 'white', hex: BALL_COLORS.white, x: -3.45, z: 1.75 },
  { id: 'hole-green', colorName: 'green', hex: BALL_COLORS.green, x: -2.35, z: 1.75 },
  { id: 'hole-red', colorName: 'red', hex: BALL_COLORS.red, x: -1.25, z: 1.75 },
  { id: 'hole-yellow', colorName: 'yellow', hex: BALL_COLORS.yellow, x: -0.15, z: 1.75 },
];

const BIN_SLOT_OFFSETS: { color: BallColorName; dx: number; dz: number }[] = [
  { color: 'white', dx: -0.14, dz: -0.1 },
  { color: 'green', dx: 0.14, dz: -0.1 },
  { color: 'red', dx: -0.14, dz: 0.1 },
  { color: 'yellow', dx: 0.14, dz: 0.1 },
];

const FLOOR_PALETTE_SEQUENCE: BallColorName[] = [
  'white',
  'green',
  'red',
  'yellow',
  'black',
  'black',
];

function isClearFloorPoint(
  x: number,
  z: number,
  obstacles: ObstacleBox[],
  holes: FloorHoleSpec[],
  placed: { x: number; z: number }[],
): boolean {
  const wallMargin = 0.65;
  if (
    x < -WAREHOUSE_DIMS.halfW + wallMargin ||
    x > WAREHOUSE_DIMS.halfW - wallMargin ||
    z < -WAREHOUSE_DIMS.halfD + wallMargin ||
    z > WAREHOUSE_DIMS.halfD - wallMargin
  ) {
    return false;
  }

  // Keep clear of robot spawn footprint
  if (
    Math.hypot(x - WAREHOUSE_DIMS.robotSpawn.x, z - WAREHOUSE_DIMS.robotSpawn.z) <
    0.92
  ) {
    return false;
  }

  // Keep clear of all 4 floor holes
  for (const h of holes) {
    if (Math.hypot(x - h.x, z - h.z) < 0.56) {
      return false;
    }
  }

  // Keep clear of racks, tables, columns, pallets, storage room, and ball collection bin
  const allObs = [...obstacles, getCollectionBinObstacle()];
  const pad = 0.38;
  for (const box of allObs) {
    if (
      x >= box.minX - pad &&
      x <= box.maxX + pad &&
      z >= box.minZ - pad &&
      z <= box.maxZ + pad
    ) {
      return false;
    }
  }

  // Keep balls well-spaced from one another
  for (const p of placed) {
    if (Math.hypot(x - p.x, z - p.z) < 0.45) {
      return false;
    }
  }

  return true;
}

export function generateRandomFloorBalls(
  obstacles: ObstacleBox[],
  holes: FloorHoleSpec[] = FLOOR_HOLES,
  rng: () => number = Math.random,
): BallState[] {
  const balls: BallState[] = [];
  const placed: { x: number; z: number }[] = [];

  // 1. Place 4 colored balls cleanly inside the open-top Ball Collection Box ready for arm pickup
  const binFloorBallY = BALL_COLLECTION_BIN.floorThickness + BALL_RADIUS;
  for (let i = 0; i < BIN_SLOT_OFFSETS.length; i++) {
    const slot = BIN_SLOT_OFFSETS[i];
    balls.push({
      id: `ball-${i + 1}`,
      colorName: slot.color,
      hex: BALL_COLORS[slot.color],
      x: BALL_COLLECTION_BIN.x + slot.dx,
      y: binFloorBallY,
      z: BALL_COLLECTION_BIN.z + slot.dz,
      vx: 0,
      vy: 0,
      vz: 0,
      held: false,
      inHoleId: null,
      inCollectionBox: true,
    });
  }

  // 2. Scatter remaining 6 balls randomly on the open warehouse floor
  const floorColors = [...FLOOR_PALETTE_SEQUENCE];
  for (let i = floorColors.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [floorColors[i], floorColors[j]] = [floorColors[j], floorColors[i]];
  }

  for (let i = 0; i < floorColors.length; i++) {
    const colorName = floorColors[i];
    let chosenX = -2.2 + (i - 2.5) * 0.55;
    let chosenZ = 2.6;

    const nearAisle = i < 3;
    const minX = nearAisle ? -4.3 : -5.2;
    const maxX = nearAisle ? 0.6 : 3.6;
    const minZ = nearAisle ? 0.35 : -3.4;
    const maxZ = nearAisle ? 3.25 : 4.9;

    let found = false;
    for (let attempt = 0; attempt < 220; attempt++) {
      const rx = minX + rng() * (maxX - minX);
      const rz = minZ + rng() * (maxZ - minZ);
      if (isClearFloorPoint(rx, rz, obstacles, holes, placed)) {
        chosenX = rx;
        chosenZ = rz;
        found = true;
        break;
      }
    }

    if (!found) {
      for (let attempt = 0; attempt < 220; attempt++) {
        const rx = -5.6 + rng() * 9.5;
        const rz = -3.8 + rng() * 9.2;
        if (isClearFloorPoint(rx, rz, obstacles, holes, placed)) {
          chosenX = rx;
          chosenZ = rz;
          break;
        }
      }
    }

    placed.push({ x: chosenX, z: chosenZ });
    balls.push({
      id: `ball-${BIN_SLOT_OFFSETS.length + i + 1}`,
      colorName,
      hex: BALL_COLORS[colorName],
      x: chosenX,
      y: BALL_RADIUS,
      z: chosenZ,
      vx: 0,
      vy: 0,
      vz: 0,
      held: false,
      inHoleId: null,
      inCollectionBox: false,
    });
  }

  return balls;
}

function isInsideBinFootprint(x: number, z: number): boolean {
  const halfInnerW = BALL_COLLECTION_BIN.width * 0.5 - BALL_COLLECTION_BIN.wallThickness;
  const halfInnerD = BALL_COLLECTION_BIN.depth * 0.5 - BALL_COLLECTION_BIN.wallThickness;
  return (
    Math.abs(x - BALL_COLLECTION_BIN.x) <= halfInnerW &&
    Math.abs(z - BALL_COLLECTION_BIN.z) <= halfInnerD
  );
}

export function stepBallsInteraction(
  balls: BallState[],
  pinchPos: { x: number; y: number; z: number },
  gripperOpenRatio: number,
  alreadyHoldingBox: boolean,
  robotPose: RobotPose,
  obstacles: ObstacleBox[],
  holes: FloorHoleSpec[],
  dt: number,
): { changed: boolean; mismatchWarning: boolean } {
  let active = false;
  let mismatchWarning = false;
  const wantClose = gripperOpenRatio <= 0.42;
  const wantOpen = gripperOpenRatio >= 0.56;

  let heldBall = balls.find((b) => b.held) ?? null;

  // 1. Grasp closest floor / hole / collection-box ball within gripper finger pinch pocket
  if (!heldBall && !alreadyHoldingBox && wantClose) {
    let bestBall: BallState | null = null;
    let bestDist = 0.19;
    for (const ball of balls) {
      const d = Math.hypot(
        ball.x - pinchPos.x,
        ball.y - pinchPos.y,
        ball.z - pinchPos.z,
      );
      if (d < bestDist) {
        bestDist = d;
        bestBall = ball;
      }
    }
    if (bestBall) {
      bestBall.held = true;
      bestBall.inHoleId = null;
      bestBall.inCollectionBox = false;
      bestBall.vx = 0;
      bestBall.vy = 0;
      bestBall.vz = 0;
      heldBall = bestBall;
      active = true;
    }
  }

  // 2. Carry or release currently held ball
  if (heldBall) {
    if (wantOpen) {
      heldBall.held = false;
      heldBall.vy = -0.15;
      active = true;
    } else {
      heldBall.x = pinchPos.x;
      heldBall.y = Math.max(BALL_RADIUS, pinchPos.y);
      heldBall.z = pinchPos.z;
      active = true;
    }
  }

  const binOb = getCollectionBinObstacle();
  const ballFloorObstacles = [...obstacles, binOb];

  // 3. Simulate loose balls: gravity, hole capture, collection bin tray, and gentle robot body bump
  for (const ball of balls) {
    if (ball.held) continue;

    // Check if resting inside or falling over the Ball Collection Box
    const insideBin = isInsideBinFootprint(ball.x, ball.z);

    // Check if resting inside or falling over one of the 4 colored holes
    let targetHole: FloorHoleSpec | null = null;
    if (!insideBin) {
      for (const hole of holes) {
        if (Math.hypot(ball.x - hole.x, ball.z - hole.z) <= HOLE_CAPTURE_RADIUS) {
          targetHole = hole;
          break;
        }
      }
    }

    const binRestY = BALL_COLLECTION_BIN.floorThickness + BALL_RADIUS;
    const tableRestY = getTableSurfaceHeight(ball.x, ball.z, obstacles) + BALL_RADIUS;
    const restY = insideBin
      ? binRestY
      : targetHole
        ? 0.018
        : Math.max(BALL_RADIUS, tableRestY);

    if (ball.y > restY + 0.002 || Math.abs(ball.vy) > 0.005) {
      ball.vy -= 9.8 * dt;
      ball.y += ball.vy * dt;
      if (ball.y <= restY) {
        ball.y = restY;
        ball.vy = Math.abs(ball.vy) > 0.65 ? -ball.vy * 0.25 : 0;
      }
      active = true;
    } else {
      ball.y = restY;
      ball.vy = 0;
    }

    if (insideBin) {
      ball.inCollectionBox = true;
      ball.inHoleId = null;
      const maxDx =
        BALL_COLLECTION_BIN.width * 0.5 -
        BALL_COLLECTION_BIN.wallThickness -
        BALL_RADIUS;
      const maxDz =
        BALL_COLLECTION_BIN.depth * 0.5 -
        BALL_COLLECTION_BIN.wallThickness -
        BALL_RADIUS;
      ball.x = Math.max(
        BALL_COLLECTION_BIN.x - maxDx,
        Math.min(BALL_COLLECTION_BIN.x + maxDx, ball.x),
      );
      ball.z = Math.max(
        BALL_COLLECTION_BIN.z - maxDz,
        Math.min(BALL_COLLECTION_BIN.z + maxDz, ball.z),
      );
    } else if (targetHole && ball.y <= restY + 0.005) {
      ball.inCollectionBox = false;
      ball.inHoleId = targetHole.id;
      if (ball.colorName !== targetHole.colorName) {
        mismatchWarning = true;
      }
      const dx = targetHole.x - ball.x;
      const dz = targetHole.z - ball.z;
      if (Math.hypot(dx, dz) > 0.006) {
        ball.x += dx * Math.min(1, dt * 8);
        ball.z += dz * Math.min(1, dt * 8);
        active = true;
      }
    } else {
      ball.inCollectionBox = false;
      ball.inHoleId = null;

      // Gentle push if UGV tires/chassis drive against a loose floor ball
      const rdx = ball.x - robotPose.x;
      const rdz = ball.z - robotPose.z;
      const rDist = Math.hypot(rdx, rdz);
      const minRoverClearance = 0.49;
      if (rDist < minRoverClearance && ball.y < 0.25) {
        const nx = rDist > 1e-4 ? rdx / rDist : 0;
        const nz = rDist > 1e-4 ? rdz / rDist : 1;
        const pushed = resolveCircleObstacles(
          robotPose.x + nx * minRoverClearance,
          robotPose.z + nz * minRoverClearance,
          BALL_RADIUS + 0.02,
          ballFloorObstacles,
        );
        ball.x = pushed.x;
        ball.z = pushed.z;
        active = true;
      }
    }
  }

  return { changed: active, mismatchWarning };
}
