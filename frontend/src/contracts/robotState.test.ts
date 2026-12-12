import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampRobotStateUpdateInterval,
  serializeRobotState,
  validateStateUpdateMessage,
} from './robotState';
import type { RobotStateSerializationInput, StateUpdateMessage } from './robotState';
import { createInitialMotionState, HOME_JOINTS } from '../robot/armControl';
import { createInitialWarehouseBoxes } from '../warehouse/boxesAndBin';
import { generateRandomFloorBalls, FLOOR_HOLES } from '../warehouse/ballsAndHoles';
import { buildWarehouseObstacles } from '../warehouse/facilityLayout';
import { createInitialRobotPose } from '../warehouse/navigation';

function createInput(): RobotStateSerializationInput {
  const boxes = createInitialWarehouseBoxes();
  const balls = generateRandomFloorBalls(buildWarehouseObstacles(), FLOOR_HOLES, () => 0.5);
  return {
    robotPose: createInitialRobotPose(),
    currentSpeedMps: 0,
    driveInput: 0,
    currentSteeringAngleRad: 0,
    currentJoints: { ...HOME_JOINTS },
    targetJoints: { ...HOME_JOINTS },
    motionState: createInitialMotionState(),
    lidarMaxRangeM: 11,
    lidarRayCount: 72,
    boxes,
    balls,
    obstacles: buildWarehouseObstacles(),
  };
}

function createMessage(state = serializeRobotState(createInput())): StateUpdateMessage {
  return {
    schemaVersion: '1.0',
    robotId: 'mobirdt-sim-01',
    sourceSessionId: 'test-session',
    timestamp: new Date().toISOString(),
    sequenceNumber: 1,
    state,
  };
}

test('serializes the current simulation pose, joints, battery, sensors, and world objects', () => {
  const input = createInput();
  input.robotPose = { ...input.robotPose, x: -1.25, heading: 0.4, wheelSpin: 2 };
  input.currentJoints = { ...HOME_JOINTS, J2: 0.3, G: 0.25 };
  input.targetJoints = { ...input.currentJoints };
  input.motionState = {
    ...input.motionState,
    batteryPercent: 42,
    isCharging: true,
    activeCam: 'gripper',
  };
  input.boxes[0].held = true;

  const state = serializeRobotState(input);

  assert.equal(state.pose.x, -1.25);
  assert.equal(state.pose.headingRad, 0.4);
  assert.equal(state.pose.wheelSpinRad, 2);
  assert.equal(state.arm.jointPositionsRad.J2, 0.3);
  assert.equal(state.gripper.openingRatio, 0.25);
  assert.equal(state.gripper.heldObjectId, input.boxes[0].id);
  assert.equal(state.gripper.heldObjectKind, 'box');
  assert.equal(state.battery.percent, 42);
  assert.equal(state.battery.charging, true);
  assert.equal(state.sensors.activeCameraFeed, 'gripper');
  assert.equal(state.sensors.cameraFrameCaptureAvailable, false);
  assert.equal(state.world.objects.length, input.boxes.length + input.balls.length);
  assert.equal(state.world.obstacles.length, input.obstacles.length);
});

test('validates a serialized message and rejects non-finite state values', () => {
  const message = createMessage();
  assert.doesNotThrow(() => validateStateUpdateMessage(message));

  const invalidMessage = {
    ...message,
    state: {
      ...message.state,
      pose: { ...message.state.pose, x: Number.NaN },
    },
  } as StateUpdateMessage;
  assert.throws(() => validateStateUpdateMessage(invalidMessage), /finite numbers/);
});

test('clamps the configured publication interval to bounded defaults', () => {
  assert.equal(clampRobotStateUpdateInterval(undefined), 500);
  assert.equal(clampRobotStateUpdateInterval('100'), 250);
  assert.equal(clampRobotStateUpdateInterval('9000'), 5000);
  assert.equal(clampRobotStateUpdateInterval('invalid'), 500);
});
