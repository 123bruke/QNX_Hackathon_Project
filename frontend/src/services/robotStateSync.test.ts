import assert from 'node:assert/strict';
import test from 'node:test';
import { createInitialMotionState, HOME_JOINTS } from '../robot/armControl';
import { createInitialWarehouseBoxes } from '../warehouse/boxesAndBin';
import { generateRandomFloorBalls, FLOOR_HOLES } from '../warehouse/ballsAndHoles';
import { buildWarehouseObstacles } from '../warehouse/facilityLayout';
import { createInitialRobotPose } from '../warehouse/navigation';
import { serializeRobotState } from '../contracts/robotState';
import { RobotStatePublisher } from './robotStateSync';
import type { RobotStateSyncStatus } from './robotStateSync';

function snapshot() {
  return serializeRobotState({
    robotPose: createInitialRobotPose(),
    currentSpeedMps: 0,
    driveInput: 0,
    currentSteeringAngleRad: 0,
    currentJoints: { ...HOME_JOINTS },
    targetJoints: { ...HOME_JOINTS },
    motionState: createInitialMotionState(),
    lidarMaxRangeM: 11,
    lidarRayCount: 72,
    boxes: createInitialWarehouseBoxes(),
    balls: generateRandomFloorBalls(buildWarehouseObstacles(), FLOOR_HOLES, () => 0.5),
    obstacles: buildWarehouseObstacles(),
  });
}

test('publishes typed messages and reports a valid backend acknowledgement', async () => {
  const statuses: RobotStateSyncStatus[] = [];
  let postedMessage: Record<string, unknown> | undefined;
  const publisher = new RobotStatePublisher({
    apiBaseUrl: 'http://127.0.0.1:8000/',
    robotId: 'test-robot',
    sourceSessionId: 'test-session',
    updateIntervalMs: 500,
    fetchImpl: async (_input, init) => {
      postedMessage = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          accepted: true,
          robotId: 'test-robot',
          sequenceNumber: postedMessage.sequenceNumber,
          receivedAt: new Date().toISOString(),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    },
    onStatus: (status) => statuses.push(status),
  });

  await publisher.publish(snapshot());

  assert.equal(postedMessage?.robotId, 'test-robot');
  assert.equal(postedMessage?.schemaVersion, '1.0');
  assert.equal(postedMessage?.sequenceNumber, 1);
  assert.deepEqual(statuses, [{ status: 'connected' }]);
});

test('reports backend errors and retries with a later sequence after recovery', async () => {
  const statuses: RobotStateSyncStatus[] = [];
  const attempts: number[] = [];
  let shouldFail = true;
  const publisher = new RobotStatePublisher({
    apiBaseUrl: 'http://127.0.0.1:8000',
    robotId: 'test-robot',
    sourceSessionId: 'reconnect-session',
    updateIntervalMs: 500,
    fetchImpl: async (_input, init) => {
      const postedMessage = JSON.parse(String(init?.body)) as {
        sequenceNumber: number;
      };
      attempts.push(postedMessage.sequenceNumber);
      if (shouldFail) throw new TypeError('connection refused');
      return new Response(
        JSON.stringify({
          accepted: true,
          robotId: 'test-robot',
          sequenceNumber: postedMessage.sequenceNumber,
          receivedAt: new Date().toISOString(),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    },
    onStatus: (status) => statuses.push(status),
  });

  await publisher.publish(snapshot());
  shouldFail = false;
  await publisher.publish(snapshot());

  assert.deepEqual(attempts, [1, 2]);
  assert.equal(statuses[0].status, 'disconnected');
  assert.equal(statuses[1].status, 'connected');
});
