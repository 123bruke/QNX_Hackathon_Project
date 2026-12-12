import test from 'node:test';
import assert from 'node:assert/strict';
import { HOME_JOINTS } from './armControl';
import {
  checkArmSelfAndFloorCollision,
  computeArmCheckpointsLocal,
  resolveArmJointsWithCollision,
} from './armCollision';

test('home pose and forward floor reach stay clear of robot chassis and hardware', () => {
  const homeCheck = checkArmSelfAndFloorCollision(HOME_JOINTS);
  assert.equal(homeCheck.collided, false);

  // Extended forward floor touch pose clears bumper, tires, and LiDAR
  const floorReach = { ...HOME_JOINTS, J2: 0.86 };
  const reachCheck = checkArmSelfAndFloorCollision(floorReach);
  assert.equal(reachCheck.collided, false);
});

test('folding arm into robot hood, LiDAR, or rear electronics triggers collision and clamps cleanly', () => {
  // Curl elbow & wrist aggressively backward into front deck/nose
  const curlIntoBody = { ...HOME_JOINTS, J2: 0.72, J3: 1.28, J4: 1.4 };
  const hit = checkArmSelfAndFloorCollision(curlIntoBody);
  assert.equal(hit.collided, true);
  assert.equal(hit.hitChassis, true);

  const resolved = resolveArmJointsWithCollision(HOME_JOINTS, curlIntoBody);
  assert.equal(resolved.collision.collided, true);
  assert.equal(checkArmSelfAndFloorCollision(resolved.joints).collided, false);

  // Swing base backward toward rear antenna compute box and lower onto rear deck
  const rearSwing = { ...HOME_JOINTS, J1: Math.PI - 0.35, J2: 0.9, J3: 0.4 };
  const rearResolved = resolveArmJointsWithCollision(
    { ...HOME_JOINTS, J1: Math.PI - 0.35 },
    rearSwing,
  );
  assert.equal(checkArmSelfAndFloorCollision(rearResolved.joints).collided, false);
});

test('driving arm below ground plane stops cleanly at floor level without clipping underground', () => {
  const forwardClear = { ...HOME_JOINTS, J2: 0.92, J3: -0.25, J4: 0 };
  const belowFloor = { ...HOME_JOINTS, J2: 0.95, J3: 0.05, J4: 0.25 };
  const hit = checkArmSelfAndFloorCollision(belowFloor);
  assert.equal(hit.collided, true);
  assert.equal(hit.hitFloor, true);

  const resolved = resolveArmJointsWithCollision(forwardClear, belowFloor);
  assert.equal(checkArmSelfAndFloorCollision(resolved.joints).collided, false);

  const cps = computeArmCheckpointsLocal(resolved.joints);
  const minY = Math.min(...cps.map((c) => c.y));
  assert.ok(minY > 0.005 && minY < 0.08, `expected gripper near floor, got minY=${minY}`);
});
