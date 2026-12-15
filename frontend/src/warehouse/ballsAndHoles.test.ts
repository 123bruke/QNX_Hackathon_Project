import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BALL_RADIUS,
  FLOOR_HOLES,
  TOTAL_BALL_COUNT,
  generateRandomFloorBalls,
  stepBallsInteraction,
} from './ballsAndHoles';
import { BALL_COLLECTION_BIN } from './boxesAndBin';
import { buildWarehouseObstacles, TABLE_SPECS } from './facilityLayout';
import { createInitialRobotPose } from './navigation';

test('generates 10 colored balls across white, green, red, yellow, black with 4 inside collection box', () => {
  const obstacles = buildWarehouseObstacles();
  const balls = generateRandomFloorBalls(obstacles, FLOOR_HOLES);

  assert.equal(balls.length, TOTAL_BALL_COUNT);
  const colors = new Set(balls.map((b) => b.colorName));
  assert.deepEqual([...colors].sort(), ['black', 'green', 'red', 'white', 'yellow']);

  const inBin = balls.filter((b) => b.inCollectionBox);
  const onFloor = balls.filter((b) => !b.inCollectionBox);
  assert.equal(inBin.length, 4);
  assert.equal(onFloor.length, 6);

  for (const b of inBin) {
    assert.equal(b.y, BALL_COLLECTION_BIN.floorThickness + BALL_RADIUS);
  }

  for (const ball of onFloor) {
    assert.equal(ball.y, BALL_RADIUS);
    for (const hole of FLOOR_HOLES) {
      assert.ok(Math.hypot(ball.x - hole.x, ball.z - hole.z) >= 0.5);
    }
    for (const box of obstacles) {
      const inside =
        ball.x >= box.minX - BALL_RADIUS &&
        ball.x <= box.maxX + BALL_RADIUS &&
        ball.z >= box.minZ - BALL_RADIUS &&
        ball.z <= box.maxZ + BALL_RADIUS;
      assert.equal(inside, false);
    }
  }
});

test('defines 4 floor holes matching white, green, red, and yellow ball colors', () => {
  assert.equal(FLOOR_HOLES.length, 4);
  assert.deepEqual(
    FLOOR_HOLES.map((h) => h.colorName).sort(),
    ['green', 'red', 'white', 'yellow'],
  );
});

test('gripper picks a ball from collection box, carries it, and drops it into a matching hole', () => {
  const obstacles = buildWarehouseObstacles();
  const pose = createInitialRobotPose();
  const balls = generateRandomFloorBalls(obstacles, FLOOR_HOLES);
  const target = balls.find((b) => b.inCollectionBox && b.colorName === 'white')!;
  const hole = FLOOR_HOLES.find((h) => h.colorName === 'white')!;

  // Position gripper over ball inside collection box and close fingers
  stepBallsInteraction(
    balls,
    { x: target.x, y: target.y, z: target.z },
    0.2,
    false,
    pose,
    obstacles,
    FLOOR_HOLES,
    0.05,
  );
  assert.equal(target.held, true);
  assert.equal(target.inCollectionBox, false);

  // Move gripper arm above hole while staying closed
  stepBallsInteraction(
    balls,
    { x: hole.x, y: 0.3, z: hole.z },
    0.2,
    false,
    pose,
    obstacles,
    FLOOR_HOLES,
    0.05,
  );
  assert.equal(target.x, hole.x);
  assert.equal(target.y, 0.3);

  // Open gripper to release ball into hole
  stepBallsInteraction(
    balls,
    { x: hole.x, y: 0.3, z: hole.z },
    0.85,
    false,
    pose,
    obstacles,
    FLOOR_HOLES,
    0.05,
  );
  assert.equal(target.held, false);

  for (let i = 0; i < 30; i++) {
    stepBallsInteraction(
      balls,
      { x: hole.x, y: 0.4, z: hole.z },
      0.85,
      false,
      pose,
      obstacles,
      FLOOR_HOLES,
      0.03,
    );
  }
  assert.equal(target.inHoleId, hole.id);
  assert.ok(target.y < BALL_RADIUS);
});

test('released ball rests on the top of the tall packing table', () => {
  const obstacles = buildWarehouseObstacles();
  const table = TABLE_SPECS.find((item) => item.id === 'table-packing-main')!;
  const target = generateRandomFloorBalls(obstacles)[0];
  target.held = true;
  target.inCollectionBox = false;
  target.x = table.x;
  target.y = table.height + 0.5;
  target.z = table.z;

  for (let i = 0; i < 30; i++) {
    stepBallsInteraction(
      [target],
      { x: table.x, y: target.y, z: table.z },
      0.85,
      false,
      createInitialRobotPose(),
      obstacles,
      FLOOR_HOLES,
      0.03,
    );
  }

  assert.equal(target.held, false);
  assert.equal(target.y, table.height + BALL_RADIUS);
});
