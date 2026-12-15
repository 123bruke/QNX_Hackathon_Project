import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BALL_COLLECTION_BIN,
  createInitialWarehouseBoxes,
  getDynamicBoxObstacles,
  stepBoxesInteraction,
} from './boxesAndBin';
import { buildWarehouseObstacles, TABLE_SPECS } from './facilityLayout';
import { createInitialRobotPose } from './navigation';

test('robot arm picks a movable box, carries it to drop zone, and releases it on the floor', () => {
  const obstacles = buildWarehouseObstacles();
  const pose = createInitialRobotPose();
  const boxes = createInitialWarehouseBoxes();
  const target = boxes[0];

  stepBoxesInteraction(
    boxes,
    { x: target.x, y: target.y + 0.06, z: target.z },
    0.2,
    false,
    pose,
    obstacles,
    0.05,
  );
  assert.equal(target.held, true);

  // Move arm to new drop position
  stepBoxesInteraction(
    boxes,
    { x: 1.65, y: 0.45, z: 2.65 },
    0.2,
    false,
    pose,
    obstacles,
    0.05,
  );
  assert.equal(target.x, 1.65);

  // Release box and let it settle on concrete floor
  stepBoxesInteraction(
    boxes,
    { x: 1.65, y: 0.45, z: 2.65 },
    0.85,
    false,
    pose,
    obstacles,
    0.05,
  );
  assert.equal(target.held, false);

  for (let i = 0; i < 30; i++) {
    stepBoxesInteraction(
      boxes,
      { x: 1.65, y: 0.7, z: 2.65 },
      0.85,
      false,
      pose,
      obstacles,
      0.03,
    );
  }
  assert.equal(target.y, target.h * 0.5);
});

test('released box rests on the top of the tall packing table', () => {
  const obstacles = buildWarehouseObstacles();
  const table = TABLE_SPECS.find((item) => item.id === 'table-packing-main')!;
  const target = createInitialWarehouseBoxes()[0];
  const boxes = [target];
  target.held = true;
  target.x = table.x;
  target.y = table.height + 0.5;
  target.z = table.z;

  for (let i = 0; i < 30; i++) {
    stepBoxesInteraction(
      boxes,
      { x: table.x, y: target.y, z: table.z },
      0.85,
      false,
      createInitialRobotPose(),
      obstacles,
      0.03,
    );
  }

  assert.equal(target.held, false);
  assert.equal(target.y, table.height + target.h * 0.5);
});

test('driving robot against a floor box pushes it forward and dynamic obstacles track new location', () => {
  const obstacles = buildWarehouseObstacles();
  const boxes = createInitialWarehouseBoxes();
  const target = boxes[0];
  const startX = target.x;

  const pose = { ...createInitialRobotPose(), x: target.x - 0.35, z: target.z };
  const res = stepBoxesInteraction(
    boxes,
    { x: -10, y: 1, z: -10 },
    0.65,
    false,
    pose,
    obstacles,
    0.05,
  );
  assert.equal(res.changed, true);
  assert.ok(target.x > startX);

  const dyn = getDynamicBoxObstacles(boxes);
  assert.ok(dyn.some((o) => o.id === BALL_COLLECTION_BIN.id));
  const tracked = dyn.find((o) => o.id === target.id);
  assert.ok(tracked && tracked.minX > startX - target.w * 0.5);
});
