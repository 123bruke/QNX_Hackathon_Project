import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ROBOT_DIMS,
  computeGripperTipPlanarPos,
  computePitchAngle,
  distance3D,
  getWheelSpecs,
} from './kinematics';

test('all four wheels sit flush on ground plane y=0', () => {
  const wheels = getWheelSpecs();
  assert.equal(wheels.length, 4);
  for (const wheel of wheels) {
    const groundClearance = wheel.position.y - ROBOT_DIMS.wheel.radius;
    assert.equal(Math.abs(groundClearance) < 1e-9, true);
  }
});

test('chassis belly skid plate clears ground above tire bottom', () => {
  assert.ok(ROBOT_DIMS.chassis.bellyBottomY > 0.1);
  assert.ok(ROBOT_DIMS.chassis.bellyBottomY < ROBOT_DIMS.wheel.centerY);
});

test('LiDAR is on rover right (-X) front deck and antennas on rover left (+X) rear deck', () => {
  assert.ok(ROBOT_DIMS.lidar.center.x < 0);
  assert.ok(ROBOT_DIMS.lidar.center.z > 0);
  assert.ok(ROBOT_DIMS.rearModule.boxCenter.x > 0);
  assert.ok(ROBOT_DIMS.rearModule.boxCenter.z < 0);
  assert.ok(ROBOT_DIMS.rearModule.antennaTall.height > ROBOT_DIMS.rearModule.antennaShort.height);
});

test('arm kinematic link lengths and floor reach allow gripper hand to touch ground clear of front wheels', () => {
  const upperArmLen = distance3D(ROBOT_DIMS.arm.shoulderPivot, ROBOT_DIMS.arm.elbowPivot);
  const forearmLen = distance3D(ROBOT_DIMS.arm.elbowPivot, ROBOT_DIMS.arm.wristPivot);

  assert.ok(upperArmLen > 0.46 && upperArmLen < 0.54);
  assert.ok(forearmLen > 0.68 && forearmLen < 0.78);

  const upperPitch = computePitchAngle(ROBOT_DIMS.arm.shoulderPivot, ROBOT_DIMS.arm.elbowPivot);
  const forearmPitch = computePitchAngle(ROBOT_DIMS.arm.elbowPivot, ROBOT_DIMS.arm.wristPivot);

  assert.ok(upperPitch > 0.8 && upperPitch < 1.35);
  assert.ok(forearmPitch < 0 && forearmPitch > -0.5);

  const tipWithJ2 = computeGripperTipPlanarPos(0.92, 0, 0);
  assert.ok(tipWithJ2.y <= 0.01, `expected tip y <= 0.01 with J2 lowered, got ${tipWithJ2.y}`);
  assert.ok(
    tipWithJ2.z > ROBOT_DIMS.wheel.wheelbaseHalf + ROBOT_DIMS.wheel.radius,
    `expected tip z clear in front of front tires, got ${tipWithJ2.z}`,
  );

  const tipExtended = computeGripperTipPlanarPos(1.05, -0.35, 0.15);
  assert.ok(tipExtended.y <= 0.01, `expected extended tip y <= 0.01, got ${tipExtended.y}`);
  assert.ok(tipExtended.z > 0.8, `expected extended tip z > 0.8, got ${tipExtended.z}`);
});
