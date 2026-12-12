import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWarehouseObstacles, WAREHOUSE_DIMS } from './facilityLayout';
import {
  appendTrailPoint,
  castLidarRay,
  createInitialRobotPose,
  stepVehicleMotion,
} from './navigation';

test('robot spawns in clear open aisle and moves forward without colliding', () => {
  const obstacles = buildWarehouseObstacles();
  let pose = createInitialRobotPose();
  const startZ = pose.z;

  for (let i = 0; i < 15; i++) {
    pose = stepVehicleMotion(pose, 1, 0, obstacles, 0.05);
  }

  assert.ok(pose.wheelSpin > 1.0);
  assert.ok(Math.hypot(pose.x - WAREHOUSE_DIMS.robotSpawn.x, pose.z - startZ) > 0.8);
});

test('steering turns robot heading and prevents passing through facility walls', () => {
  const obstacles = buildWarehouseObstacles();
  let pose = createInitialRobotPose();
  const startHeading = pose.heading;

  for (let i = 0; i < 20; i++) {
    pose = stepVehicleMotion(pose, 1, 0.35, obstacles, 0.05);
  }
  assert.notEqual(pose.heading, startHeading);

  // Drive continuously toward wall and confirm containment
  for (let i = 0; i < 180; i++) {
    pose = stepVehicleMotion(pose, 1, 0, obstacles, 0.05);
  }
  assert.ok(pose.x > -WAREHOUSE_DIMS.halfW && pose.x < WAREHOUSE_DIMS.halfW);
  assert.ok(pose.z > -WAREHOUSE_DIMS.halfD && pose.z < WAREHOUSE_DIMS.halfD);
});

test('appendTrailPoint records spaced dashed breadcrumb vertices', () => {
  const trail = [{ x: 0, z: 0 }];
  assert.equal(appendTrailPoint(trail, 0.05, 0.05, 0.22), false);
  assert.equal(trail.length, 1);
  assert.equal(appendTrailPoint(trail, 0.3, 0.0, 0.22), true);
  assert.equal(trail.length, 2);
});

test('castLidarRay detects warehouse walls and packing table obstacles', () => {
  const obstacles = buildWarehouseObstacles();
  const pose = createInitialRobotPose();
  // Ray straight toward -Z should hit packing table or back rack within 10m
  const hit = castLidarRay(pose.x, pose.z, Math.PI, 12, obstacles);
  assert.ok(hit !== null);
  assert.ok(hit.z < pose.z);
});
