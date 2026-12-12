import assert from 'node:assert/strict';
import test from 'node:test';
import { validateRobotCommand } from './robotCommand';
import type { RobotCommand } from './robotCommand';

const now = Date.parse('2026-12-12T16:30:00.000Z');

function command(overrides: Partial<RobotCommand> = {}): RobotCommand {
  return {
    kind: 'drive',
    commandId: 'drive-1',
    robotId: 'robot-1',
    taskId: 'task-1',
    ownerId: 'planner-1',
    sequenceNumber: 1,
    timestamp: new Date(now).toISOString(),
    expiresAt: new Date(now + 1000).toISOString(),
    driveInput: 1,
    durationMs: 500,
    ...overrides,
  } as RobotCommand;
}

test('accepts a bounded drive command and actual arm limits', () => {
  assert.equal(validateRobotCommand(command(), 'robot-1', now).kind, 'drive');
  const armCommand: RobotCommand = {
    ...command(),
    kind: 'arm_joints',
    durationMs: 2000,
    jointTargets: { J1: Math.PI, J2: 1.42, J3: -1.35, J4: 1.65, J5: -Math.PI },
  };
  assert.equal(validateRobotCommand(armCommand, 'robot-1', now).kind, 'arm_joints');
});

test('rejects wrong robot IDs, expired commands, and commands beyond limits', () => {
  assert.throws(() => validateRobotCommand(command(), 'other-robot', now), /envelope/);
  assert.throws(
    () =>
      validateRobotCommand(
        command({ expiresAt: new Date(now).toISOString() }),
        'robot-1',
        now,
      ),
    /expiration/,
  );
  assert.throws(
    () =>
      validateRobotCommand(
        {
          ...command(),
          kind: 'steer',
          steeringAngleRad: 0.5,
          durationMs: 100,
        } as RobotCommand,
        'robot-1',
        now,
      ),
    /Steering/,
  );
  assert.throws(
    () =>
      validateRobotCommand(
        {
          ...command(),
          kind: 'arm_joints',
          durationMs: 100,
          jointTargets: { J1: 0, J2: 2, J3: 0, J4: 0, J5: 0 },
        } as RobotCommand,
        'robot-1',
        now,
      ),
    /J2/,
  );
});
